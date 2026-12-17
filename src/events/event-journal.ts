import type { Logger } from "pino";
import { formatOperationAddress } from "../catalog/operation.js";
import type { PairedTarget, Target, TargetName } from "../fleet/target.js";
import {
  type PolicyDenialReason,
  type PolicyDenied,
  type PolicyGate,
  SERVER_STREAM_NAMES,
  SERVER_STREAMS,
  type ServerStreamName,
  type StreamReadCount,
} from "../policy/gate.js";
import type { TransportMode } from "../policy/tier.js";
import { type AgentStatusItem, AgentStatusView, type ViewUpdate } from "./agent-status-view.js";
import { createJournalCursor, type JournalPositions, readJournalCursor } from "./journal-cursor.js";
import {
  authorizeReads,
  type CollectedRecords,
  type DeniedStream,
  fitRecords,
  type TargetAccess,
  type TargetRead,
  windowRecords,
} from "./journal-reads.js";
import { JournalStore } from "./journal-store.js";
import type {
  GapReason,
  JournalEvent,
  JournalGap,
  JournalSettings,
  StreamCaller,
  StreamState,
} from "./journal-types.js";
import { fitStoredEvent } from "./stream-reducers.js";
import { untrustedIdOf } from "./stream-schemas.js";
import type { StreamSink } from "./stream-watch.js";
import { type TargetWatch, WATCH_LIMIT_MESSAGE, WatchedTargets } from "./watched-targets.js";

/** Said of `local`, whose runtime socket answers single calls only. */
export const LOCAL_UNAVAILABLE_MESSAGE =
  "Live events need a paired target: the local Orca runtime's socket answers single calls only.";

/** The log line for a table stream this server's policy does not open; written once per stream. */
export const STREAM_REFUSED_LOG_MESSAGE =
  "A live-event stream is not opened: the policy refused it";

/** The most recent notifications kept per target in `orca://notifications`. */
export const MAX_RECENT_NOTIFICATIONS = 50;

/** Which live resource a change touches. */
export type JournalFeed = "agents" | "notifications";

/** The feed each stream's events change. */
const FEED_OF_STREAM: Readonly<Record<ServerStreamName, JournalFeed>> = {
  agentStatus: "agents",
  sessionTabs: "agents",
  notifications: "notifications",
};

/** The streams the agent status is made from. */
const STATUS_STREAMS: readonly ServerStreamName[] = ["agentStatus", "sessionTabs"];

/** The stream notifications come from. */
const NOTIFICATION_STREAMS: readonly ServerStreamName[] = ["notifications"];

/** One stream's state on one target, as a read reports it. */
export type StreamReport = { readonly stream: ServerStreamName; readonly operation: string } & (
  | StreamState
  | { readonly state: "denied"; readonly reason: PolicyDenialReason; readonly message: string }
);

/** Why a target is not read. */
export interface TargetError {
  /** `unavailable` for `local`; `watch_limit` past the cap; `policy_denied` when no stream may be read. */
  readonly code: "unavailable" | "watch_limit" | "policy_denied";
  readonly message: string;
  readonly reason?: PolicyDenialReason;
}

/** One target, as a read reports it. */
export interface TargetReport {
  readonly target: TargetName;
  readonly watched: boolean;
  readonly streams: readonly StreamReport[];
  readonly error?: TargetError;
}

/** A read of the journal's events. */
export interface EventsReadRequest {
  readonly caller: StreamCaller;
  /** The targets to read, from the caller's registry; `local` is reported unavailable. */
  readonly targets: readonly Target[];
  /** The cursor a previous read returned. */
  readonly cursor?: string;
  /** The most events to return; at least 1. */
  readonly limit: number;
  /**
   * Every target the caller may name, when it named fewer: positions the cursor holds for these
   * are kept in the next cursor. `targets` by default.
   */
  readonly visibleTargets?: readonly Target[];
  /**
   * Whether an answer fits what the caller can send; the read returns the largest page that
   * does, skipping (and counting) an event too large to fit alone. Every answer fits by default.
   */
  readonly fits?: (answer: EventsReadResult) => boolean;
}

