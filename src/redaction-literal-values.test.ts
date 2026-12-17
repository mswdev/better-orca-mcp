import { describe, expect, it } from "vitest";
import { REDACTED, redactLiteralValues, redactLiteralValuesIn } from "./redaction.js";

/**
 * The removal of one call's literal values reads a text once for all of them. These tests hold it
 * to what the removal before it did, value by value: everything that removed, this removes too.
 */

/** One character of a text, by where it stood in the original, or a marker. */
type Token = { readonly character: string; readonly at: number } | typeof REDACTED;

/** The text as markers and characters, splitting at markers as `String.split` does. */
function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let offset = 0;
  text.split(REDACTED).forEach((segment, index) => {
    if (index > 0) {
      tokens.push(REDACTED);
      offset += REDACTED.length;
    }
    for (const character of segment) {
      tokens.push({ character, at: offset });
      offset += character.length;
    }
  });
  return tokens;
}

/**
 * The positions of the original text that the removal before one pass took: each value in turn,
 * split out of every stretch between markers, leftmost first, as `split(value).join(marker)` did.
 */
function positionsRemovedValueByValue(text: string, values: readonly string[]): Set<number> {
  const removed = new Set<number>();
  let tokens = tokenize(text);
  for (const value of values.filter((each) => each.length > 0)) {
    tokens = removeOneValue(tokens, value, removed);
  }
  return removed;
}

/** One value's removal over tokens: each leftmost occurrence between markers becomes a marker. */
function removeOneValue(tokens: readonly Token[], value: string, removed: Set<number>): Token[] {
  const result: Token[] = [];
  let index = 0;
  while (index < tokens.length) {
    const window = tokens.slice(index, index + value.length);
    const isMatch =
      window.length === value.length &&
      window.every((token, offset) => token !== REDACTED && token.character === value[offset]);
    if (!isMatch) {
      result.push(tokens[index] as Token);
      index += 1;
      continue;
    }
    for (const token of window) {
      removed.add((token as Exclude<Token, typeof REDACTED>).at);
    }
    result.push(REDACTED);
    index += value.length;
  }
  return result;
}

/** Every occurrence of every value in the original, outside its markers, as [start, end). */
function occurrences(text: string, values: readonly string[]): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  let offset = 0;
  for (const segment of text.split(REDACTED)) {
    for (const value of values.filter((each) => each.length > 0)) {
      for (let start = 0; start + value.length <= segment.length; start += 1) {
        if (segment.startsWith(value, start)) {
          found.push([offset + start, offset + start + value.length]);
        }
      }
    }
    offset += segment.length + REDACTED.length;
  }
  return found;
}

/** The text expected: occurrences merged where they overlap (not where they only touch). */
function expectedRemoval(text: string, values: readonly string[]): string {
  const sorted = occurrences(text, values).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && last[1] > start) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  let kept = 0;
  let result = "";
  for (const [start, end] of merged) {
    result += text.slice(kept, start) + REDACTED;
    kept = end;
  }
  return result + text.slice(kept);
}

/** The positions an expected removal covers. */
function coveredPositions(text: string, values: readonly string[]): Set<number> {
  const covered = new Set<number>();
  for (const [start, end] of occurrences(text, values)) {
    for (let at = start; at < end; at += 1) {
      covered.add(at);
    }
  }
  return covered;
}

/** The bits of the generator's state below these repeat too soon to use. */
const LOW_BITS = 16;

/**
 * A small deterministic generator, so a failing case can be found again: a linear congruential
 * one, read from its high bits, since its low bits cycle with a short period.
 */
function generator(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return (state >>> LOW_BITS) % limit;
  };
}

/** The alphabet of the generated cases: few letters, so values overlap, and the marker's own. */
const PIECES = ["a", "a", "b", "b", "c", "[", "]", "r", "e", REDACTED];

/** How many generated cases run. */
const CASES = 2000;

/** One generated text or value from the pieces. */
function pieceString(next: (limit: number) => number, length: number): string {
  return Array.from({ length }, () => PIECES[next(PIECES.length)]).join("");
}

describe("redactLiteralValues, against the removal value by value", () => {
  it("removes every occurrence, overlapping ones as one marker and touching ones apart", () => {
    expect(redactLiteralValues("abcdefg", ["cdefg", "abcd"])).toBe(REDACTED);
    expect(redactLiteralValues("aaaa", ["aa"])).toBe(REDACTED);
    expect(redactLiteralValues("secretsecret", ["secret"])).toBe(`${REDACTED}${REDACTED}`);
    expect(redactLiteralValues("x-ab-y", ["b", "ab"])).toBe(`x-${REDACTED}-y`);
  });

  it("finds a value after a longer one fails part way, and never inside a marker", () => {
    expect(redactLiteralValues("aaab", ["aab", "aaaa"])).toBe(`a${REDACTED}`);
    expect(redactLiteralValues("abc", ["abcd", "bc"])).toBe(`a${REDACTED}`);
    expect(redactLiteralValues(`[re${REDACTED}d]`, ["red", "d]", "[re"])).toBe(
      `${REDACTED}${REDACTED}${REDACTED}`,
    );
    expect(redactLiteralValues(REDACTED, ["dact", "[redacted]"])).toBe(REDACTED);
  });

  it("removes a superset of what the removal value by value removed, on generated cases", () => {
    const next = generator(41);
    const mismatches: string[] = [];

    for (let index = 0; index < CASES; index += 1) {
      const text = pieceString(next, 1 + next(24));
      const values = Array.from({ length: 1 + next(4) }, () => pieceString(next, 1 + next(4)));
      const covered = coveredPositions(text, values);
      const isSuperset = [...positionsRemovedValueByValue(text, values)].every((at) =>
        covered.has(at),
      );
      if (!isSuperset || redactLiteralValues(text, values) !== expectedRemoval(text, values)) {
        mismatches.push(JSON.stringify({ text, values }));
      }
    }

    expect(mismatches).toEqual([]);
  });

  it("removes the same from every string and key of a value", () => {
    const value = { "k-aab": ["aaab", { "aab-": "aaaa" }], n: 1 };

    expect(redactLiteralValuesIn(value, ["aab", "aaaa"])).toEqual({
      [`k-${REDACTED}`]: [`a${REDACTED}`, { [`${REDACTED}-`]: REDACTED }],
      n: 1,
    });
  });
});
