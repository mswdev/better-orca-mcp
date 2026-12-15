/**
 * TEST SUPPORT ONLY: fake pairing offers in the shape Orca builds them at the pinned commit, and
 * the ways a screen shows a pairing link: wrapped at a width, or cut at both ends. Every value is
 * fake and says so where its format allows; none can pair with anything.
 *
 * Orca reference (pinned commit): the offer's fields, in this order, in `createPairingOfferSchema`
 * (`src/shared/remote-runtime/pairing/mobile-relay-pairing-offer.ts`); the code is the offer's
 * JSON as unpadded base64url and the link is `orca://pair?code=<code>` (`encodePairingOffer` in
 * `src/shared/remote-runtime/pairing/pairing.ts`); a device token is 24 random bytes as hex
 * (`src/main/runtime/rpc/server/pairing/device-credential.ts`).
 */

/** How long a piece of a code must be to count as kept, as the redaction tests assert it. */
export const KEPT_PIECE_LENGTH = 12;

/** A fake 48-character hex device token. */
const FAKE_DEVICE_TOKEN = "fa4efa4e".repeat(6);
/** A fake public key: 32 bytes of text, as standard base64. */
const FAKE_PUBLIC_KEY = Buffer.from("FAKE public key, never a real 1.").toString("base64");
/** A fake relay invite: 32 bytes of text, as base64url (43 characters). */
const FAKE_INVITE = Buffer.from("FAKE relay invite, never real 01").toString("base64url");
/** A fake machine binding: 32 bytes of text, as base64url (43 characters). */
const FAKE_BINDING = Buffer.from("FAKE machine binding, not real 1").toString("base64url");

/** A relay block, as a mobile offer carries it. */
const FAKE_RELAY = {
  v: 1,
  directorUrl: "https://relay.example.com",
  cellUrl: "https://cell-1.example.com",
  assignmentEpoch: 3,
  relayHostId: "RkFLRS1yZWxheS0x",
  inviteToken: FAKE_INVITE,
  e2eeFraming: 2,
  inviteExpiresAt: 1_900_000_000_000,
};

/** The fields every offer starts with. */
const FAKE_COMMON = {
  v: 2,
  deviceToken: FAKE_DEVICE_TOKEN,
  publicKeyB64: FAKE_PUBLIC_KEY,
  pairedDeviceId: "00000000-0000-4000-8000-00000000fa4e",
};

/** A relay endpoint: `orca-relay:` and the relay's reach as base64 JSON. */
const FAKE_RELAY_ENDPOINT = `orca-relay:${btoa(
  JSON.stringify({
    directorUrl: FAKE_RELAY.directorUrl,
    cellUrl: FAKE_RELAY.cellUrl,
    assignmentEpoch: FAKE_RELAY.assignmentEpoch,
    relayHostId: FAKE_RELAY.relayHostId,
    inviteToken: FAKE_RELAY.inviteToken,
    inviteExpiresAt: FAKE_RELAY.inviteExpiresAt,
  }),
)}`;

/** One fake offer and what it stands for. */
export interface FakeOffer {
  /** Which kind of offer it is. */
  readonly name: string;
  /** The offer's JSON value. */
  readonly offer: Readonly<Record<string, unknown>>;
}

/** The kinds of offer Orca builds at the pin, with fake values. */
export const FAKE_OFFERS: readonly FakeOffer[] = [
  {
    name: "a runtime offer with a host descriptor",
    offer: {
      v: FAKE_COMMON.v,
      endpoint: "ws://192.0.2.10:6768",
      deviceToken: FAKE_COMMON.deviceToken,
      publicKeyB64: FAKE_COMMON.publicKeyB64,
      pairedDeviceId: FAKE_COMMON.pairedDeviceId,
      scope: "runtime",
      hostDescriptor: {
        installationId: "00000000-0000-4000-8000-0000000000f1",
        machineBinding: FAKE_BINDING,
      },
    },
  },
  {
    name: "a mobile offer with a relay block and an IPv6 endpoint",
    offer: { ...withEndpoint("ws://[2001:db8::10]:6768"), scope: "mobile", relay: FAKE_RELAY },
  },
  {
    name: "a mobile offer with a relay endpoint",
    offer: { ...withEndpoint(FAKE_RELAY_ENDPOINT), scope: "mobile" },
  },
];

