import { describe, expect, it } from "vitest";
import {
  type CallBudget,
  countValue,
  linesOverBudget,
  valueOverBudget,
  WITHHELD,
  WITHHELD_TOO_LONG,
} from "./call-budget.js";

/** A budget of rows only, as at the content level. */
function rowsOnly(rows: number): CallBudget {
  return { rows, characters: Number.POSITIVE_INFINITY };
}

/** A budget of characters, with room for any number of rows. */
function charactersOnly(characters: number): CallBudget {
  return { rows: Number.MAX_SAFE_INTEGER, characters };
}

describe("linesOverBudget", () => {
  it.each([
    ["one line", ["a"], 1, undefined],
    ["a line feed, two rows", ["a\nb"], 1, WITHHELD],
    ["a line feed within the budget", ["a\nb"], 2, undefined],
    ["an empty line, one row", [""], 1, undefined],
    ["no lines", [], 0, undefined],
    ["three lines over two", ["a", "b", "c"], 2, WITHHELD],
    ["CRLF, one break", ["a\r\nb"], 2, undefined],
    ["a lone carriage return, a break", ["a\rb"], 1, WITHHELD],
    ["a vertical tab, a break", ["a\vb"], 1, WITHHELD],
    ["a form feed, a break", ["a\fb"], 1, WITHHELD],
    ["a next line, a break", ["a\u0085b"], 1, WITHHELD],
    ["a line separator, a break", ["a\u2028b"], 1, WITHHELD],
    ["a paragraph separator, a break", ["a\u2029b"], 1, WITHHELD],
    ["LF CR, two breaks", ["a\n\rb"], 2, WITHHELD],
    ["a tab, no break", ["a\tb"], 1, undefined],
  ] as const)("counts %s", (_name, lines, rows, expected) => {
    expect(linesOverBudget(lines, rowsOnly(rows))).toBe(expected);
  });

  it.each([
    ["a line at the budget", ["abc"], undefined],
    ["a line one character over", ["abcd"], WITHHELD_TOO_LONG],
    ["lines that pass it together", ["ab", "cd"], WITHHELD_TOO_LONG],
    ["line feeds as characters", ["a\nb\n"], WITHHELD_TOO_LONG],
  ] as const)("counts the characters of %s", (_name, lines, expected) => {
    expect(linesOverBudget(lines, charactersOnly(3))).toBe(expected);
  });

  it("names the rows when a line passes both budgets at once", () => {
    expect(linesOverBudget(["a\nb\nc"], { rows: 2, characters: 1 })).toBe(WITHHELD);
  });

  it("stops at the first line past the budget", () => {
    expect(linesOverBudget(unreadableAfter(["a\nb", "c"]), rowsOnly(2))).toBe(WITHHELD);
    expect(linesOverBudget(unreadableAfter(["abcd"]), charactersOnly(3))).toBe(WITHHELD_TOO_LONG);
  });
});

describe("countValue", () => {
  it("counts a value's rows and characters as the budget counts them", () => {
    const value = { ab: ["c\nd", 7] };

    const counted = countValue(value, rowsOnly(10));

    expect(counted).toEqual({ rows: 6, characters: 5 });
  });

  it("names the count that passed its budget, and stops soon after", () => {
    const rows = countValue(["a", "b", "c", "d"], rowsOnly(2));
    const characters = countValue(["ab", "cd", "ef"], charactersOnly(3));

    expect(rows).toEqual({ rows: 5, characters: 0, withheld: WITHHELD });
    expect(characters).toEqual({ rows: 4, characters: 4, withheld: WITHHELD_TOO_LONG });
  });
});

