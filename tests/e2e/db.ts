import {
  assertSafeTestDatabaseName,
  getTestDatabaseName,
  getTestDatabaseUrl,
  loadEnvFiles,
} from "../db-utils";

/**
 * E2E runs against the test database (never the dev database): it truncates
 * application tables before the smoke suite and requires "test" in the name.
 */
export function getE2EDatabaseUrl(): string {
  loadEnvFiles();
  const url = process.env.E2E_DATABASE_URL ?? getTestDatabaseUrl();
  assertSafeTestDatabaseName(getTestDatabaseName(url));
  return url;
}
