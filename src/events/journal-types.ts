import type { Env } from "../config/env.js";
import type { TargetName } from "../fleet/target.js";
import type { AuthContext } from "../policy/auth-context.js";
import type { PolicyDenialReason, RequestOrigin, ServerStreamName } from "../policy/gate.js";
import type { TransportMode } from "../policy/tier.js";

/**
 * The live-event journal's shared vocabulary: what it stores, what a gap is, what state a stream
 * is in, and its settings.
 */

/** Why events may be missing between two reads. */
export const GAP_REASONS = [
  "reconnected",
  "runtime_changed",
  "ended",
  "evicted",
  "restarted",
  "overloaded",
] as const;

/** One of {@link GAP_REASONS}. */
export type GapReason = (typeof GAP_REASONS)[number];

/** What each gap means, in words a client can show. */
export const GAP_MESSAGES: Readonly<Record<GapReason, string>> = {
  reconnected:
    "The stream's connection dropped and was restored: events in between may be missing, and the stream sent its current state again.",
  runtime_changed:
    "The target's Orca restarted: what was read before may be stale, and events in between may be missing.",
  ended: "The stream ended: events after this are missing until it is opened again.",
  evicted:
    "Older events were dropped to keep the journal within its bounds: some events after the cursor are gone.",
  restarted:
    "The cursor came from an earlier run of this server: events from before this run are gone.",
  overloaded:
    "The target's Orca sent this stream's events faster than this server can check them for secrets, so the stream was ended: events after this are missing until a later read opens it again.",
};

/** Events may be missing here. */
export interface JournalGap {
  readonly target: TargetName;
  /** The stream, when the gap is one stream's; absent when it is the whole target's. */
  readonly stream?: ServerStreamName;
  readonly reason: GapReason;
}

/** One event as a stream's reducer keeps it: its kind and the fields its stream promises. */
export type ReducedEvent = { readonly kind: string } & Readonly<Record<string, unknown>>;

/** What every stored event starts with. */
export interface EventHeader {
  /** Its place in this process's journal, across every target: later events have larger ones. */
  readonly sequence: number;
  readonly target: TargetName;
  readonly stream: ServerStreamName;
  readonly kind: string;
  /** When this server received it, as an ISO 8601 time. */
  readonly receivedAt: string;
}

/** One stored event: its header and its reduced fields. */
export type JournalEvent = EventHeader & Readonly<Record<string, unknown>>;

/** One entry of a target's ring: an event, or a gap that happened at that point. */
export type JournalRecord =
  | {
      readonly type: "event";
      readonly sequence: number;
      readonly bytes: number;
      readonly event: JournalEvent;
    }
  | {
      readonly type: "gap";
      readonly sequence: number;
      readonly bytes: number;
      readonly gap: JournalGap;
    };

/**
 * The state of one stream on one watched target.
 * - `live`: open.
 * - `ended`: it ended or failed (`reason` is `orca_ended` or an error code); when `willRetry`, a
 *   later read opens it again once the retry interval has passed.
 * - `refused`: this server's policy does not open it (an unclassified stream, a deny pattern).
 * - `unsupported`: the target's Orca refused to start it for this server.
 */
export type StreamState =
  | { readonly state: "live" }
  | { readonly state: "ended"; readonly reason: string; readonly willRetry: boolean }
  | { readonly state: "refused"; readonly reason: PolicyDenialReason; readonly message: string }
  | { readonly state: "unsupported"; readonly message: string };

/** Who reads the journal, for the per-caller authorization and the audit record. */
export interface StreamCaller {
  readonly auth: AuthContext;
  readonly mode: TransportMode;
  /** The MCP tool or resource read for. */
  readonly tool: string;
  readonly origin: RequestOrigin;
}

/** The journal's bounds, from the `ORCA_MCP_EVENTS*` settings. */
export interface JournalSettings {
  /** The most paired targets watched at once. */
  readonly maxTargets: number;
  /** The most events (and gaps) kept per target. */
  readonly maxEventsPerTarget: number;
  /** The most bytes of events kept per target. */
  readonly maxBytesPerTarget: number;
  /** The largest single event kept, in bytes; never more than a target's budget. */
  readonly maxEventBytes: number;
  /** The shortest time between two openings of a stream that ended. */
  readonly retryIntervalMs: number;
}

/**
 * Reads the journal's bounds from the environment.
 *
 * @param env - The loaded environment.
 * @returns The settings; a single event is never allowed more than a target's whole budget.
 */
export function journalSettingsFrom(env: Env): JournalSettings {
  return {
    maxTargets: env.ORCA_MCP_EVENTS_MAX_TARGETS,
    maxEventsPerTarget: env.ORCA_MCP_EVENTS_PER_TARGET,
    maxBytesPerTarget: env.ORCA_MCP_EVENTS_BYTES_PER_TARGET,
    maxEventBytes: Math.min(env.ORCA_MCP_EVENT_MAX_BYTES, env.ORCA_MCP_EVENTS_BYTES_PER_TARGET),
    retryIntervalMs: env.ORCA_MCP_EVENTS_RETRY_MS,
  };
}

/**
 * The size of a value as JSON, in bytes: how the journal measures what it keeps.
 *
 * @param value - Any JSON value.
 * @returns Its UTF-8 length.
 */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}
