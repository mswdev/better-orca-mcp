import type { PairedTarget, Target } from "../../../fleet/target.js";
import { AnswerBudget } from "../../_shared/answer-budget.js";
import { isAnswerCancelledError } from "../../_shared/answer-limits.js";
import { AnswerSlots } from "../../_shared/answer-slots.js";
import { type AnswerRun, AnswerTurns } from "../../_shared/answer-turns.js";
import { ConcurrencyLimiter } from "../../_shared/concurrency-limiter.js";
import { type CallContext, callError } from "../../_shared/error-shaping.js";
import { OutputPageStore } from "../../_shared/output-pages.js";
import type {
  BackendResult,
  BackendSubscription,
  BackendSubscriptionEvent,
  OrcaBackend,
} from "../../backend.js";
import type { BackendRequest } from "../../request.js";
import { CallDeadline } from "../call-deadline.js";
import {
  DEFAULT_FRAME_LIMITS,
  DEFAULT_TURN_SETTINGS,
  type FrameLimits,
  FramePacer,
  type PacerClock,
  SYSTEM_PACER_CLOCK,
} from "../frame-pacer.js";
import { mapOrcaFailure, mapThrown } from "../native-errors.js";
import {
  type OrcaClient,
  type PairedRuntimeConnection,
  type RuntimeRpcResponse,
  VENDORED_ORCA_CLIENT,
} from "../orca-client.js";
import { PairedRuntimeChannel, StagedReplyLimits } from "../paired-channel.js";
import { PairedConnections } from "../paired-connections.js";
import { RequestNotSentError, type RuntimeChannel } from "../runtime-channel.js";
import { RuntimeCompatCheck } from "../runtime-compat-check.js";
import { isStreamingMethod } from "../streaming-methods.js";
import { type CallInProgress, CallResults } from "./call-results.js";
import { LocalRuntimeChannel } from "./local-channel.js";
import type { LocalSender } from "./local-socket-request.js";
import { NativeSubscription, type PreparedDial } from "./native-subscription.js";
import { type CheckedCall, checkRequest, type TargetContext } from "./request-checks.js";
import { DEFAULT_SUBSCRIPTION_LIMITS, type SubscriptionLimits } from "./subscription-limits.js";
import { SubscriptionRegistry } from "./subscription-registry.js";

/** Why `subscribe` refuses the local target. */
const LOCAL_SUBSCRIBE_MESSAGE =
  "Live events need a paired target: the local Orca runtime's socket answers single calls only.";

/** Limits used when a request sets none. */
export interface NativeCallDefaults {
  /** `ORCA_MCP_CALL_TIMEOUT_MS`. */
  readonly timeoutMs: number;
  /** `ORCA_MCP_OUTPUT_LIMIT_BYTES`. */
  readonly outputLimitBytes: number;
}

/** Everything a {@link NativeBackend} needs. */
export interface NativeBackendOptions {
  /** The Orca data directory with the saved pairings (`ORCA_USER_DATA_PATH`). Only read. */
  readonly orcaUserDataPath: string;
  readonly defaults: NativeCallDefaults;
  /** Sockets one target may be opening at once (`ORCA_MCP_CLI_CONCURRENCY`). */
  readonly dialConcurrency: number;
  /** Orca's client; the vendored one by default. */
  readonly client?: OrcaClient;
  /** Where truncated results wait to be read; a fresh store by default. */
  readonly pages?: OutputPageStore;
  /** Receives the pairing store reader's warnings; dropped by default. */
  readonly warn?: (message: string) => void;
  /** Subscription bounds; {@link DEFAULT_SUBSCRIPTION_LIMITS} by default. */
  readonly subscriptionLimits?: SubscriptionLimits;
  /** The server's slots for large answers, shared with the CLI backend; its own by default. */
  readonly answerSlots?: AnswerSlots;
  /** The server's budget for answer text, shared with the CLI backend; its own by default. */
  readonly answerBudget?: AnswerBudget;
  /** The server's queue of answer steps, shared with the CLI backend; its own by default. */
  readonly turns?: AnswerTurns;
  /** Sends one request to the local runtime; this server's bounded reader by default. */
  readonly sendLocal?: LocalSender;
  /** What one stream frame may hold and cost; {@link DEFAULT_FRAME_LIMITS} by default. */
  readonly frameLimits?: FrameLimits;
  /** The clock the targets' frame pacers read; the system's by default. */
  readonly pacerClock?: PacerClock;
}

