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
/** The tokens kept free for the envelope around a shape "up to the budget". */
const ENVELOPE_TOKEN_ROOM = 64;
/** The two quotes around a JSON string. */
const QUOTES_BYTES = 2;
/** The opening and the closing bracket of one level of nesting. */
const NESTING_LEVEL_BYTES = 2;
/** Depths of the shapes nested past the limit but far from the cap. */
const DEEP_NESTING = 10_000;
const DEEPER_NESTING = 100_000;
/** Zeros in each array of the shape whose arrays each end in the next. */
const ZEROS_PER_LEVEL = 1_000_000;
/** One character of two bytes in UTF-8, and one of three. */
const TWO_BYTE_CHARACTER = "Ā";
const THREE_BYTE_CHARACTER = "一";
/**
 * The tokens and line breaks a shape "up to the budget" may hold: the budget, less room for the
 * envelope around it.
 */
const BUDGET_ROOM = ANSWER_TEXT_LIMITS.maxTokensWithLineBreaks - ENVELOPE_TOKEN_ROOM;
/** The width of a row in the row shapes: wide enough for the redactor's costliest reading. */
const ROW_WIDTH = 16;
/** One row of the row shapes. */
const ROW = "abcdefghijklmnop".slice(0, ROW_WIDTH);
/** A row of the carriage return shapes: 14 characters, as wide as the costliest such row read. */
const CARRIAGE_RETURN_ROW = ROW.slice(0, 14);
/** A line separator, which JSON lets a string hold unescaped. */
const LINE_SEPARATOR = "\u2028";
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
 * An array of one unit repeated to fill the bytes or the budget, whichever is smaller. Each unit
 * costs its own structural tokens and its comma.
 */
function arrayUpToBudget(unit: string, bytes: number): string {
  const byBytes = Math.floor((bytes - 1) / (unit.length + 1));
  return arrayOfCount(unit, Math.min(byBytes, Math.floor(BUDGET_ROOM / (tokensIn(unit) + 1))));
}

/** The structural tokens of a unit, outside its strings. */
function tokensIn(unit: string): number {
  return unit.replace(/"[^"]*"/g, "").replace(/[^{}[\],:]/g, "").length;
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

/**
 * One string of rows each ending in a row break as JSON writes it (an escaped line feed unless
 * told otherwise), filling the bytes or the budget.
 */
function rowsUpToBudget(row: string, bytes: number, rowBreak = "\\n"): string {
  const unit = `${row}${rowBreak}`;
  const byBytes = Math.floor((bytes - QUOTES_BYTES) / Buffer.byteLength(unit));
  return `"${unit.repeat(Math.min(byBytes, BUDGET_ROOM))}"`;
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
function stringOf(unit: string, bytes: number): string {
  return `"${unit.repeat(Math.floor((bytes - QUOTES_BYTES) / Buffer.byteLength(unit)))}"`;
}

/**
 * Arrays of up to a million zeros that each end in the next, `[0,...,0,[0,...,0,[...]]]`, as many
 * levels as the bytes hold. A walk over the parsed value that keeps each level's place holds every
 * level's items at once.
 */
function arraysEndingInArrays(bytes: number): string {
  const zeros = Math.min(ZEROS_PER_LEVEL, Math.floor(bytes / NESTING_LEVEL_BYTES) - 1);
  const levelBytes = zeros * NESTING_LEVEL_BYTES + NESTING_LEVEL_BYTES;
  const outerLevels = Math.max(0, Math.floor(bytes / levelBytes) - 1);
  const opening = `[${"0,".repeat(zeros)}`.repeat(outerLevels);
  return `${opening}${arrayOfCount("0", zeros)}${"]".repeat(outerLevels)}`;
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
  { name: "arrays nested 10,000 deep", build: () => nestedArrays(DEEP_NESTING) },
  { name: "arrays nested 100,000 deep", build: () => nestedArrays(DEEPER_NESTING) },
  {
    name: "arrays nested to the cap",
    build: (bytes) => nestedArrays(Math.floor(bytes / NESTING_LEVEL_BYTES)),
  },
  { name: "arrays of a million zeros, each ending in the next", build: arraysEndingInArrays },
  { name: "one string of \\u0000 escapes", build: (bytes) => stringOf("\\u0000", bytes) },
  { name: "one string of line breaks", build: (bytes) => stringOf("\\n", bytes) },
  { name: "one string of carriage returns", build: (bytes) => stringOf("\\r", bytes) },
  {
    name: "one string of unescaped line separators",
    build: (bytes) => stringOf(LINE_SEPARATOR, bytes),
  },
  { name: "one string of prose", build: (bytes) => stringOf("prose ", bytes) },
  {
    name: "one string of two-byte characters",
    build: (bytes) => stringOf(TWO_BYTE_CHARACTER, bytes),
  },
  {
    name: "one ASCII string with one two-byte character",
    build: (bytes) =>
      `"${TWO_BYTE_CHARACTER}${"a".repeat(bytes - QUOTES_BYTES - Buffer.byteLength(TWO_BYTE_CHARACTER))}"`,
  },
  {
    name: "one string of three-byte characters, one per byte of the cap",
    // One character per byte of the cap: a staged answer's length counts characters.
    build: (bytes) => `"${THREE_BYTE_CHARACTER.repeat(bytes - QUOTES_BYTES)}"`,
  },
  { name: "one string of \\u000a escapes", build: (bytes) => stringOf("\\u000a", bytes) },
  { name: "empty objects up to the budget", build: (bytes) => arrayUpToBudget("{}", bytes) },
  {
    name: "one-key objects up to the budget",
    build: (bytes) => arrayUpToBudget('{"a":""}', bytes),
  },
  { name: "objects with distinct keys up to the budget", build: distinctKeyObjectsUpToBudget },
  {
    name: "one-character strings up to the budget",
    build: (bytes) => arrayUpToBudget('"a"', bytes),
  },
  {
    name: "16-character strings up to the budget",
    build: (bytes) => arrayUpToBudget(`"${ROW}"`, bytes),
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
    name: "one string of 14-character rows ending in a carriage return, up to the budget",
    build: (bytes) => rowsUpToBudget(CARRIAGE_RETURN_ROW, bytes, "\\r"),
  },
  {
    name: "one string of 1-character rows ending in an unescaped line separator, up to the budget",
    build: (bytes) => rowsUpToBudget("a", bytes, LINE_SEPARATOR),
  },
  {
    name: "one string of web addresses with a token",
    build: (bytes) => stringOf("http://a?token=x ", bytes),
  },
  { name: "one string of orca:// links", build: (bytes) => stringOf("orca://x ", bytes) },
  { name: "one string of pairing parameters", build: (bytes) => stringOf("&pairing=x", bytes) },
  {
    name: "one string of base64 JSON",
    build: (bytes) => stringOf(`${BASE64_UNIT} `, bytes),
  },
];
