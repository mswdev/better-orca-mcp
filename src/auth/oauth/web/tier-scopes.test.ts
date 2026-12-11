import { describe, expect, it } from "vitest";
import { readSingleTier, tierScope, tierScopesUpTo, tiersUpTo } from "./tier-scopes.js";

describe("tier scopes", () => {
  it("names each tier's scope", () => {
    expect(tierScope("full-confirm")).toBe("orca:full-confirm");
  });

  it.each([
    ["observe", ["observe"]],
    ["message", ["observe", "message"]],
    ["full", ["observe", "message", "full-confirm", "full"]],
  ] as const)("lists the tiers up to %s, lowest first", (ceiling, tiers) => {
    expect(tiersUpTo(ceiling)).toEqual(tiers);
  });

  it("lists the scopes of the tiers up to a ceiling", () => {
    expect(tierScopesUpTo("message")).toEqual(["orca:observe", "orca:message"]);
  });

  it("reads the one tier a set of scopes names", () => {
    expect(readSingleTier(["offline_access", "orca:message"])).toBe("message");
  });

  it.each([
    ["no tier", ["offline_access"]],
    ["two tiers", ["orca:observe", "orca:full"]],
    ["a look-alike", ["orca:Full", "orca:full "]],
  ])("reads no tier from %s", (_label, scopes) => {
    expect(readSingleTier(scopes)).toBeUndefined();
  });
});
