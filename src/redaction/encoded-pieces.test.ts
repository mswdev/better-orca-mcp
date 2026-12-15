import { describe, expect, it } from "vitest";
import {
  FAKE_OFFERS,
  FOREIGN_CHARACTER_OFFERS,
  fakePairingCode,
} from "../test-support/redaction/fake-offers.js";
import {
  generatedRuns,
  holdsPieceByDefinition,
} from "../test-support/redaction/reference-judge.js";
import {
  findPieceCharacters,
  holdsEncodedOfferPiece,
  isEncodedOfferPiece,
  isOfferText,
  MAX_PIECE_LENGTH,
  MIN_PIECE_LENGTH,
  MIN_STRETCH_BYTES,
} from "./encoded-pieces.js";

const CODE = fakePairingCode(FAKE_OFFERS[0]);

/** Runs no rule may take for a piece of a pairing code. */
const NOT_PIECES: readonly (readonly [string, string])[] = [
  ["a sha256 in hex", "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"],
  ["a sha256 in base64", "n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg"],
  ["a UUID's last group", "c15b0f00a08c"],
  ["an ed25519 key's body", "AAAAC3NzaC1lZDI1NTE5AAAAIGZha2Uta2V5LWZvci10ZXN0cy1vbmx5LTAx"],
  ["a camel-case name", "registerSecretValues"],
];

/** How many generated runs the comparison with the rule's definition reads, and its seed. */
const COMPARED_RUNS = 4000;
const COMPARISON_SEED = 7;
/** The least share of the runs each outcome takes: whole pieces, stretches only, and kept. */
const EACH_OUTCOME_SHARE = 0.05;

/** The length of the pieces the glue table cuts: a piece a snippet or a wrapped row might show. */
const GLUED_PIECE_LENGTH = 40;
/** The farthest start in a code the glue table cuts a piece at. */
const GLUED_PIECE_LAST_START = 340;

/** Bits one base64 character carries. */
const BITS_PER_CHARACTER = 6;
/** Bits in one byte. */
const BITS_PER_BYTE = 8;

/**
 * The shortest piece that holds {@link MIN_STRETCH_BYTES} whole bytes wherever it is cut: a cut
 * can start up to one character's bits into a byte.
 */
const SHORTEST_STRETCH_PIECE = Math.ceil(
  (MIN_STRETCH_BYTES * BITS_PER_BYTE + BITS_PER_CHARACTER) / BITS_PER_CHARACTER,
);

/**
 * The most characters glued to a piece of {@link SHORTEST_STRETCH_PIECE} or more that it is always
 * found with. The rule allows fewer than {@link MIN_PIECE_LENGTH} of the run's characters outside
 * the stretch, and up to two of the piece's own fall outside it: one at the cut, one where the glue
 * meets it.
 */
const MOST_GLUE_ALWAYS_FOUND = MIN_PIECE_LENGTH - 3;

/** Words glued to a piece: a plain word, mixed letters and digits, and characters whose bytes fall outside the set. */
const GLUE_WORDS = ["Waitingfor", "Q7mZk2LpXv", "z9z9z9z9z9"];

/** The lengths of the pieces cut for the glue bound: one of each length modulo four. */
const STRETCH_PIECE_LENGTHS = [0, 1, 2, 3].map((extra) => SHORTEST_STRETCH_PIECE + extra);

/** Every cut of every clean fake code at {@link STRETCH_PIECE_LENGTHS}. */
const stretchPieces = FAKE_OFFERS.flatMap((offer) => {
  const code = fakePairingCode(offer);
  return STRETCH_PIECE_LENGTHS.flatMap((length) =>
    Array.from({ length: code.length - length + 1 }, (_unused, start) =>
      code.slice(start, start + length),
    ),
  );
});

/** Whether a piece is kept with some start of a word, up to the bound, glued before or after it. */
function keepsWithGlue(piece: string, word: string): boolean {
  for (let length = 1; length <= MOST_GLUE_ALWAYS_FOUND; length += 1) {
    const glue = word.slice(0, length);
    if (!holdsEncodedOfferPiece(`${glue}${piece}`) || !holdsEncodedOfferPiece(`${piece}${glue}`)) {
      return true;
    }
  }
  return false;
}

