import { describe, expect, it } from "vitest";
import { FAKE_OFFERS, fakePairingCode } from "../test-support/redaction/fake-offers.js";
import { isEncodedOfferPiece, MAX_PIECE_LENGTH, MIN_PIECE_LENGTH } from "./encoded-pieces.js";

const CODE = fakePairingCode(FAKE_OFFERS[0]);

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

  it.each([
    ["a sha256 in hex", "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"],
    ["a sha256 in base64", "n4bQgYhMfWWaL+qgxVrQFaO/TxsrC4Is0V1sFbDwCgg"],
    ["a UUID's last group", "c15b0f00a08c"],
    ["an ed25519 key's body", "AAAAC3NzaC1lZDI1NTE5AAAAIGZha2Uta2V5LWZvci10ZXN0cy1vbmx5LTAx"],
    ["a camel-case name", "registerSecretValues"],
  ])("leaves %s", (_name, run) => {
    expect(isEncodedOfferPiece(run)).toBe(false);
  });
});
