import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateUser,
  createSession,
  destroySession,
  getSessionTokenFromRequest,
  getSessionUser,
  getUserFromRequest,
  listUsersWithTodoCounts,
} from "@/lib/auth";
import { SESSION_COOKIE_NAME } from "@/lib/auth-constants";
import { getPool } from "@/lib/db";
import {
  checkLoginAttemptAllowed,
  clearLoginFailures,
  recordLoginFailure,
  resetLoginRateLimits,
} from "@/lib/login-rate-limit";
import { hashPassword, verifyPassword } from "@/lib/password";
import { createTodo, updateTodo } from "@/lib/todos";
import type { UserRole } from "@/lib/types";
import { closeTestPool, createSessionCookie, getSeededUser, resetTodosTable } from "./helpers/database";

type SeededRow = {
  email: string;
  role: UserRole;
  password_hash: string;
};

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not configured for tests.`);
  }
  return value;
}

function normalizedEnvEmail(name: string): string {
  return requireEnv(name).trim().toLowerCase();
}

beforeEach(async () => {
  await resetTodosTable();
});

afterAll(async () => {
  await closeTestPool();
});

describe("seed accounts", () => {
  it("seeds exactly one user and one admin with hashed passwords", async () => {
    const result = await getPool().query<SeededRow>(
      "SELECT email, role, password_hash FROM users ORDER BY id",
    );

    expect(result.rows).toHaveLength(2);
    expect(result.rows.map((row) => row.role)).toEqual(["user", "admin"]);
    expect(result.rows[0]?.email).toBe(normalizedEnvEmail("SEED_USER_EMAIL"));
    expect(result.rows[1]?.email).toBe(normalizedEnvEmail("SEED_ADMIN_EMAIL"));
    for (const row of result.rows) {
      expect(row.password_hash.startsWith("scrypt$")).toBe(true);
      expect(row.password_hash).not.toContain(requireEnv("SEED_USER_PASSWORD"));
      expect(row.password_hash).not.toContain(requireEnv("SEED_ADMIN_PASSWORD"));
    }
  });
});

describe("password hashing", () => {
  it("verifies the right password and rejects the wrong one", async () => {
    const hash = await hashPassword("correct horse battery staple");

    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(hash).not.toContain("correct horse battery staple");
    expect(await verifyPassword("correct horse battery staple", hash)).toBe(true);
    expect(await verifyPassword("wrong password", hash)).toBe(false);
  });

  it("uses a random salt per hash", async () => {
    const first = await hashPassword("same password");
    const second = await hashPassword("same password");

    expect(first).not.toBe(second);
    expect(await verifyPassword("same password", first)).toBe(true);
    expect(await verifyPassword("same password", second)).toBe(true);
  });

  it("returns false for malformed stored hashes instead of throwing", async () => {
    const malformed = [
      "",
      "plain-text",
      "scrypt$16384$8$1$onlyfive",
      "bcrypt$16384$8$1$abcd$abcd",
      "scrypt$0$8$1$abcd$abcd",
      "scrypt$16384$8$1$zzzz$abcd",
      "scrypt$16384$8$1$abcd$zzzz",
      "scrypt$16384$8$1$$abcd",
    ];

    for (const stored of malformed) {
      expect(await verifyPassword("anything", stored)).toBe(false);
    }
  });
});

describe("authenticateUser", () => {
  it("authenticates the seeded user and admin, normalizing the email", async () => {
    const user = await authenticateUser(
      `  ${requireEnv("SEED_USER_EMAIL").toUpperCase()}  `,
      requireEnv("SEED_USER_PASSWORD"),
    );
    expect(user).toMatchObject({
      email: normalizedEnvEmail("SEED_USER_EMAIL"),
      role: "user",
    });

    const admin = await authenticateUser(
      requireEnv("SEED_ADMIN_EMAIL"),
      requireEnv("SEED_ADMIN_PASSWORD"),
    );
    expect(admin).toMatchObject({
      email: normalizedEnvEmail("SEED_ADMIN_EMAIL"),
      role: "admin",
    });
  });

  it("rejects wrong passwords, unknown emails, and malformed input", async () => {
    expect(
      await authenticateUser(requireEnv("SEED_USER_EMAIL"), "definitely-wrong"),
    ).toBeNull();
    expect(
      await authenticateUser(requireEnv("SEED_ADMIN_EMAIL"), requireEnv("SEED_USER_PASSWORD")),
    ).toBeNull();
    expect(await authenticateUser("nobody@example.com", "some-password")).toBeNull();
    expect(await authenticateUser("not-an-email", "some-password")).toBeNull();
    expect(await authenticateUser(requireEnv("SEED_USER_EMAIL"), "")).toBeNull();
    expect(
      await authenticateUser(requireEnv("SEED_USER_EMAIL"), "x".repeat(201)),
    ).toBeNull();
  });
});

describe("sessions", () => {
  it("creates an opaque token, stores only its hash, and resolves the user", async () => {
    const user = await getSeededUser("user");
    const before = Date.now();
    const { token, expiresAt } = await createSession(user.id);

    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(expiresAt.getTime()).toBeGreaterThan(before);
    expect(await getSessionUser(token)).toEqual(user);

    const stored = await getPool().query<{ token_hash: string }>(
      "SELECT token_hash FROM sessions WHERE user_id = $1",
      [user.id],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]?.token_hash).not.toBe(token);
    expect(stored.rows[0]?.token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns null for unknown, empty, or expired sessions", async () => {
    const user = await getSeededUser("user");
    const { token } = await createSession(user.id);

    expect(await getSessionUser("not-a-real-token")).toBeNull();
    expect(await getSessionUser(null)).toBeNull();
    expect(await getSessionUser("")).toBeNull();

    await getPool().query("UPDATE sessions SET expires_at = now() - interval '1 minute'");
    expect(await getSessionUser(token)).toBeNull();
  });

  it("destroys a session so its token stops working", async () => {
    const user = await getSeededUser("user");
    const { token } = await createSession(user.id);

    await destroySession(token);
    expect(await getSessionUser(token)).toBeNull();

    const remaining = await getPool().query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM sessions WHERE user_id = $1",
      [user.id],
    );
    expect(remaining.rows[0]?.count).toBe(0);
  });
});

describe("request authorization helpers", () => {
  it("extracts the session token from a Cookie header and resolves the user", async () => {
    const user = await getSeededUser("user");
    const cookie = await createSessionCookie(user.id);
    const token = cookie.slice(`${SESSION_COOKIE_NAME}=`.length);

    const request = new Request("http://localhost/api/todos", {
      headers: { Cookie: `theme=dark; broken; ${cookie}; other=1` },
    });

    expect(getSessionTokenFromRequest(request)).toBe(token);
    expect(await getUserFromRequest(request)).toEqual(user);
  });

  it("returns null when the cookie is absent, unknown, or malformed", async () => {
    expect(getSessionTokenFromRequest(new Request("http://localhost/api/todos"))).toBeNull();
    expect(
      await getUserFromRequest(new Request("http://localhost/api/todos")),
    ).toBeNull();

    const unknown = new Request("http://localhost/api/todos", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=not-a-real-token` },
    });
    expect(await getUserFromRequest(unknown)).toBeNull();

    const malformed = new Request("http://localhost/api/todos", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=%E0%A4%A` },
    });
    expect(getSessionTokenFromRequest(malformed)).toBeNull();
    expect(await getUserFromRequest(malformed)).toBeNull();

    const empty = new Request("http://localhost/api/todos", {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=` },
    });
    expect(getSessionTokenFromRequest(empty)).toBeNull();
  });
});

