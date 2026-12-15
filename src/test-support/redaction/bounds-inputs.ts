import { ROW_BUDGET } from "../../redaction.js";
import { fixedBytes } from "./corpus.js";

/**
 * TEST SUPPORT ONLY: the largest inputs the server can hand the redactor, built as `JSON.parse`
 * would give them. Each cap on what reaches the redactor gets the shapes densest in rows it allows,
 * counting the bytes each row costs in JSON (a line feed in a string is the two bytes `\n`), and
 * the shapes that fill it with exactly as many rows as the row budget allows, of the costliest
 * kinds. Every value is fake and built from fixed text.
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

/**
 * The caps: this server's limit on a CLI call's output (`MAX_CLI_STDOUT_BYTES`), a native answer
 * staged in parts (`MAX_STAGED_REPLY_LENGTH`), and one frame of a stream.
 */
export const INPUT_CAPS: readonly InputCap[] = [
  { name: "64 MiB of CLI output", size: 64 * MEBI, canParseNestedArrays: false },
  { name: "20 Mi characters of a native answer", size: 20 * MEBI, canParseNestedArrays: true },
  { name: "an 8 MiB frame", size: 8 * MEBI, canParseNestedArrays: true },
];

/** One input: a name and a builder, so only one is in memory at a time. */
export type BoundsInput = readonly [string, () => unknown];

/** How many times a unit of JSON fits in a cap. */
function fits(cap: InputCap, unitBytes: number): number {
  return Math.floor(cap.size / unitBytes);
}

/** An array of `count` items made by `make`. */
function arrayOf(count: number, make: () => unknown): unknown[] {
  return Array.from({ length: count }, make);
}

/**
 * The shapes densest in rows that a cap allows, by the bytes one row costs in JSON. Most hold more
 * rows than the budget, so they are withheld after a count; rows of 11 or 12 characters in an
 * 8 MiB frame fit within it and are redacted.
 *
 * @param cap - The cap.
 * @returns Its inputs.
 */
export function densestShapes(cap: InputCap): BoundsInput[] {
  const shapes: BoundsInput[] = [
    ["only line feeds", () => ({ note: "\n".repeat(fits(cap, 2)) })],
    ["rows of 'a'", () => ({ note: "a\n".repeat(fits(cap, 3)) })],
    ["CRLF rows", () => ({ note: "\r\n".repeat(fits(cap, 4)) })],
    ["rows of 11 characters", () => ({ note: "abcdefghijk\n".repeat(fits(cap, 13)) })],
    ["rows of 12 characters", () => ({ note: "abcdefghijkl\n".repeat(fits(cap, 14)) })],
    ["narrow and wide rows", () => ({ note: "abcdefghijk\nabcdefghijkl\n".repeat(fits(cap, 27)) })],
    ["empty strings in an array", () => arrayOf(fits(cap, 3), () => "")],
    ["one-character strings in an array", () => arrayOf(fits(cap, 4), () => "a")],
    ["numbers in an array", () => new Array(fits(cap, 2)).fill(0)],
    ...nestedArrayShapes(cap),
  ];
  return shapes.map(([name, build]) => [`${cap.name}: ${name}`, build]);
}

/** Small arrays in an array, where `JSON.parse` can build them at all. */
function nestedArrayShapes(cap: InputCap): BoundsInput[] {
  if (!cap.canParseNestedArrays) {
    return [];
  }
  return [
    ["arrays of one empty string in an array", () => arrayOf(fits(cap, 5), () => [""])],
    ["empty arrays in an array", () => arrayOf(fits(cap, 3), () => [])],
  ];
}

/** The width of a row narrow enough to join a chain of narrow rows. */
const NARROW_WIDTH = 11;

/** The bytes a row's line feed costs in JSON. */
const ROW_BREAK_BYTES = 2;

/**
 * The shapes that hold exactly as many rows as the budget allows, as wide as the cap lets them,
 * of the kinds that cost the redactor most per row: base64 runs it judges, rows narrow enough to
 * be read as one chain, and one call per row.
 *
 * @param cap - The cap.
 * @returns Its inputs.
 */
export function budgetFillingShapes(cap: InputCap): BoundsInput[] {
  const width = Math.floor(cap.size / ROW_BUDGET) - ROW_BREAK_BYTES;
  const shapes: BoundsInput[] = [
    [`rows of ${width} base64 characters`, () => budgetRowsOf(base64Run(width))],
    ["a key and a value per row", () => keyedRows()],
  ];
  if (width > NARROW_WIDTH) {
    shapes.push([
      `rows of ${NARROW_WIDTH} base64 characters`,
      () => budgetRowsOf(base64Run(NARROW_WIDTH)),
    ]);
  }
  return shapes.map(([name, build]) => [`${cap.name}: at the budget, ${name}`, build]);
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

/** An object with as many one-row keys and values as the budget allows: two calls per entry. */
function keyedRows(): Record<string, string> {
  const entries = Math.floor((ROW_BUDGET - 1) / 2);
  const object: Record<string, string> = {};
  for (let index = 0; index < entries; index += 1) {
    object[`k${index}`] = "v";
  }
  return object;
}
