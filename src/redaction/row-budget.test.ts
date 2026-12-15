import { describe, expect, it } from "vitest";
import { linesExceedRowBudget, valueExceedsRowBudget } from "./row-budget.js";

describe("linesExceedRowBudget", () => {
  it.each([
    ["one line", ["a"], 1, false],
    ["a line feed, two rows", ["a\nb"], 1, true],
    ["a line feed within the budget", ["a\nb"], 2, false],
    ["an empty line, one row", [""], 1, false],
    ["no lines", [], 0, false],
    ["three lines over two", ["a", "b", "c"], 2, true],
    ["CRLF, one break", ["a\r\nb"], 2, false],
    ["a lone carriage return, no break", ["a\rb"], 1, false],
  ] as const)("counts %s", (_name, lines, budget, expected) => {
    expect(linesExceedRowBudget(lines, budget)).toBe(expected);
  });

  it("stops at the first line past the budget", () => {
    const lines = unreadableAfter(["a\nb", "c"]);

    expect(linesExceedRowBudget(lines, 2)).toBe(true);
  });
});

describe("valueExceedsRowBudget", () => {
  it.each([
    ["a string's rows", "a\nb\nc", 3, false],
    ["a string one row over", "a\nb\nc\nd", 3, true],
    ["a number as one row", 7, 1, false],
    ["null as one row", null, 1, false],
    ["an array and its strings", ["a", "b"], 3, false],
    ["an array one row over", ["a", "b", "c"], 3, true],
    ["an empty array", [], 1, false],
    ["an object, its key and its value", { a: "b" }, 3, false],
    ["a key's line feeds", { "a\nb": 1 }, 3, true],
    ["nested arrays", [["a"], ["b"]], 5, false],
    ["nested arrays one row over", [["a"], ["b"]], 4, true],
    ["an array with as many items as the room", [1, 2, 3], 3, true],
    ["an object with as many keys as the room", { a: 1, b: 2 }, 2, true],
  ] as const)("counts %s", (_name, value, budget, expected) => {
    expect(valueExceedsRowBudget(value, budget)).toBe(expected);
  });

  it("walks a deep value without recursion", () => {
    let value: unknown = "end";
    for (let depth = 0; depth < 100_000; depth += 1) {
      value = [value];
    }

    expect(valueExceedsRowBudget(value, 200_000)).toBe(false);
    expect(valueExceedsRowBudget(value, 50_000)).toBe(true);
  });

  it("refuses an array with too many items before it reads any of them", () => {
    const items = unreadableAfter([]);

    expect(valueExceedsRowBudget({ items }, 2)).toBe(true);
  });
});

/** Lines followed by two that throw when read: a count that reads them has not stopped in time. */
function unreadableAfter(readable: readonly string[]): string[] {
  const lines = [...readable];
  for (const index of [readable.length, readable.length + 1]) {
    Object.defineProperty(lines, index, {
      enumerable: true,
      get: () => {
        throw new Error("read past the budget");
      },
    });
  }
  return lines;
}
