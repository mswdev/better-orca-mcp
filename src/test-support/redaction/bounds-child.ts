import { redactValue } from "../../redaction.js";

/**
 * The child process of the redactor's bounds test: it redacts each large input below at both
 * levels, one at a time, and exits 0 when all are done. The test runs it with a fixed small heap,
 * so an input whose redaction costs too much memory ends it with a fatal error, and one that throws
 * ends it with exit code 1. It prints each input's name and time, never a value.
 */

/** One mebibyte of characters. */
const MEBI = 1_048_576;

/** Exit code for an input whose redaction threw. */
const EXIT_THREW = 1;

/** A sentence of prose with a few words long enough to be judged as base64 runs. */
const SENTENCE =
  "The operator reads the configuration of each paired runtime, and internationalization stays readable. ";

/** Short words, none long enough to be judged. */
const SHORT_WORDS = "a bb ccc dddd eeeee ";

/** A row of 19 base64 characters: a run long enough to be judged in every row. */
const RUN_ROW = "abcdefghijklmnopqrs";

/** Rows in the many-rows input. */
const ROW_COUNT = 1_000_000;

/** Characters in each of the large single-string inputs. */
const FRAME_LENGTH = 8 * MEBI;
const TEXT_LENGTH = 20 * MEBI;
const RUN_LENGTHS = [16 * MEBI, 32 * MEBI];

/** Text of a given length made by repeating a unit. */
function repeatedTo(unit: string, length: number): string {
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
}

/** The inputs, each built only when its turn comes so one is in memory at a time. */
const INPUTS: readonly (readonly [string, () => string])[] = [
  ["an 8 MiB frame of one-letter words", () => repeatedTo("a ", FRAME_LENGTH)],
  ["20 Mi characters of prose in one string", () => repeatedTo(SENTENCE, TEXT_LENGTH)],
  ["20 Mi characters of short words", () => repeatedTo(SHORT_WORDS, TEXT_LENGTH)],
  ["1,000,000 rows of 19 characters", () => `${RUN_ROW}\n`.repeat(ROW_COUNT)],
  ...RUN_LENGTHS.map(
    (length) =>
      [`one base64 run of ${length / MEBI} Mi characters`, () => "A".repeat(length)] as const,
  ),
];

/** Redacts one input at one level, prints its time, and ends the process if it throws. */
function redactTimed(name: string, level: "content" | "strict", text: string): void {
  const started = performance.now();
  try {
    redactValue({ text }, level);
  } catch (error) {
    console.log(
      `${name} at the ${level} level threw ${error instanceof Error ? error.name : "a value"}`,
    );
    process.exit(EXIT_THREW);
  }
  console.log(`${name} at the ${level} level: ${Math.round(performance.now() - started)} ms`);
}

for (const [name, build] of INPUTS) {
  redactTimed(name, "content", build());
  redactTimed(name, "strict", build());
}
