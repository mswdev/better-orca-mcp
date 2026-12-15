/**
 * The forms a registered secret is written in besides its own text. A token or password reaches
 * output escaped as often as plain: inside a JSON string, in a web address or a form body, in a
 * shell command between single quotes, or base64-encoded whole. Each form is registered beside
 * the value, so the redactor removes it the same way.
 *
 * Not covered, and not claimed: halves of a value, hex, a change of case, HTML escapes, escaping
 * applied twice, and base64 of a value inside longer text (such as `Basic <user:password>`), whose
 * characters differ from base64 of the value alone.
 */

/**
 * A UTF-16 surrogate with no partner. With the `u` flag a pattern reads a pair as one code point,
 * so this matches only a lone one, which `encodeURIComponent` refuses with a `URIError`.
 */
const LONE_SURROGATE = /\p{Cs}/u;

/**
 * The written forms of a secret value. Some may equal the value or each other; the caller keeps
 * one of each. A value with a lone surrogate has no percent-encoded form, so that form is left out
 * and the others are still given: the value stays registered whatever it holds.
 *
 * @param value - The secret.
 * @returns Its JSON-string body, its `encodeURIComponent` form (unless it holds a lone
 *   surrogate) and form encoding, its body between shell single quotes, and its base64 and
 *   unpadded base64url.
 * @example
 * writtenForms('a "b"'); // ['a \\"b\\"', "a%20%22b%22", "a+%22b%22", 'a "b"', "YSAiYiI=", "YSAiYiI"]
 */
export function writtenForms(value: string): string[] {
  const bytes = Buffer.from(value, "utf8");
  return [
    jsonStringBody(value),
    ...(LONE_SURROGATE.test(value) ? [] : [encodeURIComponent(value)]),
    formEncoded(value),
    shellSingleQuotedBody(value),
    bytes.toString("base64"),
    bytes.toString("base64url"),
  ];
}

/** The value as it appears between the quotes of a JSON string. */
function jsonStringBody(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

/** The value as `URLSearchParams` writes it in a form body: a space as `+`. */
function formEncoded(value: string): string {
  return new URLSearchParams([["", value]]).toString().slice(1);
}

/** The value between shell single quotes, where each `'` is written `'\''`. */
function shellSingleQuotedBody(value: string): string {
  return value.replaceAll("'", "'\\''");
}
