import { SERVER_VERSION } from "./version.js";

const VERSION_FLAGS = new Set(["--version", "-v"]);
const EXIT_NOT_READY = 1;

// Process entry point. Prints the version on `--version`; nothing else is implemented yet.
if (process.argv.slice(2).some((argument) => VERSION_FLAGS.has(argument))) {
  process.stdout.write(`${SERVER_VERSION}\n`);
} else {
  process.stderr.write("better-orca-mcp: no MCP transport is implemented yet.\n");
  process.exitCode = EXIT_NOT_READY;
}
