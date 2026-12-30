import "server-only";
import { getPool } from "@/lib/db";
import { REQUIRED_SCHEMA_VERSION } from "@/lib/schema-version";

const MIGRATION_HINT = "Run `npm run db:migrate` (and `npm run db:seed` on first deploy).";

function isUndefinedTableError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "42P01"
  );
}

async function queryRequiredSchemaVersion(): Promise<number> {
  try {
    const result = await getPool().query(
      "SELECT 1 FROM schema_migrations WHERE version = $1",
      [REQUIRED_SCHEMA_VERSION],
    );
    return result.rowCount ?? 0;
  } catch (error) {
    if (isUndefinedTableError(error)) {
      throw new Error(`Database schema has not been migrated. ${MIGRATION_HINT}`, { cause: error });
    }
    throw error;
  }
}

async function checkSchemaReady(): Promise<void> {
  const appliedCount = await queryRequiredSchemaVersion();
  if (appliedCount === 0) {
    throw new Error(
      `Database schema is older than required version ${REQUIRED_SCHEMA_VERSION}. ${MIGRATION_HINT}`,
    );
  }
}

let schemaReadyPromise: Promise<void> | null = null;

/** Verifies migrations were applied once per process; retries after failures. */
export async function assertSchemaReady(): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = checkSchemaReady().catch((error: unknown) => {
      schemaReadyPromise = null;
      throw error;
    });
  }
  await schemaReadyPromise;
}
