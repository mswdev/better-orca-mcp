/**
 * TEST SUPPORT ONLY: fake pairing offers in the shape Orca builds them at the pinned commit, and
 * the ways a screen shows a pairing link: wrapped at a width, or cut at both ends. Every value is
 * fake and says so where its format allows; none can pair with anything.
 *
 * Orca reference (pinned commit): the offer's fields, in this order, in `createPairingOfferSchema`
 * (`src/shared/remote-runtime/pairing/mobile-relay-pairing-offer.ts`); the code is the offer's
 * JSON as unpadded base64url and the link is `orca://pair?code=<code>` (`encodePairingOffer` in
 * `src/shared/remote-runtime/pairing/pairing.ts`); a device token is 24 random bytes as hex
 * (`src/main/runtime/rpc/server/pairing/device-credential.ts`); the schema lets a paired device id
 * be any text of up to 128 characters (line 83 of `mobile-relay-pairing-offer.ts`), though Orca
 * mints a UUID (`src/main/runtime/rpc/server/pairing/mobile-pairing-offer-mint.ts:120`), and an
 * endpoint be any web socket address `new URL` reads, so it may hold `?`, `~` or `@`.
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

/** The longest paired device id the offer schema takes. */
const PAIRED_DEVICE_ID_MAX_LENGTH = 128;
/** A fake paired device id of the longest length, of characters a UUID could hold. */
const FAKE_LONGEST_DEVICE_ID = "fa4e0000-"
  .repeat(PAIRED_DEVICE_ID_MAX_LENGTH)
  .slice(0, PAIRED_DEVICE_ID_MAX_LENGTH);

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
  {
    name: "a runtime offer with a paired device id of the longest length",
    offer: {
      ...withEndpoint("ws://192.0.2.10:6768"),
      pairedDeviceId: FAKE_LONGEST_DEVICE_ID,
      scope: "runtime",
    },
  },
];

/**
 * The longest each free-form field of an offer may be at the pinned commit
 * (`src/shared/remote-runtime/pairing/mobile-pairing-protocol-limits.ts`, lines 3-6): the endpoint,
 * the device token, the public key and a relay's director and cell addresses.
 */
const MAX_ENDPOINT_CHARACTERS = 16 * 1024;
const MAX_DEVICE_TOKEN_CHARACTERS = 64 * 1024;
const MAX_PUBLIC_KEY_CHARACTERS = 4 * 1024;
const MAX_RELAY_URL_CHARACTERS = 2048;

/** The characters a free-form field may hold for its JSON to stay offer text: every one but `"`. */
const OFFER_VALUE_CHARACTERS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789{}[]:,./_-+=%";
/** The characters of a host name in a relay's canonical `https:` origin. */
const HOST_CHARACTERS = "abcdefghijklmnopqrstuvwxyz0123456789.-";
/**
 * The step through a character list for each next character of the longest offers' text: prime to
 * both lists' lengths, so every character comes, in an order that shifts on each pass.
 */
const CHARACTER_STEP = 7;

/** Text of a given length, of every one of the given characters in a shifting order, after a fixed start. */
function patternedText(start: string, length: number, characters: string): string {
  let text = start;
  for (let index = 0; text.length < length; index += 1) {
    const pass = Math.floor(index / characters.length);
    text += characters[(index * CHARACTER_STEP + pass) % characters.length];
  }
  return text;
}

/** The fields both longest offers share, each free-form one at its longest. */
function longestCommonFields(): Record<string, unknown> {
  return {
    v: FAKE_COMMON.v,
    endpoint: patternedText("wss://", MAX_ENDPOINT_CHARACTERS, OFFER_VALUE_CHARACTERS),
    deviceToken: patternedText("fa4e", MAX_DEVICE_TOKEN_CHARACTERS, OFFER_VALUE_CHARACTERS),
  };
}

/** A relay origin of the longest length, after a fixed start. */
function longestOrigin(start: string): string {
  return patternedText(start, MAX_RELAY_URL_CHARACTERS, HOST_CHARACTERS);
}

/**
 * Offers with every free-form field at the longest the pinned schema takes, of any character an
 * offer's JSON can hold (`createPairingOfferSchema` in
 * `src/shared/remote-runtime/pairing/mobile-relay-pairing-offer.ts`, lines 76-87; the relay's
 * fields, lines 46-58 and 63; the host descriptor's, lines 4-12 of
 * `src/shared/remote-runtime/host-status/runtime-host-descriptor.ts`). A relay needs the 32-byte
 * public key (lines 97-103), so a runtime offer carries the longest key and a mobile one the longest
 * relay addresses. Each code stays under the 128 Ki characters Orca reads (line 1 of the limits file).
 */
