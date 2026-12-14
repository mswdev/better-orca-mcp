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
  /** Gaps up to the new position, each with where it happened. */
  readonly gaps: (JournalGap & { readonly sequence?: number })[];
  /** True when more events remain after the last one returned. */
  readonly more: boolean;
  /** Every target's new position: everything up to it was returned or skipped. */
  readonly through: number;
  /** Events skipped because each alone is larger than the answer may be. */
  readonly omittedCount: number;
  /** How many events each target and stream gave. */
  readonly counts: StreamReadCount[];
}

/** Everything a read may return, before it is cut to a page. */
export interface RecordWindow {
  readonly reads: readonly TargetRead[];
  /** Events and gaps after each target's position, from its allowed streams, oldest first. */
  readonly records: readonly JournalRecord[];
  /** The events among them. */
  readonly events: readonly JournalEvent[];
  /** A gap for each target whose events after the reader's position were partly dropped. */
  readonly evictionGaps: readonly JournalGap[];
  /** The journal's newest sequence. */
  readonly latest: number;
}

/**
 * Gathers the events and gaps after each target's position, from its allowed streams only.
 *
 * @param store - The journal's rings.
 * @param reads - Each target's part of the read.
 * @returns Everything the read may return, oldest first.
 */
export function windowRecords(store: JournalStore, reads: readonly TargetRead[]): RecordWindow {
  const records = reads
    .flatMap((read) => readableRecords(store, read))
    .sort((first, second) => first.sequence - second.sequence);
  return {
    reads,
    records,
    events: records.flatMap((record) => (record.type === "event" ? [record.event] : [])),
    evictionGaps: reads.flatMap((read) => evictionGap(store, read)),
    latest: store.latest,
  };
}

/** A page of a window: the events skipped from its start, then the events returned. */
export interface PageRange {
  readonly skipped: number;
  readonly count: number;
}

/**
 * One page of a window: its events, the gaps up to the new position, and whether more remain.
 * The new position is just before the first event not returned, so a gap recorded before that
 * event is returned with this page.
 *
 * @param window - Everything the read may return.
 * @param range - How many events to skip, then how many to return.
 * @returns The page.
 */
export function pageOf(window: RecordWindow, range: PageRange): CollectedRecords {
  const end = range.skipped + range.count;
  const next = window.events[end];
  const through = next === undefined ? window.latest : next.sequence - 1;
  const events = window.events.slice(range.skipped, end);
  const gaps = window.records.flatMap((record) =>
    record.type === "gap" && record.sequence <= through
      ? [{ ...record.gap, sequence: record.sequence }]
      : [],
  );
  return {
    events,
    gaps: [...window.evictionGaps, ...gaps],
    more: next !== undefined,
    through,
    omittedCount: range.skipped,
    counts: countEvents(window.reads, events),
  };
}

/** How a page is chosen: at most so many events, and an answer that fits. */
export interface PageFit {
  /** The most events to return; at least 1. */
  readonly limit: number;
  /** Whether the answer for a candidate page fits; every page fits when absent. */
  readonly fits?: (page: CollectedRecords) => boolean;
}

/**
 * Chooses the largest page, up to the limit, whose answer fits. An event too large to fit even
 * alone is skipped and counted, so reading always moves forward.
 *
 * @param window - Everything the read may return.
 * @param fit - The limit, and whether a candidate answer fits.
 * @returns The page.
 */
export function fitRecords(window: RecordWindow, fit: PageFit): CollectedRecords {
  const fits = (range: PageRange) => fit.fits?.(pageOf(window, range)) ?? true;
  let skipped = 0;
  while (skipped < window.events.length && !fits({ skipped, count: 1 })) {
    skipped += 1;
  }
  let low = skipped < window.events.length ? 1 : 0;
  let high = Math.min(fit.limit, window.events.length - skipped);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits({ skipped, count: middle })) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return pageOf(window, { skipped, count: low });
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
