import { defineConfig } from "vitest/config";

/** Every metric must stay fully covered; CI runs `npm run test:coverage`, so a drop fails the build. */
const FULL_COVERAGE_PERCENT = 100;

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    // Integration tests reach a real Orca and run only inside the container harness.
    exclude: ["src/**/*.integration.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/*.test.ts",
        // Helpers used only by tests, including the integration harness client.
        "src/test-support/**",
        // Process entry point: reads the environment and wires everything together.
        "src/index.ts",
        // Generated from Orca by scripts/vendor-orca-client; checked by npm run vendor:check.
        "src/backend/native/vendored/**",
      ],
      reporter: ["text-summary"],
      thresholds: {
        lines: FULL_COVERAGE_PERCENT,
        statements: FULL_COVERAGE_PERCENT,
        functions: FULL_COVERAGE_PERCENT,
        branches: FULL_COVERAGE_PERCENT,
      },
    },
  },
});
