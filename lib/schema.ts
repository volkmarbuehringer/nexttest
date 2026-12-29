import "server-only";
import type { PoolClient } from "pg";
import { getPool } from "@/lib/db";
import { hashPassword } from "@/lib/password";
import { normalizeEmail } from "@/lib/validation";

const MIN_SEED_PASSWORD_LENGTH = 8;
const SCHEMA_ADVISORY_LOCK_ID = 481_516;

const CREATE_USERS_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`;

const CREATE_SESSIONS_SQL = `
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`;

const CREATE_SESSIONS_USER_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id)";

// Fresh installs get the final shape. Databases created before auth existed are
// upgraded in migrateSchema() by adding and backfilling the user_id column.
const CREATE_TODOS_SQL = `
  CREATE TABLE IF NOT EXISTS todos (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    completed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`;

const CREATE_TODOS_USER_INDEX_SQL =
  "CREATE INDEX IF NOT EXISTS todos_user_created_idx ON todos (user_id, created_at DESC, id DESC)";

// Mirrors the clients table copied from the newapp database (SERIAL id, soft-delete tombstone).
const CREATE_CLIENTS_SQL = `
  CREATE TABLE IF NOT EXISTS clients (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'Viewer',
    status TEXT NOT NULL DEFAULT 'Active',
    registered BIGINT NOT NULL,
    deleted_at BIGINT
  )
`;

// Mirrors remix3test's lists table: user data lives in JSONB `list`, owners are
// optional, and deleted_at is a soft-delete tombstone hidden from all reads.
const CREATE_LISTS_SQL = `
  CREATE TABLE IF NOT EXISTS lists (
    id SERIAL PRIMARY KEY,
    list JSONB NOT NULL DEFAULT '[]',
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    deleted_at BIGINT
  )
`;

const CREATE_LISTS_INDEXES_SQL = [
  "CREATE INDEX IF NOT EXISTS idx_lists_desc ON lists USING GIN (description gin_trgm_ops)",
  "CREATE INDEX IF NOT EXISTS idx_lists_title ON lists USING GIN (title gin_trgm_ops)",
  "CREATE INDEX IF NOT EXISTS lists_user_id_idx ON lists (user_id)",
  "CREATE INDEX IF NOT EXISTS lists_created_at_id_idx ON lists (created_at DESC, id DESC)",
  "CREATE INDEX IF NOT EXISTS lists_user_created_at_id_idx ON lists (user_id, created_at DESC, id DESC)",
  "CREATE INDEX IF NOT EXISTS lists_updated_at_id_idx ON lists (updated_at DESC, id DESC)",
];

const ENABLE_PG_TRGM_SQL = "CREATE EXTENSION IF NOT EXISTS pg_trgm";

const CREATE_CLIENTS_INDEXES_SQL = [
  "CREATE INDEX IF NOT EXISTS clients_active_registered_idx ON clients (registered DESC, id DESC) WHERE deleted_at IS NULL",
  "CREATE INDEX IF NOT EXISTS clients_active_status_idx ON clients (status, registered DESC, id DESC) WHERE deleted_at IS NULL",
  "CREATE INDEX IF NOT EXISTS clients_active_name_idx ON clients (name) WHERE deleted_at IS NULL",
  // Trigram GIN indexes keep the ILIKE name/email search fast over 600k+ rows.
  "CREATE INDEX IF NOT EXISTS clients_active_name_trgm_idx ON clients USING gin (name gin_trgm_ops) WHERE deleted_at IS NULL",
  "CREATE INDEX IF NOT EXISTS clients_active_email_trgm_idx ON clients USING gin (email gin_trgm_ops) WHERE deleted_at IS NULL",
];

interface SeedAccount {
  email: string;
  password: string;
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

function readSeedConfig(): { user: SeedAccount; admin: SeedAccount } {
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

/** Seeds exactly one user and one admin when the users table is empty. */
async function seedInitialUsers(client: PoolClient): Promise<number> {
  const existing = await client.query<{ id: number; role: string }>(
    "SELECT id, role FROM users ORDER BY id",
  );
  if (existing.rows.length > 0) {
    const admin = existing.rows.find((row) => row.role === "admin");
    const fallback = existing.rows[0];
    if (!fallback) {
      throw new Error("Users table is unexpectedly empty.");
    }
    return admin ? admin.id : fallback.id;
  }

  const seed = readSeedConfig();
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

async function migrateSchema(): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [SCHEMA_ADVISORY_LOCK_ID]);

    await client.query(CREATE_USERS_SQL);
    await client.query(CREATE_SESSIONS_SQL);
    await client.query(CREATE_SESSIONS_USER_INDEX_SQL);
    await client.query(CREATE_TODOS_SQL);
    await client.query(CREATE_CLIENTS_SQL);
    await client.query(CREATE_LISTS_SQL);
    await client.query(ENABLE_PG_TRGM_SQL);
    for (const indexSql of CREATE_CLIENTS_INDEXES_SQL) {
      await client.query(indexSql);
    }
    for (const indexSql of CREATE_LISTS_INDEXES_SQL) {
      await client.query(indexSql);
    }

    // Upgrade path for databases whose todos table predates authentication.
    await client.query(
      "ALTER TABLE todos ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE",
    );

    const legacyOwnerId = await seedInitialUsers(client);
    await client.query("UPDATE todos SET user_id = $1 WHERE user_id IS NULL", [legacyOwnerId]);
    await client.query("ALTER TABLE todos ALTER COLUMN user_id SET NOT NULL");
    await client.query(CREATE_TODOS_USER_INDEX_SQL);

    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Failed to roll back schema transaction:", rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

let schemaPromise: Promise<void> | null = null;

/** Creates the schema and seed accounts once per process; retries after failures. */
export async function ensureSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = migrateSchema().catch((error: unknown) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}
