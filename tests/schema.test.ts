import { Client } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { closePool, getPool } from "@/lib/db";
import { listMigrations, runMigrations } from "@/lib/migrations";
import { assertSchemaReady } from "@/lib/schema";
import { REQUIRED_SCHEMA_VERSION } from "@/lib/schema-version";
import { runSeed } from "@/lib/seed";
import {
  getAdminDatabaseUrl,
  getTestDatabaseName,
  getTestDatabaseUrl,
} from "./db-utils";

function quoteIdentifier(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

afterAll(async () => {
  await closePool();
});

describe("migrations", () => {
  it("lists numbered SQL migrations and keeps REQUIRED_SCHEMA_VERSION in sync", async () => {
    const migrations = await listMigrations();
    expect(migrations.length).toBeGreaterThan(0);
    expect(migrations.map((migration) => migration.version)).toEqual(
      migrations.map((migration) => migration.version).toSorted(),
    );
    expect(migrations.at(-1)?.version).toBe(REQUIRED_SCHEMA_VERSION);
  });

  it("reports the applied test schema as ready and reruns as a no-op", async () => {
    await assertSchemaReady();
    const applied = await runMigrations({ connectionString: getTestDatabaseUrl() });
    expect(applied).toEqual([]);
  });
});

describe("seed", () => {
  it("is idempotent when accounts already exist", async () => {
    const result = await runSeed({ connectionString: getTestDatabaseUrl() });
    expect(result.seeded).toBe(false);
    expect(result.assignedLegacyTodos).toBe(0);

    const users = await getPool().query<{ role: string }>("SELECT role FROM users ORDER BY id");
    expect(users.rows).toEqual([{ role: "user" }, { role: "admin" }]);
  });

  it("upgrades a legacy pre-auth todos table and assigns rows to the admin", async () => {
    const scratchName = `${getTestDatabaseName(getTestDatabaseUrl())}_legacy`;
    const admin = new Client({
      connectionString: getAdminDatabaseUrl(getTestDatabaseUrl()),
    });
    await admin.connect();
    let scratch: Client | null = null;

    try {
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(scratchName)} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${quoteIdentifier(scratchName)}`);
      const scratchUrl = new URL(getTestDatabaseUrl());
      scratchUrl.pathname = `/${scratchName}`;
      scratch = new Client({ connectionString: scratchUrl.toString() });
      await scratch.connect();
      await scratch.query(`
        CREATE TABLE todos (
          id SERIAL PRIMARY KEY,
          title TEXT NOT NULL,
          completed BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        INSERT INTO todos (title) VALUES ('Legacy one'), ('Legacy two');
      `);

      const applied = await runMigrations({ connectionString: scratchUrl.toString() });
      expect(applied.map((migration) => migration.version)).toEqual([
        "0001",
        "0002",
        "0003",
        "0004",
      ]);

      const beforeSeed = await scratch.query<{ nullable: string; unowned: number }>(
        `SELECT
           (SELECT is_nullable FROM information_schema.columns
            WHERE table_schema = current_schema() AND table_name = 'todos' AND column_name = 'user_id') AS nullable,
           (SELECT COUNT(*)::int FROM todos WHERE user_id IS NULL) AS unowned`,
      );
      expect(beforeSeed.rows[0]).toEqual({ nullable: "YES", unowned: 2 });

      const firstSeed = await runSeed({ connectionString: scratchUrl.toString() });
      expect(firstSeed.seeded).toBe(true);
      expect(firstSeed.assignedLegacyTodos).toBe(2);

      const afterSeed = await scratch.query<{
        role: string;
        id: number;
      }>("SELECT id, role FROM users ORDER BY id");
      expect(afterSeed.rows.map((row) => row.role)).toEqual(["user", "admin"]);
      const adminId = afterSeed.rows.find((row) => row.role === "admin")?.id;
      expect(adminId).toBeDefined();

      const todos = await scratch.query<{
        user_id: number;
        nullable: string;
      }>(
        `SELECT t.user_id,
                (SELECT is_nullable FROM information_schema.columns
                 WHERE table_schema = current_schema() AND table_name = 'todos' AND column_name = 'user_id') AS nullable
         FROM todos t ORDER BY t.id`,
      );
      expect(todos.rows).toEqual([
        { user_id: adminId, nullable: "NO" },
        { user_id: adminId, nullable: "NO" },
      ]);

      expect(await runMigrations({ connectionString: scratchUrl.toString() })).toEqual([]);
      const secondSeed = await runSeed({ connectionString: scratchUrl.toString() });
      expect(secondSeed).toMatchObject({ seeded: false, assignedLegacyTodos: 0 });
    } finally {
      if (scratch) {
        await scratch.end();
      }
      await admin.query(`DROP DATABASE IF EXISTS ${quoteIdentifier(scratchName)} WITH (FORCE)`);
      await admin.end();
    }
  });
});
