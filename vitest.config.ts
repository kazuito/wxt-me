import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts", "packages/*/src/**/*.test.ts", "apps/companion/tests/**/*.test.ts"],
  },
});
