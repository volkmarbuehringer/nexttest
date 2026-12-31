import { Client } from "pg";
import { runMigrations } from "../lib/migrations.ts";
import { runSeed } from "../lib/seed.ts";
import {
  assertSafeTestDatabaseName,
  getAdminDatabaseUrl,
  getTestDatabaseName,
  getTestDatabaseUrl,
  loadEnvFiles,
} from "./db-utils";

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

export default async function globalSetup(): Promise<void> {
  loadEnvFiles();
  const testUrl = getTestDatabaseUrl();
  const testDatabaseName = getTestDatabaseName(testUrl);
  assertSafeTestDatabaseName(testDatabaseName);

  const adminClient = new Client({ connectionString: getAdminDatabaseUrl(testUrl) });
  await adminClient.connect();
  try {
    const existing = await adminClient.query("SELECT 1 FROM pg_database WHERE datname = $1", [
      testDatabaseName,
    ]);
    if (existing.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE ${quoteIdentifier(testDatabaseName)}`);
    }
  } finally {
    await adminClient.end();
  }

  // Start each test run with no app tables so migrations and seeding run
  // from scratch (the legacy-todos path has its own scratch-database test).
  const testClient = new Client({ connectionString: testUrl });
  await testClient.connect();
  try {
    await testClient.query(
      "DROP TABLE IF EXISTS schema_migrations, uploads, lists, clients, todos, sessions, users CASCADE",
    );
  } finally {
    await testClient.end();
  }

  await runMigrations({ connectionString: testUrl });
  await runSeed({ connectionString: testUrl });
}
