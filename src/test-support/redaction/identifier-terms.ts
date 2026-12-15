/**
 * TEST SUPPORT ONLY: the terms Orca's session search puts in its `identifiers` column, so tests can
 * build the snippets that column gives. Written from `identifierShadowTerms` in
 * `src/main/ai-vault-search/storage/session-search-identifier-split.ts` at the pinned commit:
 *
 * - tokens are runs of letters, digits and `_ . / -`, from 3 to 120 characters long, that look
 *   like identifiers (they hold a separator or a lower-to-upper case change, or are upper case);
 * - each token is split at its separators, and each part of two or more characters is a term;
 * - a part with mixed case is also split at its case changes;
 * - every term is lowercased, and each is kept once, in order.
 */

/** A token: letters, digits and the separators. */
const TOKEN = /[A-Za-z0-9_./-]+/g;
/** The parts of a mixed-case part, at its case changes. */
const CASE_PART = /[A-Z]+(?![a-z])|[A-Z][a-z0-9]*|[a-z0-9]+/g;
/** A token that looks like an identifier. */
const IDENTIFIER_LIKE = /[_./-]|[a-z0-9][A-Z]|^[A-Z]{2,}[0-9_]*$/;
/** The separators a token is split at. */
const SEPARATORS = /[_./-]+/;
/** The shortest and longest token Orca splits. */
const SHORTEST_TOKEN = 3;
const LONGEST_TOKEN = 120;
/** The shortest term Orca keeps. */
const SHORTEST_TERM = 2;

/**
 * The terms Orca's `identifiers` column holds for a text, in order, each once.
 *
 * @param text - A message's text.
 * @returns The lowercased terms.
 */
export function identifierTerms(text: string): string[] {
  const terms = new Set<string>();
  for (const [token] of text.matchAll(TOKEN)) {
    if (isSplitToken(token)) {
      for (const part of token.split(SEPARATORS)) {
        addTerms(part, terms);
      }
    }
  }
  return [...terms];
}

/** Whether Orca splits a token: an identifier-like one of 3 to 120 characters. */
function isSplitToken(token: string): boolean {
  const isSplitLength = token.length >= SHORTEST_TOKEN && token.length <= LONGEST_TOKEN;
  return isSplitLength && IDENTIFIER_LIKE.test(token);
}

/** Adds a part, and its case parts when it has mixed case, as lowercased terms. */
function addTerms(part: string, terms: Set<string>): void {
  const parts =
    /[a-z]/.test(part) && /[A-Z]/.test(part) ? [part, ...(part.match(CASE_PART) ?? [])] : [part];
  for (const each of parts) {
    if (each.length >= SHORTEST_TERM) {
      terms.add(each.toLowerCase());
    }
  }
}
