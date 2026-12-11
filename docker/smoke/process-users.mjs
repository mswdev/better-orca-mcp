// Runs inside the running server container (piped to `node --input-type=module -` through
// `docker exec`): prints every process's name and real, effective, saved and file-system UIDs as
// JSON, with each command line, read from /proc.
import { readdirSync, readFileSync } from "node:fs";

const PROCESS_ID_PATTERN = /^\d+$/;
const NAME_PATTERN = /^Name:\s+(.*)$/m;
const UID_PATTERN = /^Uid:\s+(.*)$/m;

/**
 * Reads one process's name and UIDs, or nothing when it has already exited.
 *
 * @param {string} processId - A /proc entry.
 * @returns {{ name: string, uids: string[], command: string } | undefined} The process, if it
 *   still exists.
 */
function readProcess(processId) {
  try {
    const status = readFileSync(`/proc/${processId}/status`, "utf8");
    const commandLine = readFileSync(`/proc/${processId}/cmdline`, "utf8");
    return {
      name: NAME_PATTERN.exec(status)?.[1] ?? "",
      uids: (UID_PATTERN.exec(status)?.[1] ?? "").split(/\s+/),
      command: commandLine.split("\0").join(" ").trim(),
    };
  } catch {
    return undefined;
  }
}

const processes = readdirSync("/proc")
  .filter((entry) => PROCESS_ID_PATTERN.test(entry))
  .map(readProcess)
  .filter((entry) => entry !== undefined);
process.stdout.write(`${JSON.stringify(processes)}\n`);
