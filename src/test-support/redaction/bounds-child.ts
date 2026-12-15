import { MAX_PIECE_LENGTH } from "../../redaction/encoded-pieces.js";
import {
  isWithheldValue,
  redactValue,
  registerSecretValues,
  WITHHELD_TOO_LONG,
} from "../../redaction.js";
import {
  type BoundsInput,
  type BoundsLevel,
  budgetFillingShapes,
  denseRemovalShapes,
  densestShapes,
  INPUT_CAPS,
  strictShapes,
} from "./bounds-inputs.js";
import { FAKE_OFFERS, fakePairingCode } from "./fake-offers.js";
import { FAKE_REGISTERED_SECRETS } from "./random-text.js";

/**
 * The child process of the redactor's bounds test: it redacts each large input of one group at its
 * levels, one at a time, and exits 0 when all are done. The groups are the texts below, the shapes
 * of each cap in `bounds-inputs.ts` named by the cap's index, `removals` (rows dense with
 * removals at the content level) and `strict` (the strict level's own shapes). The test runs it
 * with a fixed small heap, so an input whose redaction costs too much memory ends it with a fatal
 * error, one that throws ends it with exit code 1, and one the redactor must withhold but does not
 * ends it with exit code 3. It prints each input's name, time and the peak memory of the process
 * so far, never a value. Fake secrets are registered first, as the server always has some, so
 * every input also pays for looking for them across its rows.
 */

/** One mebibyte of characters. */
const MEBI = 1_048_576;

/** Exit code for an input whose redaction threw. */
const EXIT_THREW = 1;

/** Exit code for a group that does not exist. */
const EXIT_UNKNOWN_GROUP = 2;

/** Exit code for an input the redactor had to withhold whole and did not. */
const EXIT_NOT_WITHHELD = 3;

/** Kibibytes in a mebibyte, for the peak memory `process.resourceUsage` gives in kibibytes. */
const KIBI_PER_MEBI = 1024;

/** A sentence of prose with a few words long enough to be judged as base64 runs. */
const SENTENCE =
  "The operator reads the configuration of each paired runtime, and internationalization stays readable. ";

/** Short words, none long enough to be judged. */
const SHORT_WORDS = "a bb ccc dddd eeeee ";

/** A row of 19 base64 characters: a run long enough to be judged in every row. */
const RUN_ROW = "abcdefghijklmnopqrs";

/**
 * Base64 that fails the whole-run test but holds a stretch of offer characters every 31 bytes:
 * thirty `a`s and a `~`, three times so the base64 repeats without padding. Each stretch is long
 * enough to be weighed, so the redactor checks it for field names, the costliest path.
 */
const STRETCHY_UNIT = Buffer.from(`${"a".repeat(30)}~`.repeat(3)).toString("base64");

/** The shortest and longest word of the words input, and the code its words are cut from. */
const SHORTEST_WORD = 12;
const LONGEST_WORD = 40;
const WORD_SOURCE = fakePairingCode(FAKE_OFFERS[0]).repeat(2);

/** Rows in the many-rows input. */
const ROW_COUNT = 1_000_000;

/** Characters in each of the large single-string inputs. */
const FRAME_LENGTH = 8 * MEBI;
const TEXT_LENGTH = 20 * MEBI;
const RUN_LENGTHS = [16 * MEBI, 32 * MEBI];
const LONGEST_RUN_LENGTH = 32 * MEBI;

/** Text of a given length made by repeating a unit. */
function repeatedTo(unit: string, length: number): string {
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
}

/** Words of every length from 12 to 40, cut from a fake pairing code, a space apart. */
function wordsOfJudgedLengths(): string {
  const words: string[] = [];
  for (let length = SHORTEST_WORD; length <= LONGEST_WORD; length += 1) {
    words.push(WORD_SOURCE.slice(length, length * 2));
  }
  return repeatedTo(`${words.join(" ")} `, TEXT_LENGTH);
}

