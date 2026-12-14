import { randomUUID } from "node:crypto";
import type { TargetName } from "../fleet/target.js";
import type { ServerStreamName } from "../policy/gate.js";
import {
  type JournalEvent,
  type JournalGap,
  type JournalRecord,
  jsonBytes,
  type ReducedEvent,
} from "./journal-types.js";

/** How much one target's ring keeps. */
export interface RingLimits {
  readonly maxCount: number;
  readonly maxBytes: number;
}

/**
 * One target's recent events and gaps, oldest first, within a count and a byte budget. What falls
 * out is gone: the ring remembers only the sequence of the last record it dropped, so a reader
 * whose position is before it is told that events are missing.
 */
export class EventRing {
  private readonly records: JournalRecord[] = [];
  private bytes = 0;
  private evicted = 0;

  /**
   * @param limits - The most records and bytes kept.
   */
  constructor(private readonly limits: RingLimits) {}

  /**
   * Adds a record, dropping the oldest ones until the ring is within its limits again.
   *
   * @param record - The newest record.
   */
  append(record: JournalRecord): void {
    this.records.push(record);
    this.bytes += record.bytes;
    while (this.records.length > this.limits.maxCount || this.bytes > this.limits.maxBytes) {
      this.dropOldest();
    }
  }

  /**
   * The records after a position, oldest first.
   *
   * @param position - A sequence; records with a larger one are returned.
   * @returns The records.
   */
  after(position: number): readonly JournalRecord[] {
    return this.records.filter((record) => record.sequence > position);
  }

  /** The sequence of the last record dropped; 0 when none was. */
  get evictedThrough(): number {
    return this.evicted;
  }

  /** Drops the oldest record. */
  private dropOldest(): void {
    // Called only while the ring is over a limit, so it holds at least one record.
    const oldest = this.records.shift() as JournalRecord;
    this.bytes -= oldest.bytes;
    this.evicted = oldest.sequence;
  }
}

/** What makes one store's records its own: its process id and its clock. */
export interface StoreIdentity {
  /** This process's id in cursors; a fresh random one by default. */
  readonly epoch?: string;
  /** Milliseconds since the epoch; `Date.now` by default. */
  readonly clock?: () => number;
}

/**
 * Every watched target's ring, and the one sequence they share. The sequence counts up from 1 in
 * each process; the epoch tells one process's cursors from another's.
 */
export class JournalStore {
  /** This process's id in cursors. */
  readonly epoch: string;
  private readonly clock: () => number;
  private sequence = 0;
  private readonly rings = new Map<TargetName, EventRing>();

  /**
   * @param limits - Each target's ring limits.
   * @param identity - The epoch and the clock.
   */
  constructor(
    private readonly limits: RingLimits,
    identity: StoreIdentity = {},
  ) {
    this.epoch = identity.epoch ?? randomUUID();
    this.clock = identity.clock ?? Date.now;
  }

  /** The sequence of the newest record of any target; 0 before the first. */
  get latest(): number {
    return this.sequence;
  }

  /**
   * Stores one reduced event.
   *
   * @param target - Where it happened.
   * @param stream - Which stream carried it.
   * @param reduced - The event's kind and fields.
   * @returns The stored event.
   */
  appendEvent(target: TargetName, stream: ServerStreamName, reduced: ReducedEvent): JournalEvent {
    this.sequence += 1;
    const receivedAt = new Date(this.clock()).toISOString();
    const header = { sequence: this.sequence, target, stream, receivedAt };
    const event: JournalEvent = { ...reduced, ...header, kind: reduced.kind };
    this.ringOf(target).append({
      type: "event",
      sequence: this.sequence,
      bytes: jsonBytes(event),
      event,
    });
    return event;
  }

  /**
   * Stores a gap at this point of its target's ring.
   *
   * @param gap - The target, the stream when it is one stream's, and the reason.
   */
  appendGap(gap: JournalGap): void {
    this.sequence += 1;
    this.ringOf(gap.target).append({
      type: "gap",
      sequence: this.sequence,
      bytes: jsonBytes(gap),
      gap,
    });
  }

  /**
   * A target's ring.
   *
   * @param target - The target's name.
   * @returns Its ring, or `undefined` when nothing was ever stored for it.
   */
  ring(target: TargetName): EventRing | undefined {
    return this.rings.get(target);
  }

  /** A target's ring, made on first use. */
  private ringOf(target: TargetName): EventRing {
    const existing = this.rings.get(target);
    if (existing !== undefined) {
      return existing;
    }
    const ring = new EventRing(this.limits);
    this.rings.set(target, ring);
    return ring;
  }
}