/** A deadline's inputs. */
interface DeadlineOptions {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
}

/**
 * The native backend: speaks Orca's runtime protocol itself through Orca's own client code,
 * vendored at the pinned commit. It runs `rpc:` operations: calls on any target (a paired one
 * over its WebSocket, the local one over the runtime's socket) and live subscriptions on paired
 * targets. Only the backend chooses where a request goes: the target's saved pairing (read with
 * the same selector the CLI uses) or the local runtime's metadata. A request carries only the
 * method's parameters; no orchestration envelope or relay host can be sent, and parameters that
 * name another runtime as an execution host are refused.
 */
export class NativeBackend implements OrcaBackend {
  /** Always `native`. */
  readonly kind = "native" as const;
  private readonly client: OrcaClient;
  private readonly limiter: ConcurrencyLimiter;
  private readonly answerSlots: AnswerSlots;
  private readonly answerBudget: AnswerBudget;
  private readonly turns: AnswerTurns;
  private readonly stagedReplies: StagedReplyLimits;
  private readonly connections: PairedConnections;
  private readonly compatCheck = new RuntimeCompatCheck();
  private readonly results: CallResults;
  private readonly limits: SubscriptionLimits;
  /** One pacer per target, shared by all its subscriptions, kept for the process's life. */
  private readonly pacers = new Map<string, FramePacer>();
  private readonly subscriptions: SubscriptionRegistry;

  /**
   * @param options - Data directory, defaults, dial limit and optional collaborators.
   */
  constructor(private readonly options: NativeBackendOptions) {
    this.client = options.client ?? VENDORED_ORCA_CLIENT;
    this.limiter = new ConcurrencyLimiter(options.dialConcurrency);
    this.answerSlots = options.answerSlots ?? new AnswerSlots();
    this.answerBudget = options.answerBudget ?? new AnswerBudget();
    this.turns = options.turns ?? new AnswerTurns();
    this.stagedReplies = new StagedReplyLimits(undefined, this.answerSlots);
    const warn = options.warn ?? ignore;
    this.connections = new PairedConnections(this.client, options.orcaUserDataPath, warn);
    this.results = new CallResults(options.pages ?? new OutputPageStore());
    this.limits = options.subscriptionLimits ?? DEFAULT_SUBSCRIPTION_LIMITS;
    this.subscriptions = new SubscriptionRegistry(this.limits.maxPerTarget);
  }

  /** {@inheritDoc OrcaBackend.call} */
  async call(request: BackendRequest): Promise<BackendResult> {
    const checked = checkRequest(request);
    const call: CallInProgress = {
      owner: checked.context,
      limitBytes: request.options?.outputLimitBytes ?? this.options.defaults.outputLimitBytes,
      startedAt: performance.now(),
    };
    const cursor = request.options?.cursor;
    if (cursor !== undefined) {
      return this.results.storedPage(cursor, call);
    }
    if (isStreamingMethod(checked.method)) {
      throw callError(
        checked.context,
        "not_supported",
        `${checked.method} streams; subscribe to it.`,
      );
    }
    const given = request.options?.answerRun;
    const run = given ?? this.turns.open(request.options?.signal);
    try {
      return await this.answered(request, checked, { ...call, run });
    } finally {
      if (given === undefined) {
        run.close();
      }
    }
  }

