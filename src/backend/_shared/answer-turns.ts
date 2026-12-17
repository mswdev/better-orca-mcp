import { type AnsweredCall, answerCancelledError } from "./answer-limits.js";

/**
 * Turns between the heavy steps of reading answers, so that reading a large answer never keeps
 * the event loop from accepting and answering a new connection for longer than one step.
 *
 * Reading one answer is a row of synchronous steps (count and parse, the backend's redaction pass,
 * building the result, the gate's redaction pass, the tool's output), each up to about two seconds
 * at the limits. A new connection needs the loop to reach its poll phase twice: once to accept it,
 * once to read its request. So {@link AnswerTurns} grants one step at a time, server-wide, and lets
 * the loop pass its poll phase {@link POLL_PHASES_BETWEEN_STEPS} times between the end of one step
 * and the start of the next, of the same answer or of any other. After a step that held the loop
 * for 100 ms or more it also waits a share of that hold ({@link STEP_GAP_SHARE}), because the loop
 * accepts one connection per poll phase and a request can wait on the thread pool.
 *
 * Each pass is a hop through `setImmediate` queued from inside a `setImmediate` callback: Node runs
 * an immediate queued by an executing immediate callback in the next loop iteration
 * (https://nodejs.org/docs/latest-v24.x/api/timers.html, `setImmediate`), so each hop spans one
 * poll phase. A grant is made only inside such a callback, never inline from a socket callback or
 * from the microtask that delivered the step before it. The step's own work runs in the microtasks
 * of the granting callback, so it has ended before the first hop after it runs.
 *
 * Every turn is asked for after Orca's answer has fully arrived, so waiting never fails a call for
 * time: only a cancellation (the caller's signal: a client gone, a closed session, shutdown) drops
 * the steps left.
 */

/** Runs a callback in the loop's check phase; `setImmediate` outside tests. */
export type HopScheduler = (callback: () => void) => void;

/** Runs a callback after a number of milliseconds; `setTimeout` outside tests. */
export type TimerScheduler = (ms: number, callback: () => void) => void;

/** Poll phases the loop passes between two steps: one to accept a connection, one to read it. */
export const POLL_PHASES_BETWEEN_STEPS = 2;

/**
 * The share of a step's hold on the loop that the queue waits after it, besides the hops, when
 * that is at least {@link MIN_STEP_GAP_MS}: from a hold of 100 ms up. Keyed on the hold, not on
 * the run's class, so a flood of answers just under 1 MiB, each step about a tenth of a second,
 * gets its gap too, while a small call's steps pay nothing.
 *
 * Hops alone are not enough. Node 24.24.0, which the image ships, bundles libuv 1.52.1, whose
 * `uv__server_io` (deps/uv/src/unix/stream.c:507-532) accepts one connection per poll phase: two
 * hops admit two new connections a step, and the rest wait in the kernel's queue across steps.
 * A request that waits on the thread pool (the audit file, a log line) or on another socket needs
 * real time, which no count of hops gives. During the gap the loop waits in its poll phase and
 * accepts and answers what arrived during the step. On this server, with steps of 1 and 2 seconds
 * back to back and a fresh connection every 160 ms, a 2% gap answered every new connection in the
 * gap after its step, and 5% also every authenticated small read of a paired target: about 50 loop
 * callbacks, a CLI process, the audit file and the target's socket.
 */
export const STEP_GAP_SHARE = 0.05;

/** The shortest gap worth waiting; a shorter share means the hops alone. */
export const MIN_STEP_GAP_MS = 5;

/**
 * Light work, in milliseconds of loop time, granted in a row while a heavy step waits. Light steps
 * (answers up to 1 MiB) go first, so a small call waits for at most the heavy steps in progress;
 * this bound, by time rather than by count, keeps a stream of small calls from starving a large
 * one however cheap or costly each small call is.
 */
export const LIGHT_TIME_BUDGET_MS = 250;

