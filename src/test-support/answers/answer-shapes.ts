/**
 * TEST SUPPORT ONLY: the densest JSON a paired runtime can send in a given number of bytes, one
 * shape per way of making a value cheap to send and costly to hold. Each builder returns JSON text
 * of at most the bytes it is given (in UTF-8), so a test can fill a path's byte cap exactly.
 */

import { ANSWER_TEXT_LIMITS } from "../../backend/_shared/answer-limits.js";

/** One shape: a name for reports and a builder of JSON text of at most `bytes` UTF-8 bytes. */
export interface AnswerShape {
  readonly name: string;
  readonly build: (bytes: number) => string;
}

/** The longest key of the long-keys shape. */
const LONG_KEY_LENGTH = 1000;
/** Digits of the counter that makes each long key distinct. */
const LONG_KEY_COUNTER_DIGITS = 8;
/** Keys are numbered in base 36, the shortest digits `toString` writes. */
const KEY_RADIX = 36;
/**
 * The tokens and line breaks a shape "up to the budget" may hold: the budget, less room for the
 * envelope around it.
 */
const BUDGET_ROOM = ANSWER_TEXT_LIMITS.maxTokensWithLineBreaks - 64;
/** The width of a row in the row shapes: wide enough for the redactor's costliest reading. */
const ROW_WIDTH = 16;
/** One row of the row shapes. */
const ROW = "abcdefghijklmnop".slice(0, ROW_WIDTH);
/** A short JSON document base64-encoded into one string by the base64 shape. */
const BASE64_UNIT = Buffer.from("[{},{},{},{},{},{},{},{},{},{},{},{}]").toString("base64");

/** An array of one unit repeated to fill the bytes: `[u,u,...,u]`. */
function arrayOf(unit: string, bytes: number): string {
  const count = Math.max(1, Math.floor((bytes - 1) / (unit.length + 1)));
  return arrayOfCount(unit, count);
}

/** An array of one unit repeated `count` times. */
function arrayOfCount(unit: string, count: number): string {
  return `[${`${unit},`.repeat(count - 1)}${unit}]`;
}

/**
 * An array of one unit holding `tokens` structural tokens each, repeated to fill the bytes or the
 * budget, whichever is smaller.
 */
function arrayUpToBudget(unit: string, tokens: number, bytes: number): string {
  const byBytes = Math.floor((bytes - 1) / (unit.length + 1));
  return arrayOfCount(unit, Math.min(byBytes, Math.floor(BUDGET_ROOM / (tokens + 1))));
}

/**
 * Objects of one distinct key each, `{"k0":0}`, four tokens with the comma: as many as the budget
 * holds, or the bytes when they are fewer.
 */
function distinctKeyObjectsUpToBudget(bytes: number): string {
  const tokensEach = 4;
  const longestBytes = 12;
  const count = Math.min(Math.floor(BUDGET_ROOM / tokensEach), Math.floor(bytes / longestBytes));
  const members = Array.from(
    { length: count },
    (_, index) => `{"k${index.toString(KEY_RADIX)}":0}`,
  );
  return `[${members.join(",")}]`;
}

/** One string of rows ending in an escaped line feed, filling the bytes or the budget. */
function rowsUpToBudget(row: string, bytes: number): string {
  const unit = `${row}\\n`;
  return `"${unit.repeat(Math.min(Math.floor((bytes - 2) / unit.length), BUDGET_ROOM))}"`;
}

/** Joins members made by `member(index)` inside `open` and `close` while they fit the bytes. */
function joinedWhileFits(
  bytes: number,
  brackets: readonly [string, string],
  member: (index: number) => string,
): string {
  const members: string[] = [];
  let size = brackets[0].length + brackets[1].length;
  for (let index = 0; ; index += 1) {
    const next = member(index);
    if (size + next.length + 1 > bytes) {
      break;
    }
    members.push(next);
    size += next.length + 1;
  }
  return `${brackets[0]}${members.join(",")}${brackets[1]}`;
}

/** One string whose JSON text repeats an escape or a character to fill the bytes. */
function stringOf(unit: string, unitBytes: number, bytes: number): string {
  return `"${unit.repeat(Math.floor((bytes - 2) / unitBytes))}"`;
}

/** A long key made distinct by a counter at its end. */
function longKey(index: number): string {
  const counter = index.toString(KEY_RADIX).padStart(LONG_KEY_COUNTER_DIGITS, "0");
  return `"${"x".repeat(LONG_KEY_LENGTH - LONG_KEY_COUNTER_DIGITS)}${counter}":0`;
}

