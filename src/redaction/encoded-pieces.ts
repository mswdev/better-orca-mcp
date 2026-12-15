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
 *
 * A run is not always only a piece. An operator may advertise an endpoint holding characters
 * outside the set (`?`, `&`, `~`, `@` and others `new URL` keeps), and text may be glued to a piece
 * with no break, such as a word printed straight after a code. Then no alignment decodes the whole
 * run to offer characters, but the same argument holds inside a stretch of the run: a cut cannot
 * spoil the bytes between two characters outside the set. So {@link holdsEncodedOfferPiece} also
 * removes a run that, at one alignment, decodes to a stretch of at least {@link MIN_STRETCH_BYTES}
 * consecutive offer characters, when the stretch is nearly the whole run (fewer than
 * {@link MIN_PIECE_LENGTH} characters of the run lie outside it: a piece with a little text glued to
 * it) or holds one of the offer's compound field names ({@link OFFER_KEY_NAMES}). A stretch alone
 * is not enough: base64 of ordinary text (a source file, a README, JSON) decodes to long stretches
 * of the same characters, and most such files would be removed whole.
 *
 * What it still keeps, and the tests pin as kept:
 *
 * - a piece with run characters glued to it that holds no field name: one of 32 characters or
 *   fewer, too short to hold a stretch at every cut, with even one glued to it, and a longer one
 *   with 10 or more;
 * - a cut that holds a character outside the set and too little either side of it to judge: the
 *   endpoint and at most one character of the device token;
 * - cuts around a paired device id that holds characters outside the set every few characters
 *   (the schema allows any 128 characters; Orca mints a UUID), which hold no device token.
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

/**
 * The fewest consecutive offer characters that make a run hold a piece of a pairing code when the
 * run is not one whole piece. A random byte is an offer character with probability 76/256, so a
 * random run holds such a stretch at one position and alignment with probability about 2e-13. Over
 * 100,000 each of commit hashes, UUIDs, npm integrity strings and base64url ids, base64 of 1 MiB of
 * random bytes, and every run in this repository's and Orca's source, 24 finds no stretch that 20
 * does not, and 16 finds one in a page token holding a 19-byte id. 24 bytes take 32 characters, so
 * a 40-character piece holds one at every alignment.
 */
export const MIN_STRETCH_BYTES = 24;

/**
 * Every field name of a pairing offer at the pin, at any depth: the offer
 * (`createPairingOfferSchema` in `src/shared/remote-runtime/pairing/mobile-relay-pairing-offer.ts`),
 * its relay block (`PAIRING_RELAY_OFFER_FIELDS` and `inviteExpiresAt`, same file), its host
 * descriptor (`RuntimeHostDescriptorSchema` in
 * `src/shared/remote-runtime/host-status/runtime-host-descriptor.ts`) and a relay endpoint's reach
 * (`RuntimeRelayReachSchema` in `src/shared/remote-runtime/pairing/runtime-relay-endpoint.ts`). The
 * integration harness fails when the real offer has a field this list lacks.
 */
export const OFFER_FIELD_NAMES: readonly string[] = [
  "v",
  "endpoint",
  "deviceToken",
  "publicKeyB64",
  "pairedDeviceId",
  "scope",
  "relay",
  "hostDescriptor",
  "directorUrl",
  "cellUrl",
  "assignmentEpoch",
  "relayHostId",
  "inviteToken",
  "e2eeFraming",
  "inviteExpiresAt",
  "installationId",
  "machineBinding",
];

/**
 * The field names a stretch is matched against: the compound ones (`deviceToken` … `cellUrl`, the
 * shortest at 7 characters). `v`, `endpoint`, `scope` and `relay` are ordinary words that base64 of
 * any text may hold, and a cut that holds only them holds no credential.
 */
const OFFER_KEY_NAMES = OFFER_FIELD_NAMES.filter((name) => /[A-Z]/.test(name));

/**
 * Any of the {@link OFFER_KEY_NAMES}, as one pattern: one pass over the decoded bytes instead of
 * one per name. The names are letters and digits only, so none needs escaping, and none holds a
 * character outside the offer's, so a name found inside a stretch lies wholly inside it.
 */
const OFFER_KEY_NAME_PATTERN = new RegExp(OFFER_KEY_NAMES.join("|"), "g");

