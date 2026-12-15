/**
 * TEST SUPPORT ONLY: a stand-in for the server process, run with `node --import tsx`. It installs
 * the server's real shutdown handlers over a transport with nothing to close, starts one CLI run
 * through the real process runner whose child and grandchild ignore SIGTERM and never exit, and
 * waits. The child writes both pids to the file named by the first argument. A test then signals
 * this process as a terminal or `docker stop` would, and checks that the run's processes are gone.
 */
import { runProcess } from "../../backend/cli/process-runner.js";
import { createLogger } from "../../logging.js";
import { installShutdownHandlers } from "../../transport/lifecycle.js";
import { holdingScript } from "./process-scripts.js";

const BYTES_PER_MEBIBYTE = 1024 * 1024;
/** Longer than any test waits: the run is still going when the server is stopped. */
const RUN_TIMEOUT_MS = 60_000;

const pidsFile = process.argv[2];
if (pidsFile === undefined) {
  throw new Error("usage: shutdown-harness <pids-file>");
}
installShutdownHandlers({ close: async () => undefined }, createLogger("silent"));
void runProcess({
  executable: process.execPath,
  args: ["-e", holdingScript({ pidsFile, childIgnoresTerm: true, grandchildIgnoresTerm: true })],
  environment: { PATH: process.env.PATH ?? "" },
  workingDirectory: process.cwd(),
  timeoutMs: RUN_TIMEOUT_MS,
  maxStdoutBytes: BYTES_PER_MEBIBYTE,
});