/**
 * Arrays nested `depth` deep: `[[[...]]]`.
 *
 * @param depth - How many arrays, each inside the last.
 * @returns The JSON text, `2 * depth` bytes.
 */
export function nestedArrays(depth: number): string {
  return `${"[".repeat(depth)}${"]".repeat(depth)}`;
}

/** The shapes every path is tried with, at its byte cap. */
export const ANSWER_SHAPES: readonly AnswerShape[] = [
  { name: "empty objects", build: (bytes) => arrayOf("{}", bytes) },
  { name: "empty arrays", build: (bytes) => arrayOf("[]", bytes) },
  { name: "zeros", build: (bytes) => arrayOf("0", bytes) },
  { name: "nulls", build: (bytes) => arrayOf("null", bytes) },
  { name: "trues", build: (bytes) => arrayOf("true", bytes) },
  { name: "heap numbers 1.5", build: (bytes) => arrayOf("1.5", bytes) },
  { name: "heap numbers 1e300", build: (bytes) => arrayOf("1e300", bytes) },
  { name: "empty strings", build: (bytes) => arrayOf('""', bytes) },
  { name: "one-character strings", build: (bytes) => arrayOf('"a"', bytes) },
  { name: "one-key objects", build: (bytes) => arrayOf('{"a":""}', bytes) },
  {
    name: "objects with distinct keys",
    build: (bytes) => joinedWhileFits(bytes, ["[", "]"], (i) => `{"k${i.toString(KEY_RADIX)}":0}`),
  },
  {
    name: "one object with millions of keys",
    build: (bytes) => joinedWhileFits(bytes, ["{", "}"], (i) => `"k${i.toString(KEY_RADIX)}":0`),
  },
  {
    name: "one object with long keys",
    build: (bytes) => joinedWhileFits(bytes, ["{", "}"], longKey),
  },
  { name: "arrays nested 10,000 deep", build: () => nestedArrays(10_000) },
  { name: "arrays nested 100,000 deep", build: () => nestedArrays(100_000) },
  { name: "arrays nested to the cap", build: (bytes) => nestedArrays(Math.floor(bytes / 2)) },
  { name: "one string of \\u0000 escapes", build: (bytes) => stringOf("\\u0000", 6, bytes) },
  { name: "one string of line breaks", build: (bytes) => stringOf("\\n", 2, bytes) },
  { name: "one string of prose", build: (bytes) => stringOf("prose ", 6, bytes) },
  {
    name: "one string of two-byte characters",
    build: (bytes) => stringOf("Ā", 2, bytes),
  },
  {
    name: "one ASCII string with one two-byte character",
    build: (bytes) => `"Ā${"a".repeat(bytes - 4)}"`,
  },
  {
    name: "one string of three-byte characters, one per byte of the cap",
    build: (bytes) => stringOf("一", 1, bytes),
  },
  { name: "one string of \\u000a escapes", build: (bytes) => stringOf("\\u000a", 6, bytes) },
  { name: "empty objects up to the budget", build: (bytes) => arrayUpToBudget("{}", 2, bytes) },
  {
    name: "one-key objects up to the budget",
    build: (bytes) => arrayUpToBudget('{"a":""}', 3, bytes),
  },
  { name: "objects with distinct keys up to the budget", build: distinctKeyObjectsUpToBudget },
  {
    name: "one-character strings up to the budget",
    build: (bytes) => arrayUpToBudget('"a"', 0, bytes),
  },
  {
    name: "16-character strings up to the budget",
    build: (bytes) => arrayUpToBudget(`"${ROW}"`, 0, bytes),
  },
  {
    name: "one string of line feeds up to the budget",
    build: (bytes) => rowsUpToBudget("", bytes),
  },
  {
    name: "one string of 16-character rows up to the budget",
    build: (bytes) => rowsUpToBudget(ROW, bytes),
  },
  {
    name: "one string of web addresses with a token",
    build: (bytes) => stringOf("http://a?token=x ", 17, bytes),
  },
  { name: "one string of orca:// links", build: (bytes) => stringOf("orca://x ", 9, bytes) },
  { name: "one string of pairing parameters", build: (bytes) => stringOf("&pairing=x", 10, bytes) },
  {
    name: "one string of base64 JSON",
    build: (bytes) => stringOf(`${BASE64_UNIT} `, BASE64_UNIT.length + 1, bytes),
  },
];