/** The step of reading an answer that a turn is for. */
export type AnswerStep =
  | "count-and-parse"
  | "result-count"
  | "error-shaping"
  | "backend-redaction"
  | "result"
  | "call-secrets"
  | "gate-redaction"
  | "tool-output";

/** A group of steps that run back to back, with no I/O between them. */
type StepGroup = "backend" | "call-secrets" | "gate";

/**
 * The group of each step. A light run takes one grant per group and runs the group's other steps
 * back to back in it; so a group must hold no I/O between its steps. The backend's steps run from
 * Orca's answer to the backend's result; the gate's literal-secret walk runs before the audit
 * write; the gate's redaction pass and the tool's output run after it.
 */
const STEP_GROUPS: Readonly<Record<AnswerStep, StepGroup>> = {
  "count-and-parse": "backend",
  "result-count": "backend",
  "error-shaping": "backend",
  "backend-redaction": "backend",
  result: "backend",
  "call-secrets": "call-secrets",
  "gate-redaction": "gate",
  "tool-output": "gate",
};

/** One entry of the record a {@link TurnObserver} receives. */
export type TurnRecord =
  | {
      readonly kind: "grant";
      /** The run, numbered from 1 in the order runs were opened. */
      readonly run: number;
      readonly step: AnswerStep;
      readonly isHeavy: boolean;
      /** Hops since the previous grant; `undefined` for the first grant after an idle loop. */
      readonly hopsSincePrevious: number | undefined;
    }
  | {
      readonly kind: "step";
      /** A step a light run ran in its group's grant, without a grant of its own. */
      readonly run: number;
      readonly step: AnswerStep;
    }
  | {
      readonly kind: "step-end";
      /** A granted step has ended: recorded at the first hop after its grant. */
      readonly run: number;
      /** How long it held the loop: from its grant to that hop. */
      readonly heldMs: number;
      /** What the queue waits after it besides the hops: 0 below a hold of 100 ms. */
      readonly gapMs: number;
    }
  | {
      readonly kind: "release";
      /** A run freed what it kept (its large-answer slot). */
      readonly run: number;
    };

/** Receives every grant, step and release, in order; for tests and diagnostics. */
export type TurnObserver = (record: TurnRecord) => void;

/** How an {@link AnswerTurns} hops; the defaults outside tests. */
export interface AnswerTurnsOptions {
  /** Schedules a callback in the check phase; `setImmediate` by default. */
  readonly hop?: HopScheduler;
  /** Hops between two steps; {@link POLL_PHASES_BETWEEN_STEPS} by default. */
  readonly pollPhases?: number;
  /** Milliseconds of loop time; `performance.now` by default. */
  readonly now?: () => number;
  /** Waits out the gap after a step; `setTimeout` by default. */
  readonly delay?: TimerScheduler;
}

/** Thrown for a dropped step when no backend named the call it belongs to. */
export class AnswerTurnDroppedError extends Error {
  /**
   * @param reason - Why the step was dropped.
   */
  constructor(readonly reason: "cancelled" | "closed") {
    super(`The call's remaining answer steps were dropped (${reason}).`);
    this.name = "AnswerTurnDroppedError";
  }
}

/** A run's one pending request for a turn. */
interface PendingTurn {
  readonly resolve: () => void;
  readonly reject: (error: Error) => void;
}

/** A waiting run and the step it waits to run. */
/** A waiting run's step, and its place in the line of its class. */
interface WaitingStep {
  readonly step: AnswerStep;
  readonly place: number;
}

type WaitingEntry = readonly [QueuedRun, WaitingStep];

/** What the queue needs of a run. */
interface QueuedRun {
  readonly id: number;
  readonly isHeavy: boolean;
  grant(step: AnswerStep): void;
}

/**
 * The server's one queue of answer steps. Made once, where the answer slots are made, and shared
 * by both backends and the policy gate.
 */
