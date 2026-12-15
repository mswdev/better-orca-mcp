/**
 * TEST SUPPORT ONLY: Node scripts for the process runner's tests, run as real processes with
 * `node -e`, and checks on whether the processes they start are still alive. No Orca involved.
 */
import { waitFor } from "../_shared/wait-for.js";

/** How the script's child and grandchild behave. */
export interface HoldingScriptOptions {
  /** The child ignores SIGTERM. */
  readonly childIgnoresTerm?: boolean;
  /** The grandchild ignores SIGTERM. */
  readonly grandchildIgnoresTerm?: boolean;
  /** The child prints `done` and exits 0 once the grandchild runs; otherwise it never exits. */
  readonly childExits?: boolean;
  /** Where the child also writes the pids, for a test that cannot read its output. */
  readonly pidsFile?: string;
}

/** The pids a holding script prints as its first line. */
export interface ScriptPids {
  readonly child: number;
  readonly grandchild: number;
}

/** Ignores SIGTERM, when asked to. */
function termHandler(ignores: boolean | undefined): string {
  return ignores === true ? "process.on('SIGTERM', () => {});" : "";
}

/**
 * A script whose process starts a grandchild that inherits its stdout and stderr and never exits,
 * so the run's pipes stay open as long as the grandchild lives. The child prints the two pids as
 * one JSON line once the grandchild has started.
 *
 * @param options - Which of them ignore SIGTERM, whether the child exits, and a pids file.
 * @returns The script, for `node -e`.
 */
export function holdingScript(options: HoldingScriptOptions = {}): string {
  const grandchild = `${termHandler(options.grandchildIgnoresTerm)} setInterval(() => {}, 1000);`;
  const pidsWrite =
    options.pidsFile === undefined
      ? ""
      : `require('node:fs').writeFileSync(${JSON.stringify(options.pidsFile)}, pids);`;
  const end = options.childExits === true ? "process.stdout.write('done'); process.exit(0);" : "";
  return [
    termHandler(options.childIgnoresTerm),
    "const { spawn } = require('node:child_process');",
    `const g = spawn(process.execPath, ['-e', ${JSON.stringify(grandchild)}], { stdio: ['ignore', 'inherit', 'inherit'] });`,
    "g.on('spawn', () => {",
    "  const pids = JSON.stringify({ child: process.pid, grandchild: g.pid });",
    `  ${pidsWrite}`,
    "  process.stdout.write(pids + '\\n');",
    `  ${end}`,
    "});",
    "setInterval(() => {}, 1000);",
  ].join("\n");
}

/**
 * The pids from a holding script's output.
 *
 * @param stdout - The run's stdout.
 * @returns The child's and the grandchild's pids.
 */
export function pidsFrom(stdout: string): ScriptPids {
  return JSON.parse(stdout.split("\n")[0] ?? "") as ScriptPids;
}

/**
 * Whether a process exists. A process this user may not signal exists too.
 *
 * @param pid - The process.
 * @returns True while it exists.
 */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** How long a stopped process may take to be gone, reaped included. */
const GONE_TIMEOUT_MS = 5_000;
const GONE_INTERVAL_MS = 50;

/**
 * Waits until none of the processes exists.
 *
 * @param pids - The processes.
 * @throws HarnessWaitError when one is still alive after a few seconds.
 */
export async function waitUntilGone(pids: readonly number[]): Promise<void> {
  await waitFor(async () => (pids.some(isAlive) ? undefined : true), {
    waitingFor: "the run's processes to be gone",
    timeoutMs: GONE_TIMEOUT_MS,
    intervalMs: GONE_INTERVAL_MS,
  });
}

/**
 * Kills a process left behind on purpose by a test, so it does not outlive the test run.
 *
 * @param pid - The process.
 */
export function killLeftover(pid: number): void {
  // Zero or a negative id would signal a whole process group, this test run's included.
  if (pid > 0 && isAlive(pid)) {
    process.kill(pid, "SIGKILL");
  }
}