/** For each byte value, whether it is one of {@link OFFER_CHARACTERS}. */
const IS_OFFER_BYTE: Readonly<Uint8Array> = Uint8Array.from(
  { length: BYTE_VALUES },
  (_unused, byte) => (OFFER_CHARACTERS.includes(String.fromCharCode(byte)) ? 1 : 0),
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
 * Whether every character of a text is one a pairing offer's JSON holds at the pin (see the module
 * documentation). The integration harness checks each field of the real offer with it.
 *
 * @param text - Any text.
 * @returns True when the text is empty or holds only offer characters.
 * @example isOfferText('{"v":2,"scope":"runtime"}') // true
 * @example isOfferText("wss://orca.example.com/rt?via=edge") // false: `?` is outside the set
 */
export function isOfferText(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    // A code unit of 256 or more has no entry, and reads as outside the set.
    if (IS_OFFER_BYTE[text.charCodeAt(index)] !== 1) {
      return false;
    }
  }
  return true;
}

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
  return judgesAsPiece(run, false);
}

/**
 * Whether a run of base64 or base64url characters holds a piece of a pairing code: it is one whole
 * ({@link isEncodedOfferPiece}), or at one alignment it decodes to a stretch of at least
 * {@link MIN_STRETCH_BYTES} offer characters that is nearly the whole run or holds one of the
 * offer's compound field names (see the module documentation). Linear in the run's length, and it
 * decodes the run once per alignment, as {@link isEncodedOfferPiece} does.
 *
 * Cost: a run that fails the whole-run test is read to its end, every decoded byte at all four
 * alignments, about 13 ns a character on Node 26 (16 Mi characters of the longest judged runs
 * take about 0.2 s at the content level). {@link isEncodedOfferPiece} alone was cheaper because
 * each alignment stops at the first byte outside the set, and most runs have one within a few bytes.
 *
 * @param run - Base64 or base64url characters only.
 * @returns True when the run must be removed.
 * @example holdsEncodedOfferPiece(`Waiting${code.slice(40, 80)}`) // true for a fake code's piece
 */
export function holdsEncodedOfferPiece(run: string): boolean {
  return judgesAsPiece(run, true);
}

/** Whether a run is a piece of a code whole, or, when `findsStretch`, holds one (see above). */
function judgesAsPiece(run: string, findsStretch: boolean): boolean {
  if (run.length < MIN_PIECE_LENGTH || run.length > MAX_PIECE_LENGTH) {
    return false;
  }
  return ALIGNMENTS.some((alignment) => {
    // Node's base64 decoder reads both alphabets, needs no padding, and keeps only whole bytes.
    const bytes = Buffer.from(alignment.padding + run, "base64");
    return findsStretch
      ? holdsPieceStretch(run, bytes, alignment)
      : bytes.subarray(alignment.spoiledBytes).every((byte) => IS_OFFER_BYTE[byte]);
  });
}

/**
 * Whether the bytes a run decodes to at one alignment are all offer characters, or hold a stretch
 * of at least {@link MIN_STRETCH_BYTES} of them that marks a piece ({@link marksPiece}).
 */
function holdsPieceStretch(run: string, bytes: Buffer, alignment: Alignment): boolean {
  const names = new KeyNameFinder(bytes);
  let first = alignment.spoiledBytes;
  for (let index = first; index < bytes.length; index += 1) {
    if (IS_OFFER_BYTE[bytes[index]]) {
      continue;
    }
    if (marksPiece(run, names, { first, end: index, alignment })) {
      return true;
    }
    first = index + 1;
  }
  const isWhole = first === alignment.spoiledBytes;
  return isWhole || marksPiece(run, names, { first, end: bytes.length, alignment });
}

/** A stretch of decoded bytes, `[first, end)`, at one alignment. */
interface Stretch {
  readonly first: number;
  readonly end: number;
  readonly alignment: Alignment;
}

/**
 * Whether a stretch of offer characters marks a piece of a pairing code: it is at least
 * {@link MIN_STRETCH_BYTES} long, and fewer than {@link MIN_PIECE_LENGTH} of the run's characters
 * lie outside it, or it holds one of the {@link OFFER_KEY_NAMES}.
 */
function marksPiece(run: string, names: KeyNameFinder, stretch: Stretch): boolean {
  if (stretch.end - stretch.first < MIN_STRETCH_BYTES) {
    return false;
  }
  const range = toCharacterRange(stretch.first, stretch.end, stretch.alignment);
  if (run.length - (range.end - range.start) < MIN_PIECE_LENGTH) {
    return true;
  }
  return names.isNameWithin(stretch.first, stretch.end);
}

