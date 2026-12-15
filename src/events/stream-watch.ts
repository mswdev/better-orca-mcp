import type { BackendSubscription } from "../backend/backend.js";
import type { OrcaBackendError } from "../backend/errors.js";
import type { OverloadedNotice } from "../backend/native/backend/native-subscription.js";
import type { PairedTarget, TargetName } from "../fleet/target.js";
import type {
  PolicyDenied,
  PolicyGate,
  ServerStreamEvent,
  ServerStreamName,
  ServerSubscriptionOpening,
} from "../policy/gate.js";
import type { TransportMode } from "../policy/tier.js";
import type { ViewUpdate } from "./agent-status-view.js";
import type { GapReason, JournalSettings, StreamState } from "./journal-types.js";
import { RepeatedFrameFilter, reduceStreamData } from "./stream-reducers.js";

/** Where a stream's events, gaps and refusals go. */
export interface StreamSink {
  /** One Orca event, reduced. */
  received(update: ViewUpdate): void;
  /** Events of this stream may be missing from here on. */
  gap(update: {
    readonly target: TargetName;
    readonly stream: ServerStreamName;
    readonly reason: GapReason;
  }): void;
  /** This server's policy refused to open the stream. */
  refused(update: { readonly stream: ServerStreamName; readonly decision: PolicyDenied }): void;
}

/** What one stream's watch works with. */
export interface StreamWatchContext {
  readonly gate: PolicyGate;
  readonly mode: TransportMode;
  readonly target: PairedTarget;
  readonly settings: JournalSettings;
  readonly clock: () => number;
  readonly sink: StreamSink;
}

/** Said of a stream the target's Orca refused to start for this server. */
export const UNSUPPORTED_STREAM_MESSAGE =
  "The target's Orca refused to start this stream for this server.";

/**
 * Orca's refusals that retrying does not change, as `code/reason`: the runtime refuses this
 * client, not this moment. Sources are at the commit in `orca-pin.json`, in
 * `src/main/runtime/rpc/methods/structured-sessions/creation/structured-agent-session-gate.ts`;
 * each arrives as `data.refusal` (`agentSessionRefusalError`,
 * `src/shared/agent-session/failures/agent-session-wire-refusals.ts`).
 *
 * - `structured_agent_session_unsupported/clientCapabilityMissing` (`requireStructuredCapability`
 *   and `requireStructuredAgentAudience`, lines 26-40): the client did not declare what it needs.
 *
 * The same code with reason `hostDisabled` (`requireHostOrRefusal`, lines 103-112) is not here:
 * it says the runtime has not installed its chat host yet, which it does on first use, so the
 * stream is retried.
 */
export const LASTING_REFUSALS: ReadonlySet<string> = new Set([
  "structured_agent_session_unsupported/clientCapabilityMissing",
]);

/** The stream whose frames repeat whole per worktree, and so pass the repeat filter. */
const TAB_STREAM: ServerStreamName = "sessionTabs";

/** Why a stream that was never opened is not live. */
const NOT_OPENED: StreamState = { state: "ended", reason: "not_opened", willRetry: true };

/**
 * One stream on one paired target, opened through the policy gate's seam. It turns what the
 * stream sends into journal events and gaps: a second opening event on one subscription is a
 * reconnection, the backend's runtime notice is a restart, and an end or a failure is an ended
 * stream. A stream that ended for a reason worth retrying is opened again by a later read, never
 * by a timer, and never sooner than the retry interval.
 */
export class StreamWatch {
  private status: StreamState = NOT_OPENED;
  private subscription: BackendSubscription | undefined;
  private generation = 0;
  private hasOpening = false;
  private hasData = false;
  private hasEnded = false;
  private endedAt = Number.NEGATIVE_INFINITY;
  private isClosed = false;
  private opening: Promise<void> | undefined;
  private readonly frames = new RepeatedFrameFilter();

