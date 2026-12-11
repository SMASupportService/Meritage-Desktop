import { defineConfig } from "vitest/config";

// Unit tests for pure logic only: no Electron, no database, no network. Run with `npm test`
// (scripts/test.mjs), which works around a Windows drive-letter problem.
export default defineConfig({
  test: {
    include: ["src/**/__tests__/*.spec.ts", "bluebook/**/__tests__/*.spec.ts"],
    environment: "node",
  },
});
