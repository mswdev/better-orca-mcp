/**
 * Recognises a piece of an Orca pairing code that has lost its prefix: the rows after the first
 * when a screen wraps a pairing link, the tail of a link whose start a read cut off, the middle of
 * one a snippet cut at both ends. No pattern can match such a piece by its start, so it is judged
 * by what it decodes to.
 *
 * A pairing code is base64url of the offer's JSON (`encodePairingOffer` in
 * `src/shared/remote-runtime/pairing/pairing.ts` at the commit in `orca-pin.json`). At the pin
 * every character of that JSON is in {@link OFFER_CHARACTERS}: the keys and punctuation, the
 * endpoint (a `ws://` or `wss://` address built by `new URL`, or `orca-relay:` and standard
 * base64), the device token (48 hex characters, `mintDeviceCredential` in
 * `src/main/runtime/rpc/server/pairing/device-credential.ts`), the public key (standard base64),
 * the device id (a UUID), the scope, the host descriptor (a UUID and base64url) and the relay block
 * (`https` origins, base64url and numbers).
 *
 * Why a chosen cut cannot defeat the rule: a cut chooses only where a piece starts and ends. Base64
 * packs 6 bits per character and the JSON has 8 bits per byte, so the piece's first character
 * starts at bit 0, 2, 4 or 6 of a byte; decoding at all four alignments always includes the true
 * one, and there every complete byte is a byte of the JSON, so every byte is in the offer's
 * characters. Only the partial bytes at the two ends are dropped. Base64 of random bytes (a digest,
 * a key, an integrity string) and ordinary words almost never decode that way at any alignment:
 * each random byte has a 76 in 256 chance, and a piece of the shortest judged length decodes to at
 * least 8 bytes.
 */

/**
 * The shortest run judged: 12 characters decode to at least 8 whole bytes at every alignment.
 * Shorter runs are left alone; a row break next to a removed piece removes them instead (see
 * `row-breaks.ts`).
 */
export const MIN_PIECE_LENGTH = 12;

/**
 * The longest run judged: Orca's `PAIRING_CODE_MAX_CHARACTERS` (128 KiB, in
 * `src/shared/remote-runtime/pairing/mobile-pairing-protocol-limits.ts`). A piece of a code is
 * never longer than the code, so a longer run is no piece, and judging it would only remove large
 * base64 text such as an inline source map.
 */
export const MAX_PIECE_LENGTH = 128 * 1024;

/** Every character a pairing offer's JSON holds at the pin: see the module documentation. */
const OFFER_CHARACTERS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"{}[]:,./_-+=%';

/** How many byte values there are. */
const BYTE_VALUES = 256;

/** For each byte value, whether it is one of {@link OFFER_CHARACTERS}. */
const IS_OFFER_BYTE: readonly boolean[] = Array.from({ length: BYTE_VALUES }, (_unused, byte) =>
  OFFER_CHARACTERS.includes(String.fromCharCode(byte)),
);

/**
 * One way of decoding a run so its bytes start at a chosen bit: the base64 characters put in front
 * (6 zero bits each) to move that bit onto a byte boundary, and how many leading bytes that spoils.
 */
interface Alignment {
  readonly padding: string;
  readonly spoiledBytes: number;
}

/** Bytes starting at bit 0, 2, 4 and 6 of the run: 0, 1, 2 and 3 characters in front. */
const ALIGNMENTS: readonly Alignment[] = [
  { padding: "", spoiledBytes: 0 },
  { padding: "A", spoiledBytes: 1 },
  { padding: "AA", spoiledBytes: 2 },
  { padding: "AAA", spoiledBytes: 3 },
];

/**
 * Whether a run of base64 or base64url characters is a piece of a pairing code: at one of the
 * four alignments, every whole byte it decodes to is one of the offer's characters. Linear in the
 * run's length.
 *
 * @param run - Base64 or base64url characters only (`A-Z`, `a-z`, `0-9`, `+`, `/`, `-`, `_`).
 * @returns True when the run must be removed.
 * @example isEncodedOfferPiece("ZXZpY2VUb2tlbiI6") // true: it decodes to `eviceToken":`
 */
export function isEncodedOfferPiece(run: string): boolean {
  if (run.length < MIN_PIECE_LENGTH || run.length > MAX_PIECE_LENGTH) {
    return false;
  }
  return ALIGNMENTS.some((alignment) => decodesToOfferText(run, alignment));
}

/** Whether every whole byte of the run, decoded at one alignment, is an offer character. */
function decodesToOfferText(run: string, alignment: Alignment): boolean {
  // Node's base64 decoder reads both alphabets, needs no padding, and keeps only whole bytes.
  const bytes = Buffer.from(alignment.padding + run, "base64").subarray(alignment.spoiledBytes);
  return bytes.every((byte) => IS_OFFER_BYTE[byte]);
}
