/**
 * Runs one operator command (`pair add|list|remove`, `doctor`) the way the server's entry point
 * will: real arguments, real standard streams, configuration from the environment. Runs only
 * inside the harness runner container; the operator integration test starts it as a child
 * process and pipes the pairing code to its standard input.
 */
import { runOperatorCommand } from "../../src/cli/operator-commands.js";
import { createOperatorDependencies } from "../../src/cli/operator-wiring.js";
import { loadEnv } from "../../src/config/env.js";
import { assertInsideRunner } from "../../src/test-support/orca-cli.js";

assertInsideRunner();
const dependencies = createOperatorDependencies(loadEnv());
process.exitCode = await runOperatorCommand(process.argv.slice(2), dependencies);