/** The common fields with an endpoint, in Orca's order. */
function withEndpoint(endpoint: string): Record<string, unknown> {
  return {
    v: FAKE_COMMON.v,
    endpoint,
    deviceToken: FAKE_COMMON.deviceToken,
    publicKeyB64: FAKE_COMMON.publicKeyB64,
    pairedDeviceId: FAKE_COMMON.pairedDeviceId,
  };
}

/**
 * The pairing code of an offer, as Orca encodes it.
 *
 * @param offer - A fake offer.
 * @returns Its JSON as unpadded base64url.
 */
export function fakePairingCode(offer: FakeOffer): string {
  return Buffer.from(JSON.stringify(offer.offer)).toString("base64url");
}

/**
 * The pairing link of an offer.
 *
 * @param offer - A fake offer.
 * @returns `orca://pair?code=<code>`.
 */
export function fakePairingLink(offer: FakeOffer): string {
  return `orca://pair?code=${fakePairingCode(offer)}`;
}

/**
 * Text as a terminal of a given width shows it: cut into rows of that many characters.
 *
 * @param text - One line of text.
 * @param width - Characters per row.
 * @returns The rows, the last one possibly shorter.
 */
export function wrapRows(text: string, width: number): string[] {
  const rows: string[] = [];
  for (let start = 0; start < text.length; start += width) {
    rows.push(text.slice(start, start + width));
  }
  return rows;
}

/**
 * Finds a piece of a code that survived: any {@link KEPT_PIECE_LENGTH} characters of it in a row.
 *
 * @param rows - Redacted rows.
 * @param code - The pairing code.
 * @returns The first kept piece, or undefined when none survived.
 */
export function findKeptPiece(rows: readonly string[], code: string): string | undefined {
  const pieces = new Set<string>();
  for (let start = 0; start + KEPT_PIECE_LENGTH <= code.length; start += 1) {
    pieces.add(code.slice(start, start + KEPT_PIECE_LENGTH));
  }
  for (const row of rows) {
    const kept = findPieceIn(row, pieces);
    if (kept !== undefined) {
      return kept;
    }
  }
  return undefined;
}

/** The first window of a row that is one of the pieces. */
function findPieceIn(row: string, pieces: ReadonlySet<string>): string | undefined {
  for (let start = 0; start + KEPT_PIECE_LENGTH <= row.length; start += 1) {
    const window = row.slice(start, start + KEPT_PIECE_LENGTH);
    if (pieces.has(window)) {
      return window;
    }
  }
  return undefined;
}

/**
 * Wraps a pairing link so its last row holds only a few characters of the code, too few for any
 * rule but the row break, followed by a word: the case only a redactor that reads rows together
 * removes.
 *
 * @param offer - A fake offer.
 * @param after - The word printed after the link.
 * @returns The rows, and the last row's few characters of the code.
 */
export function wrapWithShortLastPiece(
  offer: FakeOffer,
  after: string,
): { rows: string[]; lastPiece: string } {
  const text = `$ orca pair: ${fakePairingLink(offer)}`;
  let width = SHORT_PIECE_SEARCH_START;
  while (text.length % width === 0 || text.length % width >= KEPT_PIECE_LENGTH) {
    width += 1;
  }
  const rows = wrapRows(text, width);
  const lastPiece = rows[rows.length - 1];
  rows[rows.length - 1] = `${lastPiece} ${after}`;
  return { rows, lastPiece };
}

/** The narrowest width {@link wrapWithShortLastPiece} tries. */
const SHORT_PIECE_SEARCH_START = 30;
