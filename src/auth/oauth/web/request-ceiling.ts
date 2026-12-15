/**
 * Ceilings on requests that store a record for someone not yet signed in: new authorizations
 * (each stores a pending interaction) and client registrations. The stores of those records are
 * bounded and evict their oldest record when full, so an unbounded flood could evict the
 * operator's own sign-in while it is in progress. Under the server-wide ceiling a flood cannot
 * fill either store within a sign-in's lifetime; it only refuses new requests while it lasts.
 * New authorizations also have a ceiling per source, below the server-wide one, so that one
 * source cannot fill the server-wide ceiling alone. A third ceiling bounds the client metadata
 * documents this server fetches.
 */

/**
 * New authorizations allowed per window, for every source together. With the interaction
 * lifetime of 10 minutes, at most 11 windows' worth (330) are alive at once, under the store's
 * 500 interactions, so a flood never evicts a sign-in in progress.
 */
export const MAX_NEW_AUTHORIZATIONS_PER_MINUTE = 30;

/**
 * New authorizations allowed per window from one source. A person opens one sign-in at a time;
 * this leaves room for a few retries, and it takes at least ten sources to fill the server-wide
 * ceiling.
 */
export const MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE = 3;

/**
 * Sources whose windows are counted at once. A source is added only when a request passes both
 * ceilings, so at most {@link MAX_NEW_AUTHORIZATIONS_PER_MINUTE} are added per window and this
 * bound is not reached in use; past it, every source not counted already shares one window.
 */
export const MAX_COUNTED_SOURCES = 1024;

/** The key every source shares once {@link MAX_COUNTED_SOURCES} are counted. */
export const SHARED_SOURCE_KEY = "*";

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

/** One source's window: when it started and how many requests it let through. */
interface SourceWindow {
  start: number;
  taken: number;
}

/** A source's refusal: its own ceiling, or the server-wide one. */
export type CeilingRefusal = "source" | "server";

/**
 * A ceiling per source under a server-wide {@link RequestCeiling}. A request refused by its
 * source's ceiling takes nothing from the server-wide one, so one source cannot use up what
 * every other source shares. The table of sources is bounded by {@link MAX_COUNTED_SOURCES}:
 * when it is full of windows that have not ended, a new source is counted in one shared window,
 * which only refuses sooner, never later.
 */
export class SourceCeiling {
  private readonly windows = new Map<string, SourceWindow>();
  private readonly server: RequestCeiling;

  /**
   * @param limits - Requests per window for one source and for the server.
   * @param now - The clock, in milliseconds since the epoch.
   */
  constructor(
    private readonly limits: { readonly perSource: number; readonly perServer: number },
    private readonly now: () => number = Date.now,
  ) {
    this.server = new RequestCeiling(limits.perServer, now);
  }

  /**
   * Counts one request from a source if both its own window and the server's have room.
   *
   * @param source - The source's key (`ClientSourceResolver.sourceOf`).
   * @returns `undefined` when the request may go on; otherwise which ceiling refused it.
   */
  tryTake(source: string): CeilingRefusal | undefined {
    const now = this.now();
    const key = this.keyFor(source, now);
    const window = this.currentWindow(key, now);
    if (window.taken >= this.limits.perSource) {
      return "source";
    }
    if (!this.server.tryTake()) {
      return "server";
    }
    window.taken += 1;
    this.windows.set(key, window);
    return undefined;
  }

  /** The source's own key, or the shared one when the table is full of live windows. */
  private keyFor(source: string, now: number): string {
    if (this.windows.has(source) || this.windows.size < MAX_COUNTED_SOURCES) {
      return source;
    }
    for (const [key, window] of this.windows) {
      if (now - window.start >= CEILING_WINDOW_MS) {
        this.windows.delete(key);
      }
    }
    return this.windows.size < MAX_COUNTED_SOURCES ? source : SHARED_SOURCE_KEY;
  }

  /** The key's window, or a new one when it has none or its window has ended. */
  private currentWindow(key: string, now: number): SourceWindow {
    const window = this.windows.get(key);
    return window === undefined || now - window.start >= CEILING_WINDOW_MS
      ? { start: now, taken: 0 }
      : window;
  }
}