describe("isEncodedOfferPiece", () => {
  it.each([0, 1, 2, 3])(
    "finds a piece of a code that starts at character %i of a group",
    (start) => {
      const piece = CODE.slice(start + 40, start + 40 + MIN_PIECE_LENGTH);

      expect(isEncodedOfferPiece(piece)).toBe(true);
    },
  );

  it("finds a piece in standard base64 as well as base64url", () => {
    const standard = Buffer.from(JSON.stringify(FAKE_OFFERS[1].offer)).toString("base64");

    expect(isEncodedOfferPiece(standard.slice(30, 90))).toBe(true);
  });

  it("leaves a run one character shorter than the shortest judged", () => {
    expect(isEncodedOfferPiece(CODE.slice(40, 40 + MIN_PIECE_LENGTH - 1))).toBe(false);
  });

  it("leaves a run longer than any code could be", () => {
    const run = "QUFB".repeat(MAX_PIECE_LENGTH / 4 + 1);

    expect(isEncodedOfferPiece(run)).toBe(false);
  });

  it("judges a run of the longest judged length", () => {
    const run = "QUFB".repeat(MAX_PIECE_LENGTH / 4);

    expect(isEncodedOfferPiece(run)).toBe(true);
  });

  it.each(NOT_PIECES)("leaves %s", (_name, run) => {
    expect(isEncodedOfferPiece(run)).toBe(false);
  });
});

describe("holdsEncodedOfferPiece", () => {
  /** The pieces of every clean fake code the glue table cuts. */
  const pieces = FAKE_OFFERS.flatMap((offer) => {
    const code = fakePairingCode(offer);
    const starts = Math.min(GLUED_PIECE_LAST_START, code.length - GLUED_PIECE_LENGTH);
    return Array.from({ length: starts + 1 }, (_unused, start) =>
      code.slice(start, start + GLUED_PIECE_LENGTH),
    );
  });

  it("finds a whole piece", () => {
    expect(holdsEncodedOfferPiece(CODE.slice(40, 80))).toBe(true);
  });

  it.each(["x", "ab", "0123", "Waiting"])(
    "finds every 40-character piece with '%s' glued before or after it",
    (glue) => {
      const kept = pieces.filter(
        (piece) =>
          !holdsEncodedOfferPiece(`${glue}${piece}`) || !holdsEncodedOfferPiece(`${piece}${glue}`),
      );

      expect(kept).toEqual([]);
    },
  );

  it.each(["AA", "AAAA", "NCAA", "xAAy"])(
    "finds every 40-character piece with '%s', twelve zero bits, glued before or after it",
    (glue) => {
      const kept = pieces.filter(
        (piece) =>
          !holdsEncodedOfferPiece(`${glue}${piece}`) || !holdsEncodedOfferPiece(`${piece}${glue}`),
      );

      expect(kept).toEqual([]);
    },
  );

  it("finds a piece that holds a field name with a long word glued to it", () => {
    const keyStart = characterOf('"deviceToken"');
    const piece = CODE.slice(keyStart, keyStart + 60);

    expect(holdsEncodedOfferPiece(`WaitingForThePairing${piece}`)).toBe(true);
  });

  it("keeps a 40-character piece with a word of 12 or more characters glued to it that holds no field name (a named hole)", () => {
    const tokenStart = characterOf(String(FAKE_OFFERS[0].offer.deviceToken));
    const piece = CODE.slice(tokenStart + 2, tokenStart + 2 + GLUED_PIECE_LENGTH);

    expect(holdsEncodedOfferPiece(piece)).toBe(true);
    expect(holdsEncodedOfferPiece(`WaitingForIt${piece}`)).toBe(false);
    expect(holdsEncodedOfferPiece(`WaitingForThePairing${piece}`)).toBe(false);
    expect(holdsEncodedOfferPiece(`${piece}WaitingForThePairing`)).toBe(false);
  });

  it("keeps a piece too short to hold a stretch with one character glued to it (a named hole)", () => {
    const tokenStart = characterOf(String(FAKE_OFFERS[0].offer.deviceToken));
    const piece = CODE.slice(tokenStart + 3, tokenStart + 3 + SHORTEST_STRETCH_PIECE - 1);

    expect(holdsEncodedOfferPiece(piece)).toBe(true);
    expect(holdsEncodedOfferPiece(`${piece}z`)).toBe(false);
  });

  it("keeps a longer piece with one more character glued to it than it is always found with (a named hole)", () => {
    const piece = CODE.slice(3, 3 + SHORTEST_STRETCH_PIECE + 1);
    const glue = "Waitingfor".slice(0, MOST_GLUE_ALWAYS_FOUND + 1);

    expect(holdsEncodedOfferPiece(piece)).toBe(true);
    expect(holdsEncodedOfferPiece(`${glue}${piece}`)).toBe(false);
  });

  it.each(GLUE_WORDS)(
    "finds every piece long enough to hold a stretch with up to 9 characters of '%s' glued before or after it",
    (word) => {
      const kept = stretchPieces.filter((piece) => keepsWithGlue(piece, word));

      expect(kept).toEqual([]);
    },
  );

  it.each(FOREIGN_CHARACTER_OFFERS)(
    "finds a cut of $name that runs past its foreign character",
    (offer) => {
      const code = fakePairingCode(offer);
      const foreign = JSON.stringify(offer.offer).search(/[?~@]/);
      const cut = code.slice(Math.floor((foreign * 8) / 6) - 20);

      expect(isEncodedOfferPiece(cut)).toBe(false);
      expect(holdsEncodedOfferPiece(cut)).toBe(true);
    },
  );

  it("leaves base64 of a line whose long stretch is neither nearly the whole run nor holds a field name", () => {
    const line = 'import { x } from "../../test-support/redaction/fake-offers.js";';

    expect(holdsEncodedOfferPiece(Buffer.from(line).toString("base64"))).toBe(false);
  });

  it.each(NOT_PIECES)("leaves %s", (_name, run) => {
    expect(holdsEncodedOfferPiece(run)).toBe(false);
  });

  it("leaves a run longer than any code could be", () => {
    expect(holdsEncodedOfferPiece(`${"QUFB".repeat(MAX_PIECE_LENGTH / 4)}x`)).toBe(false);
  });

  it("does not take a field name in a short stretch for one in a longer stretch after it", () => {
    const text = `${"a".repeat(30)}~deviceToken~${"b".repeat(30)}~${"c".repeat(30)}`;
    const run = Buffer.from(text, "latin1").toString("base64url");

    expect(holdsEncodedOfferPiece(run)).toBe(false);
    expect(holdsEncodedOfferPiece(Buffer.from(`${text}deviceToken`).toString("base64url"))).toBe(
      true,
    );
  });

  it("answers as the rule's definition does, on runs of field names and characters on both sides of the set", () => {
    const runs = generatedRuns(COMPARED_RUNS, COMPARISON_SEED);

    const answers = runs.map((run) => holdsEncodedOfferPiece(run));

    expect(answers).toEqual(runs.map((run) => holdsPieceByDefinition(run)));
    const whole = runs.filter((run) => isEncodedOfferPiece(run)).length;
    const removed = answers.filter(Boolean).length;
    const counts = [whole, removed - whole, runs.length - removed];
    expect(Math.min(...counts)).toBeGreaterThan(runs.length * EACH_OUTCOME_SHARE);
  });
});