/** What a read of the journal's events found. */
export interface EventsReadResult {
  readonly events: readonly JournalEvent[];
  readonly gaps: readonly (JournalGap & { readonly sequence?: number })[];
  readonly cursor: string;
  readonly more: boolean;
  /** Events skipped because each alone is larger than the answer may be. */
  readonly omittedCount?: number;
  readonly targets: readonly TargetReport[];
}

/** A read of one of the journal's views. */
export interface ViewReadRequest {
  readonly caller: StreamCaller;
  readonly targets: readonly Target[];
}

/** The latest status of every agent the caller may see. */
export interface AgentStatusResult {
  readonly agents: readonly AgentStatusItem[];
  /** Agents a target had past the per-target cap. */
  readonly omittedCount: number;
  readonly targets: readonly TargetReport[];
}

/** The recent notifications the caller may see. */
export interface NotificationsResult {
  readonly notifications: readonly JournalEvent[];
  readonly targets: readonly TargetReport[];
}

/** What the journal is made from. */
export interface EventJournalOptions {
  /** The policy gate: the only way the journal reaches Orca. */
  readonly gate: PolicyGate;
  /** The transport this process serves. */
  readonly mode: TransportMode;
  readonly settings: JournalSettings;
  readonly logger: Logger;
  /** Milliseconds since the epoch; `Date.now` by default. */
  readonly clock?: () => number;
  /** This process's id in cursors; a fresh random one by default. */
  readonly epoch?: string;
}

/** What one page's answer is made from. */
interface AnswerParts {
  readonly request: EventsReadRequest;
  readonly cursor: JournalPositions | undefined;
  readonly prepared: PreparedRead;
  readonly reads: readonly TargetRead[];
  readonly page: CollectedRecords;
}

/** What a caller may read on the targets a read names, and the report of each. */
interface PreparedRead {
  readonly readable: readonly TargetAccess[];
  readonly reports: readonly TargetReport[];
}

/**
 * The live-event journal: the server's own subscriptions to a fixed set of Orca streams on the
 * paired targets callers ask about, and what they delivered, in memory and bounded. Created once
 * per process and closed on shutdown before the backends and the audit log.
 *
 * It reaches Orca only by opening and reopening subscriptions through the policy gate's seam, and
 * only when a read asks: no timer in it calls anything. Every read is authorized for its caller,
 * target by target and stream by stream, and recorded in the audit log before anything is
 * returned: a read the audit log cannot record returns nothing. A read changes no reader's
 * position (that is the cursor it returns), so a refused read skips no event.
 */
export class EventJournal {
  private readonly store: JournalStore;
  private readonly view = new AgentStatusView();
  private readonly watched: WatchedTargets;
  private readonly listeners = new Set<(feed: JournalFeed) => void>();
  private readonly loggedRefusals = new Set<ServerStreamName>();

  /**
   * @param options - The gate, the transport, the settings, the logger, and a clock and an epoch.
   */
  constructor(private readonly options: EventJournalOptions) {
    const clock = options.clock ?? Date.now;
    const limits = {
      maxCount: options.settings.maxEventsPerTarget,
      maxBytes: options.settings.maxBytesPerTarget,
    };
    this.store = new JournalStore(limits, {
      clock,
      ...(options.epoch === undefined ? {} : { epoch: options.epoch }),
    });
    this.watched = new WatchedTargets({
      gate: options.gate,
      mode: options.mode,
      settings: options.settings,
      clock,
      sink: this.sink(),
    });
  }

