import { ROW_BUDGET, STRICT_CHARACTER_BUDGET } from "../../redaction.js";
import { fixedBytes } from "./corpus.js";
import { FAKE_REGISTERED_SECRETS } from "./random-text.js";

/**
 * TEST SUPPORT ONLY: the largest inputs the server can hand the redactor, built as `JSON.parse`
 * would give them. Each cap on what reaches the redactor gets the shapes densest in rows it allows,
 * counting the bytes each row costs in JSON (a line feed in a string is the two bytes `\n`; each
 * other row break the redactor splits at gets its own shape at its own cost), and
 * the shapes that fill it with exactly as many rows as the row budget allows, of the costliest
 * kinds. One row dense with removals is tried at the content level at the sizes an answer can
 * have, and the strict level gets its own shapes at its character budget. Every value is fake and
 * built from fixed text.
 */

/** One mebibyte. */
const MEBI = 1_048_576;

/** A cap on what reaches the redactor, in bytes or characters of JSON. */
export interface InputCap {
  readonly name: string;
  readonly size: number;
  /**
   * Whether `JSON.parse` can build a cap of small arrays in an array under a 560 MiB heap. It
   * cannot at 64 MiB: it ends the process before the redactor sees the value.
   */
  readonly canParseNestedArrays: boolean;
}

/** A level of the redactor. */
export type BoundsLevel = "content" | "strict";

/** Both levels. */
const BOTH_LEVELS: readonly BoundsLevel[] = ["content", "strict"];

/**
 * The caps: this server's limit on one answer, from the CLI or a runtime (`MAX_ANSWER_BYTES` and
 * `MAX_STAGED_REPLY_LENGTH`, 16 MiB and 16 Mi characters), and one frame of a stream; and 64 MiB,
 * four times past every cap, so the redactor's own bounds do not lean on the backends' caps.
 */
export const INPUT_CAPS: readonly InputCap[] = [
  { name: "64 MiB, past every cap", size: 64 * MEBI, canParseNestedArrays: false },
  { name: "16 MiB of an answer", size: 16 * MEBI, canParseNestedArrays: true },
  { name: "an 8 MiB frame", size: 8 * MEBI, canParseNestedArrays: true },
];

/**
 * One input: a name, a builder (so only one is in memory at a time), the levels it is redacted
 * at, and whether the redactor must withhold it whole.
 */
export interface BoundsInput {
  readonly name: string;
  readonly build: () => unknown;
  readonly levels: readonly BoundsLevel[];
  readonly mustBeWithheld?: boolean;
}

/** An input redacted at both levels. */
function atBothLevels(name: string, build: () => unknown): BoundsInput {
  return { name, build, levels: BOTH_LEVELS };
}

/** How many times a unit of JSON fits in a cap. */
function fits(cap: InputCap, unitBytes: number): number {
  return Math.floor(cap.size / unitBytes);
}

/** An array of `count` items made by `make`. */
function arrayOf(count: number, make: () => unknown): unknown[] {
  return Array.from({ length: count }, make);
}

/**
 * The row breaks other than a line feed, each with the fewest bytes it costs in a JSON string:
 * `\r` and `\f` have two-character escapes, a vertical tab must be escaped as `\u000b`, and the
 * others may be sent raw in UTF-8 (two bytes for U+0085, three for U+2028 and U+2029). So 16 MiB
 * of answer holds about 5.6 million line separators: the row budget is their only bound.
 */
const OTHER_ROW_BREAKS: ReadonlyArray<readonly [name: string, rowBreak: string, bytes: number]> = [
  ["carriage returns", "\r", 2],
  ["vertical tabs", "\v", 6],
  ["form feeds", "\f", 2],
  ["next-line characters", "\u0085", 2],
  ["line separators", "\u2028", 3],
  ["paragraph separators", "\u2029", 3],
];

/** Every row break the redactor splits at, `\r\n` as one. */
const EVERY_ROW_BREAK = ["\n", "\r\n", ...OTHER_ROW_BREAKS.map(([, rowBreak]) => rowBreak)];

/**
 * The shapes densest in rows that a cap allows, by the bytes one row costs in JSON. Most hold more
 * rows than the budget, so they are withheld after a count; rows of 11 or 12 characters in an
 * 8 MiB frame fit within it and are redacted.
 *
 * @param cap - The cap.
 * @returns Its inputs.
 */