/** Where one field name was found in the decoded bytes: `[start, end)`. */
interface FoundName {
  readonly start: number;
  readonly end: number;
}

/**
 * Finds the offer's compound field names in the bytes one alignment decodes to. The stretches of
 * one alignment are asked about from left to right, so the bytes are read as text once, only when
 * a stretch first needs it, and searched once: a name found past one stretch answers for every
 * stretch before it.
 */
class KeyNameFinder {
  private text: string | undefined;
  /** The first name at or after {@link searchedFrom}; `null` when there is none. */
  private found: FoundName | null = null;
  private searchedFrom = Number.POSITIVE_INFINITY;

  constructor(private readonly bytes: Buffer) {}

  /** Whether a name lies wholly inside the bytes `[first, end)`. */
  isNameWithin(first: number, end: number): boolean {
    const found = this.firstNameFrom(first);
    return found !== null && found.end <= end;
  }

  /** The first name that starts at or after `from`. */
  private firstNameFrom(from: number): FoundName | null {
    const isKnown = from >= this.searchedFrom && (this.found === null || this.found.start >= from);
    if (isKnown) {
      return this.found;
    }
    this.text ??= this.bytes.toString("latin1");
    OFFER_KEY_NAME_PATTERN.lastIndex = from;
    const match = OFFER_KEY_NAME_PATTERN.exec(this.text);
    this.found = match === null ? null : { start: match.index, end: match.index + match[0].length };
    this.searchedFrom = from;
    return this.found;
  }
}

/** The fewest whole bytes a run of {@link MIN_PIECE_LENGTH} characters decodes to, at any alignment. */
const MIN_PIECE_BYTES = 8;
/** Bits one base64 character carries. */
const BITS_PER_CHARACTER = 6;
/** Bits in one byte. */
const BITS_PER_BYTE = 8;

/**
 * Marks every character of a run that lies inside a piece of a pairing code, wherever the piece
 * starts and ends within the run. {@link isEncodedOfferPiece} judges a run whole, which suits a
 * run a row holds; this finds pieces inside a longer run, for a run read across rows that may
 * carry other text glued to either end of the piece. At each of the four alignments, every stretch
 * of at least 8 whole bytes that are all offer characters is a piece, and each character any of
 * its bits came from is marked. The work is linear in the run's length.
 *
 * @param run - Base64 or base64url characters only.
 * @returns One flag per character of the run: 1 inside a piece, 0 elsewhere.
 * @example
 * findPieceCharacters("eyJ2IjoyLCJlbmRwb2luWaiting"); // 1 for the first 20 or so, 0 for "Waiting"
 */
export function findPieceCharacters(run: string): Uint8Array {
  const marked = new Uint8Array(run.length);
  for (const alignment of ALIGNMENTS) {
    markPiecesAt(run, alignment, marked);
  }
  return marked;
}

/**
 * Marks the characters of every stretch of offer bytes the run decodes to at one alignment. A
 * stretch that reaches either end of the run also takes the characters there whose bits fall in no
 * whole byte, such as the last character of an unpadded code.
 */
function markPiecesAt(run: string, alignment: Alignment, marked: Uint8Array): void {
  const bytes = Buffer.from(alignment.padding + run, "base64");
  let first = alignment.spoiledBytes;
  for (let index = first; index <= bytes.length; index += 1) {
    if (index < bytes.length && IS_OFFER_BYTE[bytes[index]]) {
      continue;
    }
    if (index - first >= MIN_PIECE_BYTES) {
      const range = toCharacterRange(first, index, alignment);
      const start = first === alignment.spoiledBytes ? 0 : range.start;
      marked.fill(1, start, index === bytes.length ? run.length : range.end);
    }
    first = index + 1;
  }
}

/** The characters of the run that the decoded bytes `[firstByte, endByte)` took bits from. */
function toCharacterRange(firstByte: number, endByte: number, alignment: Alignment) {
  const paddingBits = alignment.padding.length * BITS_PER_CHARACTER;
  return {
    start: Math.floor((firstByte * BITS_PER_BYTE - paddingBits) / BITS_PER_CHARACTER),
    end: Math.ceil((endByte * BITS_PER_BYTE - paddingBits) / BITS_PER_CHARACTER),
  };
}
