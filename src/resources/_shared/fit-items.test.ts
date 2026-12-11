import { describe, expect, it } from "vitest";
import { fitItems } from "./fit-items.js";

/** Renders a body with the kept items and the count left out. */
function render(items: readonly string[], omittedCount: number) {
  return { items, omittedCount };
}

/** The body's JSON size in bytes. */
function sizeOf(body: Record<string, unknown>): number {
  return Buffer.byteLength(JSON.stringify(body));
}

describe("fitItems", () => {
  const items = Array.from({ length: 10 }, (_, index) => `item-${index}`.padEnd(20, "x"));

  it("keeps every item when the whole body fits", () => {
    const body = fitItems({ items, limitBytes: 10_000, render });

    expect(body).toEqual({ items, omittedCount: 0 });
  });

  it("keeps the most leading items that fit, and counts the rest", () => {
    const limitBytes = sizeOf(render(items.slice(0, 4), 6));

    const body = fitItems({ items, limitBytes, render });

    expect(body).toEqual({ items: items.slice(0, 4), omittedCount: 6 });
  });

  it("returns the body without items when not even that fits", () => {
    const body = fitItems({ items, limitBytes: 1, render });

    expect(body).toEqual({ items: [], omittedCount: 10 });
  });
});
