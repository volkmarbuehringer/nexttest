import { existsSync } from "node:fs";
import path from "node:path";
import { runSeed } from "../lib/seed.ts";

const envLocalPath = path.resolve(process.cwd(), ".env.local");
if (existsSync(envLocalPath)) {
  process.loadEnvFile(envLocalPath);
}

try {
  const result = await runSeed();
  if (result.seeded) {
    console.log("Seeded the initial user and admin accounts.");
  } else {
    console.log("Seed accounts already exist; nothing to insert.");
  }
  if (result.assignedLegacyTodos > 0) {
    console.log(`Assigned ${result.assignedLegacyTodos} legacy todos to the admin account.`);
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
