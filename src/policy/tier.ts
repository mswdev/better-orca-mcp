import { TIERS, TRANSPORT_MODES } from "../config/literals.js";

export { TIERS, TRANSPORT_MODES };

/** An access tier, lowest first: `observe`, `message`, `full-confirm`, `full`. */
export type Tier = (typeof TIERS)[number];

/** How the calling client reached this server. */
export type TransportMode = (typeof TRANSPORT_MODES)[number];

/**
 * Checks for a known tier.
 *
 * @param value - Any string.
 * @returns True for one of {@link TIERS}.
 */
export function isTier(value: string): value is Tier {
  return (TIERS as readonly string[]).includes(value);
}

/**
 * Caps a requested tier at a ceiling, so a client never gets more than the server allows.
 *
 * @param requested - The tier a grant or caller asked for.
 * @param ceiling - The server's configured tier.
 * @returns Whichever of the two is lower.
 * @example capTier("full", "message") // "message"
 */
export function capTier(requested: Tier, ceiling: Tier): Tier {
  return TIERS.indexOf(requested) <= TIERS.indexOf(ceiling) ? requested : ceiling;
}
