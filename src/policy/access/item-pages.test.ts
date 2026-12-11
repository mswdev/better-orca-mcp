import { describe, expect, it } from "vitest";
import { CursorError, createPageCursor, MAX_CURSOR_LENGTH, readPageStart } from "./item-pages.js";

const QUERY = { tool: "orca_worktree_list", target: "alpha", repository: null };

/** A cursor-shaped string holding any JSON. */
function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

describe("item pages", () => {
  it("starts at 0 without a cursor", () => {
    expect(readPageStart(undefined, QUERY)).toBe(0);
  });

  it("reads back the offset a cursor was made with", () => {
    const cursor = createPageCursor(75, QUERY);

    expect(readPageStart(cursor, QUERY)).toBe(75);
  });

  it("matches a query whatever the order of its keys", () => {
    const cursor = createPageCursor(3, QUERY);
    const reordered = { repository: null, target: "alpha", tool: "orca_worktree_list" };

    expect(readPageStart(cursor, reordered)).toBe(3);
  });

  it("refuses a cursor made for another listing", () => {
    const cursor = createPageCursor(3, QUERY);

    expect(() => readPageStart(cursor, { ...QUERY, target: "beta" })).toThrow(
      /belongs to a different listing/,
    );
  });

  it.each([
    ["not base64 JSON", "%%%"],
    ["JSON of the wrong shape", encode({ v: 1, o: -1, q: "0123456789abcdef" })],
    ["another format version", encode({ v: 2, o: 0, q: "0123456789abcdef" })],
    ["extra fields", encode({ v: 1, o: 0, q: "0123456789abcdef", x: 1 })],
    ["too long", "a".repeat(MAX_CURSOR_LENGTH + 1)],
  ])("refuses a cursor that is %s", (_label, cursor) => {
    expect(() => readPageStart(cursor, QUERY)).toThrow(CursorError);
    expect(() => readPageStart(cursor, QUERY)).toThrow(
      "The cursor is not valid; start again without one.",
    );
  });

  it("makes cursors far shorter than the longest accepted", () => {
    expect(createPageCursor(Number.MAX_SAFE_INTEGER, QUERY).length).toBeLessThan(MAX_CURSOR_LENGTH);
  });
});
