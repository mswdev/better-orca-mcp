/**
 * Terminal escape sequences that a base64 run may start inside. A colour code such as `ESC[32m`
 * ends in characters that are also base64 run characters (`32m`), so without this the code's tail
 * and the text after it read as one run: `32meyJ…` is no longer base64 JSON, and a piece of a
 * pairing code has three characters glued on. A run that starts inside a sequence starts its
 * tokens after the sequence's final byte instead. The sequence itself stays in the text.
 *
 * Two kinds are read, by ECMA-48 (5.4) and ECMA-35 (13.2):
 *
 * - a control sequence (CSI): `ESC [`, any parameter bytes (0x30 to 0x3F), any intermediate bytes
 *   (0x20 to 0x2F), and one final byte (0x40 to 0x7E), such as `ESC[1;32m` or `ESC[0m`;
 * - any other escape sequence: `ESC`, any intermediate bytes, and one final byte (0x30 to 0x7E),
 *   such as `ESC(B`, which `tput sgr0` writes before `ESC[m`.
 *
 * An operating system command (OSC, `ESC ]` … `BEL` or `ESC \`) needs nothing here: both of its
 * terminators end a run, and neither is a letter or a digit, so base64 JSON may already start
 * straight after one.
 */

/** The escape character that starts every sequence. */
const ESCAPE = "\u001b";

/** The byte after `ESC` that makes a control sequence. */
const CONTROL_SEQUENCE_INTRODUCER = "[";

/** The code of {@link CONTROL_SEQUENCE_INTRODUCER}. */
const LEFT_BRACKET = CONTROL_SEQUENCE_INTRODUCER.charCodeAt(0);

/**
 * The longest stretch read back from a run's start for the `ESC` of a sequence it starts in. It
 * bounds the work for each run: a longer sequence is read as text, as it was before this rule.
 */
export const MAX_ESCAPE_SEQUENCE_LENGTH = 64;

/** The range of a CSI's parameter bytes. */
const PARAMETER_BYTES = { first: 0x30, last: 0x3f } as const;

/** The range of intermediate bytes, in a CSI and in any other escape sequence. */
const INTERMEDIATE_BYTES = { first: 0x20, last: 0x2f } as const;

/** The range of a CSI's final byte. */
const CONTROL_FINAL_BYTES = { first: 0x40, last: 0x7e } as const;

/** The range of the final byte of an escape sequence that is not a CSI. */
const ESCAPE_FINAL_BYTES = { first: 0x30, last: 0x7e } as const;

/** An inclusive range of character codes. */
interface CodeRange {
  readonly first: number;
  readonly last: number;
}

/**
 * Where the tokens of a run that starts at `start` begin: after the final byte of an escape
 * sequence the run starts inside, or `start` when it starts inside none.
 *
 * @param row - The row that holds the run.
 * @param start - Where the run starts.
 * @returns Where its tokens begin, never before `start`.
 * @example
 * startAfterEscapeSequence("\u001b[32meyJ2", 2); // 5, just after the "m"
 */
export function startAfterEscapeSequence(row: string, start: number): number {
  if (!canEndSequencePrefix(row.charCodeAt(start - 1))) {
    return start;
  }
  // Only the window is searched, so each run costs at most its length, however long the row.
  const windowStart = Math.max(0, start - MAX_ESCAPE_SEQUENCE_LENGTH);
  const escapeInWindow = row.slice(windowStart, start).lastIndexOf(ESCAPE);
  if (escapeInWindow === -1) {
    return start;
  }
  const end = endOfEscapeSequence(row, windowStart + escapeInWindow);
  return Math.max(end, start);
}

/**
 * Whether a character just before a run can be the last of a sequence's bytes before that run:
 * `ESC` itself, or a byte from 0x20 to 0x5B (intermediates, parameters, and `[`). Any other
 * character there means the run starts inside no sequence, which is most runs, at no cost.
 */
function canEndSequencePrefix(code: number): boolean {
  return (
    code === ESCAPE.charCodeAt(0) || (code >= INTERMEDIATE_BYTES.first && code <= LEFT_BRACKET)
  );
}

/**
 * Where the escape sequence that starts at `escapeIndex` ends, just after its final byte; or
 * `escapeIndex` when the text there is not a whole sequence.
 */
function endOfEscapeSequence(row: string, escapeIndex: number): number {
  const afterIntermediates = skipCodes(row, escapeIndex + 1, INTERMEDIATE_BYTES);
  const isControlSequence =
    afterIntermediates === escapeIndex + 1 &&
    row.charAt(afterIntermediates) === CONTROL_SEQUENCE_INTRODUCER;
  if (!isControlSequence) {
    return isCodeIn(row, afterIntermediates, ESCAPE_FINAL_BYTES)
      ? afterIntermediates + 1
      : escapeIndex;
  }
  const afterParameters = skipCodes(row, afterIntermediates + 1, PARAMETER_BYTES);
  const finalByte = skipCodes(row, afterParameters, INTERMEDIATE_BYTES);
  return isCodeIn(row, finalByte, CONTROL_FINAL_BYTES) ? finalByte + 1 : escapeIndex;
}

/** Where the stretch of characters in `range` that starts at `from` ends. */
function skipCodes(row: string, from: number, range: CodeRange): number {
  let index = from;
  while (isCodeIn(row, index, range)) {
    index += 1;
  }
  return index;
}

/** Whether the character at `index` is in `range`; false past the row's end. */
function isCodeIn(row: string, index: number, range: CodeRange): boolean {
  const code = row.charCodeAt(index);
  return code >= range.first && code <= range.last;
}