export function densestShapes(cap: InputCap): BoundsInput[] {
  const shapes: ReadonlyArray<readonly [string, () => unknown]> = [
    ["only line feeds", () => ({ note: "\n".repeat(fits(cap, 2)) })],
    ...OTHER_ROW_BREAKS.map(
      ([name, rowBreak, bytes]) =>
        [`only ${name}`, () => ({ note: rowBreak.repeat(fits(cap, bytes)) })] as const,
    ),
    ["rows of 'a'", () => ({ note: "a\n".repeat(fits(cap, 3)) })],
    ["CRLF rows", () => ({ note: "\r\n".repeat(fits(cap, 4)) })],
    ["rows of 11 characters", () => ({ note: "abcdefghijk\n".repeat(fits(cap, 13)) })],
    ["rows of 12 characters", () => ({ note: "abcdefghijkl\n".repeat(fits(cap, 14)) })],
    ["narrow and wide rows", () => ({ note: "abcdefghijk\nabcdefghijkl\n".repeat(fits(cap, 27)) })],
    ["empty strings in an array", () => arrayOf(fits(cap, 3), () => "")],
    ["one-character strings in an array", () => arrayOf(fits(cap, 4), () => "a")],
    ["numbers in an array", () => new Array(fits(cap, 2)).fill(0)],
    ["arrays of a million numbers, each ending in the next", () => arraysEndingInArrays(cap)],
    ...nestedArrayShapes(cap),
  ];
  return shapes.map(([name, build]) => atBothLevels(`${cap.name}: ${name}`, build));
}

/** The items of each level of {@link arraysEndingInArrays}: one level alone fits the budget. */
const NESTED_LEVEL_ITEMS = 1_000_000;

/**
 * Arrays of numbers that each end in the next, as many levels as the cap holds: a count that read
 * each item only when it reached it would hold every level's items on its stack at once.
 */
function arraysEndingInArrays(cap: InputCap): unknown[] {
  const levels = Math.floor(fits(cap, 2) / NESTED_LEVEL_ITEMS);
  let value: unknown[] = [];
  for (let level = 0; level < levels; level += 1) {
    // Built at its final length: a push would grow each level's store by half as much again.
    const items: unknown[] = new Array(NESTED_LEVEL_ITEMS).fill(0);
    items[NESTED_LEVEL_ITEMS - 1] = value;
    value = items;
  }
  return value;
}

/** Small arrays in an array, where `JSON.parse` can build them at all. */
function nestedArrayShapes(cap: InputCap): Array<readonly [string, () => unknown]> {
  if (!cap.canParseNestedArrays) {
    return [];
  }
  return [
    ["arrays of one empty string in an array", () => arrayOf(fits(cap, 5), () => [""])],
    ["empty arrays in an array", () => arrayOf(fits(cap, 3), () => [])],
  ];
}

/** The fewest characters base64 JSON is judged at: `eyJ` and 16 more run characters. */
const SHORTEST_ENCODED_JSON_LENGTH = 19;

/** Base64 JSON of an object cut to the shortest length judged as base64 JSON. */
const SHORTEST_ENCODED_JSON = Buffer.from(
  JSON.stringify({ note: "x".repeat(SHORTEST_ENCODED_JSON_LENGTH) }),
)
  .toString("base64url")
  .slice(0, SHORTEST_ENCODED_JSON_LENGTH);

/** One kind of removal: its name and a unit holding one. */
type RemovalUnit = readonly [string, string];

/**
 * Units that each hold one removal at the content level, repeated to fill one row: the densest
 * found for each kind of rule. A space ends a link or a run; `&` ends a query value, so those need
 * none.
 */
const CONTENT_REMOVAL_UNITS: readonly RemovalUnit[] = [
  ["orca:// links", "orca:// "],
  ["orca://x links", "orca://x "],
  ["percent-encoded orca:// links", "orca%3A%2F%2F "],
  ["19-character base64 JSON words", `${SHORTEST_ENCODED_JSON} `],
  ["JWT-like words", `${SHORTEST_ENCODED_JSON}.x `],
  ["&pairing=x parameters", "&pairing=x"],
  ["web addresses with a token in the query", "http://a?token=x "],
  ["12-character pieces of a code", "eyJ2IjoyLCJl "],
  ["a registered secret", `${FAKE_REGISTERED_SECRETS[0]} `],
];

