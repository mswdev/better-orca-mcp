import { describe, expect, it } from "vitest";
import type { TargetName } from "../fleet/target.js";
import { EventRing, JournalStore } from "./journal-store.js";
import type { JournalRecord } from "./journal-types.js";

const ALPHA = "alpha" as TargetName;
const BETA = "beta" as TargetName;

/** A gap record of a given size. */
function record(sequence: number, bytes = 10): JournalRecord {
  return { type: "gap", sequence, bytes, gap: { target: ALPHA, reason: "ended" } };
}

describe("EventRing", () => {
  it("keeps records oldest first and returns those after a position", () => {
    const ring = new EventRing({ maxCount: 10, maxBytes: 1000 });

    [1, 2, 3].forEach((sequence) => {
      ring.append(record(sequence));
    });

    expect(ring.after(1).map((kept) => kept.sequence)).toEqual([2, 3]);
    expect(ring.evictedThrough).toBe(0);
  });

  it("drops the oldest records past the count cap and remembers the last dropped", () => {
    const ring = new EventRing({ maxCount: 2, maxBytes: 1000 });

    [1, 2, 3, 4].forEach((sequence) => {
      ring.append(record(sequence));
    });

    expect(ring.after(0).map((kept) => kept.sequence)).toEqual([3, 4]);
    expect(ring.evictedThrough).toBe(2);
  });

  it("drops the oldest records past the byte cap", () => {
    const ring = new EventRing({ maxCount: 100, maxBytes: 25 });

    ring.append(record(1, 10));
    ring.append(record(2, 10));
    ring.append(record(3, 10));

    expect(ring.after(0).map((kept) => kept.sequence)).toEqual([2, 3]);
    expect(ring.evictedThrough).toBe(1);
  });
});

describe("JournalStore", () => {
  it("numbers events across targets and stamps them with the clock", () => {
    const store = new JournalStore(
      { maxCount: 10, maxBytes: 10_000 },
      { epoch: "e", clock: () => 0 },
    );

    const first = store.appendEvent(ALPHA, "notifications", {
      kind: "dismiss",
      notificationId: "n",
    });
    store.appendGap({ target: BETA, stream: "sessionTabs", reason: "ended" });
    const third = store.appendEvent(BETA, "sessionTabs", { kind: "updated" });

    expect(first).toEqual({
      kind: "dismiss",
      notificationId: "n",
      sequence: 1,
      target: ALPHA,
      stream: "notifications",
      receivedAt: "1970-01-01T00:00:00.000Z",
    });
    expect(third.sequence).toBe(3);
    expect(store.latest).toBe(3);
    expect(store.epoch).toBe("e");
    expect(
      store
        .ring(BETA)
        ?.after(0)
        .map((kept) => kept.type),
    ).toEqual(["gap", "event"]);
  });

  it("lets no field of an event overwrite its header", () => {
    const store = new JournalStore({ maxCount: 10, maxBytes: 10_000 });

    const event = store.appendEvent(ALPHA, "notifications", {
      kind: "notification",
      sequence: 99,
      target: "beta",
    });

    expect(event).toMatchObject({ sequence: 1, target: ALPHA });
  });

  it("has a random epoch by default, and no ring for a target never stored", () => {
    const first = new JournalStore({ maxCount: 1, maxBytes: 1 });
    const second = new JournalStore({ maxCount: 1, maxBytes: 1 });

    expect(first.epoch).not.toBe(second.epoch);
    expect(first.ring(ALPHA)).toBeUndefined();
    expect(first.latest).toBe(0);
  });

  it("uses the system clock by default", () => {
    const store = new JournalStore({ maxCount: 10, maxBytes: 10_000 });
    const before = Date.now();

    const event = store.appendEvent(ALPHA, "sessionTabs", { kind: "updated" });

    expect(Date.parse(event.receivedAt)).toBeGreaterThanOrEqual(before);
  });
});
