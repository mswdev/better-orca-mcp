/**
 * A global ceiling on requests that store a record for someone not yet signed in: new
 * authorizations (each stores a pending interaction) and client registrations. The stores of
 * those records are bounded and evict their oldest record when full, so an unbounded flood could
 * evict the operator's own sign-in while it is in progress. Under the ceiling a flood cannot fill
 * either store within a sign-in's lifetime; it only refuses new requests while it lasts. A third
 * ceiling bounds the client metadata documents this server fetches.
 */

/** New authorizations allowed per window, for every client together. */
export const MAX_NEW_AUTHORIZATIONS_PER_MINUTE = 30;

/** New client registrations allowed per window, for every client together. */
export const MAX_NEW_REGISTRATIONS_PER_MINUTE = 8;

/**
 * Client metadata documents fetched per window, for every client together. A document is fetched
 * when a request names a client whose document is not cached: on authorization, but also on the
 * token and revocation endpoints, which have no ceiling of their own. Counting fetches, not
 * requests, leaves clients whose documents are cached untouched by a flood.
 */
export const MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE = 10;

/** The length of one window. */
export const CEILING_WINDOW_MS = 60_000;

/**
 * Counts requests in fixed windows of {@link CEILING_WINDOW_MS}. A window starts at the first
 * request after the previous one ended, so in any stretch of `n` windows' length at most
 * `limit × (n + 1)` requests pass.
 */
export class RequestCeiling {
  private windowStart = Number.NEGATIVE_INFINITY;
  private taken = 0;

  /**
   * @param limit - Requests allowed per window.
   * @param now - The clock, in milliseconds since the epoch.
   */
  constructor(
    private readonly limit: number,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Counts one request if the window has room.
   *
   * @returns True when the request may go on; false when the window is full.
   */
  tryTake(): boolean {
    const now = this.now();
    if (now - this.windowStart >= CEILING_WINDOW_MS) {
      this.windowStart = now;
      this.taken = 0;
    }
    if (this.taken >= this.limit) {
      return false;
    }
    this.taken += 1;
    return true;
  }
}
