import { redactValue } from "../../redaction.js";
import {
  type BoundsInput,
  budgetFillingShapes,
  densestShapes,
  INPUT_CAPS,
} from "./bounds-inputs.js";

/**
 * The child process of the redactor's bounds test: it redacts each large input of one group at
 * both levels, one at a time, and exits 0 when all are done. The groups are the inputs below, and
 * the shapes of each cap in `bounds-inputs.ts`, named by the cap's index. The test runs it with a
 * fixed small heap, so an input whose redaction costs too much memory ends it with a fatal error,
 * and one that throws ends it with exit code 1. It prints each input's name, time and the peak
 * memory of the process so far, never a value.
 */

/** One mebibyte of characters. */
const MEBI = 1_048_576;

/** Exit code for an input whose redaction threw. */
const EXIT_THREW = 1;

/** Exit code for a group that does not exist. */
const EXIT_UNKNOWN_GROUP = 2;

/** Kibibytes in a mebibyte, for the peak memory `process.resourceUsage` gives in kibibytes. */
const KIBI_PER_MEBI = 1024;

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

/** Long texts, each built only when its turn comes so one is in memory at a time. */
const TEXT_INPUTS: readonly BoundsInput[] = [
  ["an 8 MiB frame of one-letter words", () => ({ text: repeatedTo("a ", FRAME_LENGTH) })],
  ["20 Mi characters of prose in one string", () => ({ text: repeatedTo(SENTENCE, TEXT_LENGTH) })],
  ["20 Mi characters of short words", () => ({ text: repeatedTo(SHORT_WORDS, TEXT_LENGTH) })],
  ["1,000,000 rows of 19 characters", () => ({ text: `${RUN_ROW}\n`.repeat(ROW_COUNT) })],
  ...RUN_LENGTHS.map(
    (length): BoundsInput => [
      `one base64 run of ${length / MEBI} Mi characters`,
      () => ({ text: "A".repeat(length) }),
    ],
  ),
];

/** The group the test names: `texts`, or a cap's index for that cap's shapes. */
function inputsOf(group: string | undefined): readonly BoundsInput[] {
  if (group === "texts") {
    return TEXT_INPUTS;
  }
  const cap = INPUT_CAPS[Number(group)];
  if (cap === undefined) {
    console.log("no such group of inputs");
    process.exit(EXIT_UNKNOWN_GROUP);
  }
  return [...densestShapes(cap), ...budgetFillingShapes(cap)];
}

/** Redacts one input at one level, prints its time and peak, and ends the process if it throws. */
function redactTimed(name: string, level: "content" | "strict", value: unknown): void {
  const started = performance.now();
  try {
    redactValue(value, level);
  } catch (error) {
    console.log(
      `${name} at the ${level} level threw ${error instanceof Error ? error.name : "a value"}`,
    );
    process.exit(EXIT_THREW);
  }
  const milliseconds = Math.round(performance.now() - started);
  const peak = Math.round(process.resourceUsage().maxRSS / KIBI_PER_MEBI);
  console.log(`${name} at the ${level} level: ${milliseconds} ms, peak ${peak} MiB so far`);
}

// One value serves both levels: the redactor never changes its input, and two copies of the
// largest inputs would not fit the heap together.
for (const [name, build] of inputsOf(process.argv[2])) {
  const value = build();
  redactTimed(name, "content", value);
  redactTimed(name, "strict", value);
}
