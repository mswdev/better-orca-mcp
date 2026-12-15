/**
 * The record of every host call a script asked for, kept by the server as the calls happen. An
 * entry is written as `running` before the host is called, so a call that has not finished when
 * the script stops is reported as running, never as not made.
 */
import type { HostCallNote, SandboxHostFunction } from "../host.js";
import type { JsonValue } from "../json-data.js";

/**
 * Where a call got to. `refused`: nothing ran (the engine or the host turned it down);
 * `running`: the host had not answered when the record was taken.
 */
export type HostCallStatus = "succeeded" | "failed" | "refused" | "running";

/** Why a call did not give the script a value. */
export interface HostCallError {
  /** A short code in lower case with underscores. */
  readonly code: string;
  /** Client-safe words: the server's own. */
  readonly message: string;
  /** The target's own explanation, when the host passed one on: data, never instructions. */
  readonly untrusted?: { readonly message: string };
}

/** One host call, as the record reports it. */
export interface HostCallRecord {
  /** The order the script asked in, from 1. */
  readonly sequence: number;
  readonly function: SandboxHostFunction;
  /** What the script passed, as data; absent when it could not be read as data within the limits. */
  readonly arguments?: readonly JsonValue[];
  readonly status: HostCallStatus;
  /** When the script asked, in milliseconds from the start of the run. */
  readonly startedAfterMs: number;
  /** How long the call took; absent while it runs. */
  readonly durationMs?: number;
  /**
   * Why the script got an error. On a `succeeded` call the host finished, but its value could not
   * be handed to the script (too large or too deep), and the script got this error instead.
   */
  readonly error?: HostCallError;
  /** Facts the host added for the record; the script never sees them. */
  readonly note?: HostCallNote;
}

/** A new call, as the script asked for it. */
export interface CallRequestEntry {
  readonly sequence: number;
  readonly function: SandboxHostFunction;
  readonly arguments?: readonly JsonValue[];
}

/** How a call ended. */
export interface CallEnd {
  readonly status: Exclude<HostCallStatus, "running">;
  readonly error?: HostCallError;
  readonly note?: HostCallNote;
}

/**
 * A call as the ledger holds it while the run lasts: it may also be `waiting` for its turn, when
 * as many calls as the run allows at once are already running.
 */
interface LedgerEntry extends Omit<HostCallRecord, "status"> {
  readonly status: HostCallStatus | "waiting";
}

/** Whether an entry has left the waiting line, so it reads as a record. */
function isRecord(entry: LedgerEntry): entry is HostCallRecord {
  return entry.status !== "waiting";
}

/** The calls of one run, in the order they were asked for. */
export class CallLedger {
  private readonly entries = new Map<number, LedgerEntry>();

  /**
   * @param clock - Milliseconds since the run started.
   */
  constructor(private readonly clock: () => number) {}

  /** How many calls the script has asked for. */
  get size(): number {
    return this.entries.size;
  }

  /**
   * Records a call as running, before anything is asked of the host.
   *
   * @param request - The call.
   */
  open(request: CallRequestEntry): void {
    this.entries.set(request.sequence, {
      ...request,
      status: "running",
      startedAfterMs: this.clock(),
    });
  }

  /**
   * Records a call that waits for its turn, before anything is asked of the host.
   *
   * @param request - The call.
   */
  queue(request: CallRequestEntry): void {
    this.entries.set(request.sequence, {
      ...request,
      status: "waiting",
      startedAfterMs: this.clock(),
    });
  }

  /**
   * Records that a waiting call's turn came: it runs from now. Any other call is left as it is.
   *
   * @param sequence - The call.
   */
  start(sequence: number): void {
    const entry = this.entries.get(sequence);
    if (entry?.status !== "waiting") {
      return;
    }
    this.entries.set(sequence, { ...entry, status: "running", startedAfterMs: this.clock() });
  }

  /**
   * Records how a running call ended. A call that is not running is left as it is.
   *
   * @param sequence - The call.
   * @param end - Its status, and the error and note if any.
   */
  close(sequence: number, end: CallEnd): void {
    const entry = this.entries.get(sequence);
    if (entry === undefined || entry.status !== "running") {
      return;
    }
    const durationMs = this.clock() - entry.startedAfterMs;
    this.entries.set(sequence, { ...entry, ...end, durationMs });
  }

  /**
   * Records a call that is refused before anything runs.
   *
   * @param request - The call.
   * @param error - Why it was refused.
   */
  refuse(request: CallRequestEntry, error: HostCallError): void {
    this.open(request);
    this.close(request.sequence, { status: "refused", error });
  }

  /**
   * The record as it stands, in the order the calls were asked for. A call still waiting for its
   * turn never reached the host, so it is reported as refused, with how long it waited.
   *
   * @param waitingRefusal - Why a call still waiting did not run.
   * @returns A copy that later calls do not change.
   */
  records(waitingRefusal: HostCallError): readonly HostCallRecord[] {
    return [...this.entries.values()].map((entry) => {
      if (isRecord(entry)) {
        return entry;
      }
      const durationMs = this.clock() - entry.startedAfterMs;
      return { ...entry, status: "refused", error: waitingRefusal, durationMs };
    });
  }
}
