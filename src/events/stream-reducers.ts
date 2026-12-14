import { toKeyword } from "../policy/access/untrusted-text.js";
import type { ServerStreamName } from "../policy/gate.js";
import { jsonBytes, type ReducedEvent } from "./journal-types.js";
import {
  reduceDismissal,
  reduceNotification,
  reduceRemovedSessions,
  reduceSessionSummary,
  reduceTabsFrame,
} from "./stream-schemas.js";

/**
 * Turns what a stream sends into the events the journal keeps: one or more reduced events per
 * Orca event, each within the per-event size cap. A kind this server does not model is kept as its
 * kind alone, with no payload.
 */

/** What one Orca event comes to. */
export interface Reduction {
  /**
   * True for the event a stream sends first on every subscription (`snapshot`, `snapshots`,
   * `ready`): a second one on the same subscription means the connection was restored.
   */
  readonly isOpening: boolean;
  /** The events to keep, oldest first; none for an event that carries nothing to keep. */
  readonly events: readonly ReducedEvent[];
}

/** Marks an event whose list was cut to fit; the number says how many items were left out. */
export const OMITTED_COUNT_FIELD = "omittedCount";

/** Marks an event that did not fit even without its list, and was kept as its kind alone. */
export const TRUNCATED_FIELD = "truncated";

/**
 * The room the journal's header takes in a stored event: its sequence (16 digits at most), target
 * name (63 characters at most), stream name, receive time and their keys come to under 200 bytes,
 * so an event fitted to the cap less this stays within the cap once stored.
 */
export const EVENT_HEADER_BYTES = 256;

/** Nothing to keep. */
const NOTHING: Reduction = { isOpening: false, events: [] };

/** One event's `type`, or `undefined` when it has none. */
function typeOf(data: unknown): string | undefined {
  if (typeof data !== "object" || data === null) {
    return undefined;
  }
  const type = (data as Record<string, unknown>).type;
  return typeof type === "string" ? type : undefined;
}

/** A modelled event whose fields did not have the promised shape: its kind alone. */
function kindOnly(kind: string, fields: Record<string, unknown> | undefined): ReducedEvent {
  return fields === undefined ? { kind } : { kind, ...fields };
}

/** An event this server does not model: its kind alone, or `unknown` when it has none. */
function unmodelled(data: unknown): Reduction {
  const type = typeOf(data);
  return { isOpening: false, events: [{ kind: type === undefined ? "unknown" : toKeyword(type) }] };
}

/**
 * `agentSession.subscribeStatus`: a full `snapshot` opens every subscription
 * (`structured-agent-session-status-feed.ts:75-78`); a naming-only snapshot (it has
 * `namingActiveSessionIds`, `structured-agent-session-status-feed-deps.ts:98-117`) carries no
 * session and is not kept. Then `status` and `removed`.
 */
function reduceStatusStream(data: unknown): Reduction {
  const record = data as Record<string, unknown>;
  switch (typeOf(data)) {
    case "snapshot":
      return Object.hasOwn(record, "namingActiveSessionIds") ? NOTHING : statusSnapshot(record);
    case "status":
      return {
        isOpening: false,
        events: [kindOnly("status", reduceSessionSummary(record.session))],
      };
    case "removed":
      return { isOpening: false, events: [kindOnly("removed", reduceRemovedSessions(data))] };
    default:
      return unmodelled(data);
  }
}

/** The full snapshot: every chat's status. */
function statusSnapshot(record: Record<string, unknown>): Reduction {
  const sessions = Array.isArray(record.sessions) ? record.sessions : [];
  const reduced = sessions.map(reduceSessionSummary).filter((session) => session !== undefined);
  return { isOpening: true, events: [{ kind: "snapshot", sessions: reduced }] };
}

/**
 * `session.tabs.subscribeAll`: a `snapshots` event with one frame per worktree opens every
 * subscription (`session-tabs-inventory.ts:271-279`), kept as one `snapshot` event per frame; then
 * one whole `updated` frame per worktree change.
 */
function reduceTabsStream(data: unknown): Reduction {
  const record = data as Record<string, unknown>;
  switch (typeOf(data)) {
    case "snapshots": {
      const frames = Array.isArray(record.snapshots) ? record.snapshots : [];
      return {
        isOpening: true,
        events: frames.map((frame) => kindOnly("snapshot", reduceTabsFrame(frame))),
      };
    }
    case "updated":
      return { isOpening: false, events: [kindOnly("updated", reduceTabsFrame(data))] };
    default:
      return unmodelled(data);
  }
}

/**
 * `notifications.subscribe`: a `ready` event opens every subscription
 * (`notifications.ts:81`) and carries nothing to keep; then `notification` and `dismiss`.
 */
