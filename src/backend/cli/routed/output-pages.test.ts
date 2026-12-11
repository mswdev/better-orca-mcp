import { describe, expect, it } from "vitest";
import { parseTargetName } from "../../../fleet/target.js";
import {
  MAX_STORED_PAGE_BYTES,
  MAX_STORED_PAGES,
  OUTPUT_PAGE_TTL_MS,
  OutputPageStore,
  type PageOwner,
  splitAtByteLimit,
} from "./output-pages.js";

const OWNER: PageOwner = {
  target: parseTargetName("harness"),
  operation: { surface: "cli", name: "terminal read" },
};

/** A store with a controllable clock and numbered cursors. */
function storeWithClock(): { store: OutputPageStore; advance: (ms: number) => void } {
  let now = 0;
  let next = 0;
  const store = new OutputPageStore({
    now: () => now,
    createCursor: () => {
      next += 1;
      return `cursor-${next}`;
    },
  });
  return { store, advance: (ms) => (now += ms) };
}

describe("splitAtByteLimit", () => {
  it("keeps text that fits whole", () => {
    expect(splitAtByteLimit("abc", 3)).toEqual({ head: "abc", rest: "" });
  });

  it("never cuts a multi-byte character in two", () => {
    const text = "aé€😀b";

    const pieces = [2, 3, 4, 5, 6, 7, 8].map((limit) => splitAtByteLimit(text, limit));

    for (const { head, rest } of pieces) {
      expect(head + rest).toBe(text);
      expect(head).not.toContain("�");
    }
    expect(pieces[0]).toEqual({ head: "a", rest: "é€😀b" });
    expect(pieces[1]).toEqual({ head: "aé", rest: "€😀b" });
  });
});

describe("OutputPageStore", () => {
  it("returns the first page with a cursor to the rest, and reads it back page by page", () => {
    const { store } = storeWithClock();

    const first = store.firstPage("abcdefgh", 3, OWNER);
    const second = store.nextPage(first.nextCursor ?? "", 3, OWNER);
    const third = store.nextPage(second?.nextCursor ?? "", 3, OWNER);

    expect(first).toEqual({ text: "abc", truncated: true, nextCursor: "cursor-1" });
    expect(second).toEqual({ text: "def", truncated: true, nextCursor: "cursor-2" });
    expect(third).toEqual({ text: "gh", truncated: false });
  });

  it("uses each cursor once", () => {
    const { store } = storeWithClock();
    const first = store.firstPage("abcdef", 3, OWNER);

    store.nextPage("cursor-1", 3, OWNER);

    expect(first.nextCursor).toBe("cursor-1");
    expect(store.nextPage("cursor-1", 3, OWNER)).toBeUndefined();
  });

  it("refuses a cursor for another target or operation, and burns it", () => {
    const { store } = storeWithClock();
    store.firstPage("abcdef", 3, OWNER);
    const otherTarget = { ...OWNER, target: parseTargetName("other") };
    const otherOperation = {
      ...OWNER,
      operation: { surface: "cli", name: "terminal list" } as const,
    };

    expect(store.nextPage("cursor-1", 3, otherTarget)).toBeUndefined();
    store.firstPage("abcdef", 3, OWNER);
    expect(store.nextPage("cursor-2", 3, otherOperation)).toBeUndefined();
    expect(store.nextPage("cursor-2", 3, OWNER)).toBeUndefined();
  });

  it("refuses an unknown cursor", () => {
    expect(new OutputPageStore().nextPage("not-a-cursor", 3, OWNER)).toBeUndefined();
  });

  it("forgets a remainder after its time to live", () => {
    const { store, advance } = storeWithClock();
    store.firstPage("abcdef", 3, OWNER);

    advance(OUTPUT_PAGE_TTL_MS);

    expect(store.nextPage("cursor-1", 3, OWNER)).toBeUndefined();
  });

  it("evicts the oldest remainder past the count limit", () => {
    const { store } = storeWithClock();

    for (let index = 0; index <= MAX_STORED_PAGES; index += 1) {
      store.firstPage("abcdef", 3, OWNER);
    }

    expect(store.nextPage("cursor-1", 3, OWNER)).toBeUndefined();
    expect(store.nextPage("cursor-2", 3, OWNER)?.text).toBe("def");
  });

  it("evicts the oldest remainders past the byte limit", () => {
    const { store } = storeWithClock();
    const half = "x".repeat(MAX_STORED_PAGE_BYTES / 2);

    store.firstPage(`a${half}`, 1, OWNER);
    store.firstPage(`b${half}`, 1, OWNER);
    store.firstPage("cdef", 1, OWNER);

    expect(store.nextPage("cursor-1", 1, OWNER)).toBeUndefined();
    expect(store.nextPage("cursor-2", 1, OWNER)?.text).toBe("x");
  });

  it("keeps no remainder larger than the whole store, but still marks the page truncated", () => {
    const { store } = storeWithClock();

    const page = store.firstPage(`a${"x".repeat(MAX_STORED_PAGE_BYTES + 1)}`, 1, OWNER);

    expect(page).toEqual({ text: "a", truncated: true });
  });

  it("makes unguessable hex cursors by default", () => {
    const page = new OutputPageStore().firstPage("abcdef", 3, OWNER);

    expect(page.nextCursor).toMatch(/^[0-9a-f]{32}$/);
  });
});
