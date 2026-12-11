import { z } from "zod";

/**
 * Text a client asks a tool to send, type or start an agent with (a message, a prompt, an answer).
 * It is checked by the tool's input schema, so text that breaks a rule is refused before any
 * call. It always ends up as one `--name=value` argument of the Orca CLI, never as a flag.
 */

/** Line feed and tab: the only control characters a multi-line text may hold. */
const LINE_CONTROL_CHARACTERS = new Set(["\n", "\t"]);

/** Highest C0 control character code. */
const LAST_C0_CONTROL = 0x1f;
/** DEL, the first code of the DEL and C1 control range. */
const FIRST_DEL_OR_C1_CONTROL = 0x7f;
/** Highest C1 control character code. */
const LAST_C1_CONTROL = 0x9f;

/** Whether one character is a C0, DEL or C1 control character. */
function isControlCharacter(character: string): boolean {
  const code = character.charCodeAt(0);
  return code <= LAST_C0_CONTROL || (code >= FIRST_DEL_OR_C1_CONTROL && code <= LAST_C1_CONTROL);
}

/**
 * Whether text holds a control character it may not: any at all for single-line text; any but
 * line feed and tab for multi-line text. Carriage return is always refused: typed into a
 * terminal it presses Enter.
 *
 * @param value - The text.
 * @param allowLineBreaks - Whether line feed and tab are allowed.
 * @returns True when the text holds a refused control character.
 */
export function hasRefusedControlCharacter(value: string, allowLineBreaks: boolean): boolean {
  return Array.from(value).some(
    (character) =>
      isControlCharacter(character) && !(allowLineBreaks && LINE_CONTROL_CHARACTERS.has(character)),
  );
}

/** The rules for one client text. */
export interface ClientTextRules {
  /** The most UTF-8 bytes it may hold. */
  readonly maxBytes: number;
  /** Whether line feed and tab are allowed. */
  readonly allowLineBreaks: boolean;
}

/**
 * The schema of one client text: at least one character that is not white space, at most
 * `maxBytes` UTF-8 bytes, and no refused control character (see
 * {@link hasRefusedControlCharacter}).
 *
 * @param rules - The byte bound and whether line breaks are allowed.
 * @returns The zod schema.
 * @example clientTextSchema({ maxBytes: 16_384, allowLineBreaks: true }).describe("The message.")
 */
export function clientTextSchema(rules: ClientTextRules): z.ZodString {
  const controls = rules.allowLineBreaks
    ? "no control characters but line feed and tab"
    : "no control characters";
  return z
    .string()
    .max(rules.maxBytes)
    .refine((value) => value.trim().length > 0, { message: "must not be empty" })
    .refine((value) => Buffer.byteLength(value, "utf8") <= rules.maxBytes, {
      message: `must be at most ${rules.maxBytes} bytes in UTF-8`,
    })
    .refine((value) => !hasRefusedControlCharacter(value, rules.allowLineBreaks), {
      message: `must hold ${controls}`,
    });
}
