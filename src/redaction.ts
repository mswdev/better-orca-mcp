/**
 * The one redactor for invariant 4: no pairing code or token of this system's own in any output
 * or log. Every layer that emits text passes it through here, at one of two levels:
 *
 * - **Strict** ({@link redactText}, and {@link redactValue} by default): also applies heuristics
 *   (credential-named key-value pairs, credential flags, headers, bearer credentials). For logs,
 *   errors, audit records, process output shown in diagnostics, and anything that is not user
 *   content.
 * - **Content** ({@link redactContentText}, `redactValue(value, "content")`): removes only what can
 *   be recognised with certainty (registered secrets, `orca://` links raw or percent-encoded, the
 *   web client's `pairing=` parameter, the token in a loopback browser debugging address, base64
 *   JSON that holds a credential-named key or a value this level would remove, such as a bare
 *   pairing code, and JWTs). For result payloads that carry observed content (terminal
 *   output, file contents, diffs, session text) and values a client sends back (Orca's base64 JSON
 *   page cursors), which the heuristics would corrupt: `const token = load()` and a cursor must
 *   reach the client unchanged. Observed content can still hold other secrets; this level does
 *   not pretend otherwise.
 *
 * Backends use the content level for result payloads and the strict level for errors; logging
 * and audit use the strict level. At both levels every string under a credential-named key is
 * replaced whole: structured keys are reliable, free text is not.
 *
 * Orca reference (pinned commit): pairing links come from `encodePairingOffer`
 * (`orca://pair?code=<base64url JSON>`, also read as `orca://pair#<code>` or a bare code) in
 * `src/shared/remote-runtime/pairing/pairing.ts`; the web client link carries the pairing link
 * percent-encoded in `#pairing=` (`createWebClientUrl` in
 * `src/main/runtime/rpc/server/runtime-rpc-pairing-types.ts`); other `orca://` links carry
 * single-use tokens in `?t=` (`src/shared/bot-deep-link.ts`). Credential field names come from
 * the pairing offer and saved environment schemas and Orca's own `SECRET_KEYS`. Orca's browser
 * debugging proxy listens on `ws://127.0.0.1:<port>/<token>`, a 64-character hex token that
 * controls the browser (`CdpWsProxy` in `src/main/browser/cdp/transport/cdp-ws-proxy.ts`).
 *
 * Every pattern is linear-time. Two regular-expression traps are avoided on purpose: a key or
 * token pattern may start only where a run of its characters begins (the `(?<!…)` lookbehinds),
 * because retrying `[\w-]*` from every position inside a long run is quadratic; and minimum
 * lengths are written as an exact count followed by `*`, because V8 overflows its stack on an
 * open-ended counted quantifier (`{16,}`) over a run of several megabytes.
 */

/** Replaces every redacted value. No pattern below matches it, so redaction is idempotent. */
export const REDACTED = "[redacted]";

/** How hard to redact: see the module documentation. */
export type RedactionLevel = "strict" | "content";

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
 * {@link KEY_VALUE_PATTERN}, and at the content level by {@link WEB_ADDRESS_PATTERN}.
 */