/**
 * The strict level's own units, beside the content ones it removes too: its key-value, flag,
 * header and bearer rules, which remove a value with a callback per match.
 */
const STRICT_REMOVAL_UNITS: readonly RemovalUnit[] = [
  ["token=x pairs", "token=x "],
  ['token="x" pairs', 'token="x" '],
  ["&t=x parameters", "&t=x"],
  ["--token x flags", "--token x "],
  ["bearer credentials", "Bearer abcdefgh "],
  ...CONTENT_REMOVAL_UNITS,
];

/**
 * The sizes an answer can have once the backends cap it: 16 Mi characters, and an 8 MiB frame.
 * The row budget does not bound removals within one row; these sizes do.
 */
const ANSWER_SIZES: readonly number[] = [16 * MEBI, 8 * MEBI];

/**
 * One row filled with removals of each kind, at the content level, at each size an answer can
 * have.
 *
 * @returns The inputs.
 */
export function denseRemovalShapes(): BoundsInput[] {
  return ANSWER_SIZES.flatMap((size) =>
    CONTENT_REMOVAL_UNITS.map(([name, unit]) => ({
      name: `${size / MEBI} Mi characters: one row of ${name}`,
      build: () => ({ note: unit.repeat(Math.floor(size / unit.length)) }),
      levels: ["content"] as const,
    })),
  );
}

/** The characters of the key `note` that each strict input holds its text under. */
const NOTE_KEY_LENGTH = "note".length;

/** The characters of text that fill the strict budget beside the key `note`. */
const STRICT_TEXT_LENGTH = STRICT_CHARACTER_BUDGET - NOTE_KEY_LENGTH;

/** A text of `length` characters made by repeating a unit. */
function repeatedTo(unit: string, length: number): string {
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
}

/**
 * The strict level's shapes at its character budget: one row of each kind of removal, the same as
 * rows and as a list of strings, and the costliest rows at the row budget that fit it; then one
 * far over it, which it must withhold.
 *
 * @returns The inputs, at the strict level only.
 */
export function strictShapes(): BoundsInput[] {
  const shapes: Array<readonly [string, () => unknown]> = [
    ...STRICT_REMOVAL_UNITS.map(([name, unit]) => strictRow(`one row of ${name}`, unit)),
    ["rows of token=x", () => ({ note: repeatedTo("token=x\n", STRICT_TEXT_LENGTH) })],
    [
      "rows of Authorization headers",
      () => ({ note: repeatedTo("Authorization: x\n", STRICT_TEXT_LENGTH) }),
    ],
    [
      "token=x pairs in a list",
      () => ({
        note: arrayOf(Math.floor(STRICT_TEXT_LENGTH / "token=x ".length), () => "token=x "),
      }),
    ],
    ["rows of 2 characters at the row budget", () => budgetRowsOf("ab")],
    ["a registered secret cut one character a row", () => secretCutEveryCharacter(["\n"])],
    [
      "a registered secret cut one character a row, by every kind of row break in turn",
      () => secretCutEveryCharacter(EVERY_ROW_BREAK),
    ],
    ["a key and a value per row", () => keyedRows()],
    ...['"', "'"].map(
      (quote) =>
        [
          `a credential's ${quote}-quoted value left open over every other row break in turn`,
          () => openQuotedValueOverRowBreaks(quote),
        ] as const,
    ),
    [
      "rows that each end a credential's quoted value of each kind and open one of each",
      () => quotedValuesEndedAndOpenedEveryRow(),
    ],
  ];
  const within: BoundsInput[] = shapes.map(([name, build]) => ({
    name: `the strict budget: ${name}`,
    build,
    levels: ["strict"],
  }));
  const over: BoundsInput = {
    name: "20 Mi characters of token=x pairs, far over the strict budget",
    build: () => ({ note: "token=x ".repeat((20 * MEBI) / "token=x ".length) }),
    levels: ["strict"],
    mustBeWithheld: true,
  };
  return [...within, over];
}

/** One row of a unit, as long as the strict budget allows. */
function strictRow(name: string, unit: string): readonly [string, () => unknown] {
  return [name, () => ({ note: repeatedTo(unit, STRICT_TEXT_LENGTH) })];
}

/** The width of a row narrow enough to join a chain of narrow rows. */
const NARROW_WIDTH = 11;

/** The bytes a row's line feed costs in JSON. */
const ROW_BREAK_BYTES = 2;

