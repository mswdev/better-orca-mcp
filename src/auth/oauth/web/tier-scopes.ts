import { TIERS, type Tier } from "../../../policy/tier.js";

/**
 * A client's tier travels as one OAuth scope on the MCP resource: `orca:<tier>`. The consent page
 * grants exactly one, never above the server tier, and a token whose scopes name any other number
 * of tiers is refused.
 */

/** What every tier scope starts with. */
export const TIER_SCOPE_PREFIX = "orca:";

/**
 * The scope that grants one tier.
 *
 * @param tier - The tier.
 * @returns `orca:<tier>`.
 * @example tierScope("observe") // "orca:observe"
 */
export function tierScope(tier: Tier): string {
  return `${TIER_SCOPE_PREFIX}${tier}`;
}

/**
 * The tiers at or below a ceiling, lowest first.
 *
 * @param ceiling - The highest tier to include, normally the server tier.
 * @returns The tiers a client may be given.
 */
export function tiersUpTo(ceiling: Tier): Tier[] {
  return TIERS.slice(0, TIERS.indexOf(ceiling) + 1);
}

/**
 * The scopes of the tiers at or below a ceiling, lowest first: what the server advertises and
 * what a client may ask for.
 *
 * @param ceiling - The highest tier to include, normally the server tier.
 * @returns The tier scopes.
 */
export function tierScopesUpTo(ceiling: Tier): string[] {
  return tiersUpTo(ceiling).map(tierScope);
}

/**
 * The tier a set of scopes names, when it names exactly one.
 *
 * @param scopes - A token's or request's scopes.
 * @returns The tier, or `undefined` when the scopes name no tier or more than one.
 */
export function readSingleTier(scopes: readonly string[]): Tier | undefined {
  const named = TIERS.filter((tier) => scopes.includes(tierScope(tier)));
  return named.length === 1 ? named[0] : undefined;
}