function reduceNotificationStream(data: unknown): Reduction {
  switch (typeOf(data)) {
    case "ready":
      return { isOpening: true, events: [] };
    case "notification":
      return { isOpening: false, events: [kindOnly("notification", reduceNotification(data))] };
    case "dismiss":
      return { isOpening: false, events: [kindOnly("dismiss", reduceDismissal(data))] };
    default:
      return unmodelled(data);
  }
}

/** Each stream's reducer. */
const REDUCERS: Readonly<Record<ServerStreamName, (data: unknown) => Reduction>> = {
  agentStatus: reduceStatusStream,
  sessionTabs: reduceTabsStream,
  notifications: reduceNotificationStream,
};

/**
 * Reduces one event a stream sent. The events are not cut to the per-event cap: the agent status
 * view reads them whole, and the journal fits each to the cap as it stores it
 * ({@link fitStoredEvent}).
 *
 * @param stream - The stream that sent it.
 * @param data - The event's payload, already content-redacted by the backend.
 * @returns Whether it opens a subscription, and the events to keep.
 */
export function reduceStreamData(stream: ServerStreamName, data: unknown): Reduction {
  return REDUCERS[stream](data);
}

/**
 * Fits an event to be stored within the per-event cap, leaving room for the header the journal
 * adds ({@link EVENT_HEADER_BYTES}).
 *
 * @param event - The reduced event.
 * @param maxEventBytes - The largest stored event, header included; at least 1 KiB.
 * @returns The event, within the cap once stored.
 */
export function fitStoredEvent(event: ReducedEvent, maxEventBytes: number): ReducedEvent {
  return fitEvent(event, maxEventBytes - EVENT_HEADER_BYTES);
}

/** The list field an event may be cut by. */
const LIST_FIELDS = ["tabs", "sessions"] as const;

/**
 * Fits an event within the cap: as it is, or with items dropped from the end of its list (and
 * counted in {@link OMITTED_COUNT_FIELD}), or as its kind alone, marked {@link TRUNCATED_FIELD}.
 *
 * @param event - The reduced event.
 * @param maxBytes - The cap.
 * @returns The event, within the cap.
 */
export function fitEvent(event: ReducedEvent, maxBytes: number): ReducedEvent {
  if (jsonBytes(event) <= maxBytes) {
    return event;
  }
  const field = LIST_FIELDS.find((name) => Array.isArray(event[name]));
  const cut = field === undefined ? undefined : cutList(event, field, maxBytes);
  return cut ?? { kind: event.kind, [TRUNCATED_FIELD]: true };
}

/**
 * The event with the fewest items dropped from the end of its list that fits, if any does. Fewer
 * items never make an event larger, so the count kept is found by halving.
 */
function cutList(event: ReducedEvent, field: string, maxBytes: number): ReducedEvent | undefined {
  const items = event[field] as readonly unknown[];
  const keeping = (kept: number): ReducedEvent => ({
    ...event,
    [field]: items.slice(0, kept),
    [OMITTED_COUNT_FIELD]: items.length - kept,
  });
  if (jsonBytes(keeping(0)) > maxBytes) {
    return undefined;
  }
  let fits = 0;
  let tooMany = items.length;
  while (tooMany - fits > 1) {
    const middle = Math.floor((fits + tooMany) / 2);
    if (jsonBytes(keeping(middle)) <= maxBytes) {
      fits = middle;
    } else {
      tooMany = middle;
    }
  }
  return keeping(fits);
}

/**
 * Drops a worktree's tab frame that, once reduced, is identical to the last one kept for it: Orca
 * sends a frame for every change to its tab graph, and most differ only in fields not kept. It
 * remembers one frame per worktree of one subscription: a worktree's entry goes when the worktree
 * is removed, and every entry goes when the stream sends its opening snapshot again.
 */
export class RepeatedFrameFilter {
  private readonly lastFrames = new Map<string, string>();

  /**
   * Filters one reduction of the tab stream.
   *
   * @param reduction - What one event came to.
   * @returns The same reduction without repeated `updated` frames.
   */
  filter(reduction: Reduction): Reduction {
    if (reduction.isOpening) {
      this.lastFrames.clear();
    }
    const events = reduction.events.filter((event) => this.isKept(event));
    return { isOpening: reduction.isOpening, events };
  }

  /** Keeps a frame unless it repeats its worktree's last one; a frame with no worktree is kept. */
  private isKept(event: ReducedEvent): boolean {
    if (typeof event.worktreeId !== "string") {
      return true;
    }
    const frame = JSON.stringify({ ...event, kind: undefined });
    const isRepeated = event.kind === "updated" && this.lastFrames.get(event.worktreeId) === frame;
    if (event.removed === true) {
      this.lastFrames.delete(event.worktreeId);
    } else {
      this.lastFrames.set(event.worktreeId, frame);
    }
    return !isRepeated;
  }
}
