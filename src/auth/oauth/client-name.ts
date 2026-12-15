/**
 * Client names come from the client: a client metadata document or a registration request. They
 * are shown to the operator and carried into the caller's context, so they are cleaned first.
 */

/** The longest client name kept or shown, in characters (code points). Longer names are cut. */
export const MAX_CLIENT_NAME_LENGTH = 100;

/**
 * Control and format characters and the Unicode line and paragraph separators: line breaks,
 * escapes, zero-width characters and bidirectional overrides, which could hide or reorder part of
 * a name or put it on two lines.
 */
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * Cleans an untrusted client name: removes control, format and line-breaking characters, trims it, and cuts it
 * to {@link MAX_CLIENT_NAME_LENGTH} characters without splitting a character.
 *
 * @param name - The name as the client gave it, of any type.
 * @returns The cleaned name, or `undefined` when nothing printable is left or it is not text.
 * @example cleanClientName("Example‮client\n") // "Exampleclient"
 */
export function cleanClientName(name: unknown): string | undefined {
  if (typeof name !== "string") {
    return undefined;
  }
  const visible = name.replace(HIDDEN_CHARACTERS, "").trim();
  const bounded = Array.from(visible).slice(0, MAX_CLIENT_NAME_LENGTH).join("").trimEnd();
  return bounded.length === 0 ? undefined : bounded;
}
