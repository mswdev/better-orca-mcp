import { describe, expect, it } from "vitest";
import {
  createLocalTarget,
  createPairedTarget,
  isValidTargetName,
  LOCAL_TARGET_NAME,
  MAX_ENVIRONMENT_NAME_LENGTH,
  MAX_TARGET_NAME_LENGTH,
  parseTargetName,
  scopeToTarget,
} from "./target.js";

describe("isValidTargetName", () => {
  it.each(["local", "build-server", "laptop.home", "node_2", "0box"])("accepts %s", (name) => {
    expect(isValidTargetName(name)).toBe(true);
  });

  it.each([
    "",
    "Laptop",
    "-leading-dash",
    ".hidden",
    "has space",
    "semi;colon",
    "x".repeat(MAX_TARGET_NAME_LENGTH + 1),
  ])("rejects %j", (name) => {
    expect(isValidTargetName(name)).toBe(false);
  });

  it("accepts a name at the maximum length", () => {
    expect(isValidTargetName("x".repeat(MAX_TARGET_NAME_LENGTH))).toBe(true);
  });
});

describe("parseTargetName", () => {
  it("returns a valid name unchanged", () => {
    expect(parseTargetName("build-server")).toBe("build-server");
  });

  it("states the rule without echoing the rejected value", () => {
    expect(() => parseTargetName("Bad Name")).toThrow(/^Invalid target name: use 1-63/);
  });
});

describe("createLocalTarget", () => {
  it("builds the reserved local target", () => {
    expect(createLocalTarget()).toEqual({ kind: "local", name: LOCAL_TARGET_NAME });
  });
});

describe("createPairedTarget", () => {
  it("builds a paired target with its environment name", () => {
    expect(createPairedTarget({ name: "laptop", environmentName: "Work Laptop" })).toEqual({
      kind: "paired",
      name: "laptop",
      environmentName: "Work Laptop",
    });
  });

  it("refuses the reserved name local", () => {
    expect(() => createPairedTarget({ name: "local", environmentName: "x" })).toThrow(/reserved/);
  });

  it("refuses an invalid target name", () => {
    expect(() => createPairedTarget({ name: "UPPER", environmentName: "x" })).toThrow(
      /Invalid target name/,
    );
  });

  it.each([
    ["an empty environment name", ""],
    ["an over-long environment name", "e".repeat(MAX_ENVIRONMENT_NAME_LENGTH + 1)],
    ["a control character", "work\nlaptop"],
    ["a C1 control character", "work\u0085laptop"],
    ["DEL", "work\u007flaptop"],
    ["a line separator", "work\u2028laptop"],
    ["a paragraph separator", "work\u2029laptop"],
    ["a leading dash", "--pairing-code"],
  ])("refuses %s", (_label, environmentName) => {
    expect(() => createPairedTarget({ name: "laptop", environmentName })).toThrow(
      /Environment name/,
    );
  });

  it.each(["local", " LOCAL ", '"local"', "'Local'"])(
    "refuses the environment name %j, which Orca reads as its own machine",
    (environmentName) => {
      expect(() => createPairedTarget({ name: "laptop", environmentName })).toThrow(
        /always means Orca's own machine/,
      );
    },
  );

  it("accepts a quoted name that is not local", () => {
    expect(createPairedTarget({ name: "laptop", environmentName: '"a"' }).environmentName).toBe(
      '"a"',
    );
  });
});

describe("scopeToTarget", () => {
  it("pairs an identifier with a target's name", () => {
    const target = createPairedTarget({ name: "laptop", environmentName: "laptop" });

    expect(scopeToTarget(target, "term_123")).toEqual({ target: "laptop", id: "term_123" });
  });

  it("accepts a target name directly", () => {
    expect(scopeToTarget(parseTargetName("laptop"), 42)).toEqual({ target: "laptop", id: 42 });
  });
});