/**
 * The shapes that hold exactly as many rows as the budget allows, as wide as the cap lets them,
 * of the kinds that cost the redactor most per row: base64 runs it judges, rows narrow enough to
 * be read as one chain, a registered secret cut by every row break, and one call per row.
 *
 * @param cap - The cap.
 * @returns Its inputs.
 */
export function budgetFillingShapes(cap: InputCap): BoundsInput[] {
  const width = Math.floor(cap.size / ROW_BUDGET) - ROW_BREAK_BYTES;
  const shapes: Array<readonly [string, () => unknown]> = [
    [`rows of ${width} base64 characters`, () => budgetRowsOf(base64Run(width))],
    ["a key and a value per row", () => keyedRows()],
    ["a registered secret cut one character a row", () => secretCutEveryCharacter(["\n"])],
    [
      "a registered secret cut one character a row, by every kind of row break in turn",
      () => secretCutEveryCharacter(EVERY_ROW_BREAK),
    ],
  ];
  if (width > NARROW_WIDTH) {
    shapes.push([
      `rows of ${NARROW_WIDTH} base64 characters`,
      () => budgetRowsOf(base64Run(NARROW_WIDTH)),
    ]);
  }
  return shapes.map(([name, build]) => atBothLevels(`${cap.name}: at the budget, ${name}`, build));
}

/** A base64url run of a given length, from fixed bytes. */
function base64Run(length: number): string {
  return fixedBytes(length).toString("base64url").slice(0, length);
}

/** An object whose note holds a row as often as the budget allows, beside its own two rows. */
function budgetRowsOf(row: string): { note: string } {
  const objectAndKeyRows = 2;
  return { note: `${row}\n`.repeat(ROW_BUDGET - objectAndKeyRows - 1) + row };
}

/**
 * An object whose note holds a registered secret over and over, one character a row, as many rows
 * as the budget allows: every row is part of a secret that row breaks cut. The breaks are taken in
 * turn from `rowBreaks`.
 */
function secretCutEveryCharacter(rowBreaks: readonly string[]): { note: string } {
  const secret = FAKE_REGISTERED_SECRETS[0];
  const objectAndKeyRows = 2;
  const rows = Array.from(
    { length: ROW_BUDGET - objectAndKeyRows },
    (_unused, index) => secret[index % secret.length],
  );
  return {
    note: rows
      .map((row, index) => (index === 0 ? row : `${rowBreaks[index % rowBreaks.length]}${row}`))
      .join(""),
  };
}

/**
 * An object whose note opens a credential's quoted value and never closes it, then holds every row
 * break but a line feed in turn, as many rows as the budget allows. The strict level finds such a
 * value at its row's end and scans the rows after it for a closing quote, and must scan them once,
 * not once for each break.
 */
function openQuotedValueOverRowBreaks(quote: string): { note: string } {
  const objectKeyAndFirstRows = 3;
  const rowBreaks = OTHER_ROW_BREAKS.map(([, rowBreak]) => rowBreak);
  const breaks = Array.from(
    { length: ROW_BUDGET - objectKeyAndFirstRows },
    (_unused, index) => rowBreaks[index % rowBreaks.length],
  );
  return { note: `token=${quote}${breaks.join("")}` };
}

/**
 * An object whose note holds rows that each end a credential's quoted value of each kind and open
 * one of each, each row ended by a row break other than a line feed, taken in turn, as many as the
 * character budget allows. Every row is then one where a value's rest ends, which the strict level
 * reads three times: whole, and from each kind's closing quote.
 */
function quotedValuesEndedAndOpenedEveryRow(): { note: string } {
  const row = `a" b' token="c secret='d`;
  const rowBreaks = OTHER_ROW_BREAKS.map(([, rowBreak]) => rowBreak);
  const rows = Math.floor(STRICT_TEXT_LENGTH / (row.length + 1));
  return {
    note: Array.from(
      { length: rows },
      (_unused, index) => `${row}${rowBreaks[index % rowBreaks.length]}`,
    ).join(""),
  };
}

/** An object with as many one-row keys and values as the budget allows: two calls per entry. */
function keyedRows(): Record<string, string> {
  const entries = Math.floor((ROW_BUDGET - 1) / 2);
  const object: Record<string, string> = {};
  for (let index = 0; index < entries; index += 1) {
    object[`k${index}`] = "v";
  }
  return object;
}
