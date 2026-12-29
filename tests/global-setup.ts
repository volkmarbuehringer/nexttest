import { Client } from "pg";
import {
  assertSafeTestDatabaseName,
  getAdminDatabaseUrl,
  getTestDatabaseName,
  getTestDatabaseUrl,
} from "./db-utils";

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

export default async function globalSetup(): Promise<void> {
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

  // Start each test run with no app tables so lazy schema creation, seeding, and
  // the legacy-todos migration path are all exercised from scratch.
  const testClient = new Client({ connectionString: testUrl });
  await testClient.connect();
  try {
    await testClient.query("DROP TABLE IF EXISTS lists, clients, todos, sessions, users CASCADE");
  } finally {
    await testClient.end();
  }
}
