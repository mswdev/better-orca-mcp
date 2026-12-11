import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parsePairingOffer, readPairingOffer } from "./pairing-offer.js";

const FAKE_LINK = "orca://pair?code=fake-pairing-code&v=1";

describe("readPairingOffer", () => {
  const directories: string[] = [];

  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  /** Writes an offer file and returns its path. */
  function writeOffer(content: unknown): string {
    const directory = mkdtempSync(join(tmpdir(), "pairing-offer-test-"));
    directories.push(directory);
    const path = join(directory, "offer.json");
    writeFileSync(path, JSON.stringify(content));
    return path;
  }

  it("returns the link and its long query values as secrets", () => {
    const path = writeOffer({ result: { available: true, pairingUrl: FAKE_LINK } });

    const offer = readPairingOffer(path);

    expect(offer).toEqual({ pairingUrl: FAKE_LINK, secrets: [FAKE_LINK, "fake-pairing-code"] });
  });

  it("refuses a file with no available offer, without quoting it", () => {
    const path = writeOffer({ result: { available: false, pairingUrl: FAKE_LINK } });

    expect(() => readPairingOffer(path)).toThrow(
      "the harness server did not produce a pairing offer",
    );
  });
});

describe("parsePairingOffer", () => {
  it("reads the same offer from printed text", () => {
    const text = JSON.stringify({ result: { available: true, pairingUrl: FAKE_LINK } });

    expect(parsePairingOffer(text)).toEqual({
      pairingUrl: FAKE_LINK,
      secrets: [FAKE_LINK, "fake-pairing-code"],
    });
  });

  it("refuses text with no offer, without quoting it", () => {
    expect(() => parsePairingOffer(JSON.stringify({ result: {} }))).toThrow(
      "the harness server did not produce a pairing offer",
    );
  });
});
