import { describe, expect, it } from "vitest";
import { compareWithPinnedRelease, targetReleaseNote } from "./pinned-release.js";

const PINNED = "1.4.302";

describe("compareWithPinnedRelease", () => {
  it.each([
    ["1.4.302", "same"],
    ["1.4.303", "newer"],
    ["1.5.0", "newer"],
    ["2.0.0", "newer"],
    ["1.4.301", "older"],
    ["1.3.999", "older"],
    ["0.9.400", "older"],
  ] as const)("compares %s with the pinned release as %s", (version, expected) => {
    expect(compareWithPinnedRelease(version, PINNED)).toBe(expected);
  });

  it.each([
    undefined,
    "1.4",
    "v1.4.302",
    " 1.4.302",
    "1.5.0-rc.1",
    "1.4.302+build.7",
    "dev",
    "1.4.1234567890",
    "01.4.302",
    "1.04.302",
  ])("reports %j as unknown, never as the same", (version) => {
    expect(compareWithPinnedRelease(version, PINNED)).toBe("unknown");
  });

  it("reports unknown when the pinned release itself is not a release version", () => {
    expect(compareWithPinnedRelease("dev", "dev")).toBe("unknown");
  });
});

describe("targetReleaseNote", () => {
  it("says nothing for the same release", () => {
    expect(targetReleaseNote("same")).toBeUndefined();
  });

  it("says that an older target may lack a method, in the words its call fails with", () => {
    expect(targetReleaseNote("older")).toContain(
      'a call to it fails with not_supported, "The target\'s Orca does not support this operation."',
    );
  });

  it("says that a newer target's additions are not in the catalog", () => {
    expect(targetReleaseNote("newer")).toContain("not in this server's catalog");
  });

  it("says an unknown release is not known to be older or newer", () => {
    expect(targetReleaseNote("unknown")).toContain("whether it is older or newer is not known");
  });
});