export class AnswerTurns {
  /** Each waiting run, with the step it waits to run and its place in line. */
  private readonly waiting = new Map<QueuedRun, WaitingStep>();
  /** Each heavy run's place, taken the first time it asked for a turn as heavy. */
  private readonly heavyPlaces = new WeakMap<QueuedRun, number>();
  private nextHeavyPlace = 1;
  private readonly observers: TurnObserver[] = [];
  private readonly hopScheduler: HopScheduler;
  private readonly pollPhases: number;
  private readonly now: () => number;
  private readonly delay: TimerScheduler;
  private nextRunId = 1;
  private isHopping = false;
  private isEntering = false;
  /** Hops so far, and the count at the last grant; none after an idle loop. */
  private hopCount = 0;
  private hopCountAtGrant: number | undefined;
  /** When the last grant was made, whether it was light, and the light time since a heavy one. */
  private lastGrant: { readonly at: number; readonly isLight: boolean } | undefined;
  private lightSpentMs = 0;

  /**
   * @param options - The hop scheduler, the poll phases between steps, the clock and the timer;
   *   tests change them, the server takes the defaults.
   */
  constructor(options: AnswerTurnsOptions = {}) {
    this.hopScheduler = options.hop ?? ((callback) => setImmediate(callback));
    this.pollPhases = options.pollPhases ?? POLL_PHASES_BETWEEN_STEPS;
    this.now = options.now ?? (() => performance.now());
    this.delay =
      options.delay ??
      ((ms, callback) => {
        setTimeout(callback, ms);
      });
  }

  /**
   * Opens one call's run.
   *
   * @param signal - The caller's cancellation: it drops the run's waiting step and every later one.
   * @returns The run. Close it once the call's last step has run, whatever happened.
   */
  open(signal?: AbortSignal): AnswerRun {
    const id = this.nextRunId;
    this.nextRunId += 1;
    return new AnswerRun(this, id, signal);
  }

  /**
   * Adds an observer of every grant, step and release, for tests and diagnostics. An observer
   * that throws is ignored.
   *
   * @param observer - Called in order.
   * @returns Removes it.
   */
  watch(observer: TurnObserver): () => void {
    this.observers.push(observer);
    return () => {
      const index = this.observers.indexOf(observer);
      if (index !== -1) {
        this.observers.splice(index, 1);
      }
    };
  }

  /** @internal A run asks for the turn of its next step. */
  enqueue(run: QueuedRun, step: AnswerStep): void {
    this.waiting.set(run, { step, place: this.placeOf(run) });
    if (this.isHopping || this.isEntering) {
      return;
    }
    // Never inline: the first grant after an idle loop waits for the check phase too.
    this.isEntering = true;
    this.hopScheduler(() => {
      this.isEntering = false;
      this.grantNext();
    });
  }

  /** @internal A run no longer waits. */
  withdraw(run: QueuedRun): void {
    this.waiting.delete(run);
  }

  /** @internal Runs a callback in the next check phase, as a hop does. */
  later(callback: () => void): void {
    this.hopScheduler(callback);
  }

  /** @internal Tells the observers; one that throws never stops the queue. */
  record(entry: TurnRecord): void {
    for (const observer of this.observers) {
      try {
        observer(entry);
      } catch {
        // An observer is for tests and diagnostics: its failure must not hold any answer.
      }
    }
  }

  /** Grants the next waiting step, if any, then hops before the one after. */
  private grantNext(): void {
    this.countLightTime();
    const next = this.pickNext();
    if (next === undefined) {
      this.isHopping = false;
      this.hopCountAtGrant = undefined;
      this.lastGrant = undefined;
      return;
    }
    const [run, { step }] = next;
    this.waiting.delete(run);
    const since = this.hopCountAtGrant;
    const hopsSincePrevious = since === undefined ? undefined : this.hopCount - since;
    this.record({ kind: "grant", run: run.id, step, isHeavy: run.isHeavy, hopsSincePrevious });
    run.grant(step);
    this.isHopping = true;
    this.hopCountAtGrant = this.hopCount;
    this.lastGrant = { at: this.now(), isLight: !run.isHeavy };
    this.hopAfterStep(run.id, this.lastGrant.at);
  }