const URL_PARAMETER_PATTERN = /([?&#;](?:code|t|pairing)=)([^\s&#"'<>[\]]+)/gi;

/**
 * A web address: `http`, `https`, `ws` or `wss`, up to whitespace, a quote, `<`, `>`, a backtick or
 * a backslash. The content level removes credential values from its query and fragment only (from
 * its first `?` or `#`), so prose, paths and addresses without a query are left alone. Linear-time:
 * each match consumes its run, so no part of the text is scanned twice.
 *
 * It does not catch: a credential in an address without a scheme (`example.com/?token=…`), in a
 * path segment (a webhook's key), or under a name {@link isCredentialKey} does not name (`?sig=…`,
 * `?k=…`, and `?code=` or `?t=`, which observed content such as a diff's sample redirect holds
 * harmlessly and the strict level removes); nor an address that a quote, a line break or a JSON
 * escape cuts in two, nor one percent-encoded inside a value (`?next=https%3A%2F%2F…`).
 */
const WEB_ADDRESS_PATTERN = /\b(?:https?|wss?):\/\/[^\s"'<>`\\]*/gi;

/** Where a web address's query or fragment starts. */
const QUERY_START_PATTERN = /[?#]/;

/**
 * One segment of a query or fragment: its separator (`?`, `&`, `#` or `;`) and everything up to the
 * next `&`, `#` or `;`. A `?` inside a segment starts a nested parameter
 * (`?next=https://x/?token=…`, `?a=b?token=…`), so it splits the segment into pieces instead.
 */
const QUERY_SEGMENT_PATTERN = /[?&#;][^&#;]*/g;

/** The `?` that splits a segment into pieces. */
const NESTED_QUERY_START = "?";

/** The `=` between a parameter's name and its value. */
const NAME_VALUE_SEPARATOR = "=";

/**
 * The web client's `pairing=` URL parameter, which carries a pairing link (`createWebClientUrl`
 * in `src/main/runtime/rpc/server/runtime-rpc-pairing-types.ts`). The pairing code flag and
 * variables (`--pairing-code`, `ORCA_PAIRING_CODE`, `ORCA_REMOTE_PAIRING`) need no rule of their
 * own: Orca accepts only an `orca://pair` link or base64 JSON as a pairing code
 * (`parsePairingCode` in `src/shared/remote-runtime/pairing/pairing.ts`), and both are removed
 * wherever they appear. Matching the names instead would rewrite help text and shell code that
 * only mention them. The value cannot start with `[`, so a redacted parameter stays as it is.
 */
const PAIRING_URL_PARAMETER_PATTERN = /([?&#;]pairing=)([^\s&#"'<>[\]]+)/gi;

/**
 * The token in a loopback browser debugging address: any `ws`, `wss`, `http` or `https` address on
 * `127.0.0.1`, `localhost` or `[::1]` whose first, second or third path segment is 32 or more hex
 * characters.
 * Orca's debugging proxy answers on `ws://127.0.0.1:<port>/<64 hex characters>`, and whoever holds
 * the address controls the browser (`CdpWsProxy` in
 * `src/main/browser/cdp/transport/cdp-ws-proxy.ts:29,183`; `orca get --what cdp-url` returns it,
 * `src/main/orcad/browser-providers/chromium/external-chromium-page-cdp.ts:44`). Scheme, host,
 * port and the segments before it are kept; the hex segment is replaced. At most two segments of
 * up to 64 characters may come before it, as in `/devtools/browser/<id>`: that bound keeps the
 * match linear-time over text that repeats such addresses, and leaves deeper paths, such as a
 * commit page's `/<org>/<repo>/commit/<sha>`, alone.
 */
const LOOPBACK_DEBUGGING_TOKEN_PATTERN =
  /(\b(?:wss?|https?):\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?\/(?:[^\s/"'<>`\\?#]{0,64}\/){0,2})[0-9a-f]{32}[0-9a-f]*(?![0-9a-z_-])/gi;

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
 * The most characters of one base64 JSON run the content level decodes: Orca's
 * `PAIRING_CODE_MAX_CHARACTERS` (128 KiB, in
 * `src/shared/remote-runtime/pairing/mobile-pairing-protocol-limits.ts`), so a whole pairing
 * code always fits. A longer run is judged by its first this-many characters, as a code cut
 * short is: removed when the decoded prefix shows a credential key name. A multiple of 4, so the
 * prefix decodes whole.
 */
const MAX_DECODED_RUN_LENGTH = 128 * 1024;

/** A JSON object key in decoded text: a quoted name without escapes, then a colon. Linear-time. */
const JSON_KEY_PATTERN = /"([^"\\]+)"[ \t\r\n]*:/g;

/** Characters per base64 group: a run joined to another can start a code at any of these offsets. */
const BASE64_GROUP_LENGTH = 4;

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
 * Exact keys, compared the same way, that carry a credential without saying so: a saved session
 * link and the proxy address, the pairing offer's `publicKeyB64` and QR text, the web client
 * link, a saved pairing, and the fields in
 * Orca's own `SECRET_KEYS` (orchestration compatibility evidence; its `launchToken` is caught by
 * its word). Two of those fields are ordinary ids elsewhere: see {@link EVIDENCE_ONLY_KEYS}.
 */
const CREDENTIAL_KEYS: ReadonlySet<string> = new Set([
  // Orca's saved search session link, `https://<search service>/search?token=<session token>`
  // (`browserKagiSessionLink` in src/shared/orca-profiles/persisted-ui-state-types.ts:270-271,
  // returned by ui.get), and the HTTP proxy address, which may carry a user and password
  // (`httpProxyUrl` in src/shared/settings/global-settings-types.ts:184, returned by settings.get).
  "browserkagisessionlink",
  "httpproxyurl",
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

/**
 * Keys in Orca's `SECRET_KEYS` that are secret only inside orchestration compatibility evidence.
 * Elsewhere `attachmentId` names workspace attachments and chat images, which a client may need
 * to send back, so the content level treats these two as ordinary ids. The evidence containers
 * (`compatibilityEvidence`, `orchestrationCompatibilityEvidence`) stay credential keys at both
 * levels, so the evidence itself is still replaced whole. The strict level keeps all of them.
 *
 * Orca reference (pinned commit): `SECRET_KEYS` in
 * `src/shared/orchestration/orchestration-compatibility-evidence.ts`; attachment ids in
 * `src/shared/workspace-attachments/` and `src/shared/native-chat/attachments/`.
 */
const EVIDENCE_ONLY_KEYS: ReadonlySet<string> = new Set(["attachmentid", "connectionincarnation"]);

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

/**
 * Replaces each literal value in every string and key of a JSON-like value, at any depth. For
 * secrets known only for one call, such as a secret parameter's value, which must not join the
 * registered secrets that every later output is scrubbed of.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @param values - Literal values to remove; empty strings are ignored.
 * @returns A copy with every value replaced by {@link REDACTED}; the input is not modified.
 */
export function redactLiteralValuesIn(value: unknown, values: readonly string[]): unknown {
  if (typeof value === "string") {
    return redactLiteralValues(value, values);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactLiteralValuesIn(item, values));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      redactLiteralValues(key, values),
      redactLiteralValuesIn(entry, values),
    ]),
  );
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
 * The strict level: everything {@link redactContentText} removes, plus heuristics. Removes
 * secrets from text: registered literal values, `orca://` links (raw or percent-encoded), the
 * token in a loopback browser debugging address, credential URL parameters and command-line flags, credential headers, credential-named
 * key-value pairs, bearer credentials, and base64 JSON (bare pairing codes, JWTs). Idempotent and
 * linear-time. For JSON, parse it and use {@link redactValue} instead: an escaped quote inside a
 * serialized string can end a quoted value early and leave the rest of a secret behind.
 *
 * @param text - Any text that may leave the process and is not observed content.
 * @returns The text with every secret replaced by {@link REDACTED}.
 * @example redactText("pair with orca://pair?code=eyJ2IjoyfQ now") // "pair with [redacted] now"
 */
export function redactText(text: string): string {
  return redactLiteralValues(text, registeredSecrets)
    .replace(ORCA_LINK_PATTERN, REDACTED)
    .replace(ENCODED_ORCA_LINK_PATTERN, REDACTED)
    .replace(URL_PARAMETER_PATTERN, `$1${REDACTED}`)
    .replace(LOOPBACK_DEBUGGING_TOKEN_PATTERN, `$1${REDACTED}`)
    .replace(SECRET_FLAG_PATTERN, `$1${REDACTED}`)
    .replace(CREDENTIAL_HEADER_PATTERN, `$1${REDACTED}`)
    .replace(KEY_VALUE_PATTERN, (_match, key: string, value: string) => key + redactedLike(value))
    .replace(BEARER_PATTERN, `$1${REDACTED}`)
    .replace(ENCODED_JSON_PATTERN, REDACTED);
}

/**
 * The content level. Removes only what can be recognised with certainty: registered literal
 * values, `orca://` links (raw or percent-encoded), the web client's `pairing=` parameter, the value
 * of a credential-named parameter in a web address's query or fragment, the
 * token in a loopback browser debugging address, JWTs, and base64 JSON that holds a credential-named key or a value this level would remove (bare
 * pairing codes, whole or cut short, whether after `--pairing-code`, in `ORCA_PAIRING_CODE` or
 * alone). It leaves code, configuration and prose alone, so `token = value`, `password: x` and an
 * `Authorization` header in a code sample pass unchanged, and it keeps Orca's base64 JSON page
 * cursors, so a client can send them back. Idempotent and linear-time.
 *
 * @param text - Observed content: terminal output, file contents, diffs, session text.
 * @returns The text with every recognised secret replaced by {@link REDACTED}.
 * @example redactContentText("const token = load(); // orca://pair?code=eyJ2IjoyfQ") // "const token = load(); // [redacted]"
 */
export function redactContentText(text: string): string {
  return redactLiteralValues(text, registeredSecrets)
    .replace(ORCA_LINK_PATTERN, REDACTED)
    .replace(ENCODED_ORCA_LINK_PATTERN, REDACTED)
    .replace(PAIRING_URL_PARAMETER_PATTERN, `$1${REDACTED}`)
    .replace(WEB_ADDRESS_PATTERN, redactAddressQuery)
    .replace(LOOPBACK_DEBUGGING_TOKEN_PATTERN, `$1${REDACTED}`)
    .replace(ENCODED_JSON_PATTERN, redactEncodedJsonRun);
}

/** One web address with the credential values in its query and fragment replaced. */
function redactAddressQuery(address: string): string {
  const start = address.search(QUERY_START_PATTERN);
  if (start < 0) {
    return address;
  }
  return address.slice(0, start) + redactQueryCredentials(address.slice(start));
}

/**
 * Replaces the value of every credential parameter in one query or fragment, keeping its name and
 * every parameter before it. A parameter is a credential when {@link isCredentialKey} names it, the
 * same words that make an object key a credential at both levels: `token`, `access_token`,
 * `client_secret`, `api_key`, and also `pageToken`. Linear-time: each segment is read once.
 */
function redactQueryCredentials(query: string): string {
  return query.replace(QUERY_SEGMENT_PATTERN, redactQuerySegment);
}

/**
 * One segment with everything from its first credential parameter's value to the segment's end
 * replaced, so a value cannot hide part of itself behind a `?` (`?token=abc?def`, `?token=?x`).
 * Parameters before it are kept; an empty value at the segment's end is kept.
 */
function redactQuerySegment(segment: string): string {
  const pieces = segment.slice(1).split(NESTED_QUERY_START);
  const index = pieces.findIndex((piece) => isCredentialKey(nameOfPiece(piece)));
  const credential = pieces[index];
  if (credential === undefined) {
    return segment;
  }
  const name = nameOfPiece(credential);
  const rest = [credential.slice(name.length + 1), ...pieces.slice(index + 1)].join(
    NESTED_QUERY_START,
  );
  if (rest === "") {
    return segment;
  }
  const kept = pieces.slice(0, index).map((piece) => piece + NESTED_QUERY_START);
  return `${segment.charAt(0)}${kept.join("")}${name}${NAME_VALUE_SEPARATOR}${REDACTED}`;
}

/** The name of one `name=value` piece, or an empty string for a piece with no `=`. */
function nameOfPiece(piece: string): string {
  const end = piece.indexOf(NAME_VALUE_SEPARATOR);
  return end < 0 ? "" : piece.slice(0, end);
}

/**
 * Decides one base64 JSON run at the content level. A JWT (dot-separated segments) is removed.
 * Any other run is decoded and removed only when it holds a credential: in parsed JSON, a
 * credential-named key at any depth or a string the content level would change (a pairing link,
 * a nested pairing code, a registered secret); in decoded text that does not parse (a code cut
 * short, a run longer than {@link MAX_DECODED_RUN_LENGTH}, or runs joined together), a credential
 * key name at any base64 alignment, or text the content level would change. Orca's page cursors
 * (base64url JSON of ids, offsets, hashes and search hits, as `encodeSessionSearchCursor`,
 * `encodeRunListCursor` and `encodeWorkerOutputCursor` build them) hold none, so they pass.
 */
function redactEncodedJsonRun(run: string): string {
  if (run.includes(".")) {
    return REDACTED;
  }
  return holdsCredential(run) ? REDACTED : run;
}

/** Decodes the first {@link MAX_DECODED_RUN_LENGTH} characters of base64 or base64url text. */
function decodeBase64Prefix(run: string): string {
  // Node's base64 decoder reads both alphabets and needs no padding.
  return Buffer.from(run.slice(0, MAX_DECODED_RUN_LENGTH), "base64").toString("utf8");
}

/** Whether a base64 JSON run holds a credential, judged on its parsed JSON when it parses. */
function holdsCredential(run: string): boolean {
  const text = decodeBase64Prefix(run);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return showsCredential(run, text);
  }
  return hasCredentialAtAnyDepth(parsed);
}

/**
 * Whether a run whose decoded text is not whole JSON shows a credential. A pairing code joined
 * to another run decodes as noise from the run's start, so key names are looked for at every
 * base64 alignment. Each nested decode is shorter than its run, so the work stays linear.
 */
function showsCredential(run: string, text: string): boolean {
  for (let offset = 0; offset < BASE64_GROUP_LENGTH; offset += 1) {
    if (showsCredentialKeyName(decodeBase64Prefix(run.slice(offset)))) {
      return true;
    }
  }
  return redactContentText(text) !== text;
}

/** Whether text that is not whole JSON shows a key, `"name":`, that is a credential key. */
function showsCredentialKeyName(text: string): boolean {
  for (const match of text.matchAll(JSON_KEY_PATTERN)) {
    if (isCredentialKey(match[1], "content")) {
      return true;
    }
  }
  return false;
}

/** Whether parsed JSON holds a credential anywhere: see {@link isCredentialNode}. */
function hasCredentialAtAnyDepth(root: unknown): boolean {
  // A loop, not recursion: decoded text can nest thousands of levels deep.
  const pending: unknown[] = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (isCredentialNode(value)) {
      return true;
    }
    for (const child of childrenOf(value)) {
      pending.push(child);
    }
  }
  return false;
}

/**
 * Whether one node of parsed JSON is a credential itself: an object with a content-level
 * credential key, or a string the content level would change.
 */
function isCredentialNode(value: unknown): boolean {
  if (typeof value === "string") {
    return redactContentText(value) !== value;
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  return Object.keys(value).some((key) => isCredentialKey(key, "content"));
}

/** The direct children of a parsed JSON value: array items or object values. */
function childrenOf(value: unknown): unknown[] {
  return value !== null && typeof value === "object" ? Object.values(value) : [];
}

/**
 * Whether an object key names a credential, by {@link CREDENTIAL_KEY_WORDS} or
 * {@link CREDENTIAL_KEYS}. Bare `code` is not one: Orca's error envelopes use it for error codes.
 * At the content level the {@link EVIDENCE_ONLY_KEYS} (`attachmentId`, `connectionIncarnation`)
 * are ordinary ids.
 *
 * @param key - An object key.
 * @param level - The redaction level; `strict` by default.
 * @returns True when every string under the key must be redacted outright.
 */
export function isCredentialKey(key: string, level: RedactionLevel = "strict"): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (level === "content" && EVIDENCE_ONLY_KEYS.has(normalized)) {
    return false;
  }
  return (
    CREDENTIAL_KEYS.has(normalized) ||
    CREDENTIAL_KEY_WORDS.some((word) => normalized.includes(word))
  );
}

/** Redacts one string of a JSON-like value. */
type StringRedactor = (text: string) => string;

/** What one level does to a JSON-like value. */
interface LevelRules {
  /** Redacts every free string and every key. */
  readonly redactText: StringRedactor;
  /** Whether every string under a key is replaced whole. */
  readonly isCredentialKey: (key: string) => boolean;
}

/** The rules of each level. */
const LEVEL_RULES: Readonly<Record<RedactionLevel, LevelRules>> = {
  strict: { redactText, isCredentialKey: (key) => isCredentialKey(key, "strict") },
  content: {
    redactText: redactContentText,
    isCredentialKey: (key) => isCredentialKey(key, "content"),
  },
};

/** Replaces any string outright: used for everything under a credential-named key. */
const redactWholeString: StringRedactor = () => REDACTED;

/**
 * Removes secrets from a JSON-like value (as `JSON.parse` returns), without changing its shape.
 * At both levels every string anywhere under a credential-named key ({@link isCredentialKey} at
 * that level) is replaced outright, whether the key holds a string, an array or an object; every
 * other string, and every key, goes through the level's text redactor. Numbers, booleans and null are kept, so counts such as
 * `inputTokens: 1200` survive. The input is not modified.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @param level - `strict` (the default) for logs, errors and audit records; `content` for result
 *   payloads that carry observed content.
 * @returns A redacted copy.
 * @example redactValue({ stdout: "token = x", deviceToken: "y" }, "content") // { stdout: "token = x", deviceToken: "[redacted]" }
 */
export function redactValue(value: unknown, level: RedactionLevel = "strict"): unknown {
  const rules = LEVEL_RULES[level];
  return redactValueWith(value, rules.redactText, rules);
}

/**
 * Walks a JSON-like value, redacting each string with `redactString` and each key with the
 * level's text redactor; below a credential-named key every string is replaced whole.
 */
function redactValueWith(value: unknown, redactString: StringRedactor, rules: LevelRules): unknown {
  if (typeof value === "string") {
    return redactString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValueWith(item, redactString, rules));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      rules.redactText(key),
      redactValueWith(entry, rules.isCredentialKey(key) ? redactWholeString : redactString, rules),
    ]),
  );
}
