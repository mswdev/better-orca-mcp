/**
 * Recognises the rows of a QR code drawn in text. For a mobile offer, `orca pair`
 * (`src/cli/server/pair.ts`) and `orca serve` (`src/main/server/serve-readiness.ts`) print the
 * pairing link as a QR code, and a model can read one from a screen.
 *
 * Orca reference (pinned commit): `renderServePairingQr` in
 * `src/main/server/serve-pairing-output.ts` calls the `qrcode` package (1.5.4) with
 * `toString(link, { type: "terminal", small: true })`, falling back to `{ type: "utf8" }`. Both
 * renderers draw with exactly four characters: a space, `▀` (U+2580), `▄` (U+2584) and `█`
 * (U+2588) (`lib/renderer/terminal/terminal-small.js` and `lib/renderer/utf8.js` in that package),
 * and the terminal renderer colours them with SGR escape sequences. Every row of a QR code that
 * small renderer draws holds a half block: its last row is all `▀`, and every other row covers a
 * finder pattern's edge or the timing pattern.
 */

/** A row drawn only with the QR renderer's characters, at least one of them a block. */
const QR_CHARACTERS_ONLY = /^[ ▀▄█]+$/;

/** A block character, so a row of spaces is not a drawn row. */
const BLOCK_CHARACTER = /[▀▄█]/;

/** The upper or lower half block, which a QR row holds and a progress bar of full blocks does not. */
const HALF_BLOCK = /[▀▄]/;

/** The escape character that starts a terminal control sequence. */
const ESCAPE = String.fromCharCode(0x1b);

/**
 * Select Graphic Rendition sequences (colours) and carriage returns, which a raw terminal stream
 * keeps around the drawn characters. Linear-time: a match starts only at an escape or a return.
 */
const COLOUR_AND_RETURN = new RegExp(`${ESCAPE}\\[[0-9;]*m|\\r`, "g");

/**
 * Finds the rows that belong to a QR code drawn in text. A row is drawn with QR characters when,
 * colours and returns aside, it holds nothing but a space, `▀`, `▄` and `█`, and at least one block.
 * Such a row is a QR row when it holds a half block (`▀` or `▄`), or when the row before or after
 * it is drawn with QR characters too. So a QR code goes whole, a QR row read on its own goes, and a
 * lone progress bar of full blocks stays. Linear in the size of the rows.
 *
 * @param rows - Rows of text, in order.
 * @returns For each row, whether it is part of a QR code.
 */
export function findQrRows(rows: readonly string[]): boolean[] {
  const drawn = rows.map(isDrawnWithQrCharacters);
  return rows.map(
    (row, index) =>
      drawn[index] === true &&
      (HALF_BLOCK.test(row) || drawn[index - 1] === true || drawn[index + 1] === true),
  );
}

/** Whether a row, colours and returns aside, holds only QR characters and at least one block. */
function isDrawnWithQrCharacters(row: string): boolean {
  if (!BLOCK_CHARACTER.test(row)) {
    return false;
  }
  return QR_CHARACTERS_ONLY.test(row.replace(COLOUR_AND_RETURN, ""));
}
