import { describe, expect, it } from "vitest";
import { MIN_PIECE_LENGTH } from "./encoded-pieces.js";
import { endOfPadding, endOfRun, endOfSegment, findLongRun, isRunCode } from "./run-characters.js";

/** The same search as {@link findLongRun}, written as a regular expression, for short texts. */
const LONG_RUN_ORACLE = new RegExp(`[A-Za-z0-9+/_-]{${MIN_PIECE_LENGTH}}[A-Za-z0-9+/_-]*`, "g");

/** Characters the random texts are made of: run characters, and others that end a run. */
const ALPHABET = ["A", "z", "9", "+", "/", "_", "-", " ", "=", ".", "%", "é", "😀"];

/** Random texts compared with the oracle, and the longest. */
const ORACLE_TEXTS = 20_000;
const LONGEST_ORACLE_TEXT = 60;

/** A small seeded generator (a linear congruential one), so every run tests the same texts. */
function seeded(seed: number): () => number {
  const multiplier = 1_103_515_245;
  const increment = 12_345;
  const modulus = 2 ** 31;
  let state = seed;
  return () => {
    state = (state * multiplier + increment) % modulus;
    return state / modulus;
  };
}

/** What the oracle finds at or after `from`. */
function oracle(text: string, from: number): { start: number; end: number } | undefined {
  LONG_RUN_ORACLE.lastIndex = from;
  const match = LONG_RUN_ORACLE.exec(text);
  return match === null ? undefined : { start: match.index, end: match.index + match[0].length };
}

describe("isRunCode", () => {
  it.each(["A", "Z", "a", "z", "0", "9", "+", "/", "_", "-"])("accepts %s", (character) => {
    expect(isRunCode(character.charCodeAt(0))).toBe(true);
  });

  it.each([" ", "=", ".", "%", "é", "😀", "\n"])("refuses %j", (character) => {
    expect(isRunCode(character.charCodeAt(0))).toBe(false);
  });
});

describe("endOfRun, endOfPadding and endOfSegment", () => {
  it("return where the run, the padding or the segment stops", () => {
    const text = "AB+/_-==x=y.z";

    expect(endOfRun(text, 0)).toBe(6);
    expect(endOfPadding(text, 6)).toBe(8);
    expect(endOfSegment(text, 6)).toBe(11);
  });

  it("return `from` where nothing matches, at the text's end and past it", () => {
    expect(endOfRun("A.", 1)).toBe(1);
    expect(endOfPadding("A", 1)).toBe(1);
    expect(endOfSegment("A", 5)).toBe(5);
  });
});

describe("findLongRun", () => {
  it("finds the first run of 12 characters or more, whole", () => {
    const text = "a short word, then QUJDREVGR0hJSktM.";

    expect(findLongRun(text, 0)).toEqual({ start: 19, end: 35 });
  });

  it("finds nothing when every run is shorter than 12", () => {
    expect(findLongRun("ABCDEFGHIJK ABCDEFGHIJK", 0)).toBeUndefined();
  });

  it("starts a run at `from` even when a run character comes before it", () => {
    expect(findLongRun("AAAAAAAAAAAAAAAAAAAA", 5)).toEqual({ start: 5, end: 20 });
  });

  it("agrees with the regular expression on random texts from every position", () => {
    const random = seeded(1);
    const differences: string[] = [];

    for (let count = 0; count < ORACLE_TEXTS; count += 1) {
      const length = Math.floor(random() * LONGEST_ORACLE_TEXT);
      const characters = Array.from(
        { length },
        () => ALPHABET[Math.floor(random() * ALPHABET.length)],
      );
      const text = characters.join("");
      const from = Math.floor(random() * (text.length + 1));
      if (JSON.stringify(findLongRun(text, from)) !== JSON.stringify(oracle(text, from))) {
        differences.push(`${JSON.stringify(text)} from ${from}`);
      }
    }

    expect(differences).toEqual([]);
  });
});