  /**
   * @param context - The gate, transport, target, settings, clock and sink.
   * @param stream - Which stream of the fixed table.
   */
  constructor(
    private readonly context: StreamWatchContext,
    readonly stream: ServerStreamName,
  ) {}

  /**
   * Whether a read should open the stream now: it has never been opened, or it ended for a reason
   * worth retrying and the retry interval has passed since.
   *
   * @param now - Milliseconds since the epoch.
   * @returns True when it should be opened.
   */
  isDue(now: number): boolean {
    const { status } = this;
    const isRetryable = status.state === "ended" && status.willRetry;
    const isWaitedOut = now - this.endedAt >= this.context.settings.retryIntervalMs;
    return !this.isClosed && !this.isOpening && isRetryable && isWaitedOut;
  }

  /**
   * Whether an opening is under way, which a concurrent read waits for rather than starting
   * another.
   */
  get isOpening(): boolean {
    return this.opening !== undefined;
  }

  /** Opens the stream through the gate, or waits for the opening under way; never rejects. */
  open(): Promise<void> {
    this.opening ??= this.openOnce().finally(() => {
      this.opening = undefined;
    });
    return this.opening;
  }

  /** One opening through the gate; a gate that throws counts as a failed opening. */
  private async openOnce(): Promise<void> {
    this.generation += 1;
    const generation = this.generation;
    this.hasOpening = false;
    this.hasData = false;
    this.hasEnded = false;
    try {
      const opening = await this.context.gate.openServerSubscription({
        stream: this.stream,
        target: this.context.target,
        mode: this.context.mode,
        onEvent: (event) => {
          if (generation === this.generation) {
            this.handle(event);
          }
        },
      });
      await this.adopt(opening, generation);
    } catch {
      this.end({ state: "ended", reason: "internal", willRetry: true });
    }
  }

  /** The stream's state, as a read reports it. */
  report(): StreamState {
    return this.status;
  }

  /** Closes the stream for good; no event is handled after. */
  async close(): Promise<void> {
    this.isClosed = true;
    this.generation += 1;
    this.status = { state: "ended", reason: "closed", willRetry: false };
    const subscription = this.subscription;
    this.subscription = undefined;
    await closeQuietly(subscription);
  }

  /**
   * Takes what opening came to. A watch closed while it opened keeps its closed state, and a
   * subscription that ended while it opened is closed and left ended.
   */
  private async adopt(opening: ServerSubscriptionOpening, generation: number): Promise<void> {
    if (opening.status === "opened" && (generation !== this.generation || this.hasEnded)) {
      await closeQuietly(opening.subscription);
      return;
    }
    if (generation !== this.generation) {
      return;
    }
    if (opening.status === "refused") {
      const { reason, message } = opening.decision;
      this.status = { state: "refused", reason, message };
      this.context.sink.refused({ stream: this.stream, decision: opening.decision });
      return;
    }
    if (opening.status === "failed") {
      const { error } = opening;
      this.end({ state: "ended", reason: error.code, willRetry: isWorthRetrying(error) });
      return;
    }
    this.subscription = opening.subscription;
    this.status = { state: "live" };
  }

  /** One event of the current subscription. */
  private handle(event: ServerStreamEvent): void {
    if (event.type === "data" && isOverloadedNotice(event.data)) {
      // The backend ends the stream next; the gap says why, from this watch's own target and stream.
      this.recordGap("overloaded");
      return;
    }
    if (event.type === "data") {
      this.receive(event.data);
      return;
    }
    if (event.type === "runtime_changed") {
      // The backend sends this notice before the first event the new runtime answers with
      // (`observeRuntime` runs before `deliver` in `handleResponse`,
      // `src/backend/native/backend/native-subscription.ts`), and that event is the new
      // subscription's opening event, which is no reconnection.
      this.hasOpening = false;
      this.recordGap("runtime_changed");
      return;
    }
    this.hasEnded = true;
    this.subscription = undefined;
    if (this.hasData) {
      this.recordGap("ended");
    }
    this.end(
      event.type === "end"
        ? { state: "ended", reason: "orca_ended", willRetry: true }
        : this.failure(event.error),
    );
  }

