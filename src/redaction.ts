/**
 * The one redactor for invariant 4: no pairing code or token in any output or log. Every layer
 * that emits text (CLI output, audit records, logs, errors) passes it through here.
 *
 * Orca reference (pinned commit): pairing links come from `encodePairingOffer`
 * (`orca://pair?code=<base64url JSON>`, also read as `orca://pair#<code>` or a bare code) in
 * `src/shared/remote-runtime/pairing/pairing.ts`; the web client link carries the pairing link
 * percent-encoded in `#pairing=` (`createWebClientUrl` in
 * `src/main/runtime/rpc/server/runtime-rpc-pairing-types.ts`); other `orca://` links carry
 * single-use tokens in `?t=` (`src/shared/bot-deep-link.ts`). Credential field names come from
 * the pairing offer and saved environment schemas and Orca's own `SECRET_KEYS`.
 *
 * Every pattern is linear-time. Two regular-expression traps are avoided on purpose: a key or
 * token pattern may start only where a run of its characters begins (the `(?<!…)` lookbehinds),
 * because retrying `[\w-]*` from every position inside a long run is quadratic; and minimum
 * lengths are written as an exact count followed by `*`, because V8 overflows its stack on an
 * open-ended counted quantifier (`{16,}`) over a run of several megabytes.
 */

/** Replaces every redacted value. No pattern below matches it, so redaction is idempotent. */
export const REDACTED = "[redacted]";

/**
 * Every `orca://` link, whatever its host: pairing links carry the pairing code, and other links
 * (bot access requests, connector returns) carry single-use tokens. The scheme is matched in any
 * case, as Orca's own parser does. The link ends at whitespace, a quote, `<`, `>` or a backslash
 * (the start of a JSON escape).
 */
