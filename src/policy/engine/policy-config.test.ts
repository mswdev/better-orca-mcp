import { describe, expect, it } from "vitest";
import { parseOperationAddress } from "../../catalog/operation.js";
import { parseTargetName } from "../../fleet/target.js";
import { matchesDenyPattern } from "./deny-patterns.js";
import { createPolicyConfig, isTargetAllowed } from "./policy-config.js";

const DEFAULTS = {
  ORCA_MCP_TIER: "full",
  ORCA_MCP_TARGETS: undefined,
  ORCA_MCP_DENY: undefined,
} as const;

describe("createPolicyConfig", () => {
  it("takes the server tier", () => {
    const config = createPolicyConfig({ ...DEFAULTS, ORCA_MCP_TIER: "message" });

    expect(config.serverTier).toBe("message");
  });

  it("has no allow-list and no deny patterns by default", () => {
    const config = createPolicyConfig(DEFAULTS);

    expect(config.allowedTargets).toBeUndefined();
    expect(config.denyPatterns).toEqual([]);
  });

  it("compiles the deny patterns", () => {
    const config = createPolicyConfig({ ...DEFAULTS, ORCA_MCP_DENY: ["cli:computer *"] });

    const denied = matchesDenyPattern(
      config.denyPatterns,
      parseOperationAddress("cli:computer screenshot"),
    );

    expect(denied).toBe(true);
  });

  it("lists every invalid entry by variable and number, without its value", () => {
    const build = () =>
      createPolicyConfig({
        ...DEFAULTS,
        ORCA_MCP_TARGETS: ["local", "Bad Name"],
        ORCA_MCP_DENY: ["cli:ok", "secret:value"],
      });

    expect(build).toThrow(
      'Invalid policy configuration: ORCA_MCP_TARGETS entry 2 is not a valid target name (lowercase letters, digits, ".", "_" or "-"); ORCA_MCP_DENY entry 2: a deny pattern starts with "cli:" or "rpc:"',
    );
  });
});

describe("isTargetAllowed", () => {
  it("allows only listed targets when there is an allow-list", () => {
    const config = createPolicyConfig({ ...DEFAULTS, ORCA_MCP_TARGETS: ["local"] });

    expect(isTargetAllowed(config, parseTargetName("local"))).toBe(true);
    expect(isTargetAllowed(config, parseTargetName("build-server"))).toBe(false);
  });

  it("allows no target with an empty allow-list", () => {
    const config = createPolicyConfig({ ...DEFAULTS, ORCA_MCP_TARGETS: [] });

    expect(isTargetAllowed(config, parseTargetName("local"))).toBe(false);
  });

  it("allows every target without an allow-list", () => {
    const config = createPolicyConfig(DEFAULTS);

    expect(isTargetAllowed(config, parseTargetName("build-server"))).toBe(true);
  });
});
