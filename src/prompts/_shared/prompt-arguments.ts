import { z } from "zod";
import { isValidTargetName, MAX_TARGET_NAME_LENGTH } from "../../fleet/target.js";
import { isControlOrSeparatorCharacter } from "../../policy/access/untrusted-text.js";

/**
 * The schemas of prompt arguments. MCP prompt arguments are always strings, typed by a person in
 * the client, and a client may send an empty string for an optional argument left blank: so a
 * blank optional argument counts as not given. Refusal messages state the rule, never the value.
 */

/** Line feed and tab: the only control characters a multi-line argument may hold. */
const LINE_CONTROL_CHARACTERS = new Set(["\n", "\t"]);

/** The rule a target name follows, as a refusal message. */
const TARGET_NAME_RULE =
  "A target name is lowercase letters, digits, `.`, `_` and `-`, starting with a letter or digit.";

/** The rules for one argument of the user's own words. */
export interface WordsRules {
  /** The most UTF-8 bytes it may hold. */
  readonly maxBytes: number;
  /** Whether line feed and tab are allowed. Carriage return never is. */
  readonly allowLineBreaks: boolean;
}

/**
 * Whether text holds a control character or a Unicode line or paragraph separator (U+2028,
 * U+2029) it may not: any for one-line text; any but line feed and tab for multi-line text.
 *
 * @param value - The text.
 * @param allowLineBreaks - Whether line feed and tab are allowed.
 * @returns True when the text holds a refused character.
 */
export function hasRefusedControlCharacter(value: string, allowLineBreaks: boolean): boolean {
  return Array.from(value).some(
    (character) =>
      isControlOrSeparatorCharacter(character) &&
      !(allowLineBreaks && LINE_CONTROL_CHARACTERS.has(character)),
  );
}

/**
 * Whether an argument was given: present and not blank.
 *
 * @param value - The argument as the schema returned it.
 * @returns True when it holds something other than white space.
 */
export function isGiven(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

/**
 * An optional target name: blank, or a valid target name.
 *
 * @param description - What the argument is for, shown by the client.
 * @returns The zod schema.
 */
export function optionalTargetArgument(description: string): z.ZodOptional<z.ZodString> {
  return z
    .string()
    .max(MAX_TARGET_NAME_LENGTH)
    .refine((value) => value === "" || isValidTargetName(value), TARGET_NAME_RULE)
    .optional()
    .describe(description);
}

/** The bounded text every words argument is: a byte bound and no refused control character. */
function wordsText(rules: WordsRules): z.ZodString {
  const controls = rules.allowLineBreaks
    ? "No control characters but line feed and tab, and no Unicode line or paragraph separators."
    : "One line, with no control characters or Unicode line or paragraph separators.";
  return z
    .string()
    .refine((value) => Buffer.byteLength(value, "utf8") <= rules.maxBytes, {
      message: `At most ${rules.maxBytes} bytes.`,
    })
    .refine((value) => !hasRefusedControlCharacter(value, rules.allowLineBreaks), controls);
}

/**
 * A required argument of the user's own words: not blank, within the rules.
 *
 * @param rules - The byte bound and whether line breaks are allowed.
 * @param description - What the argument is for, shown by the client.
 * @returns The zod schema.
 */
export function requiredWordsArgument(rules: WordsRules, description: string): z.ZodString {
  return wordsText(rules).refine(isGiven, "Must not be blank.").describe(description);
}

/**
 * An optional argument of the user's own words: blank, or within the rules.
 *
 * @param rules - The byte bound and whether line breaks are allowed.
 * @param description - What the argument is for, shown by the client.
 * @returns The zod schema.
 */
export function optionalWordsArgument(
  rules: WordsRules,
  description: string,
): z.ZodOptional<z.ZodString> {
  return wordsText(rules).optional().describe(description);
}
