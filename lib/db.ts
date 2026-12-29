import "server-only";
import { Pool, type PoolClient } from "pg";

const globalForPool = globalThis as typeof globalThis & { todoPool?: Pool };

export function getPool(): Pool {
  if (!globalForPool.todoPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error(
        "DATABASE_URL is not set. Copy .env.example to .env.local and point it at your PostgreSQL database.",
      );
    }

    const pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    pool.on("error", (error) => {
      console.error("Unexpected PostgreSQL pool error:", error);
    });
    globalForPool.todoPool = pool;
  }

  return globalForPool.todoPool;
}

/** Runs `fn` inside a transaction on one pooled client, rolling back on error. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      console.error("Transaction rollback failed:", rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  const pool = globalForPool.todoPool;
  globalForPool.todoPool = undefined;
  if (pool) {
    await pool.end();
  }
}
