import type { PairedTarget, TargetName } from "../fleet/target.js";
import type {
  PolicyDenialReason,
  PolicyGate,
  ServerStreamName,
  StreamReadCount,
} from "../policy/gate.js";
import type { JournalStore } from "./journal-store.js";
import type { JournalEvent, JournalGap, JournalRecord, StreamCaller } from "./journal-types.js";

/**
 * A read of the journal, step by step: the caller is authorized for each target and stream
 * before any of its events are returned, and events are collected from each target's ring after
 * the reader's position, oldest first across targets.
 */

/** A stream the caller may not read, and why. */
export interface DeniedStream {
  readonly stream: ServerStreamName;
  readonly reason: PolicyDenialReason;
  readonly message: string;
}

/** What one caller may read on one paired target. */
export interface TargetAccess {
  readonly target: PairedTarget;
  readonly allowed: readonly ServerStreamName[];
  readonly denied: readonly DeniedStream[];
}

/**
 * Asks the gate, for this caller, about every stream on every target. Calls no backend; the gate
 * records each denial.
 *
 * @param gate - The policy gate.
 * @param caller - Who reads, through which tool or resource.
 * @param scope - The paired targets and the streams the read would return.
 * @returns What the caller may read, target by target, in the order given.
 */
export async function authorizeReads(
  gate: PolicyGate,
  caller: StreamCaller,
  scope: {
    readonly targets: readonly PairedTarget[];
    readonly streams: readonly ServerStreamName[];
  },
): Promise<TargetAccess[]> {
  return Promise.all(
    scope.targets.map(async (target) => {
      const decisions = await Promise.all(
        scope.streams.map(async (stream) => ({
          stream,
          decision: await gate.authorizeStreamRead({ ...caller, target, stream }),
        })),
      );
      const allowed = decisions
        .filter((entry) => entry.decision.allowed)
        .map((entry) => entry.stream);
      const denied = decisions.flatMap(({ stream, decision }) =>
        decision.allowed ? [] : [{ stream, reason: decision.reason, message: decision.message }],
      );
      return { target, allowed, denied };
    }),
  );
}

/** One target's part of a read: the streams it may return and the reader's position. */
export interface TargetRead {
  readonly target: TargetName;
  readonly streams: readonly ServerStreamName[];
  readonly position: number;
}

/** What a read collected. */
export interface CollectedRecords {
  /** Events, oldest first, at most the limit. */
  readonly events: JournalEvent[];
  /** Gaps up to the last event returned, each with where it happened. */
  readonly gaps: (JournalGap & { readonly sequence?: number })[];
  /** True when more events remain after the last one returned. */
  readonly more: boolean;
  /** Every target's new position: everything up to it was returned. */
  readonly through: number;
  /** How many events each target and stream gave. */
  readonly counts: StreamReadCount[];
}

/**
 * Collects the events and gaps after each target's position, from its allowed streams only.
 *
 * @param store - The journal's rings.
 * @param request - Each target's part, and the most events to return (at least 1).
 * @returns The events, the gaps, whether more remain, the new position and the counts.
 */
export function collectRecords(
  store: JournalStore,
  request: { readonly reads: readonly TargetRead[]; readonly limit: number },
): CollectedRecords {
  const evictionGaps = request.reads.flatMap((read) => evictionGap(store, read));
  const records = request.reads
    .flatMap((read) => readableRecords(store, read))
    .sort((first, second) => first.sequence - second.sequence);
  const events = records.flatMap((record) => (record.type === "event" ? [record.event] : []));
  const returned = events.slice(0, request.limit);
  const more = events.length > returned.length;
  // More remain only past a returned event, since the limit is at least 1.
  const through = more ? (returned.at(-1) as JournalEvent).sequence : store.latest;
  const gaps = records.flatMap((record) =>
    record.type === "gap" && record.sequence <= through
      ? [{ ...record.gap, sequence: record.sequence }]
      : [],
  );
  return {
    events: returned,
    gaps: [...evictionGaps, ...gaps],
    more,
    through,
    counts: countEvents(request.reads, returned),
  };
}

/** A gap for a target whose events after the reader's position were partly dropped. */
function evictionGap(store: JournalStore, read: TargetRead): JournalGap[] {
  const ring = store.ring(read.target);
  return ring !== undefined && read.position < ring.evictedThrough
    ? [{ target: read.target, reason: "evicted" }]
    : [];
}

/** A target's records after the reader's position, from its allowed streams. */
function readableRecords(store: JournalStore, read: TargetRead): readonly JournalRecord[] {
  const records = store.ring(read.target)?.after(read.position) ?? [];
  return records.filter((record) => {
    const stream = record.type === "event" ? record.event.stream : record.gap.stream;
    return stream === undefined || read.streams.includes(stream);
  });
}

/** How many of the returned events each target's allowed streams gave. */
function countEvents(
  reads: readonly TargetRead[],
  events: readonly JournalEvent[],
): StreamReadCount[] {
  return reads.flatMap((read) =>
    read.streams.map((stream) => ({
      target: read.target,
      stream,
      eventCount: events.filter((event) => event.target === read.target && event.stream === stream)
        .length,
    })),
  );
}
