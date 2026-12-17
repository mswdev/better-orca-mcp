/**
 * The plain cut of an answer's text at a byte limit, for a caller that asks a backend for less
 * than the whole answer (the operator's `doctor` command). The rest is dropped: no backend keeps a
 * remainder. A client's long answer is paged above the policy gate, from the text that passed
 * every redaction step (`AnswerPageStore` in `src/policy/answer-pages.ts`).
 */

/** Bits 10xxxxxx mark a UTF-8 continuation byte, which no cut may start at. */
const UTF8_CONTINUATION_MASK = 0b1100_0000;
const UTF8_CONTINUATION_BITS = 0b1000_0000;

/**
 * Splits text into a first part of at most `limitBytes` UTF-8 bytes and the rest, never cutting a
 * character in two.
 *
 * @param text - Any text.
 * @param limitBytes - The most bytes in the first part; at least 4, the longest UTF-8 character.
 * @returns The first part and the rest (empty when everything fits).
 */
export function splitAtByteLimit(text: string, limitBytes: number): { head: string; rest: string } {
  const bytes = Buffer.from(text, "utf8");
  const cut = cutAtByteLimit(bytes, limitBytes);
  return {
    head: bytes.subarray(0, cut).toString("utf8"),
    rest: bytes.subarray(cut).toString("utf8"),
  };
}

/**
 * Where the first part of UTF-8 text ends: at most `limitBytes` in, never inside a character.
 *
 * @param bytes - UTF-8 encoded from a JavaScript string.
 * @param limitBytes - The most bytes in the first part; at least 4, the longest UTF-8 character.
 * @returns The length of the first part; `bytes.length` when everything fits.
 */
export function cutAtByteLimit(bytes: Uint8Array, limitBytes: number): number {
  if (bytes.length <= limitBytes) {
    return bytes.length;
  }
  let cut = limitBytes;
  // `cut` stays inside the buffer, which is longer than the limit here, and the loop stops at 0 at
  // the latest: UTF-8 encoded from a JavaScript string never starts with a continuation byte. A
  // limit under 4 can leave the first part empty, so the backends refuse one (MIN_PAGE_BYTES).
  while (((bytes[cut] as number) & UTF8_CONTINUATION_MASK) === UTF8_CONTINUATION_BITS) {
    cut -= 1;
  }
  return cut;
}
