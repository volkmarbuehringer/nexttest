import { createSession } from "@/lib/auth";
import { SESSION_COOKIE_NAME } from "@/lib/auth-constants";
import { closePool, getPool } from "@/lib/db";
import { assertSchemaReady } from "@/lib/schema";
import type { AuthUser, UserRole } from "@/lib/types";
import { assertSafeTestDatabaseName, getTestDatabaseName } from "../db-utils";

type SeededUserRow = {
  id: number;
  email: string;
  role: UserRole;
};

/**
 * Resets todos and sessions between tests while keeping the seeded user and
 * admin accounts. Global setup runs migrations and seeds the accounts first.
 */
export async function resetTodosTable(): Promise<void> {
  const testUrl = process.env.DATABASE_URL;
  if (!testUrl) {
    throw new Error("Test DATABASE_URL is not configured.");
  }
  assertSafeTestDatabaseName(getTestDatabaseName(testUrl));

  await assertSchemaReady();
  await getPool().query("TRUNCATE TABLE todos, sessions RESTART IDENTITY");
}

/** Resets the clients table between tests while keeping the seeded accounts. */
export async function resetClientsTable(): Promise<void> {
  const testUrl = process.env.DATABASE_URL;
  if (!testUrl) {
    throw new Error("Test DATABASE_URL is not configured.");
  }
  assertSafeTestDatabaseName(getTestDatabaseName(testUrl));

  await assertSchemaReady();
  await getPool().query("TRUNCATE TABLE clients RESTART IDENTITY");
}

/** Resets the lists table between tests while keeping the seeded accounts. */
export async function resetListsTable(): Promise<void> {
  const testUrl = process.env.DATABASE_URL;
  if (!testUrl) {
    throw new Error("Test DATABASE_URL is not configured.");
  }
  assertSafeTestDatabaseName(getTestDatabaseName(testUrl));

  await assertSchemaReady();
  await getPool().query("TRUNCATE TABLE lists RESTART IDENTITY");
}

/** Resets the uploads table between tests while keeping the seeded accounts. */
export async function resetUploadsTable(): Promise<void> {
  const testUrl = process.env.DATABASE_URL;
  if (!testUrl) {
    throw new Error("Test DATABASE_URL is not configured.");
  }
  assertSafeTestDatabaseName(getTestDatabaseName(testUrl));

  await assertSchemaReady();
  await getPool().query("TRUNCATE TABLE uploads RESTART IDENTITY");
}

export async function getSeededUser(role: UserRole): Promise<AuthUser> {
  await assertSchemaReady();
  const result = await getPool().query<SeededUserRow>(
    "SELECT id, email, role FROM users WHERE role = $1 ORDER BY id LIMIT 1",
    [role],
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error(`No seeded account with role "${role}" was found.`);
  }
  return { id: row.id, email: row.email, role: row.role };
}

export async function createSessionCookie(userId: number): Promise<string> {
  const { token } = await createSession(userId);
  return `${SESSION_COOKIE_NAME}=${token}`;
}

export async function closeTestPool(): Promise<void> {
  await closePool();
}