/** Long texts, each built only when its turn comes so one is in memory at a time. */
const TEXT_INPUTS: readonly BoundsInput[] = [
  textInput("an 8 MiB frame of one-letter words", () => repeatedTo("a ", FRAME_LENGTH)),
  textInput("20 Mi characters of prose in one string", () => repeatedTo(SENTENCE, TEXT_LENGTH)),
  textInput("20 Mi characters of short words", () => repeatedTo(SHORT_WORDS, TEXT_LENGTH)),
  textInput("1,000,000 rows of 19 characters", () => `${RUN_ROW}\n`.repeat(ROW_COUNT)),
  ...RUN_LENGTHS.map((length) =>
    textInput(`one base64 run of ${length / MEBI} Mi characters`, () => "A".repeat(length)),
  ),
  textInput("one base64 run of 32 Mi characters that fails the whole-run test", () =>
    repeatedTo(STRETCHY_UNIT, LONGEST_RUN_LENGTH),
  ),
  ...RUN_LENGTHS.map((length) =>
    textInput(
      `${length / MEBI} Mi characters of the longest judged runs, each failing the whole-run test`,
      () => repeatedTo(`${repeatedTo(STRETCHY_UNIT, MAX_PIECE_LENGTH)} `, length),
    ),
  ),
  textInput("20 Mi characters of words of 12 to 40 characters", wordsOfJudgedLengths),
];

/** A text under the key `text`, redacted at both levels. */
function textInput(name: string, build: () => string): BoundsInput {
  return { name, build: () => ({ text: build() }), levels: ["content", "strict"] };
}

/** The group the test names: `texts`, or a cap's index for that cap's shapes. */
function inputsOf(group: string | undefined): readonly BoundsInput[] {
  if (group === "texts") {
    return TEXT_INPUTS;
  }
  if (group === "removals") {
    return denseRemovalShapes();
  }
  if (group === "strict") {
    return strictShapes();
  }
  const cap = INPUT_CAPS[Number(group)];
  if (cap === undefined) {
    console.log("no such group of inputs");
    process.exit(EXIT_UNKNOWN_GROUP);
  }
  return [...densestShapes(cap), ...budgetFillingShapes(cap)];
}

/**
 * Redacts one input at one level, prints its time and peak, and ends the process if it throws or
 * was not withheld when it had to be.
 */
function redactTimed(input: BoundsInput, level: BoundsLevel, value: unknown): void {
  const started = performance.now();
  let redacted: unknown;
  try {
    redacted = redactValue(value, level);
  } catch (error) {
    const thrown = error instanceof Error ? error.name : "a value";
    console.log(`${input.name} at the ${level} level threw ${thrown}`);
    process.exit(EXIT_THREW);
  }
  const milliseconds = Math.round(performance.now() - started);
  const peak = Math.round(process.resourceUsage().maxRSS / KIBI_PER_MEBI);
  console.log(`${input.name} at the ${level} level: ${milliseconds} ms, peak ${peak} MiB so far`);
  if (input.mustBeWithheld === true && !isWithheldWhole(redacted)) {
    console.log(`${input.name} at the ${level} level was not withheld`);
    process.exit(EXIT_NOT_WITHHELD);
  }
}

/** Whether a redacted value is a stand-in for one withheld whole, for its rows or its length. */
function isWithheldWhole(redacted: unknown): boolean {
  return (
    isWithheldValue(redacted) ||
    JSON.stringify(redacted) === JSON.stringify({ withheld: WITHHELD_TOO_LONG })
  );
}

registerSecretValues(FAKE_REGISTERED_SECRETS);

/**
 * Builds one input and redacts it at each of its levels. One value serves both levels: the
 * redactor never changes its input, and two copies of the largest inputs would not fit the heap
 * together. The value lives only in this call, so the previous input is garbage by the time the
 * next is built: a loop variable would hold it while the next one is built.
 */
function redactInput(input: BoundsInput): void {
  const value = input.build();
  for (const level of input.levels) {
    redactTimed(input, level, value);
  }
}

for (const input of inputsOf(process.argv[2])) {
  redactInput(input);
}
