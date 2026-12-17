/**
 * Orca's one-link path, pinned dead. Orca's client sends a request over a long-lived link when one
 * is registered for the connection (`remoteRuntimeOneLinkFor` in
 * `src/shared/remote-runtime/control/remote-runtime-one-link.ts` at the pinned commit), and on a
 * socket of its own otherwise. Nothing in the bundle registers one: its registry is read and
 * never set, so every request dials its own socket.
 *
 * The server's attribution of answer frames rests on that. A socket takes the account of the call
 * that built it, once, when it is built (`src/backend/native/socket/deferred-web-socket.ts`), so
 * a live link's socket would keep the account of the call that opened it.
 */

/** One pinned text: what it is, how often it occurs at the pinned commit, and what a change breaks. */
export interface OneLinkPin {
  readonly pattern: RegExp;
  readonly count: number;
  readonly why: string;
}

/** What breaks if the link comes alive. */
const LIVE_LINK =
  "a live link would carry every later call's request on the socket of the call that opened it, which keeps that call's answer account: once that call closes, every later call's frames are charged to a closed account and refused as invalid answers. Give each call on the link an account of its own before changing the pin.";

/** The pins, by name. */
export const ONE_LINK_PINS: Readonly<Record<string, OneLinkPin>> = {
  registry: {
    pattern: /\bvar links = \/\* @__PURE__ \*\/ new Map\(\);/g,
    count: 1,
    why: `The one link's registry is not where it was pinned, so the other pins may not see it. Find it, and check that nothing sets it: ${LIVE_LINK}`,
  },
  registration: {
    pattern: /\blinks\d*\.set\(/g,
    count: 0,
    why: `Something registers a one link: ${LIVE_LINK}`,
  },
  lookup: {
    pattern: /\breturn links\.get\(linkKey\(connection\)\)\?\.\(\) \?\? null;/g,
    count: 1,
    why: `The one link's lookup changed; check that it still finds no link: ${LIVE_LINK}`,
  },
};

/**
 * Checks the pins of the one-link path.
 *
 * @param code - The bundle's text.
 * @returns One message per pin whose count changed; empty when every pin holds.
 */
export function oneLinkSites(code: string): string[] {
  return Object.entries(ONE_LINK_PINS)
    .map(([name, pin]) => ({ name, pin, found: [...code.matchAll(pin.pattern)].length }))
    .filter(({ pin, found }) => found !== pin.count)
    .map(
      ({ name, pin, found }) => `one link ${name}: ${found} found, pinned ${pin.count}. ${pin.why}`,
    );
}