describe("valueOverBudget", () => {
  it.each([
    ["a string's rows", "a\nb\nc", 3, undefined],
    ["a string one row over", "a\nb\nc\nd", 3, WITHHELD],
    ["a number as one row", 7, 1, undefined],
    ["null as one row", null, 1, undefined],
    ["an array and its strings", ["a", "b"], 3, undefined],
    ["an array one row over", ["a", "b", "c"], 3, WITHHELD],
    ["an empty array", [], 1, undefined],
    ["an object, its key and its value", { a: "b" }, 3, undefined],
    ["a key's line feeds", { "a\nb": 1 }, 3, WITHHELD],
    ["a key that passes the budget before the next", { "a\nb\nc\nd": 1, b: 2 }, 4, WITHHELD],
    ["nested arrays", [["a"], ["b"]], 5, undefined],
    ["nested arrays one row over", [["a"], ["b"]], 4, WITHHELD],
    ["an array with as many items as the room", [1, 2, 3], 3, WITHHELD],
    ["an object with as many keys as the room", { a: 1, b: 2 }, 2, WITHHELD],
  ] as const)("counts %s", (_name, value, rows, expected) => {
    expect(valueOverBudget(value, rowsOnly(rows))).toBe(expected);
  });

  it.each([
    ["a string at the budget", "abc", undefined],
    ["a string one character over", "abcd", WITHHELD_TOO_LONG],
    ["the strings of an array together", ["ab", "cd"], WITHHELD_TOO_LONG],
    ["a key with its value", { ab: "cd" }, WITHHELD_TOO_LONG],
    ["numbers, which have no characters to read", [1234, 5678], undefined],
  ] as const)("counts the characters of %s", (_name, value, expected) => {
    expect(valueOverBudget(value, charactersOnly(3))).toBe(expected);
  });

  it("walks a deep value without recursion", () => {
    let value: unknown = "end";
    for (let depth = 0; depth < 100_000; depth += 1) {
      value = [value];
    }

    expect(valueOverBudget(value, rowsOnly(200_000))).toBeUndefined();
    expect(valueOverBudget(value, rowsOnly(50_000))).toBe(WITHHELD);
  });

  it("refuses an array with too many items before it reads any of them", () => {
    const items = unreadableAfter([]);

    expect(valueOverBudget({ items }, rowsOnly(2))).toBe(WITHHELD);
  });

  it("never puts more items on its stack than the row budget, however the arrays nest", () => {
    const pushes = { count: 0 };
    const value = arraysEndingInArrays(NESTED_LEVELS, ITEMS_PER_LEVEL, pushes);

    const marker = valueOverBudget(value, rowsOnly(NESTED_ROW_BUDGET));

    expect(marker).toBe(WITHHELD);
    expect(pushes.count).toBeLessThanOrEqual(NESTED_ROW_BUDGET);
  });

  it("stops at the first string past the character budget", () => {
    const value = [unreadableObject(), "abcd"];

    expect(valueOverBudget(value, charactersOnly(3))).toBe(WITHHELD_TOO_LONG);
  });
});

/** Levels of the nested input, its items at each level, and a budget each level alone fits. */
const NESTED_LEVELS = 10;
const ITEMS_PER_LEVEL = 30;
const NESTED_ROW_BUDGET = 100;

/**
 * Arrays that each end in the next: every level has `items` items, the last of them the next level.
 * Every item a walk reads from an array counts once in `pushes`: a walk reads an item to push it.
 */
function arraysEndingInArrays(levels: number, items: number, pushes: { count: number }): unknown[] {
  let value: unknown[] = [];
  for (let level = 0; level < levels; level += 1) {
    value = countingReads([...new Array<number>(items - 1).fill(0), value], pushes);
  }
  return value;
}

/** An array that counts each read of one of its items. */
function countingReads(items: unknown[], reads: { count: number }): unknown[] {
  return new Proxy(items, {
    get(target, property, receiver) {
      if (typeof property === "string" && /^\d+$/.test(property)) {
        reads.count += 1;
      }
      return Reflect.get(target, property, receiver);
    },
  });
}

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

/** An object whose one value throws when read: a walk that reads it has not stopped in time. */
function unreadableObject(): object {
  return Object.defineProperty({}, "late", {
    enumerable: true,
    get: () => {
      throw new Error("read past the budget");
    },
  });
}
