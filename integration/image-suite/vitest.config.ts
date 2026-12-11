/**
 * Vitest configuration for the image suite's runner side: tests that drive the product image's
 * containers over the harness network with a real MCP client. `run.sh image` runs it inside the
 * runner container; anywhere else it refuses to load.
 */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { assertInsideRunner } from "../../src/test-support/orca-cli.js";

/** Orca calls in the harness can take a few seconds each (terminal start, first turn). */
const IMAGE_TEST_TIMEOUT_MS = 120_000;

assertInsideRunner();

export default defineConfig({
  test: {
    root: fileURLToPath(new URL("../..", import.meta.url)),
    globals: true,
    environment: "node",
    include: ["integration/image-suite/**/*.image.test.ts"],
    globalSetup: ["integration/image-suite/global-setup.ts"],
    testTimeout: IMAGE_TEST_TIMEOUT_MS,
    hookTimeout: IMAGE_TEST_TIMEOUT_MS,
    // The tests share one Orca server and its stub agents; run them one at a time.
    fileParallelism: false,
  },
});
