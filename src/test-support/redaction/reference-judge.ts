import {
  isOfferText,
  MAX_PIECE_LENGTH,
  MIN_PIECE_LENGTH,
  MIN_STRETCH_BYTES,
  OFFER_FIELD_NAMES,
} from "../../redaction/encoded-pieces.js";

/**
 * The piece judge written straight from its definition, for a test that compares it with the
 * redactor's own `holdsEncodedOfferPiece` on generated runs. It decodes each alignment to text,
 * splits the text at every character outside the offer's set, and checks each stretch on its own,
 * with no shortcut: slow and plain, so a faster reading of the same rule can be checked against it.
 */

/** The base64 characters put in front of a run to decode it at bit 0, 2, 4 and 6. */
const ALIGNMENT_PADDINGS = ["", "A", "AA", "AAA"];

/** Bits one base64 character carries, and bits in a byte. */
const BITS_PER_CHARACTER = 6;
const BITS_PER_BYTE = 8;

/** The offer's compound field names: the ones holding a capital letter. */
const KEY_NAMES = OFFER_FIELD_NAMES.filter((name) => /[A-Z]/.test(name));

/** A stretch of decoded text: its bytes `[first, end)` in the whole decoded buffer, and its text. */
interface Stretch {
  readonly first: number;
  readonly end: number;
  readonly text: string;
}

/**
 * Whether a run holds a piece of a pairing code, by the rule's definition: at one alignment, every
 * whole byte is an offer character, or a stretch of at least `MIN_STRETCH_BYTES` offer characters
 * leaves fewer than `MIN_PIECE_LENGTH` of the run's characters outside it or holds a compound
 * field name.
 *
 * @param run - Base64 or base64url characters only.
 * @returns What `holdsEncodedOfferPiece` must return for the run.
 */
export function holdsPieceByDefinition(run: string): boolean {
  if (run.length < MIN_PIECE_LENGTH || run.length > MAX_PIECE_LENGTH) {
    return false;
  }
  return ALIGNMENT_PADDINGS.some((padding) => holdsPieceAt(run, padding));
}

/** Whether the run holds a piece at the alignment one padding gives. */
function holdsPieceAt(run: string, padding: string): boolean {
  const decoded = Buffer.from(padding + run, "base64").toString("latin1");
  if (isOfferText(decoded.slice(padding.length))) {
    return true;
  }
  return stretchesOf(decoded, padding.length).some((stretch) => marksPiece(run, padding, stretch));
}

/** Every stretch between characters outside the offer's set, from byte `from` on. */
function stretchesOf(decoded: string, from: number): Stretch[] {
  const stretches: Stretch[] = [];
  let first = from;
  for (let index = from; index <= decoded.length; index += 1) {
    if (index === decoded.length || !isOfferText(decoded.charAt(index))) {
      stretches.push({ first, end: index, text: decoded.slice(first, index) });
      first = index + 1;
    }
  }
  return stretches;
}

/** Whether one stretch marks a piece, by the rule's definition. */
function marksPiece(run: string, padding: string, stretch: Stretch): boolean {
  if (stretch.end - stretch.first < MIN_STRETCH_BYTES) {
    return false;
  }
  const paddingBits = padding.length * BITS_PER_CHARACTER;
  const start = Math.floor((stretch.first * BITS_PER_BYTE - paddingBits) / BITS_PER_CHARACTER);
  const end = Math.ceil((stretch.end * BITS_PER_BYTE - paddingBits) / BITS_PER_CHARACTER);
  if (run.length - (end - start) < MIN_PIECE_LENGTH) {
    return true;
  }
  return KEY_NAMES.some((name) => stretch.text.includes(name));
}

/** Characters of an offer's JSON, and characters outside it, for building texts to encode. */
const OFFER_TEXT = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"{}[]:,./_-+=%';
const FOREIGN_TEXT = "~@?&!$'()*;| é\n";

/** Out of ten parts of a generated text: field names, then characters outside the set. */
const NAME_PARTS = 2;
const FOREIGN_PARTS = 1;
const ALL_PARTS = 10;

/** The longest repeat of one offer character, and the most text before encoding. */
const LONGEST_REPEAT = 30;
const LONGEST_TEXT = 400;

/** How many bytes a run of random bytes holds at least, and how many more it may hold. */
const FEWEST_RANDOM_BYTES = 9;
const MORE_RANDOM_BYTES = 88;

/** Byte values, for random bytes. */
const BYTE_VALUES = 256;

/** The multiplier, increment and modulus of the generator: the classic C library constants. */
const GENERATOR = { multiplier: 1_103_515_245, increment: 12_345, mask: 0x7f_ff_ff_ff } as const;

/**
 * Runs for the comparison, every other one of each kind: base64 or base64url of a text made of
 * field names, offer characters and characters outside the set, or of random bytes; each cut by
 * up to three characters at either end. The same seed gives the same runs.
 *
 * @param count - How many runs.
 * @param seed - The generator's seed.
 * @returns The runs.
 */
export function generatedRuns(count: number, seed: number): string[] {
  let state = seed;
  const next = (bound: number): number => {
    state = (state * GENERATOR.multiplier + GENERATOR.increment) & GENERATOR.mask;
    return state % bound;
  };
  return Array.from({ length: count }, (_unused, index) => {
    const bytes =
      index % 2 === 0 ? Buffer.from(generatedText(next), "latin1") : randomBytesFrom(next);
    const encoded = bytes.toString(next(2) === 0 ? "base64" : "base64url").replace(/=+$/, "");
    return encoded.slice(next(4), encoded.length - next(4));
  });
}

/** Random bytes from the generator. */
function randomBytesFrom(next: (bound: number) => number): Buffer {
  const length = FEWEST_RANDOM_BYTES + next(MORE_RANDOM_BYTES);
  return Buffer.from(Array.from({ length }, () => next(BYTE_VALUES)));
}

/** A text of field names, repeated offer characters and characters outside the set. */
function generatedText(next: (bound: number) => number): string {
  const limit = MIN_PIECE_LENGTH + next(LONGEST_TEXT);
  let text = "";
  while (text.length < limit) {
    const part = next(ALL_PARTS);
    if (part < NAME_PARTS) {
      text += OFFER_FIELD_NAMES[next(OFFER_FIELD_NAMES.length)];
    } else if (part < NAME_PARTS + FOREIGN_PARTS) {
      text += FOREIGN_TEXT[next(FOREIGN_TEXT.length)];
    } else {
      text += OFFER_TEXT[next(OFFER_TEXT.length)].repeat(1 + next(LONGEST_REPEAT));
    }
  }
  return text;
}
