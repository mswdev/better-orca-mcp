import { describe, expect, it } from "vitest";
import { MAX_TARGET_NAME_LENGTH } from "./target.js";
import { derivePairedTargets, deriveTargetName, type SavedEnvironment } from "./target-naming.js";

/** A saved environment with a placeholder id. */
function saved(name: string, id = `id-${name}`): SavedEnvironment {
  return { id, name };
}

describe("deriveTargetName", () => {
  it.each([
    ["harness", "harness"],
    ["build-server.v2_a", "build-server.v2_a"],
    ["Build Server (Linux)", "build-server-linux"],
    ["Café Ünïcode", "cafe-unicode"],
    ["--leading and trailing--", "leading-and-trailing"],
    ["...dots", "dots"],
  ])("makes %j into %j", (environmentName, expected) => {
    expect(deriveTargetName(environmentName)).toBe(expected);
  });

  it.each(["", "   ", "日本語", "---"])("finds no usable name in %j", (environmentName) => {
    expect(deriveTargetName(environmentName)).toBeUndefined();
  });

  it("cuts long names to the limit without a trailing separator", () => {
    const name = deriveTargetName(`${"a".repeat(MAX_TARGET_NAME_LENGTH - 1)}-b`);

    expect(name).toBe("a".repeat(MAX_TARGET_NAME_LENGTH - 1));
  });
});

describe("derivePairedTargets", () => {
  it("makes one paired target per environment, sorted by name", () => {
    const derived = derivePairedTargets([saved("zeta"), saved("Build Server")]);

    expect(derived.targets).toEqual([
      { kind: "paired", name: "build-server", environmentName: "Build Server" },
      { kind: "paired", name: "zeta", environmentName: "zeta" },
    ]);
    expect(derived.skipped).toEqual([]);
  });

  it("leaves out environments Orca itself cannot tell apart by name", () => {
    const first = saved("Harness", "id-1");
    const second = saved(" harness", "id-2");

    const derived = derivePairedTargets([first, second, saved("other")]);

    expect(derived.targets.map((target) => target.name)).toEqual(["other"]);
    expect(derived.skipped).toEqual([
      { environment: second, reason: "duplicate_name" },
      { environment: first, reason: "duplicate_name" },
    ]);
  });

  it("leaves out every environment whose name makes the same target name", () => {
    const spaced = saved("build server");
    const dashed = saved("build-server");

    const derived = derivePairedTargets([dashed, spaced]);

    expect(derived.targets).toEqual([]);
    expect(derived.skipped).toEqual([
      { environment: spaced, reason: "name_collision" },
      { environment: dashed, reason: "name_collision" },
    ]);
  });

  it("is the same whatever order the environments come in", () => {
    const environments = [saved("b"), saved("a a"), saved("a-a"), saved("c"), saved("C ")];

    const forward = derivePairedTargets(environments);
    const backward = derivePairedTargets([...environments].reverse());

    expect(backward).toEqual(forward);
  });

  it("orders skipped environments with the same name by id", () => {
    const later = saved("dup", "id-b");
    const earlier = saved("dup", "id-a");

    const derived = derivePairedTargets([later, earlier]);

    expect(derived.skipped.map((entry) => entry.environment.id)).toEqual(["id-a", "id-b"]);
  });

  it.each([
    ["Local", "reserved_name"],
    [" local ", "reserved_name"],
    ["日本語", "invalid_name"],
    ["-starts-with-dash", "invalid_name"],
    ["has\u0007control", "invalid_name"],
  ])("leaves out %j as %s", (name, reason) => {
    const environment = saved(name);

    expect(derivePairedTargets([environment]).skipped).toEqual([{ environment, reason }]);
  });
});