describe("listUsersWithTodoCounts", () => {
  it("lists both seeded accounts with their own todo counts", async () => {
    const user = await getSeededUser("user");
    const admin = await getSeededUser("admin");

    await createTodo(user.id, "User task");
    const adminActive = await createTodo(admin.id, "Admin active");
    await createTodo(admin.id, "Admin done");
    await updateTodo(admin.id, adminActive.id, { completed: true });

    const users = await listUsersWithTodoCounts();
    expect(users).toHaveLength(2);

    const userSummary = users.find((candidate) => candidate.role === "user");
    expect(userSummary).toMatchObject({
      id: user.id,
      email: user.email,
      counts: { total: 1, active: 1, completed: 0 },
    });

    const adminSummary = users.find((candidate) => candidate.role === "admin");
    expect(adminSummary).toMatchObject({
      id: admin.id,
      email: admin.email,
      counts: { total: 2, active: 1, completed: 1 },
    });

    for (const summary of users) {
      expect(Number.isNaN(Date.parse(summary.createdAt))).toBe(false);
    }
  });
});

describe("login rate limiter", () => {
  it("blocks after the failure limit and resets after the window or on success", () => {
    resetLoginRateLimits();
    const start = 1_000_000;
    for (let attempt = 0; attempt < 20; attempt++) {
      expect(checkLoginAttemptAllowed("email:user@example.com", start).allowed).toBe(true);
      recordLoginFailure("email:user@example.com", start);
    }
    const blocked = checkLoginAttemptAllowed("email:user@example.com", start + 1_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(15 * 60_000 - 1_000);
    expect(checkLoginAttemptAllowed("email:user@example.com", start + 15 * 60_000).allowed).toBe(
      true,
    );

    recordLoginFailure("email:user@example.com", start + 16 * 60_000);
    clearLoginFailures("email:user@example.com");
    expect(checkLoginAttemptAllowed("email:user@example.com", start + 16 * 60_000).allowed).toBe(
      true,
    );
    resetLoginRateLimits();
  });
});
