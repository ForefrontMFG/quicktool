import path from "node:path";
import { defineConfig } from "vitest/config";

// Unit + route-handler tests. Route tests mock the
// database at @/lib/db, so the suite needs no Postgres and runs the same in CI.
export default defineConfig({
  resolve: { alias: [
      // Tests use made-up settings, never the shop's own.
      { find: /^.*\/quicktool\.config\.json$/, replacement: path.resolve(import.meta.dirname, "src/test/quicktool.config.json") },
      { find: "@", replacement: path.resolve(import.meta.dirname, "src") },
    ] },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
    // lib/db.ts fails loud without it; tests never connect (db is mocked).
    env: { DATABASE_URL: "postgresql://test:test@localhost:5432/not_used_by_tests" },
    coverage: {
      provider: "v8",
      include: ["src/lib/**", "src/app/api/**"],
      exclude: ["src/generated/**", "**/*.test.*"],
      reportsDirectory: "./coverage",
    },
  },
});
