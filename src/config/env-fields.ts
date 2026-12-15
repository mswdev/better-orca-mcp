import { isAbsolute } from "node:path";
import { z } from "zod";

/*
 * Every message a field reports is a clause that follows the setting's name ("must be true or
 * false"), never a value after a colon: `loadEnv` writes each problem as `<NAME> <message>`, and
 * the strict redactor, which the fatal line goes through, removes whatever follows
 * `<credential-named setting>:`. No message repeats the value it refuses.
 */

/** Accepted spellings of a boolean environment variable. Anything else is rejected. */
const BOOLEAN_VALUES = ["true", "false"] as const;

/** Why a value that is not a whole number is refused. */
const WHOLE_NUMBER_MESSAGE = "must be a whole number";

/** Bounds and default for a whole-number environment variable. */
export interface IntegerFieldSpec {
  /** Smallest accepted value (inclusive). */
  min: number;
  /** Largest accepted value (inclusive). */
  max: number;
  /** Value used when the variable is unset. */
  defaultValue: number;
}

/**
 * Splits a comma-separated list into trimmed, non-empty entries.
 *
 * @param value - Raw variable value, or `undefined` when unset.
 * @returns The entries, or `undefined` when the variable is unset or holds only separators.
 */
export function parseCommaList(value: string | undefined): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  return entries.length > 0 ? entries : undefined;
}

/**
 * A `true`/`false` variable parsed to a boolean.
 *
 * @param defaultValue - Value used when the variable is unset.
 * @returns A zod schema producing a boolean.
 */
export function booleanField(defaultValue: boolean) {
  return z
    .enum(BOOLEAN_VALUES, { error: "must be true or false" })
    .default(defaultValue ? "true" : "false")
    .transform((value) => value === "true");
}

/**
 * A bounded whole number, parsed from its decimal string.
 *
 * @param spec - Inclusive bounds and the default.
 * @returns A zod schema producing a number.
 */
export function integerField(spec: IntegerFieldSpec) {
  return z.coerce
    .number({ error: WHOLE_NUMBER_MESSAGE })
    .int({ error: WHOLE_NUMBER_MESSAGE })
    .min(spec.min, { error: `must be at least ${spec.min}` })
    .max(spec.max, { error: `must be at most ${spec.max}` })
    .default(spec.defaultValue);
}

/**
 * One of a fixed list of words.
 *
 * @param values - The accepted words, in the order the message lists them.
 * @returns A zod schema producing the word; any other value is refused with the list.
 */
export function oneOfField<const Values extends readonly [string, ...string[]]>(values: Values) {
  return z.enum(values, { error: `must be one of ${values.join(", ")}` });
}

/** Why a list setting that is set but names nothing is refused. */
export const NO_ENTRIES_MESSAGE = "holds no entries: set it or remove the line";

/**
 * An optional comma-separated list that, when set, must name at least one entry. For a list whose
 * absence means "no limit" (every target, no deny pattern), `NAME=,` must not mean the same.
 *
 * @returns A zod schema producing trimmed entries, or `undefined` when unset; a value with only
 *   separators or spaces is refused with {@link NO_ENTRIES_MESSAGE}.
 */
export function listWithEntriesField() {
  return z
    .string()
    .optional()
    .transform((value, context) => {
      const entries = parseCommaList(value);
      if (value !== undefined && entries === undefined) {
        context.addIssue({ code: "custom", message: NO_ENTRIES_MESSAGE });
      }
      return entries;
    });
}

/**
 * An optional absolute filesystem path.
 *
 * @returns A zod schema producing the path, or `undefined` when unset.
 */
export function absolutePathField() {
  return z
    .string()
    .min(1)
    .refine((value) => isAbsolute(value), { message: "must be an absolute path" })
    .optional();
}

/**
 * An optional http(s) URL.
 *
 * @returns A zod schema producing the URL string, or `undefined` when unset.
 */
export function httpUrlField() {
  return z.url({ protocol: /^https?$/, error: "must be an http or https URL" }).optional();
}
