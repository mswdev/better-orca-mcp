import { createHash } from "node:crypto";
import { toKeyword } from "../policy/access/untrusted-text.js";
import type { ServerStreamName } from "../policy/gate.js";
import { WITHHELD, WITHHELD_TOO_LONG } from "../redaction.js";
import { jsonBytes, type ReducedEvent } from "./journal-types.js";
import {
  reduceDismissal,
  reduceNotification,
  reduceRemovedSessions,
  reduceSessionSummary,
  reduceTabsFrame,
  untrustedIdOf,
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

/** The kind of the event that stands for a frame withheld as too large to check. */
export const WITHHELD_KIND = "withheld";

/** The one key of the redactor's stand-in for a value withheld whole. */
const WITHHELD_KEY = "withheld";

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
  const withheld = withheldEvent(data);
  return withheld === undefined ? REDUCERS[stream](data) : { isOpening: false, events: [withheld] };
}

/** Why the backend withheld a frame, by the marker its stand-in holds, in this server's words. */
const WITHHELD_REASONS: ReadonlyMap<unknown, { reason: string; message: string }> = new Map([
  [
    WITHHELD,
    {
      reason: "too_many_rows",
      message:
        "Orca sent an event with more rows than this server checks for secrets: it was left out.",
    },
  ],
  [
    WITHHELD_TOO_LONG,
    {
      reason: "too_long",
      message: "Orca sent an event longer than this server checks for secrets: it was left out.",
    },
  ],
]);

/**
 * The event for a frame the backend withheld whole, as its redactor's stand-in
 * (`{ withheld: marker }`, `redactValue` in `src/redaction.ts`), or `undefined` for any other frame.
 * Only the two markers count: nothing of the frame is kept, and the words are this server's.
 */
function withheldEvent(data: unknown): ReducedEvent | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return undefined;
  }
  const keys = Object.keys(data);
  const why =
    keys.length === 1
      ? WITHHELD_REASONS.get((data as Record<string, unknown>)[WITHHELD_KEY])
      : undefined;
  return why === undefined ? undefined : { kind: WITHHELD_KIND, ...why };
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
 * The most worktrees one tab subscription's {@link RepeatedFrameFilter} remembers; past it the
 * worktree whose frame came least recently is forgotten first. An honest runtime has as many
 * worktrees as its projects hold (the agent view keeps 500 agents per target), and forgetting one
 * costs at most one repeated frame journalled again for it. A runtime that names a new worktree in
 * every frame only ever replaces the oldest entry.
 */
export const MAX_REMEMBERED_WORKTREES = 512;

/** The digest each entry keeps, of a worktree id and of a frame: fixed size, whatever the input. */
const DIGEST_ALGORITHM = "sha256";

/** SHA-256 of a text, as base64: 44 characters, whatever the text's length. */
function digestOf(text: string): string {
  return createHash(DIGEST_ALGORITHM).update(text).digest("base64");
}

/**
 * Drops a worktree's tab frame that, once reduced, is identical to the last one kept for it: Orca
 * sends a frame for every change to its tab graph, and most differ only in fields not kept. It
 * remembers one frame per worktree of one subscription, as a digest of the worktree id and a
 * digest of the frame, for at most {@link MAX_REMEMBERED_WORKTREES} worktrees: a worktree's entry
 * goes when the worktree is removed or when it is the least recently seen one past the bound, and
 * every entry goes when the stream sends its opening snapshot again. Each entry is two 44-character
 * strings, so what one filter holds does not grow with the frames or the ids a runtime sends.
 */
export class RepeatedFrameFilter {
  /** Worktree id digest to frame digest, least recently seen first. */
  private readonly lastFrames = new Map<string, string>();

  /** How many worktrees it remembers now; at most {@link MAX_REMEMBERED_WORKTREES}. */
  get rememberedCount(): number {
    return this.lastFrames.size;
  }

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
    const worktreeId = untrustedIdOf(event, "worktreeId");
    if (worktreeId === undefined) {
      return true;
    }
    const worktree = digestOf(worktreeId);
    const frame = digestOf(JSON.stringify({ ...event, kind: undefined }));
    const isRepeated = event.kind === "updated" && this.lastFrames.get(worktree) === frame;
    this.lastFrames.delete(worktree);
    if (event.removed !== true) {
      this.remember(worktree, frame);
    }
    return !isRepeated;
  }

  /** Remembers a worktree's frame as the most recent, forgetting the oldest past the bound. */
  private remember(worktree: string, frame: string): void {
    this.lastFrames.set(worktree, frame);
    if (this.lastFrames.size > MAX_REMEMBERED_WORKTREES) {
      // A Map iterates in insertion order, and each frame re-inserts its worktree, so the first
      // key is the worktree seen least recently.
      const oldest = this.lastFrames.keys().next().value as string;
      this.lastFrames.delete(oldest);
    }
  }
}
