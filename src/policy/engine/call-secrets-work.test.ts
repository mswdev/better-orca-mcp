import { describe, expect, it } from "vitest";
import { MAX_ANSWER_BYTES } from "../../backend/_shared/answer-limits.js";
import {
  type LiteralWork,
  REDACTED,
  redactLiteralValues,
  redactLiteralValuesIn,
} from "../../redaction.js";
import { MAX_ARGUMENT_BYTES } from "../../sandbox/limits.js";
import { MAX_ARGUMENT_LENGTH } from "../../tools/catalog/run-command.js";
import { MAX_CALL_SECRET_CHARACTERS, MAX_CALL_SECRETS } from "./rpc-check.js";

/**
 * The work of removing one call's secret values from its answer and its error, counted in steps
 * (`LiteralWork`), not timed. At the maxima the gate allows, the work is at most twice the values'
 * total length for each matcher built, plus twice the characters read: never the product of the two.
 */

/** Each value's length at the maxima: the total length shared evenly over the count. */
const VALUE_LENGTH = MAX_CALL_SECRET_CHARACTERS / MAX_CALL_SECRETS;

/** The longest wait for one test here: it reads 16 MiB of text, more than once. */
const TEST_TIMEOUT_MS = 60_000;

/** How long each small string and key is, in the answer made of many. */
const SMALL_TEXT_LENGTH = 8;

/** The bound on steps: two for each value character per matcher, two for each text character. */
function stepBound(matchers: number, textCharacters: number): number {
  return 2 * matchers * MAX_CALL_SECRET_CHARACTERS + 2 * textCharacters;
}

/**
 * The values at the maxima, chosen to make a matcher work hardest: each a long run of one letter
 * that ends in two letters of its own, so a text of that letter keeps the matcher deep and every
 * character follows a fallback.
 */
function hardestValues(): string[] {
  return Array.from({ length: MAX_CALL_SECRETS }, (_, index) => {
    const ending = String.fromCharCode(0x100 + index, 0x200 + index);
    return `${"a".repeat(VALUE_LENGTH - ending.length)}${ending}`;
  });
}

/** One string of 16 MiB: the run of one letter, with one value in the middle. */
function oneLongAnswer(values: readonly string[]): string {
  const half = "a".repeat(MAX_ANSWER_BYTES / 2);
  return `${half}${values[0]}${half}`.slice(0, MAX_ANSWER_BYTES);
}

/** 16 MiB in small objects, each one key and one string of the run's letter. */
function manySmallTexts(): Array<Record<string, string>> {
  const count = MAX_ANSWER_BYTES / (2 * SMALL_TEXT_LENGTH);
  const small = "a".repeat(SMALL_TEXT_LENGTH);
  return Array.from({ length: count }, () => ({ [small]: small }));
}

describe("the maxima for one call's secrets", () => {
  it("let the longest argument a run tool takes through, four times over", () => {
    expect(MAX_CALL_SECRET_CHARACTERS).toBe(4 * MAX_ARGUMENT_LENGTH);
  });

  it("let every script call through for length, whose arguments are at most 64 KiB", () => {
    expect(MAX_CALL_SECRET_CHARACTERS).toBeGreaterThanOrEqual(MAX_ARGUMENT_BYTES);
  });

  it("share evenly into whole values of at least the shortest secret", () => {
    expect(Number.isInteger(VALUE_LENGTH)).toBe(true);
    expect(hardestValues().join("").length).toBe(MAX_CALL_SECRET_CHARACTERS);
  });
});

describe("removing one call's secrets at the maxima", () => {
  it(
    "reads a 16 MiB answer in one string within the bound, and removes the value in it",
    () => {
      const values = hardestValues();
      const answer = oneLongAnswer(values);
      const work: LiteralWork = { steps: 0 };

      const result = redactLiteralValues(answer, values, work);

      expect(work.steps).toBeLessThanOrEqual(stepBound(1, answer.length));
      expect(result).toContain(REDACTED);
      expect(result).not.toContain(values[0]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reads a 16 MiB answer of a million small strings and keys within the bound, one matcher",
    () => {
      const values = hardestValues();
      const answer = manySmallTexts();
      const work: LiteralWork = { steps: 0 };

      redactLiteralValuesIn(answer, values, work);

      expect(work.steps).toBeLessThanOrEqual(stepBound(1, MAX_ANSWER_BYTES));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    "reads a 16 MiB error, its three fields each with a matcher of its own, within the bound",
    () => {
      const values = hardestValues();
      const orcaData = { rows: [oneLongAnswer(values)] };
      const orcaMessage = `${values[1]} refused`;
      const message = "The target's Orca reported an error for this operation.";
      const work: LiteralWork = { steps: 0 };

      redactLiteralValues(message, values, work);
      redactLiteralValues(orcaMessage, values, work);
      redactLiteralValuesIn(orcaData, values, work);

      const characters = message.length + orcaMessage.length + "rows".length + MAX_ANSWER_BYTES;
      expect(work.steps).toBeLessThanOrEqual(stepBound(3, characters));
    },
    TEST_TIMEOUT_MS,
  );
});
