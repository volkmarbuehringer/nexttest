import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE_NAME, SESSION_TTL_MS } from "@/lib/auth-constants";
import { getPool } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/password";
import { assertSchemaReady } from "@/lib/schema";
import type { AuthUser, UserRole, UserSummary } from "@/lib/types";
import { normalizeEmail } from "@/lib/validation";

const MAX_PASSWORD_LENGTH = 200;

type UserRow = {
  id: number;
  email: string;
  role: UserRole;
  password_hash: string;
};

type SessionUserRow = {
  id: number;
  email: string;
  role: UserRole;
};

type UserSummaryRow = {
  id: number;
  email: string;
  role: UserRole;
  created_at: Date;
  total: number;
  active: number;
  completed: number;
};

function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function toAuthUser(row: SessionUserRow): AuthUser {
  return { id: row.id, email: row.email, role: row.role };
}

/** Verifies credentials. Returns null for unknown emails, wrong passwords, or invalid input. */
export async function authenticateUser(
  emailInput: string,
  password: string,
): Promise<AuthUser | null> {
  const email = normalizeEmail(emailInput);
  if (!email || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
    return null;
  }

  await assertSchemaReady();
  const result = await getPool().query<UserRow>(
    "SELECT id, email, role, password_hash FROM users WHERE email = $1",
    [email],
  );
  const row = result.rows[0];
  if (!row) {
    // Burn comparable CPU time so unknown emails are not distinguishable by timing.
    await hashPassword(password);
    return null;
  }

  const isValid = await verifyPassword(password, row.password_hash);
  return isValid ? toAuthUser(row) : null;
}

export async function createSession(userId: number): Promise<{ token: string; expiresAt: Date }> {
  await assertSchemaReady();
  const token = randomBytes(32).toString("base64url");
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  const pool = getPool();
  await pool.query("DELETE FROM sessions WHERE expires_at <= now()");
  await pool.query(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
    [tokenHash, userId, expiresAt],
  );
  return { token, expiresAt };
}

export async function getSessionUser(token: string | null | undefined): Promise<AuthUser | null> {
  if (!token) {
    return null;
  }

  await assertSchemaReady();
  const result = await getPool().query<SessionUserRow>(
    `SELECT u.id, u.email, u.role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [hashSessionToken(token)],
  );
  const row = result.rows[0];
  return row ? toAuthUser(row) : null;
}

export async function destroySession(token: string): Promise<void> {
  await assertSchemaReady();
  await getPool().query("DELETE FROM sessions WHERE token_hash = $1", [hashSessionToken(token)]);
}

/** Reads the session cookie from a Request (for route handlers, which are testable without Next's cookie store). */
export function getSessionTokenFromRequest(request: Request): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }
    const name = part.slice(0, separatorIndex).trim();
    if (name !== SESSION_COOKIE_NAME) {
      continue;
    }
    const rawValue = part.slice(separatorIndex + 1).trim();
    try {
      const value = decodeURIComponent(rawValue);
      return value.length > 0 ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function getUserFromRequest(request: Request): Promise<AuthUser | null> {
  return getSessionUser(getSessionTokenFromRequest(request));
}

/** Memoized per request so layout, page, and actions do not repeat the session lookup. */
export const getCurrentUser = cache(async (): Promise<AuthUser | null> => {
  const cookieStore = await cookies();
  return getSessionUser(cookieStore.get(SESSION_COOKIE_NAME)?.value);
});

/** For pages and Server Actions: redirects unauthenticated visitors to /login. */
export async function requireUser(): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  return user;
}

/** For admin-only pages: requires an admin session, otherwise sends the visitor home or to login. */
export async function requireAdmin(): Promise<AuthUser> {
  const user = await requireUser();
  if (user.role !== "admin") {
    redirect("/");
  }
  return user;
}

function isSecureCookie(): boolean {
  const setting = process.env.AUTH_COOKIE_SECURE;
  if (setting === "true") {
    return true;
  }
  if (setting === "false") {
    return false;
  }
  return process.env.NODE_ENV === "production";
}

/** Creates a DB session and sets the httpOnly cookie. Only call from a Server Action or Route Handler. */
export async function startSession(userId: number): Promise<void> {
  const { token, expiresAt } = await createSession(userId);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureCookie(),
    path: "/",
    expires: expiresAt,
  });
}

/** Deletes the DB session (when present) and clears the cookie. Only call from a Server Action or Route Handler. */
export async function endSession(): Promise<void> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  try {
    if (token) {
      await destroySession(token);
    }
  } finally {
    cookieStore.delete(SESSION_COOKIE_NAME);
  }
}

export async function listUsersWithTodoCounts(): Promise<UserSummary[]> {
  await assertSchemaReady();
  const result = await getPool().query<UserSummaryRow>(
    `SELECT
       u.id,
       u.email,
       u.role,
       u.created_at,
       COUNT(t.id)::int AS total,
       COUNT(t.id) FILTER (WHERE t.completed = FALSE)::int AS active,
       COUNT(t.id) FILTER (WHERE t.completed = TRUE)::int AS completed
     FROM users u
     LEFT JOIN todos t ON t.user_id = u.id
     GROUP BY u.id
     ORDER BY u.id`,
  );
  return result.rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    createdAt: row.created_at.toISOString(),
    counts: {
      total: row.total,
      active: row.active,
      completed: row.completed,
    },
  }));
}
