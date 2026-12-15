/**
 * TEST SUPPORT ONLY: the line breaks text this server shows on one line must never keep. A line
 * feed, and the Unicode line and paragraph separators, which a client may also draw as a line
 * break. Each shows as U+FFFD, one for one (`src/policy/access/untrusted-text.ts`).
 */

/** Each line break, named for a test title, for `it.each`. */
export const ONE_LINE_BREAKS: readonly (readonly [string, string])[] = [
  ["a line feed", "\n"],
  ["a line separator (U+2028)", "\u2028"],
  ["a paragraph separator (U+2029)", "\u2029"],
];