describe("isOfferText", () => {
  it.each([
    ["an offer's JSON", '{"v":2,"scope":"runtime"}', true],
    ["empty text", "", true],
    ["an endpoint with a query", "wss://orca.example.com/rt?via=edge", false],
    ["a Latin-1 letter", "caf\u00e9", false],
    ["a character past Latin-1", "\u20ac", false],
  ])("judges %s", (_name, text, expected) => {
    expect(isOfferText(text)).toBe(expected);
  });
});

/** The first character of {@link CODE} that holds only bits of a text in the first offer's JSON. */
function characterOf(text: string): number {
  return Math.ceil((JSON.stringify(FAKE_OFFERS[0].offer).indexOf(text) * 8) / 6);
}

describe("findPieceCharacters", () => {
  /** The marked characters of a run, as text. */
  function markedText(run: string): string {
    const marked = findPieceCharacters(run);
    return [...run].filter((_character, index) => marked[index] === 1).join("");
  }

  it.each([0, 1, 2, 3])(
    "finds a piece starting at character %i of a group with a word glued to each end",
    (start) => {
      const piece = CODE.slice(start + 40, start + 40 + 2 * MIN_PIECE_LENGTH);

      const marked = markedText(`Waiting${piece}Waiting`);

      expect(marked).toContain(piece.slice(1, -1));
      expect(marked).not.toContain("Waiting");
    },
  );

  it("marks a whole code, its last character included, when the run is only the code", () => {
    expect(findPieceCharacters(CODE).every((flag) => flag === 1)).toBe(true);
  });

  it("marks nothing in base64 of random bytes or in a long word", () => {
    const digest = "q1Ma7TQ8pXz0Lf9KcR2vB6nWbHy3EuJgA5oSdViYlNw";

    expect(findPieceCharacters(digest).includes(1)).toBe(false);
    expect(findPieceCharacters("registerCredentialSecretsFromMetadata").includes(1)).toBe(false);
  });

  it("marks nothing in a run too short to hold a piece", () => {
    expect(findPieceCharacters(CODE.slice(0, MIN_PIECE_LENGTH - 2)).includes(1)).toBe(false);
  });
});