  /**
   * Reduces one data event, noting a reconnection, and hands it on. Only the tab stream's frames
   * go through the repeat filter: other streams' events can name a worktree too (a notification's
   * `worktreeId`), but repeating one is news, and remembering them would only fill the filter.
   */
  private receive(data: unknown): void {
    const reduced = reduceStreamData(this.stream, data);
    const reduction = this.stream === TAB_STREAM ? this.frames.filter(reduced) : reduced;
    this.hasData = true;
    if (reduction.isOpening && this.hasOpening) {
      this.recordGap("reconnected");
    }
    this.hasOpening ||= reduction.isOpening;
    this.context.sink.received({
      target: this.context.target.name,
      stream: this.stream,
      reduction,
    });
  }

  /**
   * The state after a failure: unsupported when Orca refused this client for good (see
   * {@link LASTING_REFUSALS}), otherwise ended and worth retrying later.
   */
  private failure(error: OrcaBackendError): StreamState {
    const refusal = refusalOf(error);
    if (refusal !== undefined && LASTING_REFUSALS.has(`${refusal.code}/${refusal.reason}`)) {
      return {
        state: "unsupported",
        message: `${UNSUPPORTED_STREAM_MESSAGE} (${refusal.code})`,
      };
    }
    return { state: "ended", reason: error.code, willRetry: isWorthRetrying(error) };
  }

  /** Tells the sink that events of this stream may be missing from here on. */
  private recordGap(reason: GapReason): void {
    this.context.sink.gap({ target: this.context.target.name, stream: this.stream, reason });
  }

  /** Records that the stream is no longer live. */
  private end(status: StreamState): void {
    this.status = status;
    this.endedAt = this.context.clock();
  }
}

/**
 * Whether an ended stream is worth opening again later. Only a target with no stream support
 * (`not_supported`) is not: anything else, a lost connection or a failed audit write, may pass,
 * and the retry interval keeps retries rare.
 */
function isWorthRetrying(error: OrcaBackendError): boolean {
  return error.code !== "not_supported";
}

/** An Orca refusal: its code, and the reason in its details when it gives one. */
interface Refusal {
  readonly code: string;
  readonly reason: unknown;
}

/** Orca's refusal in an error's data (`data.refusal`), when it carries one with a code. */
function refusalOf(error: OrcaBackendError): Refusal | undefined {
  const data = error.orcaData;
  const refusal = isRecord(data) ? data.refusal : undefined;
  if (!isRecord(refusal) || typeof refusal.code !== "string") {
    return undefined;
  }
  const details = refusal.details;
  return { code: refusal.code, reason: isRecord(details) ? details.reason : undefined };
}

/**
 * The notice the backend delivers just before it ends a stream whose runtime sent frames faster
 * than they can be checked (`OverloadedNotice`). Written out here, typed against the backend's
 * declaration, because this unit may import only types from the backend. The backend never
 * delivers a runtime's own frame with the notice key (`withoutNoticeKey`), so no runtime can
 * send it.
 */
const OVERLOADED_NOTICE: OverloadedNotice = { orcaMcpNotice: "overloaded" };

/** Whether a data event is the backend's {@link OVERLOADED_NOTICE}. */
function isOverloadedNotice(data: unknown): boolean {
  return isRecord(data) && data.orcaMcpNotice === OVERLOADED_NOTICE.orcaMcpNotice;
}

/** Whether a value is a plain object. */
function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Closes a subscription; a failure to close leaves nothing to do, so it is not passed on. */
async function closeQuietly(subscription: BackendSubscription | undefined): Promise<void> {
  try {
    await subscription?.close();
  } catch {
    // Nothing here reads the stream after closing it, so a failed close changes nothing.
  }
}
