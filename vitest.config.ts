import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/src/**/*.test.ts", "packages/*/test/**/*.test.ts", "calibration/**/*.test.ts", "apps/web/lib/**/*.test.ts"],
    environment: "node",
  },
});
