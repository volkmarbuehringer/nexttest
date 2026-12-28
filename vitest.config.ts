import path from "node:path";
import { defineConfig } from "vitest/config";
import { getSeedEnv, getTestDatabaseUrl, loadEnvFiles } from "./tests/db-utils";

loadEnvFiles();

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(process.cwd()),
      "server-only": path.resolve(process.cwd(), "tests/stubs/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    globalSetup: ["./tests/global-setup.ts"],
    env: {
      DATABASE_URL: getTestDatabaseUrl(),
      ...getSeedEnv(),
    },
  },
});
