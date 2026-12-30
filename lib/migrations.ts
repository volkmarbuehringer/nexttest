import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "pg";
import { resolveCliDatabaseUrl } from "./db-url.ts";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../db/migrations", import.meta.url));

const MIGRATION_LOCK_ID = 481_517;
const MIGRATION_FILE_PATTERN = /^(\d{4})_([a-z0-9_]+)\.sql$/;

const CREATE_MIGRATIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`;

export type Migration = {
  version: string;
  name: string;
  filename: string;
  sql: string;
};

export type AppliedMigration = {
  version: string;
  name: string;
};

interface RunMigrationsOptions {
  connectionString?: string;
  migrationsDir?: string;
}

interface MigrationVersionRow {
  version: string;
}

/** Reads and validates numbered SQL migrations in version order. */
export async function listMigrations(migrationsDir = MIGRATIONS_DIR): Promise<Migration[]> {
  const entries = await readdir(migrationsDir);
  const filenames = entries.filter((entry) => entry.endsWith(".sql")).toSorted();
  const seenVersions = new Set<string>();
  const migrations: Migration[] = [];

  for (const filename of filenames) {
    const match = MIGRATION_FILE_PATTERN.exec(filename);
    if (!match) {
      throw new Error(`Invalid migration filename "${filename}". Expected NNNN_snake_case.sql.`);
    }
    const version = match[1] ?? "";
    const name = match[2] ?? "";
    if (seenVersions.has(version)) {
      throw new Error(`Duplicate migration version ${version} (${filename}).`);
    }
    seenVersions.add(version);
    const sql = await readFile(path.join(migrationsDir, filename), "utf8");
    migrations.push({ version, name, filename, sql });
  }

  return migrations;
}

async function applyMigration(client: Client, migration: Migration): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query(migration.sql);
    await client.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [
      migration.version,
      migration.name,
    ]);
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The connection may already be broken; closing it discards the transaction.
    }
    throw new Error(`Migration ${migration.filename} failed.`, { cause: error });
  }
}

/**
 * Applies pending migrations in version order, each in its own transaction
 * under a session advisory lock. Returns the migrations applied by this call.
 */
export async function runMigrations(options: RunMigrationsOptions = {}): Promise<AppliedMigration[]> {
  const connectionString = options.connectionString ?? resolveCliDatabaseUrl();
  const migrations = await listMigrations(options.migrationsDir);
  const client = new Client({ connectionString });
  await client.connect();
  try {
    // Ending the client releases the session-level lock, including on errors.
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    await client.query(CREATE_MIGRATIONS_TABLE_SQL);

    const appliedRows = await client.query<MigrationVersionRow>(
      "SELECT version FROM schema_migrations ORDER BY version",
    );
    const appliedVersions = new Set(appliedRows.rows.map((row) => row.version));
    const newlyApplied: AppliedMigration[] = [];

    for (const migration of migrations) {
      if (appliedVersions.has(migration.version)) {
        continue;
      }
      await applyMigration(client, migration);
      newlyApplied.push({ version: migration.version, name: migration.name });
    }

    return newlyApplied;
  } finally {
    await client.end();
  }
}
