/**
 * Turns text into search terms: lower case, split on anything but letters and digits, common
 * words dropped, plurals folded to their singular. Commands and requests go through the same
 * steps, so their terms meet.
 */

/** Words too common in requests to tell commands apart. */
const STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "all",
  "an",
  "and",
  "any",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "do",
  "does",
  "for",
  "from",
  "have",
  "how",
  "i",
  "in",
  "into",
  "is",
  "it",
  "its",
  "me",
  "my",
  "no",
  "of",
  "on",
  "or",
  "orca",
  "our",
  "please",
  "so",
  "some",
  "that",
  "the",
  "their",
  "them",
  "then",
  "this",
  "to",
  "up",
  "use",
  "want",
  "was",
  "we",
  "what",
  "when",
  "where",
  "which",
  "who",
  "with",
  "you",
  "your",
]);

/** One run of letters or digits. */
const WORD = /[a-z0-9]+/g;

/** A plural ending, what replaces it, and the shortest word it applies to. */
interface SuffixRule {
  readonly suffix: string;
  readonly replacement: string;
  readonly minLength: number;
}

/** Plural endings, most specific first; `ss` keeps words such as `access` whole. */
const SUFFIX_RULES: readonly SuffixRule[] = [
  { suffix: "ies", replacement: "y", minLength: 5 },
  { suffix: "sses", replacement: "ss", minLength: 5 },
  { suffix: "xes", replacement: "x", minLength: 4 },
  { suffix: "ches", replacement: "ch", minLength: 5 },
  { suffix: "shes", replacement: "sh", minLength: 5 },
  { suffix: "ss", replacement: "ss", minLength: 2 },
  { suffix: "s", replacement: "", minLength: 4 },
];

/** Verb and noun endings folded after the plural: `scheduled`, `running`, `readiness`. */
const ENDING_RULES: readonly SuffixRule[] = [
  { suffix: "ness", replacement: "", minLength: 7 },
  { suffix: "ing", replacement: "", minLength: 6 },
  { suffix: "ed", replacement: "", minLength: 5 },
];

/** Doubled final consonants that an ending leaves behind (`runn`), but not `ll`, `ss` or `zz`. */
const DOUBLED_CONSONANT = /([b-df-hj-kmnp-rtv-y])\1$/;
/** The shortest stem whose final `e` is dropped and whose final `y` becomes `i`. */
const MIN_FOLDED_LENGTH = 4;

/** Removes the first matching suffix rule's suffix, or returns the word unchanged. */
function applyFirstRule(word: string, rules: readonly SuffixRule[]): string {
  const rule = rules.find(
    (candidate) => word.length >= candidate.minLength && word.endsWith(candidate.suffix),
  );
  return rule ? word.slice(0, word.length - rule.suffix.length) + rule.replacement : word;
}

/** Folds the spelling changes endings cause: `runn` → `run`, `schedule` → `schedul`, `ready` → `readi`. */
function foldStem(stem: string): string {
  const undoubled = stem.replace(DOUBLED_CONSONANT, "$1");
  if (undoubled.length < MIN_FOLDED_LENGTH) {
    return undoubled;
  }
  return undoubled.replace(/e$/, "").replace(/y$/, "i");
}

/**
 * Folds a word to a stem, so the forms of one word meet: plurals, `-ed`, `-ing` and `-ness`.
 *
 * @param word - A lower-case word.
 * @returns Its stem, which need not be a word.
 * @example
 * stemWord("worktrees"); // "worktre"
 * stemWord("scheduled"); // "schedul", as is stemWord("schedule")
 * stemWord("access"); // "access"
 */
export function stemWord(word: string): string {
  return foldStem(applyFirstRule(applyFirstRule(word, SUFFIX_RULES), ENDING_RULES));
}

/**
 * The search terms of a text, in order, repeats kept.
 *
 * @param text - Any text.
 * @returns Its terms.
 * @example
 * toSearchTerms("Show me my worktrees"); // ["show", "worktre"]
 */
export function toSearchTerms(text: string): string[] {
  const words = text.toLowerCase().match(WORD) ?? [];
  return words.filter((word) => !STOP_WORDS.has(word)).map(stemWord);
}

/**
 * The search terms of a request: its terms, plus each pair of neighbouring words written as one,
 * so `go to` meets `goto` and `set up` meets `setup`.
 *
 * @param text - What the caller asked for.
 * @returns Its terms, then the joined pairs' terms.
 * @example
 * toQueryTerms("go to a page"); // ["go", "pag", "goto", "toa", "apag"]
 */
export function toQueryTerms(text: string): string[] {
  const words = text.toLowerCase().match(WORD) ?? [];
  const joined = words.slice(1).map((word, index) => `${words[index]}${word}`);
  return [...toSearchTerms(text), ...joined.map(stemWord)];
}
