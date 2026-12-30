/**
 * Connection string for the migration and seed CLIs. MIGRATION_DATABASE_URL
 * lets a privileged deploy role run DDL while the app role keeps DML-only
 * DATABASE_URL credentials.
 */
export function resolveCliDatabaseUrl(): string {
  const connectionString = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env.local and point it at your PostgreSQL database.",
    );
  }
  return connectionString;
}
