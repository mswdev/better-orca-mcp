import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { OrcaPin } from "../../../src/config/orca-pin.js";
import { type FakeReleaseOptions, FakeReleases, sha256, TARBALL_FILES } from "../test-fakes.js";
import { checkTarballs } from "./tarballs.js";

const PIN: OrcaPin = {
  version: "1.4.302",
  tag: "v1.4.302",
  commit: "e".repeat(40),
  serverTarballs: {
    x64: { file: TARBALL_FILES.x64, sha256: "c".repeat(64) },
    arm64: { file: TARBALL_FILES.arm64, sha256: "d".repeat(64) },
  },
};
const FILES = { [TARBALL_FILES.x64]: "x64 tarball", [TARBALL_FILES.arm64]: "arm64 tarball" };

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "tarballs-"));
});
afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

/** Checks the tarballs of a fake release built from the options. */
async function check(options: Partial<FakeReleaseOptions>) {
  const releases = new FakeReleases("v1.4.312", [
    { tag: "v1.4.312", commit: "f".repeat(40), files: FILES, ...options },
  ]);
  const release = await releases.latestRelease();
  return checkTarballs(PIN, { releases, release, directory });
}

describe("checkTarballs", () => {
  it("computes each checksum from the download and confirms it with both sources", async () => {
    const checks = await check({ checksumFile: "true digests" });

    expect(checks).toEqual([
      {
        architecture: "x64",
        file: TARBALL_FILES.x64,
        sha256: sha256("x64 tarball"),
        confirmedBy: ["checksum file", "asset digest"],
      },
      {
        architecture: "arm64",
        file: TARBALL_FILES.arm64,
        sha256: sha256("arm64 tarball"),
        confirmedBy: ["checksum file", "asset digest"],
      },
    ]);
    expect(readdirSync(directory).sort()).toEqual([TARBALL_FILES.arm64, TARBALL_FILES.x64]);
  });

  it("settles a checksum no release source publishes, and says nothing confirmed it", async () => {
    const checks = await check({ assetDigests: false });

    expect(checks.map((entry) => entry.confirmedBy)).toEqual([[], []]);
    expect(checks[0]?.sha256).toBe(sha256("x64 tarball"));
  });

  it("refuses a tarball whose checksum file entry differs from the download", async () => {
    const wrong = { ...FILES, [TARBALL_FILES.arm64]: "something else" };
    const checking = check({
      checksumFile: Object.fromEntries(
        Object.entries(wrong).map(([name, text]) => [name, sha256(text)]),
      ),
    });

    await expect(checking).rejects.toThrow(
      `${TARBALL_FILES.arm64}: the downloaded file's SHA-256 differs from the release's checksum file.`,
    );
  });

  it("refuses a release without one of the tarballs", async () => {
    const checking = check({ files: { [TARBALL_FILES.x64]: "x64 tarball" } });

    await expect(checking).rejects.toThrow(`Orca's v1.4.312 has no ${TARBALL_FILES.arm64}.`);
  });
});
