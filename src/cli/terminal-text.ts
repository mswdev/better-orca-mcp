/**
 * Control characters (C0, DEL and C1), which a terminal may act on instead of showing, and the
 * Unicode line and paragraph separators (U+2028, U+2029), which may start a line unseen.
 */
const CONTROL_CHARACTERS = /[\p{Cc}\u2028\u2029]/gu;
const HEX_RADIX = 16;
const ESCAPE_DIGITS = 4;

/**
 * Makes text safe to print to a terminal: every control character and line or paragraph
 * separator becomes a visible `\uXXXX` escape, so text from a target (a version, an error
 * message) cannot move the cursor, recolour the screen, break a line or hide what came before it.
 *
 * @param text - Any text.
 * @returns The text with control characters escaped.
 * @example
 * printable("1.4.302\u001b[2J"); // "1.4.302\\u001b[2J"
 */
export function printable(text: string): string {
  return text.replace(
    CONTROL_CHARACTERS,
    (character) => `\\u${character.charCodeAt(0).toString(HEX_RADIX).padStart(ESCAPE_DIGITS, "0")}`,
  );
}
