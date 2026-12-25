import { defineConfig } from "vitest/config";
import path from "node:path";
// Data-dependent tests. They create and remove their own synthetic tenants in the `portal` schema.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname), "server-only": path.resolve(import.meta.dirname, "tests/server-only-stub.ts") } },
  test: { include: ["tests/db/**/*.test.ts"], environment: "node", globalSetup: ["tests/db/global-setup.ts"], setupFiles: ["tests/db/setup.ts"], testTimeout: 60000, hookTimeout: 120000, fileParallelism: false },
});
