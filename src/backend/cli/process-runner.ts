import {
  type ChildProcessByStdio,
  type SpawnOptionsWithStdioTuple,
  spawn,
} from "node:child_process";
import type { Readable } from "node:stream";
import {
  MIN_PROCESS_SLOTS,
  type ProcessKind,
  ProcessSlots,
  QueueWaitAbortedError,
} from "../_shared/concurrency-limiter.js";
import {
  DirectChild,
  ProcessGroup,
  type ProcessTree,
  RUNNING_PROCESSES,
  type RunningProcesses,
  type SignalSender,
} from "./process-groups.js";

/** How long a process has to exit after SIGTERM before it is killed with SIGKILL. */
export const KILL_GRACE_PERIOD_MS = 2000;
/**
 * How long a run waits for its output pipes to close once its process has exited. Whatever the
 * process wrote before it exited is read within it; pipes still open after it are held by a
 * process it started, which the run then stops instead of waiting for.
 */
export const PIPE_DRAIN_MS = 500;
/** The most stderr kept from one run; the rest is ignored. Only error codes are read from it. */
export const MAX_STDERR_BYTES = 64 * 1024;

/**
 * How a run ended. Two outcomes start no process at all: `not_started` (no process slot came, or
 * it came with less than the floor left, before the run's time ran out) and `withdrawn` (aborted
 * before its process started). `cancelled` is a process stopped because the run was aborted.
 */
export type ProcessOutcome =
  | "exited"
  | "timed_out"
  | "cancelled"
  | "output_overflow"
  | "spawn_failed"
  | "not_started"
  | "withdrawn";

/** One process to run. */
export interface ProcessRunRequest {
  /** Path or `PATH` name of the program. */
  readonly executable: string;
  /** Arguments, passed as an array: never through a shell. */
  readonly args: readonly string[];
  /** The whole environment of the process. */
  readonly environment: Readonly<Record<string, string>>;
  /** The directory the process starts in. */
  readonly workingDirectory: string;
  /**
   * The run's whole time: waiting for one of the server's process slots, then the process, which
   * is stopped (SIGTERM, then SIGKILL) once it is spent. With {@link processTimeoutMs} set, it
   * bounds the wait alone.
   */
  readonly timeoutMs: number;
  /**
   * The process's own time, from its start, however long the run waited for its slot: for a call
   * that Orca itself ends by a timeout of its own (a long wait), whose time in line must not cut
   * that wait short. No floor applies then.
   */
  readonly processTimeoutMs?: number;
  /**
   * The least time left at which the process still starts, once the slot has come: below it the
   * run ends as `not_started`, rather than start a process only to stop it at once. When unset,
   * {@link startFloorFor} of {@link timeoutMs}.
   */
  readonly startFloorMs?: number;
  /** What the process is for, which decides the slots it may take; `call` when unset. */
  readonly kind?: ProcessKind;
  /**
   * The target the process runs for, as its key in the target's own limiter: the server's slots
   * go first to the target holding the fewest. Unset for a process for no target, such as the
   * listing.
   */
  readonly slotKey?: string;
  /** Stop the process when aborted. */
  readonly signal?: AbortSignal;
  /** Stop the process when stdout grows past this many bytes. */
  readonly maxStdoutBytes: number;
  /** When set, stdout past a size is read only once the server has a slot for it. */
  readonly largeOutput?: LargeOutputAdmission;
}

/**
 * How a run's output past a size waits for one of the server's slots for large answers. Reading
 * pauses while it waits, so the process blocks on a full pipe and holds no more of this server's
 * memory; its deadline and abort signal still stop it. Node reads a child's pipes again once the
 * child exits, so what a run reads without a slot is at most the free size, one chunk, and what
 * the pipe held when the process exited.
 */
export interface LargeOutputAdmission {
  /** Output up to this many bytes needs no slot. */
  readonly freeBytes: number;
  /** Resolves once the run may read on. Never rejects. */
  readonly admit: () => Promise<void>;
}

