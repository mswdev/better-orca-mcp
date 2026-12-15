import { describe, expect, it } from "vitest";
import {
  FAKE_OFFERS,
  fakePairingCode,
  findKeptPiece,
  wrapRows,
} from "../test-support/redaction/fake-offers.js";
import { MIN_PIECE_LENGTH } from "./encoded-pieces.js";
import { REDACTED } from "./marker.js";
import { removePiecesAcrossNarrowRows } from "./narrow-rows.js";

const CODE = fakePairingCode(FAKE_OFFERS[0]);
const NARROW_WIDTH = 8;

/**
 * Random 7-character hex ids, one per line. Read as one run, part of it decodes as a piece of a
 * pairing code would: about one such column of 20 in a hundred loses a few rows this way.
 */
const SHORT_ID_COLUMN = [
  "11303df",
  "889858a",
  "64f269b",
  "180ff8c",
  "3a02583",
  "ddb201e",
  "a448b01",
  "e85b1b0",
  "cb7b308",
  "bbe9ead",
  "28b305c",
  "299b08a",
  "a695130",
  "f742aac",
  "e077ad0",
  "8d3f6d5",
  "4729a50",
  "652a23b",
  "d154676",
  "e94dade",
];

describe("removePiecesAcrossNarrowRows", () => {
  it("removes a code wrapped at every width too narrow to judge one row at a time", () => {
    for (let width = 1; width < MIN_PIECE_LENGTH; width += 1) {
      const rows = wrapRows(`code=${CODE} to pair`, width);

      const result = removePiecesAcrossNarrowRows(rows);

      expect(findKeptPiece(result, CODE), `width ${width}`).toBeUndefined();
    }
  });

  it("removes the run the row before ends with, every row of the code and the run after it", () => {
    const rows = [`code=${CODE.slice(0, 3)}`, CODE.slice(3, 11), CODE.slice(11, 19), "Waiting for"];

    const result = removePiecesAcrossNarrowRows(rows);

    expect(result.slice(0, 3)).toEqual([`code=${REDACTED}`, REDACTED, REDACTED]);
    expect(result[3]).toMatch(/ for$/);
  });

  it("removes a code whose rows start the text and end it", () => {
    const rows = wrapRows(CODE.slice(0, 40), NARROW_WIDTH);

    expect(removePiecesAcrossNarrowRows(rows).every((row) => row === REDACTED)).toBe(true);
  });

  it("removes a code followed by the next line's first word, glued to it", () => {
    const rows = [...wrapRows(CODE.slice(0, 40), NARROW_WIDTH), "Waiting for"];

    const result = removePiecesAcrossNarrowRows(rows);

    expect(findKeptPiece(result, CODE)).toBeUndefined();
  });

  it.each([
    ["names one per line", ["src", "test", "README", "package", "tsconfig", "dist"]],
    ["numbers one per line", ["1", "2", "3", "10", "11", "12", "100"]],
    ["words of one length", ["alpha", "delta", "gamma", "omega"]],
  ])("leaves %s", (_name, rows) => {
    expect(removePiecesAcrossNarrowRows(rows)).toEqual(rows);
  });

  it("removes a few rows of a column of short ids of one length, which looks wrapped (pinned)", () => {
    const result = removePiecesAcrossNarrowRows(SHORT_ID_COLUMN);

    const removed = result.filter((row) => row === REDACTED).length;
    expect(removed).toBeGreaterThan(0);
    expect(removed).toBeLessThan(SHORT_ID_COLUMN.length / 2);
  });

  it("does not glue the row before when it is a narrow row of another line", () => {
    const rows = ["abc", ...wrapRows(CODE.slice(0, 40), NARROW_WIDTH)];

    expect(removePiecesAcrossNarrowRows(rows)[0]).toBe("abc");
  });

  it("does not glue the row before when it is shorter than the chain's rows", () => {
    const rows = ["a: xy", ...wrapRows(CODE.slice(0, 40), NARROW_WIDTH)];

    expect(removePiecesAcrossNarrowRows(rows)[0]).toBe("a: xy");
  });

  it("does not glue the row after when the chain's last row is not full", () => {
    const rows = [...wrapRows(CODE.slice(0, 37), NARROW_WIDTH), "Waiting for"];

    expect(removePiecesAcrossNarrowRows(rows).at(-1)).toBe("Waiting for");
  });

  it("removes a long row of the code that two chains both reach", () => {
    const rows = [
      ...wrapRows(CODE.slice(0, 40), NARROW_WIDTH),
      CODE.slice(40, 56),
      ...wrapRows(CODE.slice(56, 96), NARROW_WIDTH),
    ];

    expect(removePiecesAcrossNarrowRows(rows).every((row) => row === REDACTED)).toBe(true);
  });

  it("leaves rows with no narrow row in them", () => {
    const rows = ["Pair with this code:", "done"];

    expect(removePiecesAcrossNarrowRows(rows)).toEqual(rows);
  });
});
