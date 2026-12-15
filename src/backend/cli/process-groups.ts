import type { ChildProcess } from "node:child_process";

/** The signals a run's processes are stopped with: SIGTERM first, SIGKILL after a grace period. */
export type StopSignal = "SIGTERM" | "SIGKILL";

/** Sends a signal to a process, or with a negative id to a process group; `process.kill`. */
export type SignalSender = (pid: number, signal: StopSignal) => void;

/** `process.kill`, for a process or, with a negative id, a process group. */
function sendSignal(pid: number, signal: StopSignal): void {
  process.kill(pid, signal);
}

/** Every process started for one run, signalled together. */
export interface ProcessTree {
  /**
   * Sends a signal to every process of the run that this platform can reach. Never throws.
   *
   * @param signal - SIGTERM or SIGKILL.
   */
  signal(signal: StopSignal): void;
}

/**
 * The run's process group on POSIX. The child was started `detached`, which makes it the leader of
 * a new process group and session (`setsid(2)`), so its group id is its pid and everything it
 * starts belongs to the group unless it moves itself out (calls `setsid` or `setpgid`).
 */
export class ProcessGroup implements ProcessTree {
  /**
   * @param groupId - The child's pid, which is its group's id.
   * @param send - `process.kill` outside tests.
   */
  constructor(
    private readonly groupId: number,
    private readonly send: SignalSender = sendSignal,
  ) {}

  /** {@inheritDoc ProcessTree.signal} */
  signal(signal: StopSignal): void {
    try {
      // A negative pid signals the whole group (kill(2)).
      this.send(-this.groupId, signal);
    } catch {
      // ESRCH: every process of the group has already exited. Nothing else is expected for a
      // group this process created, and a failed stop must never throw into a timer.
    }
  }
}

/**
 * The run's direct child alone: on Windows, where Node cannot signal a process group (it throws),
 * and for a child that never started. Node ignores a signal to a child it has already reaped, and
 * on Windows SIGTERM and SIGKILL both terminate the process at once. Processes the child started
 * are not reached.
 */
export class DirectChild implements ProcessTree {
  /**
   * @param child - The spawned child.
   */
  constructor(private readonly child: ChildProcess) {}

  /** {@inheritDoc ProcessTree.signal} */
  signal(signal: StopSignal): void {
    // Node throws only for a signal the platform does not know, and both stop signals are known
    // everywhere; a signal it cannot deliver is reported as an `error` event, which the run hears.
    this.child.kill(signal);
  }
}

/** The part of `process` the registry hooks; injectable for tests. */
export interface ExitHook {
  /** Adds a listener for the process's `exit` event. */
  on(event: "exit", listener: () => void): unknown;
}

/**
 * The process trees of every run that has not finished, and of every run still waiting for its
 * SIGKILL. A detached group no longer receives the signals sent to the server's own group (a
 * terminal's Ctrl-C), so the server stops them itself: when the process exits, for whatever
 * reason (a graceful shutdown, a second signal, an uncaught exception), every tree still listed
 * gets SIGKILL. An `exit` listener runs synchronously, which `process.kill` is.
 */
export class RunningProcesses {
  private readonly trees = new Set<ProcessTree>();
  private isHooked = false;

  /**
   * @param host - `process` outside tests.
   */
  constructor(private readonly host: ExitHook = process) {}

  /**
   * Lists a run's tree, hooking the process's exit on first use.
   *
   * @param tree - The tree.
   */
  add(tree: ProcessTree): void {
    if (!this.isHooked) {
      this.host.on("exit", () => this.killAll());
      this.isHooked = true;
    }
    this.trees.add(tree);
  }

  /**
   * Drops a tree that needs no stopping any more.
   *
   * @param tree - The tree.
   */
  remove(tree: ProcessTree): void {
    this.trees.delete(tree);
  }

  /** Sends SIGKILL to every tree listed and forgets them; synchronous. */
  killAll(): void {
    for (const tree of this.trees) {
      tree.signal("SIGKILL");
    }
    this.trees.clear();
  }

  /** How many trees are listed. */
  get size(): number {
    return this.trees.size;
  }
}

/** The process's one registry, which every run of the real runner lists its tree in. */
export const RUNNING_PROCESSES = new RunningProcesses();