  /**
   * Reads the events after a cursor. Without one, starts watching the targets and answers no
   * events and a cursor for now.
   *
   * @param request - The caller, the targets, the cursor and the limit.
   * @returns Events oldest first, gaps, a cursor, whether more remain, and each target's state.
   * @throws CursorError when the cursor is malformed or forged.
   * @throws AuditUnavailableError when the audit log cannot record the read: nothing is returned,
   *   not even a cursor, so the same cursor reads the same events later.
   */
  async read(request: EventsReadRequest): Promise<EventsReadResult> {
    const cursor = readJournalCursor(request.cursor, this.store);
    const prepared = await this.prepare(request, SERVER_STREAM_NAMES);
    const reads = prepared.readable.map((access) => this.targetRead(access, cursor));
    const window = windowRecords(this.store, reads);
    const answer = (page: CollectedRecords) =>
      this.answer({ request, cursor, prepared, reads, page });
    const page = fitRecords(window, {
      limit: request.limit,
      fits: (candidate) => request.fits?.(answer(candidate)) ?? true,
    });
    await this.record(request.caller, page.counts);
    return answer(page);
  }

  /** The answer for one page of a read: its events, gaps, cursor and target reports. */
  private answer(parts: AnswerParts): EventsReadResult {
    const { request, cursor, prepared, reads, page } = parts;
    const restartGaps =
      cursor?.isFromThisProcess === false ? reads.map((read) => restartGap(read.target)) : [];
    const advanced = reads.map(
      (read) => [read.target, Math.max(read.position, page.through)] as const,
    );
    const carried = this.carriedPositions(cursor, request.visibleTargets ?? request.targets);
    return {
      events: page.events,
      gaps: [...restartGaps, ...page.gaps],
      cursor: createJournalCursor(this.store.epoch, new Map([...carried, ...advanced])),
      more: page.more,
      ...(page.omittedCount > 0 ? { omittedCount: page.omittedCount } : {}),
      targets: prepared.reports,
    };
  }

  /**
   * The latest status of every agent on the targets, from the streams the caller may read.
   *
   * @param request - The caller and the targets.
   * @returns The agents and each target's state.
   * @throws AuditUnavailableError when the audit log cannot record the read.
   */
  async readAgentStatus(request: ViewReadRequest): Promise<AgentStatusResult> {
    const prepared = await this.prepare(request, STATUS_STREAMS);
    const agents = prepared.readable.flatMap((access) =>
      this.view.list(access.target.name, access.allowed),
    );
    const omittedCount = prepared.readable.reduce(
      (sum, access) => sum + this.view.omittedCount(access.target.name),
      0,
    );
    await this.record(request.caller, countItems(prepared.readable, agents));
    return { agents, omittedCount, targets: prepared.reports };
  }

  /**
   * The recent notifications on the targets that are still shown (not dismissed), newest last.
   *
   * @param request - The caller and the targets.
   * @returns The notifications and each target's state.
   * @throws AuditUnavailableError when the audit log cannot record the read.
   */
  async readNotifications(request: ViewReadRequest): Promise<NotificationsResult> {
    const prepared = await this.prepare(request, NOTIFICATION_STREAMS);
    const notifications = prepared.readable
      .filter((access) => access.allowed.includes("notifications"))
      .flatMap((access) => this.recentNotifications(access.target.name));
    await this.record(request.caller, countItems(prepared.readable, notifications));
    return { notifications, targets: prepared.reports };
  }