/** What a run produced. Output is raw: redact before it leaves the backend. */
export interface ProcessRunResult {
  readonly outcome: ProcessOutcome;
  /** The exit code, or `null` when the process was killed or never started. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs one process; the backend's seam for tests. */
export type ProcessRunner = (request: ProcessRunRequest) => Promise<ProcessRunResult>;

type CliChild = ChildProcessByStdio<null, Readable, Readable>;

/**
 * Starts a child process with its stdin ignored and its stdout and stderr piped:
 * `node:child_process`'s `spawn` outside tests.
 */
export type ChildSpawner = (
  executable: string,
  args: readonly string[],
  options: SpawnOptionsWithStdioTuple<"ignore", "pipe", "pipe">,
) => CliChild;

/** Where processes run; the platform decides how a run's processes are stopped. */
export interface ProcessHost {
  /** `process.platform` outside tests. */
  readonly platform: NodeJS.Platform;
  /** The slots every run takes before its process starts: {@link SERVER_PROCESS_SLOTS} outside tests. */
  readonly slots: ProcessSlots;
  /** Lists every run's processes until they need no stopping; stops them at exit. */
  readonly running: RunningProcesses;
  /** Signals a process group; `process.kill` by default. */
  readonly send?: SignalSender;
  /** Starts a process; {@link ChildSpawner} says what it is outside tests. */
  readonly spawnChild?: ChildSpawner;
}

/**
 * The slots for every process this server's process starts, one set for the whole process as
 * {@link RUNNING_PROCESSES} is: every run of {@link runProcess} takes one before its process starts,
 * whoever asked for it (a target's call, a long wait, the listing, or the CLI's version), so no
 * path starts an Orca CLI process outside them. The server sizes them from `ORCA_MCP_CLI_PROCESSES`
 * when it builds its invoker (`createCliInvoker`); until then they are the fewest the setting
 * allows ({@link MIN_PROCESS_SLOTS}, 3). Sized again (a test, or a second server in one process),
 * the last size wins: a larger one grants waiting runs at once, a smaller one grants nothing new
 * until enough slots come back, and no running process is stopped. Every server in one process
 * shares them, as it shares the process's memory. An operator's `pair` command is a process of its
 * own, with slots of its own.
 */
export const SERVER_PROCESS_SLOTS = new ProcessSlots(MIN_PROCESS_SLOTS);

/**
 * The least time left at which a process is started: what the Orca CLI needs to start and answer a
 * small call, with room to spare. Provisional: to be set from a small call's measured latency.
 */
export const START_FLOOR_MS = 1_000;

/**
 * The floor for a run of a given whole time: {@link START_FLOOR_MS}, or half the time when that is
 * shorter, so a call whose whole time is under the floor still starts when it did not wait.
 *
 * @param wholeTimeoutMs - The run's (or the call's) whole time.
 * @returns The least time left at which its process still starts.
 */
export function startFloorFor(wholeTimeoutMs: number): number {
  return Math.min(START_FLOOR_MS, Math.floor(wholeTimeoutMs / 2));
}

/** The real host. */
const THIS_PROCESS: ProcessHost = {
  platform: process.platform,
  running: RUNNING_PROCESSES,
  slots: SERVER_PROCESS_SLOTS,
};

/**
 * Runs a process with stdin closed, collecting its output, and stops it on timeout, abort or
 * excess output. Never throws: a process that cannot start ends as `spawn_failed`, and Node's own
 * spawn error (which carries the whole argument list) is discarded.
 *
 * Stopping reaches everything the run started. On POSIX the child starts `detached`, as the leader
 * of a process group of its own, and a stop signals the whole group: SIGTERM, then SIGKILL after
 * {@link KILL_GRACE_PERIOD_MS} (sent even when the run has settled by then). A stopped run settles
 * when its pipes close, or once its process has exited and {@link PIPE_DRAIN_MS} has passed, and at
 * the latest {@link KILL_GRACE_PERIOD_MS} plus {@link PIPE_DRAIN_MS} after the stop, whatever
 * still holds its pipes. A process that exits by itself settles the same way; when something it
 * started still holds the pipes after the drain, that group is stopped too. Every group not yet
 * stopped gets SIGKILL when the server's process exits (`RunningProcesses`).
 *
 * On Windows Node cannot signal a group, so the child is not detached and a stop reaches the
 * child alone (Node terminates it at once for either signal); the same bounds release the call,
 * but a process the child started may outlive it.
 *
 * @param request - The program, its arguments, environment, directory and limits.
 * @param host - The platform and the registry of running processes; this process's by default.
 * @returns How it ended, its exit code and its output.
 */
export async function runProcess(
  request: ProcessRunRequest,
  host: ProcessHost = THIS_PROCESS,
): Promise<ProcessRunResult> {
  const waitStartedAt = performance.now();
  const release = await holdProcessSlot(request, host);
  if (typeof release === "string") {
    return withoutProcess(release);
  }
  const timeoutMs = processTimeFor(request, performance.now() - waitStartedAt);
  if (timeoutMs === undefined) {
    release();
    return withoutProcess("not_started");
  }
  return startProcess({ ...request, timeoutMs }, host, release);
}

/**
 * Takes one of the server's process slots for the run.
 *
 * @returns The slot's release, or why the run starts no process: `withdrawn` when its caller
 *   cancelled it before the spawn (once its slot was granted too, which gives the slot back), or
 *   `not_started` when no slot came within its time.
 */
async function holdProcessSlot(
  request: ProcessRunRequest,
  host: ProcessHost,
): Promise<(() => void) | "withdrawn" | "not_started"> {
  if (request.signal?.aborted) {
    return "withdrawn";
  }
  const claim = {
    kind: request.kind ?? "call",
    ...(request.slotKey === undefined ? {} : { key: request.slotKey }),
  };
  let release: () => void;
  try {
    release = await host.slots.hold(claim, request.signal, request.timeoutMs);
  } catch (error) {
    return error instanceof QueueWaitAbortedError ? "withdrawn" : "not_started";
  }
  if (request.signal?.aborted) {
    release();
    return "withdrawn";
  }
  return release;
}

/**
 * The process's time once its slot has come: its own time when the request sets one, else what
 * is left of the run's, or `undefined` when that is under the floor and the process must not start.
 */
function processTimeFor(request: ProcessRunRequest, waitedMs: number): number | undefined {
  if (request.processTimeoutMs !== undefined) {
    return request.processTimeoutMs;
  }
  const timeLeftMs = Math.ceil(request.timeoutMs - waitedMs);
  const floorMs = request.startFloorMs ?? startFloorFor(request.timeoutMs);
  return timeLeftMs < floorMs ? undefined : timeLeftMs;
}

/** The result of a run that started no process. */
function withoutProcess(outcome: "withdrawn" | "not_started" | "spawn_failed"): ProcessRunResult {
  return { outcome, exitCode: null, stdout: "", stderr: "" };
}

/**
 * Starts the process in the slot the run holds. The slot is given back once Node reports that the
 * process has exited, not when the run settles: a stopped run settles at the latest
 * {@link KILL_GRACE_PERIOD_MS} plus {@link PIPE_DRAIN_MS} after the stop, whatever happened, and
 * its process may outlive that. So the processes alive never outnumber the slots held.
 */
function startProcess(
  request: ProcessRunRequest,
  host: ProcessHost,
  release: () => void,
): Promise<ProcessRunResult> {
  const child = spawnFor(request, host);
  if (child === undefined) {
    release();
    return Promise.resolve(withoutProcess("spawn_failed"));
  }
  // Node's error carries the whole argument list, so it is dropped. It is listened for before
  // anything else: an 'error' event that no listener takes would end this server's process.
  child.on("error", () => {});
  // 'close' follows 'exit' for a process that ran, and is the only one of the two that is sure to
  // come for one that could not start.
  child.once("exit", release);
  child.once("close", release);
  if (!hasPipes(child)) {
    release();
    return Promise.resolve(withoutProcess("spawn_failed"));
  }
  const tree = host.platform === "win32" ? new DirectChild(child) : groupOf(child, host.send);
  return new ProcessRun(child, request, { tree, host }).finished;
}

/** Spawns the run's process, or gives `undefined` when Node refuses it at once. */
function spawnFor(request: ProcessRunRequest, host: ProcessHost): CliChild | undefined {
  const spawnChild = host.spawnChild ?? spawn;
  try {
    return spawnChild(request.executable, request.args, {
      env: request.environment,
      cwd: request.workingDirectory,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: host.platform !== "win32",
    });
  } catch {
    // Synchronous refusals (such as a NUL byte) also carry the argument list; drop the error.
    return undefined;
  }
}

/**
 * Whether Node set up the child's pipes. On `EMFILE` or `ENFILE` it returns from `spawn` before it
 * sets them up, then emits 'error' and 'close' on the next tick (`ChildProcess.prototype.spawn` in
 * Node 24's `lib/internal/child_process.js`): no process started.
 */
function hasPipes(child: CliChild): boolean {
  return child.stdout != null && child.stderr != null;
}

/** The child's process group; the child alone when it could not start, which leaves no group. */
function groupOf(child: CliChild, send: SignalSender | undefined): ProcessTree {
  return child.pid === undefined ? new DirectChild(child) : new ProcessGroup(child.pid, send);
}

/** Collects one stream's bytes up to a limit. */
class ByteCollector {
  private readonly chunks: Buffer[] = [];
  /** The bytes kept so far. */
  size = 0;

