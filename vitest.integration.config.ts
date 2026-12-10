import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

/** Set by the runner image in integration/Dockerfile; both must be present. */
const RUNNER_SENTINEL_ENV = "BETTER_ORCA_MCP_INTEGRATION_RUNNER";
const RUNNER_SENTINEL_FILE = "/etc/better-orca-mcp-integration-runner";
/** Orca calls in the harness can take a few seconds each (pairing, terminal start). */
const INTEGRATION_TEST_TIMEOUT_MS = 120_000;

/**
 * Integration tests drive a real Orca. They may only run inside the harness's runner
 * container, which talks to a throwaway Orca server; anywhere else this config refuses to load.
 */
function assertInsideRunnerContainer(): void {
  if (process.env[RUNNER_SENTINEL_ENV] === "1" && existsSync(RUNNER_SENTINEL_FILE)) {
    return;
  }
  throw new Error(
    "Integration tests run only inside the harness runner container. Use `npm run integration`.",
  );
}

assertInsideRunnerContainer();

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.integration.test.ts"],
    testTimeout: INTEGRATION_TEST_TIMEOUT_MS,
    hookTimeout: INTEGRATION_TEST_TIMEOUT_MS,
    // Tests share one paired Orca server; run them one at a time.
    fileParallelism: false,
  },
});
