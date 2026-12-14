import { describe, expect, it } from "vitest";
import type { TargetName } from "../fleet/target.js";
import { fitRecords, pageOf, type TargetRead, windowRecords } from "./journal-reads.js";
import { JournalStore } from "./journal-store.js";

const ALPHA = "alpha" as TargetName;
const BETA = "beta" as TargetName;

/** A store holding, in order: alpha event 1, alpha gap 2, beta event 3, alpha event 4. */
function storeWithRecords(): JournalStore {
  const store = new JournalStore({ maxCount: 10, maxBytes: 100_000 }, { clock: () => 0 });
  store.appendEvent(ALPHA, "notifications", { kind: "notification" });
  store.appendGap({ target: ALPHA, stream: "notifications", reason: "reconnected" });
  store.appendEvent(BETA, "sessionTabs", { kind: "updated" });
  store.appendEvent(ALPHA, "sessionTabs", { kind: "updated" });
  return store;
}

const READS: readonly TargetRead[] = [
  { target: ALPHA, streams: ["notifications", "sessionTabs"], position: 0 },
  { target: BETA, streams: ["sessionTabs"], position: 0 },
];

describe("windowRecords", () => {
  it("merges every target's records after its position, oldest first", () => {
    const window = windowRecords(storeWithRecords(), READS);

    expect(window.records.map((record) => record.sequence)).toEqual([1, 2, 3, 4]);
    expect(window.events.map((event) => event.sequence)).toEqual([1, 3, 4]);
    expect(window.latest).toBe(4);
  });

  it("leaves out the streams a target's reader may not read, and its earlier records", () => {
    const reads: TargetRead[] = [{ target: ALPHA, streams: ["sessionTabs"], position: 1 }];

    const window = windowRecords(storeWithRecords(), reads);

    expect(window.records.map((record) => record.sequence)).toEqual([4]);
  });

  it("keeps a gap that is the whole target's, whatever the streams", () => {
    const store = new JournalStore({ maxCount: 10, maxBytes: 100_000 });
    store.appendGap({ target: ALPHA, reason: "ended" });

    const window = windowRecords(store, [{ target: ALPHA, streams: [], position: 0 }]);

    expect(window.records).toHaveLength(1);
  });

  it("reports an eviction for a reader whose position is before what was dropped", () => {
    const store = new JournalStore({ maxCount: 1, maxBytes: 100_000 });
    store.appendEvent(ALPHA, "notifications", { kind: "notification" });
    store.appendEvent(ALPHA, "notifications", { kind: "notification" });

    const behind = windowRecords(store, [
      { target: ALPHA, streams: ["notifications"], position: 0 },
    ]);
    const caughtUp = windowRecords(store, [
      { target: ALPHA, streams: ["notifications"], position: 1 },
    ]);
    const unknown = windowRecords(store, [
      { target: BETA, streams: ["notifications"], position: 0 },
    ]);

    expect(behind.evictionGaps).toEqual([{ target: ALPHA, reason: "evicted" }]);
    expect(caughtUp.evictionGaps).toEqual([]);
    expect(unknown.evictionGaps).toEqual([]);
  });
});

describe("pageOf", () => {
  it("moves the position to just before the first event not returned, with the gaps before it", () => {
    const window = windowRecords(storeWithRecords(), READS);

    const page = pageOf(window, { skipped: 0, count: 1 });

    expect(page.events.map((event) => event.sequence)).toEqual([1]);
    expect(page.through).toBe(2);
    expect(page.gaps).toEqual([
      { target: ALPHA, stream: "notifications", reason: "reconnected", sequence: 2 },
    ]);
    expect(page.more).toBe(true);
    expect(page.counts).toEqual([
      { target: ALPHA, stream: "notifications", eventCount: 1 },
      { target: ALPHA, stream: "sessionTabs", eventCount: 0 },
      { target: BETA, stream: "sessionTabs", eventCount: 0 },
    ]);
  });

  it("moves the position to the newest record when nothing remains", () => {
    const window = windowRecords(storeWithRecords(), READS);

    const page = pageOf(window, { skipped: 1, count: 2 });

    expect(page.through).toBe(4);
    expect(page.more).toBe(false);
    expect(page.omittedCount).toBe(1);
  });
});

describe("fitRecords", () => {
  it("returns up to the limit when every page fits", () => {
    const window = windowRecords(storeWithRecords(), READS);

    expect(fitRecords(window, { limit: 2 }).events.map((event) => event.sequence)).toEqual([1, 3]);
  });

  it("returns the largest page that fits", () => {
    const window = windowRecords(storeWithRecords(), READS);

    const page = fitRecords(window, {
      limit: 10,
      fits: (candidate) => candidate.events.length <= 2,
    });

    expect(page.events.map((event) => event.sequence)).toEqual([1, 3]);
    expect(page.more).toBe(true);
  });

  it("skips every event too large alone, and returns an empty page when none fits", () => {
    const window = windowRecords(storeWithRecords(), READS);

    const page = fitRecords(window, {
      limit: 10,
      fits: (candidate) => candidate.events.length === 0,
    });

    expect(page.events).toEqual([]);
    expect(page.omittedCount).toBe(3);
    expect(page.through).toBe(4);
  });

  it("returns an empty page for an empty window", () => {
    const window = windowRecords(new JournalStore({ maxCount: 1, maxBytes: 1 }), []);

    expect(fitRecords(window, { limit: 10 })).toMatchObject({
      events: [],
      more: false,
      through: 0,
    });
  });
});
