import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  confirmChecksum,
  parseChecksumFile,
  sha256OfAssetDigest,
  sha256OfFile,
} from "./checksums.js";

/** The SHA-256 of "abc". */
const ABC_SHA = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const OTHER_SHA = "0".repeat(64);
const FILE = "orca-server-linux-x64.tar.gz";

let directory: string | undefined;
afterEach(() => {
  if (directory !== undefined) {
    rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  }
});

describe("sha256OfFile", () => {
  it("is the SHA-256 of the file's bytes", async () => {
    directory = mkdtempSync(join(tmpdir(), "checksums-"));
    const file = join(directory, FILE);
    writeFileSync(file, "abc");

    const digest = await sha256OfFile(file);

    expect(digest).toBe(ABC_SHA);
  });
});

describe("parseChecksumFile", () => {
  it("reads sha256sum's text and binary lines, skipping blank ones", () => {
    const text = `${ABC_SHA}  ${FILE}\n\n${OTHER_SHA} *orca-server-linux-arm64.tar.gz\r\n`;

    const checksums = parseChecksumFile(text);

    expect([...checksums]).toEqual([
      [FILE, ABC_SHA],
      ["orca-server-linux-arm64.tar.gz", OTHER_SHA],
    ]);
  });

  it("refuses a file with a line that is not a checksum line", () => {
    expect(() => parseChecksumFile(`${ABC_SHA}  ${FILE}\nnot a checksum\n`)).toThrow(
      /not a checksum/,
    );
  });
});

describe("sha256OfAssetDigest", () => {
  it("drops GitHub's sha256: prefix", () => {
    expect(sha256OfAssetDigest(`sha256:${ABC_SHA}`)).toBe(ABC_SHA);
  });

  it.each([null, undefined, `md5:${ABC_SHA}`, "sha256:short"])("has nothing for %s", (digest) => {
    expect(sha256OfAssetDigest(digest)).toBeUndefined();
  });
});

describe("confirmChecksum", () => {
  it("names every source that matches", () => {
    const published = { checksumFile: ABC_SHA, assetDigest: ABC_SHA };

    expect(confirmChecksum(FILE, ABC_SHA, published)).toEqual(["checksum file", "asset digest"]);
  });

  it("is empty, not an error, when nothing is published", () => {
    const published = { checksumFile: undefined, assetDigest: undefined };

    expect(confirmChecksum(FILE, ABC_SHA, published)).toEqual([]);
  });

  it("refuses a download that differs from the checksum file", () => {
    const published = { checksumFile: OTHER_SHA, assetDigest: ABC_SHA };

    expect(() => confirmChecksum(FILE, ABC_SHA, published)).toThrow(
      `${FILE}: the downloaded file's SHA-256 differs from the release's checksum file.`,
    );
  });

  it("refuses a download that differs from the asset digest", () => {
    const published = { checksumFile: undefined, assetDigest: OTHER_SHA };

    expect(() => confirmChecksum(FILE, ABC_SHA, published)).toThrow(/asset digest/);
  });
});
