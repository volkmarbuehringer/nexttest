import { existsSync } from "node:fs";
import path from "node:path";

export function loadEnvFiles(): void {
  const envLocalPath = path.resolve(process.cwd(), ".env.local");
  if (existsSync(envLocalPath)) {
    process.loadEnvFile(envLocalPath);
  }
}

function withDatabaseName(connectionString: string, databaseName: string): string {
  const url = new URL(connectionString);
  url.pathname = `/${databaseName}`;
  return url.toString();
}

function databaseNameFromUrl(connectionString: string): string {
  const name = decodeURIComponent(new URL(connectionString).pathname.replace(/^\//, ""));
  if (!name) {
    throw new Error("PostgreSQL connection string must include a database name.");
  }
  return name;
}

export function getTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && !process.env.DATABASE_URL) {
    loadEnvFiles();
  }
  if (process.env.TEST_DATABASE_URL) {
    return process.env.TEST_DATABASE_URL;
  }
  if (process.env.DATABASE_URL) {
    const appDatabaseName = databaseNameFromUrl(process.env.DATABASE_URL);
    const testDatabaseName = appDatabaseName.endsWith("_test")
      ? appDatabaseName
      : `${appDatabaseName}_test`;
    return withDatabaseName(process.env.DATABASE_URL, testDatabaseName);
  }
  throw new Error("Set TEST_DATABASE_URL or DATABASE_URL before running tests.");
}

const SEED_ENV_NAMES = [
  "SEED_USER_EMAIL",
  "SEED_USER_PASSWORD",
  "SEED_ADMIN_EMAIL",
  "SEED_ADMIN_PASSWORD",
] as const;

/** Environment needed for seeding accounts from scratch (global setup and schema tests). */
export function getSeedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of SEED_ENV_NAMES) {
    const value = process.env[name];
    if (!value) {
      throw new Error(`${name} must be set (for example in .env.local) before running tests.`);
    }
    env[name] = value;
  }
  return env;
}

export function getAdminDatabaseUrl(testDatabaseUrl: string): string {
  return withDatabaseName(testDatabaseUrl, "postgres");
}

export function getTestDatabaseName(testDatabaseUrl: string): string {
  return databaseNameFromUrl(testDatabaseUrl);
}

export function assertSafeTestDatabaseName(name: string): void {
  if (!/test/i.test(name)) {
    throw new Error(
      `Refusing to run tests against database "${name}": its name must contain "test".`,
    );
  }
}
