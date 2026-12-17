import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadOrcaPin, type OrcaPin } from "../../../src/config/orca-pin.js";
import {
  buildPin,
  compareVersions,
  decideBump,
  releaseTag,
  serializePin,
  versionOfTag,
} from "./pin.js";

const COMMIT = "9e391d93703592dabfb638e4a057bd48c2c52d3e";
const X64_SHA = "a".repeat(64);
const ARM64_SHA = "b".repeat(64);

/** A pin at the version given, with obviously fake checksums. */
function pinAt(version: string): OrcaPin {
  return {
    version,
    tag: `v${version}`,
    commit: "e".repeat(40),
    serverTarballs: {
      x64: { file: "orca-server-linux-x64.tar.gz", sha256: "c".repeat(64) },
      arm64: { file: "orca-server-linux-arm64.tar.gz", sha256: "d".repeat(64) },
    },
  };
}

describe("versionOfTag", () => {
  it("drops the v of a release tag", () => {
    expect(versionOfTag("v1.4.312")).toBe("1.4.312");
  });

  it.each(["1.4.312", "v1.4", "v1.4.312-rc.1", "v1.4.312/../x", "latest"])(
    "refuses %s, which is not v and three numbers",
    (tag) => {
      expect(() => versionOfTag(tag)).toThrow(/is not a release tag/);
    },
  );
});

describe("releaseTag", () => {
  it("adds the v a person may leave out", () => {
    expect(releaseTag("1.4.312")).toBe("v1.4.312");
  });

  it("keeps a tag as it is", () => {
    expect(releaseTag("v1.4.312")).toBe("v1.4.312");
  });

  it("refuses what names no release", () => {
    expect(() => releaseTag("main")).toThrow(/is not a release tag/);
  });
});

describe("compareVersions", () => {
  it("compares number by number, not as text", () => {
    expect(compareVersions("1.4.310", "1.4.302")).toBeGreaterThan(0);
    expect(compareVersions("1.4.99", "1.4.302")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "1.99.99")).toBeGreaterThan(0);
  });

  it("finds equal versions equal", () => {
    expect(compareVersions("1.4.302", "1.4.302")).toBe(0);
  });
});

describe("decideBump", () => {
  it("is up to date when the pin names the release", () => {
    expect(decideBump(pinAt("1.4.302"), "v1.4.302")).toBe("up-to-date");
  });

  it("bumps to a newer release", () => {
    expect(decideBump(pinAt("1.4.302"), "v1.4.312")).toBe("bump");
  });

  it("leaves a pin that is ahead of the release alone", () => {
    expect(decideBump(pinAt("1.4.312"), "v1.4.302")).toBe("ahead");
  });
});

describe("buildPin", () => {
  it("takes the tag, commit and checksums and keeps the tarball names", () => {
    const pin = buildPin(pinAt("1.4.302"), {
      tag: "v1.4.312",
      commit: COMMIT,
      checksums: { x64: { sha256: X64_SHA }, arm64: { sha256: ARM64_SHA } },
    });

    expect(pin).toEqual({
      version: "1.4.312",
      tag: "v1.4.312",
      commit: COMMIT,
      serverTarballs: {
        x64: { file: "orca-server-linux-x64.tar.gz", sha256: X64_SHA },
        arm64: { file: "orca-server-linux-arm64.tar.gz", sha256: ARM64_SHA },
      },
    });
  });

  it("refuses a value the pin's schema refuses", () => {
    const building = () =>
      buildPin(pinAt("1.4.302"), {
        tag: "v1.4.312",
        commit: "not-a-commit",
        checksums: { x64: { sha256: X64_SHA }, arm64: { sha256: ARM64_SHA } },
      });

    expect(building).toThrow();
  });
});

describe("serializePin", () => {
  it("writes the committed pin file's exact layout", () => {
    const file = new URL("../../../orca-pin.json", import.meta.url);

    const text = serializePin(loadOrcaPin(file));

    expect(text).toBe(readFileSync(file, "utf8"));
  });
});