  /**
   * Sends the call under its deadline, then reads Orca's answer in turns: its failure, or its
   * result. The deadline ends once Orca has answered: waiting for a turn never fails the call for
   * time, and only a cancellation drops its remaining steps.
   */
  private async answered(
    request: BackendRequest,
    checked: CheckedCall,
    call: CallInProgress & { readonly run: AnswerRun },
  ): Promise<BackendResult> {
    const { run } = call;
    run.bind(checked.context);
    const reply = await this.withDeadline(
      this.deadlineOptions(request),
      checked.context,
      (running) => this.sendChecked(checked, running, run),
    );
    if (!reply.ok) {
      await run.turn("error-shaping");
      throw mapOrcaFailure(reply.error, checked.context);
    }
    this.compatCheck.noteRuntimeId(checked.target.name, reply._meta.runtimeId);
    return this.results.result(reply.result, call, reply._meta.runtimeId);
  }

  /**
   * {@inheritDoc OrcaBackend.subscribe}
   *
   * The request's signal cancels opening only; once open, `close()` ends the subscription. Its
   * timeout bounds each start: the protocol check, then the socket's opening.
   */
  async subscribe(
    request: BackendRequest,
    onEvent: (event: BackendSubscriptionEvent) => void,
  ): Promise<BackendSubscription> {
    const checked = checkRequest(request);
    const target = checked.target;
    if (target.kind === "local") {
      throw callError(checked.context, "not_supported", LOCAL_SUBSCRIBE_MESSAGE);
    }
    if (!isStreamingMethod(checked.method)) {
      throw callError(checked.context, "not_supported", `${checked.method} answers once; call it.`);
    }
    const startTimeoutMs = request.options?.timeoutMs ?? this.options.defaults.timeoutMs;
    const subscription = this.newSubscription({ ...checked, target }, startTimeoutMs, onEvent);
    this.subscriptions.reserve(target.name, subscription, checked.context);
    await openOrClose(subscription, request.options?.signal, checked.context);
    return subscription;
  }

  /**
   * Closes every open subscription, for shutdown.
   *
   * @returns Resolves once all are closed.
   */
  closeAll(): Promise<void> {
    return this.subscriptions.closeAll();
  }

  /**
   * Passes the protocol check, sends, and returns Orca's reply, `ok` or not. The call's answer is
   * read in the call's run.
   */
  private async sendChecked(
    checked: CheckedCall,
    deadline: CallDeadline,
    run: AnswerRun,
  ): Promise<RuntimeRpcResponse<unknown>> {
    await this.checkProtocol(checked, deadline);
    const channel = this.channelFor(checked.target, checked.context, run);
    return channel.send(checked.method, checked.params, deadline);
  }

  /**
   * The protocol check, its answer read in a run of its own: a runtime can answer `status.get`
   * with a staged answer of any size, and make every call check again by answering from another
   * runtime id. The run is closed before the call's own answer needs a slot. It names no call, so
   * a check cancelled while its answer waits gives the deadline's own error: the call never ran.
   */
  private async checkProtocol(checked: CheckedCall, deadline: CallDeadline): Promise<void> {
    const checkRun = this.turns.open(deadline.signal);
    try {
      const channel = this.channelFor(checked.target, checked.context, checkRun);
      await this.compatCheck.ensureCompatible(channel, deadline, checked.context);
    } finally {
      checkRun.close();
    }
  }

  /** The channel for a target, chosen from the target alone, reading in the run's turns. */
  private channelFor(target: Target, context: CallContext, run: AnswerRun): RuntimeChannel {
    if (target.kind === "local") {
      return new LocalRuntimeChannel({
        client: this.client,
        limiter: this.limiter,
        target: target.name,
        orcaUserDataPath: this.options.orcaUserDataPath,
        slots: this.answerSlots,
        send: this.options.sendLocal,
        run,
        account: this.answerBudget.accountFor(run, target.name),
      });
    }
    return this.pairedChannel(target, this.connections.resolve(target, context), run);
  }

  /** The channel for a paired target's connection, reading in the run's turns. */
  private pairedChannel(
    target: PairedTarget,
    connection: PairedRuntimeConnection,
    run: AnswerRun,
  ): RuntimeChannel {
    return new PairedRuntimeChannel({
      client: this.client,
      limiter: this.limiter,
      target: target.name,
      connection,
      stagedReplies: this.stagedReplies,
      run,
      account: this.answerBudget.accountFor(run, target.name),
    });
  }

