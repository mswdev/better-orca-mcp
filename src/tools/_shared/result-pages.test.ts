import { describe, expect, it } from "vitest";
import { readPageStart } from "../../policy/access/item-pages.js";
import { type FittedPage, fitPage, largestFittingCount, pageFields } from "./result-pages.js";
import { resultBytes, toolResult } from "./tool-result.js";

const QUERY = { tool: "test_list" };
const BIG = "b".repeat(400);

/** Renders a page of strings as a tool output. */
function render(page: FittedPage<string>): Record<string, unknown> {
  return { items: [...page.items], ...pageFields(page, QUERY) };
}

/** The size of the result for a page. */
function bytesOf(page: FittedPage<string>): number {
  return resultBytes(toolResult(render(page)));
}

/** Ten short items. */
const TEN = Array.from({ length: 10 }, (_, index) => `item-${index}`);

describe("fitPage", () => {
  it("returns the whole requested page when it fits, with no cursor at the end", () => {
    const page = fitPage({ items: TEN, start: 0, limit: 20, limitBytes: 64_000, render });

    expect(page).toEqual({ items: TEN, omittedCount: 0 });
  });

  it("stops at the requested limit and points the cursor at the next item", () => {
    const page = fitPage({ items: TEN, start: 2, limit: 3, limitBytes: 64_000, render });

    expect(page).toEqual({ items: ["item-2", "item-3", "item-4"], omittedCount: 0, nextOffset: 5 });
  });

  it("cuts the page to fit the output limit, counting both copies of the output", () => {
    const items = Array.from({ length: 10 }, () => BIG);
    const limitBytes = 2_500;

    const page = fitPage({ items, start: 0, limit: 10, limitBytes, render });

    expect(page.items.length).toBeGreaterThan(0);
    expect(page.items.length).toBeLessThan(10);
    expect(page.nextOffset).toBe(page.items.length);
    expect(bytesOf(page)).toBeLessThanOrEqual(limitBytes);
    expect(bytesOf({ ...page, items: items.slice(0, page.items.length + 1) })).toBeGreaterThan(
      limitBytes,
    );
  });

  it("skips an item too large to fit alone, counts it, and moves on", () => {
    const items = ["small-0", "x".repeat(5_000), "small-2"];

    const page = fitPage({ items, start: 1, limit: 2, limitBytes: 1_024, render });

    expect(page).toEqual({ items: ["small-2"], omittedCount: 1 });
  });

  it("moves the cursor past items skipped when nothing in the page fits", () => {
    const items = ["x".repeat(5_000), "small-1"];

    const page = fitPage({ items, start: 0, limit: 1, limitBytes: 1_024, render });

    expect(page).toEqual({ items: [], omittedCount: 1, nextOffset: 1 });
  });

  it("returns an empty last page for a start past the end", () => {
    expect(fitPage({ items: TEN, start: 50, limit: 5, limitBytes: 64_000, render })).toEqual({
      items: [],
      omittedCount: 0,
    });
  });
});

describe("pageFields", () => {
  it("gives a cursor for the next offset and the skipped count only when they apply", () => {
    const fields = pageFields({ items: [], omittedCount: 2, nextOffset: 7 }, QUERY);

    expect(fields.omittedCount).toBe(2);
    expect(readPageStart(fields.nextCursor, QUERY)).toBe(7);
    expect(pageFields({ items: [], omittedCount: 0 }, QUERY)).toEqual({});
  });
});

describe("largestFittingCount", () => {
  /** A test of counts that fit up to `largest`, counting its calls. */
  function fitsUpTo(largest: number) {
    const tested: number[] = [];
    const fits = (count: number) => {
      tested.push(count);
      return count <= largest;
    };
    return { fits, tested };
  }

  it("finds the largest count that fits in at most ceil(log2(n + 1)) tests", () => {
    const { fits, tested } = fitsUpTo(12_345);

    const count = largestFittingCount({ least: 0, most: 50_000 }, fits);

    expect(count).toBe(12_345);
    expect(tested.length).toBeLessThanOrEqual(Math.ceil(Math.log2(50_001)));
  });

  it("returns the least count, untested, when no larger one fits", () => {
    const { fits, tested } = fitsUpTo(-1);

    expect(largestFittingCount({ least: 3, most: 9 }, fits)).toBe(3);
    expect(tested).not.toContain(3);
  });

  it("returns the most when every count fits, and tests nothing in an empty range", () => {
    expect(largestFittingCount({ least: 0, most: 7 }, fitsUpTo(100).fits)).toBe(7);
    const { fits, tested } = fitsUpTo(100);
    expect(largestFittingCount({ least: 0, most: -1 }, fits)).toBe(0);
    expect(tested).toEqual([]);
  });
});