const ORCA_LINK_PATTERN = /orca:\/\/[^\s"'<>`\\]*/gi;

/** An `orca://` link percent-encoded inside another URL, as in the web client's `#pairing=`. */
const ENCODED_ORCA_LINK_PATTERN = /orca%3A%2F%2F[\w.~!*'()%-]*/gi;

/**
 * Query and fragment parameters that carry a credential in URLs Orca or OAuth produce:
 * `code` (pairing code, OAuth authorization code), `t` (Orca link tokens), `pairing` (the web
 * client's pairing link). Credential-named parameters such as `token=` are caught by
 * {@link KEY_VALUE_PATTERN}.
 */
const URL_PARAMETER_PATTERN = /([?&#;](?:code|t|pairing)=)([^\s&#"'<>[\]]+)/gi;

/**
 * Command-line flags whose value is a credential, spaced or with `=`: `--pairing-code <code>`,
 * `--token <token>`. Child process errors carry the full argument list.
 */
const SECRET_FLAG_PATTERN =
  /((?<![\w-])--[\w-]*(?:pairing-code|token|secret|password)(?:=|[ \t]+))([^\s"'[\]]+)/gi;

/**
 * HTTP credential headers, whose whole value is secret whatever its scheme
 * (`Authorization: token …`, `Cookie: theme=dark; session=…`): the value runs to the end of the
 * line or a quote. It must start with a character other than a space, so an already-redacted
 * header cannot match again by giving up its leading space.
 */
const CREDENTIAL_HEADER_PATTERN =
  /((?<![\w-])(?:proxy-)?(?:authorization|set-cookie|cookie)[ \t]*:[ \t]*)(?!\[redacted\])[^\s"'][^\r\n"']*/gi;

/**
 * Key-value pairs whose key ends in a credential word: JSON members (`"deviceToken": "…"`),
 * assignments (`ORCA_PAIRING_CODE=…`) and headers (`Authorization: Bearer …`). An unquoted value
 * may start with an HTTP authorization scheme, which is taken together with its credential.
 */
const KEY_VALUE_PATTERN =
  /((?<![\w-])["']?[\w-]*(?:token|secret|password|passwd|passphrase|api[_-]?key|private[_-]?key|authorization|cookie|credential|pairing|pairing[_-]?code|pairing[_-]?url|pairing[_-]?link)["']?[ \t]*[:=][ \t]*)("[^"\n]*"|'[^'\n]*'|(?:(?:Bearer|Basic|Digest)[ \t]+)?[^\s,;&}"'[\]]+)/gi;

/** A bearer credential on its own, as in a header passed on a command line. */
const BEARER_PATTERN = /(?<![\w-])(Bearer[ \t]+)[\w.~+/-]{8}[\w.~+/-]*=*/g;

/**
 * Base64 or base64url text of a JSON object (it starts `eyJ`, the encoding of `{"`): a bare
 * Orca pairing code, or a JWT with its dot-separated segments. It may follow any character but a
 * letter or digit, so a code straight after `=`, `/` or `-` is caught. That stays linear: a
 * match can fail only within its first 19 characters, and a successful match consumes its run.
 */
const ENCODED_JSON_PATTERN = /(?<![A-Za-z0-9])eyJ[\w+/-]{16}[\w+/-]*=*(?:\.[\w+/=-]+)*/g;

/**
 * Object keys whose string value is a credential, compared after lowercasing and dropping
 * everything but letters and digits. A key matches when it contains one of these words.
 */
const CREDENTIAL_KEY_WORDS = [
  "token",
  "secret",
  "password",
  "passwd",
  "passphrase",
  "apikey",
  "privatekey",
  "authorization",
  "cookie",
  "credential",
  "pairingcode",
  "pairingurl",
  "pairinglink",
];

/**
 * Exact keys, compared the same way, that carry a credential without saying so: the pairing
 * offer's `publicKeyB64` and QR text, the web client link, a saved pairing, and the fields in
 * Orca's own `SECRET_KEYS` (orchestration compatibility evidence).
 */
const CREDENTIAL_KEYS: ReadonlySet<string> = new Set([
  "qr",
  "pairing",
  "publickeyb64",
  "webclienturl",
  "orcaremotepairing",
  "attachmentid",
  "connectionincarnation",
  "compatibilityevidence",
  "orchestrationcompatibilityevidence",
  "orcaorchestrationcompatibilityattachment",
  "orcaorchestrationcompatibilityhostincarnation",
]);

/** Registered literal secrets, longest first so a secret that contains another goes whole. */
let registeredSecrets: readonly string[] = [];

/**
 * Registers literal secret values (bearer token, operator password) to be removed from all
 * output. Registration is additive: each caller adds its own values and none drops another's.
 *
 * @param values - Secret values; empty and undefined entries are ignored.
 */
export function registerSecretValues(values: readonly (string | undefined)[]): void {
  const added = values.filter((value): value is string => Boolean(value));
  const unique = new Set([...registeredSecrets, ...added]);
  registeredSecrets = [...unique].sort((first, second) => second.length - first.length);
}

/** Forgets every registered secret. For test isolation only. */
export function clearSecretValues(): void {
  registeredSecrets = [];
}

/**
 * Replaces each literal value everywhere in a text, leaving existing {@link REDACTED} markers
 * alone, so a value that is part of the marker cannot make a second pass change the text.
 *
 * @param text - Any text.
 * @param values - Literal values to remove; empty strings are ignored.
 * @returns The text with every value replaced by {@link REDACTED}.
 */
export function redactLiteralValues(text: string, values: readonly string[]): string {
  return values
    .filter((value) => value.length > 0)
    .reduce((current, value) => replaceOutsideMarkers(current, value), text);
}

/** Replaces one value everywhere except inside {@link REDACTED} markers. */
function replaceOutsideMarkers(text: string, value: string): string {
  return text
    .split(REDACTED)
    .map((segment) => segment.split(value).join(REDACTED))
    .join(REDACTED);
}

/** Keeps a redacted value's quotes, so JSON text stays JSON. */
function redactedLike(value: string): string {
  const quote = value[0];
  return quote === '"' || quote === "'" ? `${quote}${REDACTED}${quote}` : REDACTED;
}

/**
 * Removes secrets from text: registered literal values, `orca://` links (raw or percent-encoded),
 * credential URL parameters and command-line flags, credential headers, credential-named
 * key-value pairs, bearer credentials, and base64 JSON (bare pairing codes, JWTs). Idempotent and
 * linear-time. For JSON, parse it and use {@link redactValue} instead: an escaped quote inside a
 * serialized string can end a quoted value early and leave the rest of a secret behind.
 *
 * @param text - Any text that may leave the process.
 * @returns The text with every secret replaced by {@link REDACTED}.
 * @example redactText("pair with orca://pair?code=eyJ2IjoyfQ now") // "pair with [redacted] now"
 */
export function redactText(text: string): string {
  return redactLiteralValues(text, registeredSecrets)
    .replace(ORCA_LINK_PATTERN, REDACTED)
    .replace(ENCODED_ORCA_LINK_PATTERN, REDACTED)
    .replace(URL_PARAMETER_PATTERN, `$1${REDACTED}`)
    .replace(SECRET_FLAG_PATTERN, `$1${REDACTED}`)
    .replace(CREDENTIAL_HEADER_PATTERN, `$1${REDACTED}`)
    .replace(KEY_VALUE_PATTERN, (_match, key: string, value: string) => key + redactedLike(value))
    .replace(BEARER_PATTERN, `$1${REDACTED}`)
    .replace(ENCODED_JSON_PATTERN, REDACTED);
}

/**
 * Whether an object key names a credential, by {@link CREDENTIAL_KEY_WORDS} or
 * {@link CREDENTIAL_KEYS}. Bare `code` is not one: Orca's error envelopes use it for error codes.
 *
 * @param key - An object key.
 * @returns True when the key's string value must be redacted outright.
 */
export function isCredentialKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    CREDENTIAL_KEYS.has(normalized) ||
    CREDENTIAL_KEY_WORDS.some((word) => normalized.includes(word))
  );
}

/** Redacts one string of a JSON-like value. */
type StringRedactor = (text: string) => string;

/** Replaces any string outright: used for everything under a credential-named key. */
const redactWholeString: StringRedactor = () => REDACTED;

/**
 * Removes secrets from a JSON-like value (as `JSON.parse` returns), without changing its shape.
 * Every string anywhere under a credential-named key is replaced outright, whether the key holds
 * a string, an array or an object; every other string, and every key, goes through
 * {@link redactText}. Numbers, booleans and null are kept, so counts such as
 * `inputTokens: 1200` survive. The input is not modified.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @returns A redacted copy.
 */
export function redactValue(value: unknown): unknown {
  return redactValueWith(value, redactText);
}

/** Walks a JSON-like value, redacting each string with the given redactor. */
function redactValueWith(value: unknown, redactString: StringRedactor): unknown {
  if (typeof value === "string") {
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValueWith(item, redactString));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      redactText(key),
      redactValueWith(entry, isCredentialKey(key) ? redactWholeString : redactString),
    ]),
  );
}