  /** Adds the loop time since the last grant, when that grant was light. */
  private countLightTime(): void {
    if (this.lastGrant?.isLight === true) {
      this.lightSpentMs += this.now() - this.lastGrant.at;
    }
  }

  /**
   * The first hop after a grant: the step's work ran in the grant's microtasks, so it has ended and
   * its hold is known. Records it, then hops the rest of the poll phases and waits out its gap.
   */
  private hopAfterStep(run: number, grantedAt: number): void {
    this.hopScheduler(() => {
      this.hopCount += 1;
      const endedAt = this.now();
      const heldMs = endedAt - grantedAt;
      const gapMs = stepGapMs(heldMs);
      this.record({ kind: "step-end", run, heldMs, gapMs });
      this.hopThenGrant(this.pollPhases - 1, endedAt + gapMs);
    });
  }

  /** Hops `remaining` more times, each from the check phase, then grants once `notBefore` has passed. */
  private hopThenGrant(remaining: number, notBefore: number): void {
    if (remaining <= 0) {
      this.grantAfter(notBefore);
      return;
    }
    this.hopScheduler(() => {
      this.hopCount += 1;
      this.hopThenGrant(remaining - 1, notBefore);
    });
  }

  /**
   * Grants from this check phase if `notBefore` has passed. Otherwise waits for it on a timer, the
   * loop waiting in its poll phase meanwhile, and grants from the hop after the timer.
   */
  private grantAfter(notBefore: number): void {
    const leftMs = notBefore - this.now();
    if (leftMs <= 0) {
      this.grantNext();
      return;
    }
    this.delay(leftMs, () =>
      this.hopScheduler(() => {
        this.hopCount += 1;
        this.grantNext();
      }),
    );
  }

  /** The light run to grant, or the heavy one once light work has had its time in a row. */
  private pickNext(): WaitingEntry | undefined {
    const light = this.oldest(false);
    const heavy = this.oldest(true);
    if (heavy === undefined) {
      this.lightSpentMs = 0;
      return light;
    }
    if (light !== undefined && this.lightSpentMs < LIGHT_TIME_BUDGET_MS) {
      return light;
    }
    this.lightSpentMs = 0;
    return heavy;
  }

  /**
   * A run's place in the line of its class. A light run keeps the place it opened in. A heavy run
   * takes a place the first time it asks for a turn as heavy and keeps it for its later steps, so
   * a run opened early that turns heavy late never passes heavy runs that asked before it.
   */
  private placeOf(run: QueuedRun): number {
    if (!run.isHeavy) {
      return run.id;
    }
    const known = this.heavyPlaces.get(run);
    if (known !== undefined) {
      return known;
    }
    const place = this.nextHeavyPlace;
    this.nextHeavyPlace += 1;
    this.heavyPlaces.set(run, place);
    return place;
  }

  /** The waiting run of one class with the first place in line, with its step. */
  private oldest(isHeavy: boolean): WaitingEntry | undefined {
    let found: WaitingEntry | undefined;
    for (const entry of this.waiting) {
      if (
        entry[0].isHeavy === isHeavy &&
        (found === undefined || entry[1].place < found[1].place)
      ) {
        found = entry;
      }
    }
    return found;
  }
}

/** What the queue waits after a step that held the loop for `heldMs`, besides the hops. */
function stepGapMs(heldMs: number): number {
  const gapMs = heldMs * STEP_GAP_SHARE;
  return gapMs >= MIN_STEP_GAP_MS ? gapMs : 0;
}

/**
 * One call's answer steps. The call asks for a turn before each step and runs the step as soon as
 * `turn()` resolves, without awaiting anything else first. A light run's later steps of the same
 * group resolve at once and run back to back in the group's grant ({@link STEP_GROUPS}).
 * The run also holds the call's claim on a large-answer slot (`keep`) until it closes.
 */
