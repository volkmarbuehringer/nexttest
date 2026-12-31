import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { getE2EDatabaseUrl } from "./db";

function runDatabaseScript(script: string, databaseUrl: string): void {
  try {
    execFileSync(process.execPath, ["--conditions=react-server", script], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    });
  } catch (error) {
    throw new Error(`Database script ${script} failed.`, { cause: error });
  }
}

export default async function globalSetup(): Promise<void> {
  const databaseUrl = getE2EDatabaseUrl();
  runDatabaseScript("scripts/db-migrate.ts", databaseUrl);
  runDatabaseScript("scripts/db-seed.ts", databaseUrl);

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    // Keep the seeded accounts; reset per-run application data so every smoke
    // run starts from the same state.
    await client.query("TRUNCATE TABLE todos, sessions, clients, lists, uploads RESTART IDENTITY");
  } finally {
    await client.end();
  }
}