export const LONGEST_OFFERS: readonly FakeOffer[] = [
  {
    name: "a runtime offer with every free-form field at its longest",
    offer: {
      ...longestCommonFields(),
      publicKeyB64: patternedText("", MAX_PUBLIC_KEY_CHARACTERS, OFFER_VALUE_CHARACTERS),
      pairedDeviceId: FAKE_LONGEST_DEVICE_ID,
      scope: "runtime",
      hostDescriptor: FAKE_OFFERS[0]?.offer.hostDescriptor,
    },
  },
  {
    name: "a mobile offer with a relay whose addresses are at their longest",
    offer: {
      ...longestCommonFields(),
      publicKeyB64: FAKE_COMMON.publicKeyB64,
      pairedDeviceId: FAKE_LONGEST_DEVICE_ID,
      scope: "mobile",
      relay: {
        ...FAKE_RELAY,
        directorUrl: longestOrigin("https://director.fa4e."),
        cellUrl: longestOrigin("https://cell.fa4e."),
        assignmentEpoch: Number.MAX_SAFE_INTEGER,
      },
      hostDescriptor: FAKE_OFFERS[0]?.offer.hostDescriptor,
    },
  },
];

/**
 * Offers whose endpoint holds a character outside the set a pairing offer's JSON otherwise holds
 * (`OFFER_CHARACTERS` in `src/redaction/encoded-pieces.ts`). A cut that holds that character is
 * no whole piece, so the redactor removes it only for what it holds on either side: see
 * {@link FOREIGN_OFFER_REMOVED_CUT_LENGTH}.
 */
export const FOREIGN_CHARACTER_OFFERS: readonly FakeOffer[] = [
  {
    name: "a runtime offer whose endpoint has a query",
    offer: { ...withEndpoint("wss://orca.example.com/rt?via=edge"), scope: "runtime" },
  },
  {
    name: "a runtime offer whose endpoint path has a tilde",
    offer: { ...withEndpoint("wss://orca.example.com/~orca/"), scope: "runtime" },
  },
  {
    name: "a runtime offer whose endpoint path has an at sign",
    offer: { ...withEndpoint("wss://orca.example.com/@orca/rt"), scope: "runtime" },
  },
];

/**
 * The shortest cut of a {@link FOREIGN_CHARACTER_OFFERS} code the redactor removes wherever it is
 * cut, measured over every cut. A shorter cut is kept only when it holds the foreign character and
 * neither side of it is long enough to judge: such a cut holds the endpoint and at most one
 * character of the device token.
 */
export const FOREIGN_OFFER_REMOVED_CUT_LENGTH = 92;

/** A paired device id the schema takes but Orca never mints: `~`, `@` and `!` every few bytes. */
const HOSTILE_DEVICE_ID = "fa4e~0@1!"
  .repeat(PAIRED_DEVICE_ID_MAX_LENGTH)
  .slice(0, PAIRED_DEVICE_ID_MAX_LENGTH);

/**
 * An offer whose paired device id holds characters outside the offer's set every few characters:
 * the redactor keeps some cuts around it (a hole the README names), none of which holds the device
 * token.
 */
export const HOSTILE_DEVICE_ID_OFFER: FakeOffer = {
  name: "a runtime offer whose paired device id holds a character outside the set every few bytes",
  offer: {
    ...withEndpoint("ws://192.0.2.10:6768"),
    pairedDeviceId: HOSTILE_DEVICE_ID,
    scope: "runtime",
  },
};

/** Bits one base64 character carries. */
const BITS_PER_CHARACTER = 6;
/** Bits in one byte. */
const BITS_PER_BYTE = 8;

/**
 * How many characters of the offer's device token a cut of its code holds whole: the bytes of the
 * offer's JSON whose every bit lies inside the cut.
 *
 * @param offer - A fake offer.
 * @param start - Where the cut starts in the code.
 * @param end - Where it ends, exclusive.
 * @returns How many device-token characters the cut decodes to.
 */
export function deviceTokenCharactersIn(offer: FakeOffer, start: number, end: number): number {
  const json = JSON.stringify(offer.offer);
  const tokenStart = json.indexOf(String(offer.offer.deviceToken));
  const tokenEnd = tokenStart + String(offer.offer.deviceToken).length;
  const firstByte = Math.ceil((start * BITS_PER_CHARACTER) / BITS_PER_BYTE);
  const endByte = Math.floor((end * BITS_PER_CHARACTER) / BITS_PER_BYTE);
  return Math.max(0, Math.min(endByte, tokenEnd) - Math.max(firstByte, tokenStart));
}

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
