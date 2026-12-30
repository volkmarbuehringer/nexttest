import { Client } from "pg";
import { resolveCliDatabaseUrl } from "./db-url.ts";
import { hashPassword } from "./password.ts";
import { REQUIRED_SCHEMA_VERSION } from "./schema-version.ts";
import { normalizeEmail } from "./validation.ts";

const MIN_SEED_PASSWORD_LENGTH = 8;
const SEED_LOCK_ID = 481_518;

interface SeedAccount {
  email: string;
  password: string;
}

interface SeedConfig {
  user: SeedAccount;
  admin: SeedAccount;
}

interface RunSeedOptions {
  connectionString?: string;
}

export interface SeedResult {
  seeded: boolean;
  adminId: number;
  assignedLegacyTodos: number;
}

function requireSeedEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(
      `${name} is not set. Add the four SEED_* variables to .env.local to seed the initial accounts.`,
    );
  }
  return value;
}

function readSeedEmail(name: string): string {
  const email = normalizeEmail(requireSeedEnv(name));
  if (!email) {
    throw new Error(`${name} must be a valid email address.`);
  }
  return email;
}

function readSeedPassword(name: string): string {
  const password = requireSeedEnv(name);
  if (password.length < MIN_SEED_PASSWORD_LENGTH) {
    throw new Error(`${name} must be at least ${MIN_SEED_PASSWORD_LENGTH} characters.`);
  }
  return password;
}

function readSeedConfig(): SeedConfig {
  const user: SeedAccount = {
    email: readSeedEmail("SEED_USER_EMAIL"),
    password: readSeedPassword("SEED_USER_PASSWORD"),
  };
  const admin: SeedAccount = {
    email: readSeedEmail("SEED_ADMIN_EMAIL"),
    password: readSeedPassword("SEED_ADMIN_PASSWORD"),
  };
  if (user.email === admin.email) {
    throw new Error("SEED_USER_EMAIL and SEED_ADMIN_EMAIL must be different addresses.");
  }
  return { user, admin };
}

function isUndefinedTableError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "42P01"
  );
}

async function queryAppliedSchemaVersion(client: Client): Promise<number> {
  try {
    const result = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", [
      REQUIRED_SCHEMA_VERSION,
    ]);
    return result.rowCount ?? 0;
  } catch (error) {
    if (isUndefinedTableError(error)) {
      throw new Error("Database migrations have not been applied. Run `npm run db:migrate` first.", {
        cause: error,
      });
    }
    throw error;
  }
}

async function assertMigrationsApplied(client: Client): Promise<void> {
  const appliedCount = await queryAppliedSchemaVersion(client);
  if (appliedCount === 0) {
    throw new Error(
      `Database schema is older than required version ${REQUIRED_SCHEMA_VERSION}. Run \`npm run db:migrate\` first.`,
    );
  }
}

async function insertSeedUsers(client: Client, seed: SeedConfig): Promise<number> {
  const [userHash, adminHash] = await Promise.all([
    hashPassword(seed.user.password),
    hashPassword(seed.admin.password),
  ]);

  const userResult = await client.query<{ id: number }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'user') RETURNING id",
    [seed.user.email, userHash],
  );
  const adminResult = await client.query<{ id: number }>(
    "INSERT INTO users (email, password_hash, role) VALUES ($1, $2, 'admin') RETURNING id",
    [seed.admin.email, adminHash],
  );

  const userId = userResult.rows[0]?.id;
  const adminId = adminResult.rows[0]?.id;
  if (!userId || !adminId) {
    throw new Error("Failed to seed the initial user and admin accounts.");
  }
  return adminId;
}

async function seedInitialUsers(client: Client): Promise<{ adminId: number; seeded: boolean }> {
  const existing = await client.query<{ id: number; role: string }>(
    "SELECT id, role FROM users ORDER BY id",
  );
  if (existing.rows.length === 0) {
    const adminId = await insertSeedUsers(client, readSeedConfig());
    return { adminId, seeded: true };
  }

  const admin = existing.rows.find((row) => row.role === "admin");
  const fallback = existing.rows[0];
  if (!fallback) {
    throw new Error("Users table is unexpectedly empty.");
  }
  return { adminId: admin ? admin.id : fallback.id, seeded: false };
}

/**
 * Assigns pre-auth todos to the admin and restores NOT NULL on todos.user_id.
 * No-op for databases whose todos table already has the final shape.
 */
async function repairLegacyTodos(client: Client, adminId: number): Promise<number> {
  const column = await client.query<{ is_nullable: string }>(
    `SELECT is_nullable
     FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = 'todos' AND column_name = 'user_id'`,
  );
  if (column.rows[0]?.is_nullable !== "YES") {
    return 0;
  }

  const updated = await client.query("UPDATE todos SET user_id = $1 WHERE user_id IS NULL", [
    adminId,
  ]);
  await client.query("ALTER TABLE todos ALTER COLUMN user_id SET NOT NULL");
  return updated.rowCount ?? 0;
}

async function seedInTransaction(client: Client): Promise<SeedResult> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [SEED_LOCK_ID]);
  await assertMigrationsApplied(client);
  const { adminId, seeded } = await seedInitialUsers(client);
  const assignedLegacyTodos = await repairLegacyTodos(client, adminId);
  return { seeded, adminId, assignedLegacyTodos };
}

/**
 * Seeds exactly one user and one admin when users is empty, and repairs
 * legacy pre-auth todos. Idempotent: existing accounts are left untouched.
 */
export async function runSeed(options: RunSeedOptions = {}): Promise<SeedResult> {
  const connectionString = options.connectionString ?? resolveCliDatabaseUrl();
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    try {
      const result = await seedInTransaction(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // The connection may already be broken; closing it discards the transaction.
      }
      throw error;
    }
  } finally {
    await client.end();
  }
}