  /** A subscription wired to this backend's pairing store, protocol check, limiter and registry. */
  private newSubscription(
    checked: CheckedCall & { readonly target: PairedTarget },
    startTimeoutMs: number,
    onEvent: (event: BackendSubscriptionEvent) => void,
  ): NativeSubscription {
    const { target, context } = checked;
    const subscription: NativeSubscription = new NativeSubscription(
      { method: checked.method, params: checked.params, context, startTimeoutMs },
      {
        client: this.client,
        prepare: (signal) =>
          this.prepareDial(target, context, { timeoutMs: startTimeoutMs, signal }),
        withDialSlot: (open, signal) => this.limiter.run(target.name, open, signal),
        onConnectionLost: () => this.compatCheck.forget(target.name),
        noteRuntimeId: (runtimeId) => this.compatCheck.noteRuntimeId(target.name, runtimeId),
        limits: this.limits,
        pacer: this.pacerFor(target.name),
        frameLimits: this.options.frameLimits ?? DEFAULT_FRAME_LIMITS,
        onEvent,
        onFinished: () => this.subscriptions.release(target.name, subscription),
      },
    );
    return subscription;
  }

  /** The target's frame pacer, made on first use. */
  private pacerFor(target: string): FramePacer {
    const existing = this.pacers.get(target);
    if (existing !== undefined) {
      return existing;
    }
    const clock = this.options.pacerClock ?? SYSTEM_PACER_CLOCK;
    const pacer = new FramePacer(DEFAULT_TURN_SETTINGS, clock);
    this.pacers.set(target, pacer);
    return pacer;
  }

  /**
   * Reads the target's connection and passes the protocol check, before a subscription dials, as
   * often as the stream reconnects. The check reads its answer in a run of its own, like a call's
   * check (see {@link checkProtocol}), closed before the stream dials.
   */
  private prepareDial(
    target: PairedTarget,
    context: TargetContext,
    options: DeadlineOptions,
  ): Promise<PreparedDial> {
    return this.withDeadline(options, context, async (deadline) => {
      const connection = this.connections.resolve(target, context);
      const checkRun = this.turns.open(deadline.signal);
      try {
        const channel = this.pairedChannel(target, connection, checkRun);
        const runtimeId = await this.compatCheck.ensureCompatible(channel, deadline, context);
        return { connection, runtimeId };
      } finally {
        checkRun.close();
      }
    });
  }

  /** Runs work under a deadline, mapping whatever it throws. */
  private async withDeadline<Value>(
    options: DeadlineOptions,
    context: CallContext,
    work: (deadline: CallDeadline) => Promise<Value>,
  ): Promise<Value> {
    const deadline = new CallDeadline(options.timeoutMs, options.signal);
    try {
      return await work(deadline);
    } catch (error) {
      // Cancelled after Orca answered, while its answer waited for a turn: the call took effect.
      if (isAnswerCancelledError(error)) {
        throw error;
      }
      // Stopped while the request still waited for a slot: nothing reached the target.
      if (error instanceof RequestNotSentError) {
        throw deadline.notSentError(context);
      }
      // An answer Orca gave and that failed to read keeps its own error, whatever the clock says.
      throw deadline.hasEnded(error) ? deadline.abortError(context) : mapThrown(error, context);
    } finally {
      deadline.dispose();
    }
  }

  /** A request's deadline inputs. */
  private deadlineOptions(request: BackendRequest): DeadlineOptions {
    const timeoutMs = request.options?.timeoutMs ?? this.options.defaults.timeoutMs;
    return { timeoutMs, signal: request.options?.signal };
  }
}

/**
 * Opens a subscription. The caller's signal cancels the opening only: a failure or cancellation
 * closes the subscription before throwing, and the listener is removed once it settles.
 */
async function openOrClose(
  subscription: NativeSubscription,
  signal: AbortSignal | undefined,
  context: CallContext,
): Promise<void> {
  const cancel = () => void subscription.close();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    await subscription.open();
  } catch (error) {
    await subscription.close();
    throw signal?.aborted ? callError(context, "cancelled") : mapThrown(error, context);
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

/** Drops a message. */
function ignore(): void {}
