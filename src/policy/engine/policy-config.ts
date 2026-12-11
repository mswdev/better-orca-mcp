import type { Env } from "../../config/env.js";
import { isValidTargetName, parseTargetName, type TargetName } from "../../fleet/target.js";
import type { Tier } from "../tier.js";
import { type DenyPattern, parseDenyPattern } from "./deny-patterns.js";

/** The operator's policy settings, validated at startup. */
export interface PolicyConfig {
  /** The highest tier any caller gets (`ORCA_MCP_TIER`). */
  readonly serverTier: Tier;
  /** Targets callers may use (`ORCA_MCP_TARGETS`); `undefined` means every target. */
  readonly allowedTargets?: ReadonlySet<TargetName>;
  /** Operations that are always refused (`ORCA_MCP_DENY`). */
  readonly denyPatterns: readonly DenyPattern[];
}

/** The configuration variables the policy reads. */
export type PolicyEnv = Pick<Env, "ORCA_MCP_TIER" | "ORCA_MCP_TARGETS" | "ORCA_MCP_DENY">;

/**
 * Builds the policy settings from validated configuration.
 *
 * @param env - The parsed environment (only the policy variables are read).
 * @returns The settings.
 * @throws Error listing every invalid target name and deny pattern, by variable and 1-based
 *   entry number. Messages state the rule broken, never the value.
 * @example createPolicyConfig({ ORCA_MCP_TIER: "message", ORCA_MCP_TARGETS: undefined, ORCA_MCP_DENY: ["cli:computer *"] })
 */
export function createPolicyConfig(env: PolicyEnv): PolicyConfig {
  const problems = [
    ...findInvalidTargetNames(env.ORCA_MCP_TARGETS ?? []),
    ...findInvalidDenyPatterns(env.ORCA_MCP_DENY ?? []),
  ];
  if (problems.length > 0) {
    throw new Error(`Invalid policy configuration: ${problems.join("; ")}`);
  }
  const targets = env.ORCA_MCP_TARGETS;
  return {
    serverTier: env.ORCA_MCP_TIER,
    ...(targets === undefined ? {} : { allowedTargets: new Set(targets.map(parseTargetName)) }),
    denyPatterns: (env.ORCA_MCP_DENY ?? []).map(parseDenyPattern),
  };
}

/**
 * Whether the operator allows a target.
 *
 * @param config - The policy settings.
 * @param target - The target's name.
 * @returns True when there is no allow-list or the target is on it.
 */
export function isTargetAllowed(config: PolicyConfig, target: TargetName): boolean {
  return config.allowedTargets === undefined || config.allowedTargets.has(target);
}

/** Describes each target name that is not valid. */
function findInvalidTargetNames(names: readonly string[]): string[] {
  return names.flatMap((name, index) =>
    isValidTargetName(name)
      ? []
      : [
          `ORCA_MCP_TARGETS entry ${index + 1} is not a valid target name (lowercase letters, digits, ".", "_" or "-")`,
        ],
  );
}

/** Describes each deny pattern that is not valid. */
function findInvalidDenyPatterns(patterns: readonly string[]): string[] {
  return patterns.flatMap((pattern, index) => {
    try {
      parseDenyPattern(pattern);
      return [];
    } catch (error) {
      return [`ORCA_MCP_DENY entry ${index + 1}: ${(error as Error).message}`];
    }
  });
}
