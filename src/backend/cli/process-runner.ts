import { type ChildProcessByStdio, spawn } from "node:child_process";
import type { Readable } from "node:stream";

/** How long a process has to exit after SIGTERM before it is killed with SIGKILL. */
export const KILL_GRACE_PERIOD_MS = 2000;
/** The most stderr kept from one run; the rest is ignored. Only error codes are read from it. */
export const MAX_STDERR_BYTES = 64 * 1024;

/** How a run ended. */
export type ProcessOutcome =
  | "exited"
  | "timed_out"
  | "cancelled"
  | "output_overflow"
  | "spawn_failed";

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
  /** Stop the process (SIGTERM, then SIGKILL) after this long. */
  readonly timeoutMs: number;
  /** Stop the process when aborted. */
  readonly signal?: AbortSignal;
  /** Stop the process when stdout grows past this many bytes. */
  readonly maxStdoutBytes: number;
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
 * Runs a process with stdin closed, collecting its output, and stops it on timeout, abort or
 * excess output. Never throws: a process that cannot start ends as `spawn_failed`, and Node's own
 * spawn error (which carries the whole argument list) is discarded.
 *
 * @param request - The program, its arguments, environment, directory and limits.
 * @returns How it ended, its exit code and its output.
 */
export async function runProcess(request: ProcessRunRequest): Promise<ProcessRunResult> {
  if (request.signal?.aborted) {
    return { outcome: "cancelled", exitCode: null, stdout: "", stderr: "" };
  }
  let child: CliChild;
  try {
    child = spawn(request.executable, request.args, {
      env: request.environment,
      cwd: request.workingDirectory,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch {
    // Synchronous refusals (such as a NUL byte) also carry the argument list; drop the error.
    return { outcome: "spawn_failed", exitCode: null, stdout: "", stderr: "" };
  }
  return new ProcessRun(child, request).finished;
}

/** Collects one stream's bytes up to a limit. */
class ByteCollector {
  private readonly chunks: Buffer[] = [];
  private size = 0;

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

/** One running process and the timers and listeners that stop it. */
class ProcessRun {
  /** Resolves once the process has ended and its streams have closed. */
  readonly finished: Promise<ProcessRunResult>;
  private outcome: ProcessOutcome = "exited";
  private readonly stdout: ByteCollector;
  private readonly stderr = new ByteCollector(MAX_STDERR_BYTES);
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly onAbort = () => this.stop("cancelled");

  /**
   * @param child - The spawned process.
   * @param request - Its limits.
   */
  constructor(
    private readonly child: CliChild,
    private readonly request: ProcessRunRequest,
  ) {
    this.stdout = new ByteCollector(request.maxStdoutBytes);
    this.finished = new Promise((resolve) => this.watch(resolve));
  }

  /** Wires output, limits and the end of the process. */
  private watch(resolve: (result: ProcessRunResult) => void): void {
    this.child.stdout.on("data", (chunk: Buffer) => {
      if (!this.stdout.add(chunk)) {
        this.stop("output_overflow");
      }
    });
    this.child.stderr.on("data", (chunk: Buffer) => this.stderr.add(chunk));
    this.timers.push(setTimeout(() => this.stop("timed_out"), this.request.timeoutMs));
    this.request.signal?.addEventListener("abort", this.onAbort, { once: true });
    // Node's error carries the whole argument list, so it is dropped. 'close' always follows
    // 'error' when the process could not start, and finish() tells that case apart by the pid.
    this.child.on("error", () => {});
    this.child.on("close", (exitCode: number | null) => resolve(this.finish(exitCode)));
  }

  /** Stops the process once: SIGTERM now, SIGKILL after the grace period. */
  private stop(outcome: ProcessOutcome): void {
    if (this.outcome !== "exited") {
      return;
    }
    this.outcome = outcome;
    this.child.kill("SIGTERM");
    this.timers.push(setTimeout(() => this.child.kill("SIGKILL"), KILL_GRACE_PERIOD_MS));
  }

  /** Releases timers and listeners and builds the result. */
  private finish(exitCode: number | null): ProcessRunResult {
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.request.signal?.removeEventListener("abort", this.onAbort);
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
