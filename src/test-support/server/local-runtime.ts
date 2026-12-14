/**
 * A private Orca runtime inside the runner container, for tests of the `local` target: the
 * runner's own `orca-ide serve`, with its own data and home directories, bound to loopback and
 * printing no pairing link. This server's `local` target reaches it over its owner socket when
 * `ORCA_USER_DATA_PATH` names its data directory. Only the runner may start one.
 */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { waitFor } from "../_shared/wait-for.js";
import { assertInsideRunner } from "../orca-cli.js";

const runFile = promisify(execFile);

/** How long the runtime may take to answer `status` as ready; the harness server allows 120 s. */
const READY_TIMEOUT_MS = 90_000;
/** How often to ask. */
const READY_INTERVAL_MS = 1_000;
/** How long one owner command may take. */
const COMMAND_TIMEOUT_MS = 15_000;
/** How long the runtime may take to exit once asked to. */
const EXIT_TIMEOUT_MS = 15_000;
/** Where the runtime listens for paired clients: loopback, so nothing outside the runner can. */
const LOOPBACK = "127.0.0.1";
/** What `status --json` holds once the runtime answers. */
const READY_STATE = '"state":"ready"';

/** A running private runtime. */
export interface LocalRuntime {
  /** Its Orca data directory: `ORCA_USER_DATA_PATH` for anything that reaches it. */
  readonly userDataPath: string;
  /**
   * Runs one owner command against it with `--json`, as its owner socket allows, and parses the
   * answer. Never prints it.
   */
  ownerJson(args: readonly string[]): Promise<unknown>;
  /** Stops it and removes its directories. */
  stop(): Promise<void>;
}

/**
 * Starts a private runtime and waits until it answers.
 *
 * @returns The running runtime.
 * @throws Error outside the runner, when it exits early, or when it is not ready in time.
 */
export async function startLocalRuntime(): Promise<LocalRuntime> {
  assertInsideRunner();
  const root = mkdtempSync(join(tmpdir(), "local-runtime-"));
  const variables = runtimeVariables(root);
  const serve = spawn(cliPath(), ["serve", "--bind", LOOPBACK, "--no-pairing"], {
    env: variables,
    stdio: "ignore",
  });
  const ownerJson = async (args: readonly string[]) => {
    const run = await runFile(cliPath(), [...args, "--json"], {
      env: variables,
      timeout: COMMAND_TIMEOUT_MS,
    });
    return JSON.parse(run.stdout) as unknown;
  };
  const stop = () => stopRuntime(serve, root);
  await waitUntilReady(serve, ownerJson).catch(async (error: unknown) => {
    await stop();
    throw error;
  });
  return { userDataPath: variables.ORCA_USER_DATA_PATH, ownerJson, stop };
}

/** The runtime's whole environment: `PATH`, and a home and data directory of its own. */
function runtimeVariables(root: string): {
  PATH: string;
  HOME: string;
  ORCA_USER_DATA_PATH: string;
} {
  const home = join(root, "home");
  mkdirSync(home);
  return { PATH: process.env.PATH ?? "", HOME: home, ORCA_USER_DATA_PATH: join(root, "orca") };
}

/** The runner's Orca CLI. */
function cliPath(): string {
  const path = process.env.ORCA_CLI_PATH;
  if (path === undefined || path === "") {
    throw new Error("ORCA_CLI_PATH is not set in the runner");
  }
  return path;
}

/** Asks `status` until the runtime is ready; `status` exits 0 even while it is down. */
async function waitUntilReady(
  serve: ChildProcess,
  ownerJson: LocalRuntime["ownerJson"],
): Promise<void> {
  await waitFor(
    async () => {
      if (serve.exitCode !== null) {
        throw new Error("orca-ide serve exited before it became ready");
      }
      const status = await ownerJson(["status"]).catch(() => undefined);
      return JSON.stringify(status ?? {}).includes(READY_STATE) ? true : undefined;
    },
    {
      waitingFor: "the local runtime to be ready",
      timeoutMs: READY_TIMEOUT_MS,
      intervalMs: READY_INTERVAL_MS,
    },
  );
}

/** Stops the runtime, waits for it to exit, and removes its directories. */
async function stopRuntime(serve: ChildProcess, root: string): Promise<void> {
  if (serve.exitCode === null) {
    const exited = once(serve, "exit");
    serve.kill("SIGTERM");
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, EXIT_TIMEOUT_MS))]);
  }
  if (serve.exitCode === null && serve.signalCode === null) {
    serve.kill("SIGKILL");
  }
  rmSync(root, { recursive: true, force: true });
}