  /**
   * @param limit - The most bytes to keep.
   */
  constructor(private readonly limit: number) {}

  /** Adds a chunk; returns false once the total passes the limit (the excess is dropped). */
  add(chunk: Buffer): boolean {
    if (this.size + chunk.length > this.limit) {
      this.chunks.push(chunk.subarray(0, Math.max(0, this.limit - this.size)));
      this.size = this.limit;
      return false;
    }
    this.chunks.push(chunk);
    this.size += chunk.length;
    return true;
  }

  /** The collected bytes as UTF-8 text, decoded once so no character is split. */
  text(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

/** What a {@link ProcessRun} stops and where it lists it. */
interface RunControl {
  readonly tree: ProcessTree;
  readonly host: ProcessHost;
}

/** One running process and the timers and listeners that stop it. */
class ProcessRun {
  /** Resolves once the run has settled: see {@link runProcess} for when. */
  readonly finished: Promise<ProcessRunResult>;
  private outcome: ProcessOutcome = "exited";
  private hasExited = false;
  /** True once the run has asked for a slot for large output; it asks at most once. */
  private hasAskedForSlot = false;
  private isTerminating = false;
  private isSettled = false;
  private exitCode: number | null = null;
  // Assigned by the promise's executor, which runs at once in the constructor.
  private resolve!: (result: ProcessRunResult) => void;
  private readonly stdout: ByteCollector;
  private readonly stderr = new ByteCollector(MAX_STDERR_BYTES);
  /** The deadline and drain timers; cleared when the run settles. */
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly onAbort = () => this.stop("cancelled");

  /**
   * @param child - The spawned process.
   * @param request - Its limits.
   * @param control - What a stop reaches, and the registry to list it in.
   */
  constructor(
    private readonly child: CliChild,
    private readonly request: ProcessRunRequest,
    private readonly control: RunControl,
  ) {
    this.stdout = new ByteCollector(request.maxStdoutBytes);
    this.finished = new Promise((resolve) => {
      this.resolve = resolve;
    });
    control.host.running.add(control.tree);
    this.watch();
  }

  /** Wires output, limits and the end of the process. */
  private watch(): void {
    this.child.stdout.on("data", (chunk: Buffer) => this.onStdout(chunk));
    this.child.stderr.on("data", (chunk: Buffer) => this.stderr.add(chunk));
    this.timers.push(setTimeout(() => this.stop("timed_out"), this.request.timeoutMs));
    this.request.signal?.addEventListener("abort", this.onAbort, { once: true });
    // 'error' is already taken by startProcess. 'close' always follows it when the process could
    // not start, and result() tells that case apart by the pid.
    this.child.on("exit", (exitCode: number | null) => this.onExit(exitCode));
    this.child.on("close", (exitCode: number | null) => this.settle(exitCode));
    // A signal aborted before this listener was added never fires 'abort' again.
    if (this.request.signal?.aborted === true) {
      this.stop("cancelled");
    }
  }

  /** Keeps a chunk of stdout; past the free size, pauses until the run has a slot. */
  private onStdout(chunk: Buffer): void {
    if (!this.stdout.add(chunk)) {
      this.stop("output_overflow");
      return;
    }
    const admission = this.request.largeOutput;
    if (
      admission === undefined ||
      this.hasAskedForSlot ||
      this.stdout.size <= admission.freeBytes
    ) {
      return;
    }
    this.hasAskedForSlot = true;
    this.child.stdout.pause();
    void admission.admit().then(() => this.onAdmitted());
  }

  /** The run has its slot: read on, unless it has settled meanwhile. */
  private onAdmitted(): void {
    if (!this.isSettled) {
      this.child.stdout.resume();
    }
  }

  /**
   * Stops a run still in progress, once: everything it started gets SIGTERM, then SIGKILL. It
   * settles when its pipes close, and at the latest once the SIGKILL had time to free them.
   */
  private stop(outcome: ProcessOutcome): void {
    if (this.outcome !== "exited" || this.hasExited) {
      return;
    }
    this.outcome = outcome;
    this.terminate();
    const latestMs = KILL_GRACE_PERIOD_MS + PIPE_DRAIN_MS;
    this.timers.push(setTimeout(() => this.settle(this.exitCode), latestMs));
  }

  /** The process exited: whatever it wrote is read within the drain, then the run settles. */
  private onExit(exitCode: number | null): void {
    this.hasExited = true;
    this.exitCode = exitCode;
    this.timers.push(
      setTimeout(() => {
        // The pipes are still open: a process the child started holds them.
        this.terminate();
        this.settle(exitCode);
      }, PIPE_DRAIN_MS),
    );
  }

  /**
   * SIGTERM to every process the run started, then SIGKILL after the grace period, even when
   * the run has settled by then, so a process that ignores SIGTERM is not left behind. The
   * kernel does not reuse a group's id while any process of it is alive. Once all are gone the
   * SIGKILL finds no group, unless a new process has taken the same id and made itself a group
   * leader within the grace period, which pid allocation makes very unlikely.
   */
  private terminate(): void {
    if (this.isTerminating) {
      return;
    }
    this.isTerminating = true;
    const { tree, host } = this.control;
    tree.signal("SIGTERM");
    setTimeout(() => {
      tree.signal("SIGKILL");
      host.running.remove(tree);
    }, KILL_GRACE_PERIOD_MS);
  }

  /** Settles once: releases timers, listeners and pipes, and resolves with the result. */
  private settle(exitCode: number | null): void {
    if (this.isSettled) {
      return;
    }
    this.isSettled = true;
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.request.signal?.removeEventListener("abort", this.onAbort);
    if (!this.isTerminating) {
      this.control.host.running.remove(this.control.tree);
    }
    // A process that still holds the other ends keeps them; this side no longer waits on them.
    this.child.stdout.destroy();
    this.child.stderr.destroy();
    this.resolve(this.result(exitCode));
  }

  /** The result as the run ended. */
  private result(exitCode: number | null): ProcessRunResult {
    const hasStarted = this.child.pid !== undefined;
    return {
      outcome: hasStarted ? this.outcome : "spawn_failed",
      // After a failed start Node reports the errno (such as -2) as the code; it is not an exit.
      exitCode: hasStarted ? exitCode : null,
      stdout: this.stdout.text(),
      stderr: this.stderr.text(),
    };
  }
}
