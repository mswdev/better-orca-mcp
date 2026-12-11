import { loadEnv } from "./config/env.js";
import { SERVER_VERSION } from "./version.js";

const VERSION_FLAGS = new Set(["--version", "-v"]);
const EXIT_NOT_READY = 1;

/**
 * Process entry point. Prints the version on `--version`; otherwise validates the configuration
 * and stops, because no transport is implemented yet. A later milestone replaces this file.
 */
function main(): void {
  if (process.argv.slice(2).some((argument) => VERSION_FLAGS.has(argument))) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }
  loadEnv();
  process.stderr.write(
    "better-orca-mcp: configuration is valid, but no MCP transport is implemented yet.\n",
  );
  process.exitCode = EXIT_NOT_READY;
}

try {
  main();
} catch (error) {
  process.stderr.write(`Fatal: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = EXIT_NOT_READY;
}