export class AnswerRun implements QueuedRun {
  private pending: PendingTurn | undefined;
  private readonly releases: (() => void)[] = [];
  private droppedFor: "cancelled" | "closed" | undefined;
  private isReleased = false;
  private call: AnsweredCall | undefined;
  private heavy = false;
  /** The group of steps the run's last grant was for. */
  private grantedGroup: StepGroup | undefined;
  private readonly onAbort = () => this.drop("cancelled");

  /**
   * @param turns - The server's queue.
   * @param id - The run's number, in the order runs were opened.
   * @param signal - The caller's cancellation.
   */
  constructor(
    private readonly turns: AnswerTurns,
    readonly id: number,
    private readonly signal?: AbortSignal,
  ) {
    if (signal?.aborted === true) {
      this.drop("cancelled");
      return;
    }
    signal?.addEventListener("abort", this.onAbort, { once: true });
  }

  /** True once the answer is large: each of its steps then takes a grant, after light ones. */
  get isHeavy(): boolean {
    return this.heavy;
  }

  /** True once the run's later steps were dropped: it was closed, or its caller cancelled. */
  get isDropped(): boolean {
    return this.droppedFor !== undefined;
  }

  /**
   * Names the call, once; a backend binds the run when the call starts, so a cancelled step
   * gives the error for that call.
   *
   * @param call - The call's target and operation.
   */
  bind(call: AnsweredCall): void {
    this.call ??= call;
  }

  /** Marks the answer as large: from now on each step takes a grant, after light ones. */
  markHeavy(): void {
    this.heavy = true;
  }

  /**
   * Keeps a release (a large-answer slot, a CLI ticket) until the run closes.
   *
   * @param release - Called once, after the run closes; at once when that has happened already.
   */
  keep(release: () => void): void {
    if (this.isReleased) {
      release();
      return;
    }
    this.releases.push(release);
  }

  /**
   * Waits for the turn of the call's next step.
   *
   * @param step - The step.
   * @returns Resolves in a check-phase callback, or at once for a light run's later step of the
   *   group it was granted; run the step then.
   * @throws The call's cancellation error (`answerCancelledError`), or
   *   {@link AnswerTurnDroppedError}, when the run's steps were dropped before or while it waited.
   */
  turn(step: AnswerStep): Promise<void> {
    if (this.droppedFor !== undefined) {
      return Promise.reject(this.errorFor(this.droppedFor));
    }
    if (!this.heavy && this.grantedGroup === STEP_GROUPS[step]) {
      this.turns.record({ kind: "step", run: this.id, step });
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      this.pending = { resolve, reject };
      this.turns.enqueue(this, step);
    });
  }

  /** @internal The queue grants the waiting step. */
  grant(step: AnswerStep): void {
    const pending = this.pending;
    this.pending = undefined;
    this.grantedGroup = STEP_GROUPS[step];
    pending?.resolve();
  }

  /**
   * Drops any later step, and frees what the run keeps at the next check phase: after the work of
   * the step granted last, which runs in the microtasks of its grant, has ended. Safe to call more
   * than once.
   */
  close(): void {
    this.drop("closed");
    if (this.isReleased) {
      return;
    }
    this.isReleased = true;
    this.turns.later(() => this.releaseAll());
  }

  /** Drops the waiting step and every later one, for the first reason given. */
  private drop(reason: "cancelled" | "closed"): void {
    if (this.droppedFor !== undefined) {
      return;
    }
    this.droppedFor = reason;
    this.signal?.removeEventListener("abort", this.onAbort);
    this.turns.withdraw(this);
    const pending = this.pending;
    this.pending = undefined;
    pending?.reject(this.errorFor(reason));
  }

  /** The error a dropped step gives: the call's cancellation error when the run was cancelled. */
  private errorFor(reason: "cancelled" | "closed"): Error {
    if (reason === "closed" || this.call === undefined) {
      return new AnswerTurnDroppedError(reason);
    }
    return answerCancelledError(this.call);
  }

  /** Frees everything kept. */
  private releaseAll(): void {
    const releases = this.releases.splice(0);
    for (const release of releases) {
      release();
    }
    this.turns.record({ kind: "release", run: this.id });
  }
}
