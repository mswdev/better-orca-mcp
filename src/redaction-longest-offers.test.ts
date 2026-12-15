import { describe, expect, it } from "vitest";
import { REDACTED, type RedactionLevel, redactLines } from "./redaction.js";
import {
  fakePairingCode,
  KEPT_PIECE_LENGTH,
  LONGEST_OFFERS,
} from "./test-support/redaction/fake-offers.js";
import { seededRandom } from "./test-support/redaction/random-text.js";

const LEVELS = ["strict", "content"] as const;

/** Short cuts are taken at every length from 12 to this, so their ends fall at every place in a base64 group. */
const LONGEST_SHORT_CUT = KEPT_PIECE_LENGTH + 3;

/** Short cuts redacted in one line, a space apart: the same runs, far fewer calls. */
const CUTS_PER_LINE = 4096;

/** Long prefix and suffix cuts are taken for every this-many-th length: a prime, so the lengths fall at every place in a base64 group. */
const LONG_CUT_LENGTH_STEP = 997;

/** Cuts of random place and length, at least 12 characters long. */
const RANDOM_CUT_COUNT = 200;

/** Time for one test of every cut of a 115,000-character code. */
const LONGEST_OFFER_TIMEOUT_MS = 60_000;

/** Every cut of 12 to 15 characters, at every start. */
function shortCuts(code: string): string[] {
  const cuts: string[] = [];
  for (let start = 0; start + KEPT_PIECE_LENGTH <= code.length; start += 1) {
    for (let length = KEPT_PIECE_LENGTH; length <= LONGEST_SHORT_CUT; length += 1) {
      cuts.push(code.slice(start, start + length));
    }
  }
  return cuts.filter((cut) => cut.length >= KEPT_PIECE_LENGTH);
}

/** The prefix and suffix cuts of every step-th length, the whole code, and cuts of random place and length. */
function longCuts(code: string): string[] {
  const cuts = [code];
  for (let length = KEPT_PIECE_LENGTH; length < code.length; length += LONG_CUT_LENGTH_STEP) {
    cuts.push(code.slice(0, length), code.slice(code.length - length));
  }
  const random = seededRandom(code.length);
  for (let index = 0; index < RANDOM_CUT_COUNT; index += 1) {
    const start = Math.floor(random() * (code.length - KEPT_PIECE_LENGTH));
    const length =
      KEPT_PIECE_LENGTH + Math.floor(random() * (code.length - start - KEPT_PIECE_LENGTH));
    cuts.push(code.slice(start, start + length));
  }
  return cuts;
}

/** The short cuts a level keeps, redacted many to a line. */
function keptShortCuts(cuts: readonly string[], level: RedactionLevel): string[] {
  const kept: string[] = [];
  for (let first = 0; first < cuts.length; first += CUTS_PER_LINE) {
    const line = cuts.slice(first, first + CUTS_PER_LINE);
    const redacted = redactLines([line.join(" ")], level)[0]?.split(" ") ?? [];
    kept.push(...line.filter((_cut, index) => redacted[index] !== REDACTED));
  }
  return kept;
}

/** The long cuts a level keeps, each redacted alone, so a neighbour's removal cannot hide one. */
function keptLongCuts(cuts: readonly string[], level: RedactionLevel): string[] {
  return cuts.filter((cut) => redactLines([cut], level)[0] !== REDACTED);
}

/** How a kept cut is reported: its length and place, never its text. */
function described(code: string, cuts: readonly string[]): string[] {
  return cuts.map((cut) => `${cut.length} characters at ${code.indexOf(cut)}`);
}

describe.each(LONGEST_OFFERS)("$name", (offer) => {
  const code = fakePairingCode(offer);

  it.each(LEVELS)(
    "removes every cut of 12 to 15 characters, at every start, at the %s level",
    (level) => {
      expect(described(code, keptShortCuts(shortCuts(code), level))).toEqual([]);
    },
    LONGEST_OFFER_TIMEOUT_MS,
  );

  it.each(LEVELS)(
    "removes long cuts from either end and of random place and length, at the %s level",
    (level) => {
      expect(described(code, keptLongCuts(longCuts(code), level))).toEqual([]);
    },
    LONGEST_OFFER_TIMEOUT_MS,
  );
});
