import { existsSync } from "node:fs";
import path from "node:path";
import { runMigrations } from "../lib/migrations.ts";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  process.loadEnvFile(envLocalPath);
}

try {
  const applied = await runMigrations();
  if (applied.length === 0) {
    console.log("Database schema is already up to date.");
  } else {
    for (const migration of applied) {
      console.log(`Applied migration ${migration.version}_${migration.name}`);
    }
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