  /**
   * Calls a listener whenever events arrive that change a live resource.
   *
   * @param listener - Told which feed changed.
   * @returns A function that removes the listener.
   */
  onChange(listener: (feed: JournalFeed) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Closes every subscription; nothing is watched or opened after. */
  async close(): Promise<void> {
    this.listeners.clear();
    await this.watched.closeAll();
  }

  /** Authorizes the caller, then watches the paired targets it may read, and reports each target. */
  private async prepare(
    request: ViewReadRequest,
    streams: readonly ServerStreamName[],
  ): Promise<PreparedRead> {
    const paired = request.targets.filter(
      (target): target is PairedTarget => target.kind === "paired",
    );
    const accesses = await authorizeReads(this.options.gate, request.caller, {
      targets: paired,
      streams,
    });
    const results = await Promise.all(accesses.map((access) => this.prepareTarget(access)));
    const reports = request.targets.flatMap((target) =>
      target.kind === "local"
        ? [localReport(target.name)]
        : (results.find((result) => result.report?.target === target.name)?.report ?? []),
    );
    return {
      readable: results.flatMap((result) =>
        result.readable === undefined ? [] : [result.readable],
      ),
      reports,
    };
  }

  /** One paired target: left out, refused, past the cap, or watched and readable. */
  private async prepareTarget(
    access: TargetAccess,
  ): Promise<{ readonly report?: TargetReport; readonly readable?: TargetAccess }> {
    const name = access.target.name;
    if (
      access.allowed.length === 0 &&
      access.denied.every((denied) => denied.reason === "target_not_allowed")
    ) {
      // Not a target this caller may know of: it appears nowhere in the answer.
      return {};
    }
    if (access.allowed.length === 0) {
      return { report: deniedTarget(access, this.watched.isWatched(name)) };
    }
    const watch = await this.watched.watch(access.target);
    if (watch === undefined) {
      const error = { code: "watch_limit", message: WATCH_LIMIT_MESSAGE } as const;
      return { report: { target: name, watched: false, streams: [], error } };
    }
    return {
      report: { target: name, watched: true, streams: streamReports(access, watch) },
      readable: access,
    };
  }

  /** Where a target's read starts: the cursor's position, or now for a target new to the reader. */
  private targetRead(access: TargetAccess, cursor: JournalPositions | undefined): TargetRead {
    const name = access.target.name;
    if (cursor?.isFromThisProcess === false) {
      return { target: name, streams: access.allowed, position: 0 };
    }
    const position = cursor?.positions.get(name) ?? this.store.latest;
    return { target: name, streams: access.allowed, position };
  }

  /**
   * The cursor's positions for targets this read did not return, kept in the next cursor so a
   * later read of such a target resumes where it left off instead of at now. Only targets the
   * caller may name and the journal watches are kept: a forged cursor cannot learn which other
   * names are watched, and the cursor stays within the watched-target cap.
   */
  private carriedPositions(
    cursor: JournalPositions | undefined,
    visible: readonly Target[],
  ): [TargetName, number][] {
    const names = new Set(visible.map((target) => target.name));
    const entries = cursor?.isFromThisProcess === true ? [...cursor.positions] : [];
    return entries.filter(([target]) => names.has(target) && this.watched.isWatched(target));
  }

  /** A target's notifications still shown, at most the most recent few. */
  private recentNotifications(target: TargetName): JournalEvent[] {
    const events = (this.store.ring(target)?.after(0) ?? []).flatMap((record) =>
      record.type === "event" && record.event.stream === "notifications" ? [record.event] : [],
    );
    // A dismissal or a notification with no id kept matches the others with none, as before.
    const dismissed = new Set(
      events
        .filter((event) => event.kind === "dismiss")
        .map((event) => untrustedIdOf(event, "notificationId")),
    );
    const shown = events.filter(
      (event) =>
        event.kind === "notification" && !dismissed.has(untrustedIdOf(event, "notificationId")),
    );
    return shown.slice(-MAX_RECENT_NOTIFICATIONS);
  }

  /**
   * Records an allowed read; called before the read returns anything.
   *
   * @throws AuditUnavailableError when the audit log cannot record it.
   */
  private async record(caller: StreamCaller, reads: readonly StreamReadCount[]): Promise<void> {
    await this.options.gate.recordStreamRead({
      auth: caller.auth,
      tool: caller.tool,
      origin: caller.origin,
      reads,
    });
  }

  /** Where the streams' events, gaps and refusals go. */
  private sink(): StreamSink {
    return {
      received: (update) => this.receive(update),
      gap: (update) => {
        this.store.appendGap({
          target: update.target,
          stream: update.stream,
          reason: update.reason,
        });
        markStaleOn(this.view, update);
        this.notify(FEED_OF_STREAM[update.stream]);
      },
      refused: (update) => this.logRefusal(update),
    };
  }

  /**
   * Stores one Orca event's reduced events and updates the agent status; tells the listeners only
   * when something was stored, so an opening event that carries nothing changes nothing.
   */
  private receive(update: ViewUpdate): void {
    for (const event of update.reduction.events) {
      const stored = fitStoredEvent(event, this.options.settings.maxEventBytes);
      this.store.appendEvent(update.target, update.stream, stored);
    }
    this.view.apply(update);
    if (update.reduction.events.length > 0) {
      this.notify(FEED_OF_STREAM[update.stream]);
    }
  }

  /** Logs a stream the policy refused to open, once per stream for the life of the process. */
  private logRefusal(update: {
    readonly stream: ServerStreamName;
    readonly decision: PolicyDenied;
  }): void {
    if (this.loggedRefusals.has(update.stream)) {
      return;
    }
    this.loggedRefusals.add(update.stream);
    const operation = formatOperationAddress(SERVER_STREAMS[update.stream].operation);
    this.options.logger.warn(
      { stream: update.stream, operation, reason: update.decision.reason },
      STREAM_REFUSED_LOG_MESSAGE,
    );
  }

  /** Tells every listener a feed changed. */
  private notify(feed: JournalFeed): void {
    for (const listener of this.listeners) {
      listener(feed);
    }
  }
}

/** A gap for a cursor from another run of the server. */
function restartGap(target: TargetName): JournalGap {
  return { target, reason: "restarted" satisfies GapReason };
}

/** `local`'s report: never watched. */
function localReport(target: TargetName): TargetReport {
  return {
    target,
    watched: false,
    streams: [],
    error: { code: "unavailable", message: LOCAL_UNAVAILABLE_MESSAGE },
  };
}

/** A target the caller may read no stream of: why, as its first refusal says. */
function deniedTarget(access: TargetAccess, isWatched: boolean): TargetReport {
  const first = access.denied[0] as DeniedStream;
  return {
    target: access.target.name,
    watched: isWatched,
    streams: deniedReports(access),
    error: { code: "policy_denied", reason: first.reason, message: first.message },
  };
}

/** The address of a stream, as a report shows it. */
function operationOf(stream: ServerStreamName): string {
  return formatOperationAddress(SERVER_STREAMS[stream].operation);
}

/** The streams the caller may not read on a target. */
function deniedReports(access: TargetAccess): StreamReport[] {
  return access.denied.map((denied) => ({
    ...denied,
    operation: operationOf(denied.stream),
    state: "denied" as const,
  }));
}

/** Every stream's report on a watched target: its state, or why the caller may not read it. */
function streamReports(access: TargetAccess, watch: TargetWatch): StreamReport[] {
  const allowed = access.allowed.map((stream) => ({
    stream,
    operation: operationOf(stream),
    ...watch.state(stream),
  }));
  return [...allowed, ...deniedReports(access)];
}

/** A gap that leaves what a stream reported stale. */
function markStaleOn(
  view: AgentStatusView,
  update: {
    readonly target: TargetName;
    readonly stream: ServerStreamName;
    readonly reason: GapReason;
  },
): void {
  if (update.reason !== "reconnected") {
    view.markStale(update.target, update.stream);
  }
}

/** How many of the items each readable target's streams gave. */
function countItems(
  readable: readonly TargetAccess[],
  items: readonly { readonly target: TargetName; readonly stream: ServerStreamName }[],
): StreamReadCount[] {
  return readable.flatMap((access) =>
    access.allowed.map((stream) => ({
      target: access.target.name,
      stream,
      eventCount: items.filter(
        (item) => item.target === access.target.name && item.stream === stream,
      ).length,
    })),
  );
}
