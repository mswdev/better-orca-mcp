/**
 * Ceilings on requests that store a record for someone not yet signed in: new authorizations
 * (each stores a pending interaction) and client registrations. The stores of those records are
 * bounded and evict their oldest record when full, so an unbounded flood could evict the
 * operator's own sign-in while it is in progress. Under the server-wide ceiling a flood cannot
 * fill either store within a sign-in's lifetime; it refuses new requests for as long as it is
 * kept up, a window at a time. A third ceiling bounds the client metadata documents this server
 * fetches. Each of the three also has a ceiling per source, below the server-wide one, so that
 * one source cannot fill the server-wide ceiling alone. A fourth bounds how often each approved
 * grant refreshes, counted per grant instead of per source.
 */

import { MAX_GRANTS } from "../storage-limits.js";
import type { FetchCeiling } from "./document-fetches.js";

/**
 * New authorizations allowed per window, for every source together. With the interaction
 * lifetime of 10 minutes, at most 11 windows' worth (330) are alive at once, under the store's
 * 500 interactions, so a flood never evicts a sign-in in progress.
 */
export const MAX_NEW_AUTHORIZATIONS_PER_MINUTE = 30;

/**
 * New authorizations allowed per window from one source. A person opens one sign-in at a time;
 * this leaves room for a few retries, and it takes at least ten sources, each naming a client the
 * server knows, to fill the server-wide ceiling.
 */
export const MAX_NEW_AUTHORIZATIONS_PER_SOURCE_PER_MINUTE = 3;

/**
 * Sources whose windows are counted at once, in each ceiling. A source is added by the first
 * request it is counted for: for new authorizations, any request whose redirect URI is allowed,
 * before its client is known. So a stranger with this many addresses, sending one request a
 * minute from each, can fill the table; past it, every source not counted already shares one
 * window, which a few more requests fill. That costs far more addresses than filling the
 * server-wide ceiling with a client the server knows.
 */
export const MAX_COUNTED_SOURCES = 1024;

/** The key every source shares once {@link MAX_COUNTED_SOURCES} are counted. */
export const SHARED_SOURCE_KEY = "*";

/** New client registrations allowed per window, for every client together. */
export const MAX_NEW_REGISTRATIONS_PER_MINUTE = 8;

/**
 * New client registrations allowed per window from one source. A client registers once before
 * its first sign-in; it takes at least three sources to fill the server-wide ceiling.
 */
export const MAX_NEW_REGISTRATIONS_PER_SOURCE_PER_MINUTE = 3;

/**
 * Client metadata documents fetched per window, for every client together. A document is fetched
 * when a request names a client whose document is not cached: on authorization, but also on the
 * token and revocation endpoints, which have no ceiling of their own. Counting fetches, not
 * requests, leaves clients whose documents are cached untouched by a flood.
 */
export const MAX_METADATA_DOCUMENT_FETCHES_PER_MINUTE = 10;

/**
 * Client metadata documents fetched per window on behalf of one source. Without it, one source
 * naming a new document address at the token endpoint ten times a minute kept every client whose
 * document is not cached from signing in; it now takes at least four sources.
 */
export const MAX_METADATA_DOCUMENT_FETCHES_PER_SOURCE_PER_MINUTE = 3;

/**
 * Refreshes allowed per window for one grant. A client refreshes as its 10-minute access token
 * runs out, or at half its life, one refresh every five minutes; ten a minute is fifty times
 * that, and leaves room for a client that refreshes again soon after a failure. A refresh past it
 * answers `slow_down` and its client keeps the token it presented. Each refresh writes two rows
 * and removes one, so this bounds how fast one grant can make the store write; the grant's bound
 * on used tokens (`MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT`) still revokes one that keeps it up.
 */
export const MAX_REFRESHES_PER_GRANT_PER_MINUTE = 10;

/**
 * Refreshes allowed per window for every grant together: each grant's own ceiling for as many
 * grants as the store keeps. Grants are counted one window each, as sources are, and
 * {@link MAX_GRANTS} is well under {@link MAX_COUNTED_SOURCES}.
 *
 * The windows do not line up: a grant's starts at its own first refresh and the server's at its
 * own, so one grant at its ceiling can take 19 of one server window's slots (nine at the end of
 * one window of its own and ten in the next). One grant, or a few, cannot fill it; about 106
 * grants refreshing at their ceilings in step can. Every other refresh then answers `slow_down`
 * for the rest of that server window, as past its own grant's ceiling, and its client keeps the
 * token it presented.
 */
export const MAX_REFRESHES_PER_MINUTE = MAX_GRANTS * MAX_REFRESHES_PER_GRANT_PER_MINUTE;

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

  /**
   * Tells whether a request would be counted now, without counting it.
   *
   * @returns True when the window has room or has ended.
   */
  hasRoom(): boolean {
    return this.now() - this.windowStart >= CEILING_WINDOW_MS || this.taken < this.limit;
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
 * every other source shares. The two can also be taken apart, at different steps of one request
 * ({@link SourceCeiling.tryTakeSource}, {@link SourceCeiling.tryTakeServer}). The table of
 * sources is bounded by {@link MAX_COUNTED_SOURCES}: when it is full of windows that have not
 * ended, a new source is counted in one shared window, which only refuses sooner, never later.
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
    this.count(key, window);
    return undefined;
  }

  /**
   * Counts one request against its source's ceiling only, for a request that takes the
   * server-wide slot at a later step ({@link SourceCeiling.tryTakeServer}). A request is refused,
   * with nothing counted, when the server-wide window is already full, so that retrying while
   * someone else holds the server-wide ceiling does not use up the source's own. The slot it does
   * take stays spent whatever the request does next.
   *
   * @param source - The source's key (`ClientSourceResolver.sourceOf`).
   * @returns `undefined` when the source's slot was taken; otherwise which ceiling refused it.
   */
  tryTakeSource(source: string): CeilingRefusal | undefined {
    if (!this.server.hasRoom()) {
      return "server";
    }
    const now = this.now();
    const key = this.keyFor(source, now);
    const window = this.currentWindow(key, now);
    if (window.taken >= this.limits.perSource) {
      return "source";
    }
    this.count(key, window);
    return undefined;
  }

  /**
   * Counts one request against the server-wide ceiling only, for a request whose source's slot
   * was taken at an earlier step ({@link SourceCeiling.tryTakeSource}). It can be full here only
   * when other requests filled it while this one looked its client up.
   *
   * @returns True when the server-wide window had room; false when it is full.
   */
  tryTakeServer(): boolean {
    return this.server.tryTake();
  }

  /** Records one request in a source's window. */
  private count(key: string, window: SourceWindow): void {
    window.taken += 1;
    this.windows.set(key, window);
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

/**
 * A {@link SourceCeiling} for code that is not handed its request, such as the OAuth library's
 * document fetches: each take is counted against the source the caller's context gives, which
 * is one shared key when no request is being handled, never no key at all.
 *
 * @param ceiling - The ceiling, per source and server-wide.
 * @param currentSource - The source of the request being handled
 *   (`RequestSourceContext.sourceOfCurrentRequest`).
 * @returns The ceiling, taken as a whole for the current source.
 */
export function ceilingForCurrentSource(
  ceiling: SourceCeiling,
  currentSource: () => string,
): FetchCeiling {
  return { tryTake: () => ceiling.tryTake(currentSource()) === undefined };
}
