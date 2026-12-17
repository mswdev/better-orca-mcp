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
 * Text is redacted in rows. A screen read comes back as one string per rendered row, and a long
 * link wraps across several, so a string is split at its line breaks (Unicode's mandatory ones:
 * `\n`, `\r\n`, a lone `\r`, vertical tab, form feed, U+0085, U+2028 and U+2029, listed once in
 * `redaction/row-breaks.ts`) and a list of strings is read as consecutive rows ({@link redactLines},
 * and every array in {@link redactValue}). Registered secrets go first: whole, in each written
 * form, and cut by row breaks, before any other rule reads the text, so no rule can take part of
 * one and leave the rest unrecognised. At both levels each row then loses, beyond its patterns:
 * any run of base64 characters that is or holds a piece of a pairing code without its prefix
 * (`redaction/encoded-pieces.ts`), and any row of a QR code drawn in text (`redaction/qr-rows.ts`);
 * and a removal that reaches a row's edge is carried across the row break
 * (`redaction/row-breaks.ts`).
 *
 * Every pattern is linear-time. Two regular-expression traps are avoided on purpose: a key or
 * token pattern may start only where a run of its characters begins (the `(?<!…)` lookbehinds),
 * because retrying `[\w-]*` from every position inside a long run is quadratic; and minimum
 * lengths are written as an exact count followed by `*`, because V8 overflows its stack on an
 * open-ended counted quantifier (`{16,}`) over a run of several megabytes.
 *
 * One call redacts at most {@link ROW_BUDGET} rows, and at the strict level at most
 * {@link STRICT_CHARACTER_BUDGET} characters (`redaction/call-budget.ts`): the row model keeps a
 * few values per row, so a text dense in row breaks would otherwise cost memory and time out of
 * proportion to its size, and the strict level's key-value rules cost heap per removal. A call over
 * a budget is withheld whole, before any per-row work: a text becomes {@link WITHHELD} (too many
 * rows) or {@link WITHHELD_TOO_LONG}, as does the first of a list of lines (the rest become
 * empty), and a value becomes that marker, `[marker]` or `{ withheld: marker }`, after its kind.
 *
 * Base64 runs are found by reading character codes (`redaction/base64-runs.ts`), not by one
 * pattern with a callback: a pattern that matched every word cost a match and a callback per
 * word, 50 to 90 bytes of heap per character of prose, and its repeated group overflowed the stack
 * on a run of 8 Mi characters. Now a row with no run of 12 characters costs one sparse read of its
 * characters, and no call or string.
 */

import { ENCODED_JSON_START, type RunJudge, replaceBase64Runs } from "./redaction/base64-runs.js";
import {
  type CallBudget,
  linesOverBudget,
  REDACTION_BUDGET,
  type RedactionBudget,
  ROW_BUDGET,
  STRICT_CHARACTER_BUDGET,
  valueOverBudget,
  WITHHELD,
  WITHHELD_TOO_LONG,
} from "./redaction/call-budget.js";
import { holdsEncodedOfferPiece, isEncodedOfferPiece } from "./redaction/encoded-pieces.js";
import { REDACTED } from "./redaction/marker.js";
import { removePiecesAcrossNarrowRows } from "./redaction/narrow-rows.js";
import { findQrRows } from "./redaction/qr-rows.js";
import {
  BREAKS_BESIDE_LINE_FEED,
  extendRemovalsAcrossRowBreaks,
  LINE_FEED,
  type RowsOfText,
  rejoinRows,
  removeSecretsFromRows,
  splitRows,
} from "./redaction/row-breaks.js";
import { writtenForms } from "./redaction/secret-forms.js";

export {
  REDACTED,
  REDACTION_BUDGET,
  type RedactionBudget,
  ROW_BUDGET,
  STRICT_CHARACTER_BUDGET,
  WITHHELD,
  WITHHELD_TOO_LONG,
};

/**
 * Tells whether a base64 run is to be removed as a piece of a pairing code: everywhere
 * {@link holdsEncodedOfferPiece}, which also finds a piece inside a longer run; under a page cursor
 * key {@link isEncodedOfferPiece}, which judges the run whole. Google's page tokens, which Orca
 * passes on, are base64 of binary that can hold an id of 24 or more plain characters, and a client
 * must send them back unchanged.
 */
type PieceTest = (run: string) => boolean;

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

/** A key that ends in a credential word, with its `:` or `=`, as a pattern's source. */
const CREDENTIAL_KEY_SOURCE = String.raw`(?<![\w-])["']?[\w-]*(?:token|secret|password|passwd|passphrase|api[_-]?key|private[_-]?key|authorization|cookie|credential|pairing|pairing[_-]?code|pairing[_-]?url|pairing[_-]?link)["']?[ \t]*[:=][ \t]*`;

/**
 * A quoted value, as a pattern's source: it runs to its closing quote, or to the end of its row
 * when the row holds none. It never holds a row break (`\n` and {@link BREAKS_BESIDE_LINE_FEED}:
 * the redactor's one list), so an open quote never pairs with a quote in another row, where that
 * quote may open or close something of that row's own. What an open value leaves in the rows after
 * it goes in {@link removeOpenValues}.
 */
const QUOTED_VALUE_SOURCE = String.raw`"[^"\n${BREAKS_BESIDE_LINE_FEED}]*(?:"|$)|'[^'\n${BREAKS_BESIDE_LINE_FEED}]*(?:'|$)`;

/**
 * A quote that a credential's key stands right before, as the key-value rule reads one: the key
 * may sit anywhere in the row, also inside what that rule took as an earlier key's value
 * (`password=token="…`). Sticky, so it is tried only at the position it is given; the lookbehind
 * reads back over the key's spaces and word run only, so one try is linear in the row.
 */
const OPENS_CREDENTIAL_VALUE_PATTERN = new RegExp(`(?<=${CREDENTIAL_KEY_SOURCE})["']`, "iy");

/**
 * Key-value pairs whose key ends in a credential word: JSON members (`"deviceToken": "…"`),
 * assignments (`ORCA_PAIRING_CODE=…`) and headers (`Authorization: Bearer …`). An unquoted value
 * may start with an HTTP authorization scheme, which is taken together with its credential.
 */
const KEY_VALUE_PATTERN = new RegExp(
  String.raw`(${CREDENTIAL_KEY_SOURCE})(${QUOTED_VALUE_SOURCE}|(?:(?:Bearer|Basic|Digest)[ \t]+)?[^\s,;&}"'[\]]+)`,
  "gi",
);

/** A bearer credential on its own, as in a header passed on a command line. */
const BEARER_PATTERN = /(?<![\w-])(Bearer[ \t]+)[\w.~+/-]{8}[\w.~+/-]*=*/g;

/**
 * One rule of a row at the strict level: its pattern, and the stretch of each match that it
 * replaces with the marker. What a match holds around that stretch (a key, a flag, a header's
 * name, a value's quotes) stays. No pattern matches empty text.
 */
interface StrictRowRule {
  readonly pattern: RegExp;
  readonly removes: (match: RegExpExecArray) => Stretch;
}

/** The strict level's rules for one row, in the order they run; base64 runs are judged after. */
const STRICT_ROW_RULES: readonly StrictRowRule[] = [
  { pattern: ORCA_LINK_PATTERN, removes: wholeMatch },
  { pattern: ENCODED_ORCA_LINK_PATTERN, removes: wholeMatch },
  { pattern: URL_PARAMETER_PATTERN, removes: afterFirstGroup },
  { pattern: LOOPBACK_DEBUGGING_TOKEN_PATTERN, removes: afterFirstGroup },
  { pattern: SECRET_FLAG_PATTERN, removes: afterFirstGroup },
  { pattern: CREDENTIAL_HEADER_PATTERN, removes: afterFirstGroup },
  { pattern: KEY_VALUE_PATTERN, removes: credentialValue },
  { pattern: BEARER_PATTERN, removes: afterFirstGroup },
];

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

/**
 * Keys that hold the word `token` but name a page cursor, which a client must send back to read
 * the next page: they are no credential at either level. A value under them that a pattern
 * recognises as a secret is still removed.
 *
 * Orca reference (pinned commit): `pageToken` and `nextPageToken` are Google's own page tokens,
 * passed through (`PageToken` in `src/shared/rpc-contract/google-read-params.ts`,
 * `src/main/google/google-drive.ts`, `google-calendar-read.ts`), and the sidebar feed's page
 * (`src/shared/sidebar-list/feed/sidebar-inputs-feed-contract.ts`); `historyToken` is a random UUID
 * naming a pinned git history query (`GitHistoryTokenStore.put` in
 * `src/shared/git/history/git-history-token-store.ts`).
 */
const CURSOR_KEYS: ReadonlySet<string> = new Set(["pagetoken", "nextpagetoken", "historytoken"]);

/**
 * Keys that appear only inside a pairing offer, compared the same way: the host descriptor's
 * (`RuntimeHostDescriptorSchema` in `src/shared/remote-runtime/host-status/runtime-host-descriptor.ts`).
 * A pairing code cut exactly around that nested object decodes to whole JSON with no credential
 * key, so base64 JSON that holds one of these is removed as part of a code. They are not
 * credentials elsewhere.
 */
const PAIRING_OFFER_KEYS: ReadonlySet<string> = new Set(["installationid", "machinebinding"]);

/**
 * The shortest value {@link registerSecretValues} registers. A shorter value would be removed
 * wherever those characters happen to occur, corrupting ordinary output, and a destructive call
 * whose argument held them could never be shown whole for confirmation. Equal to the operator
 * password's minimum at start-up (`MIN_OPERATOR_PASSWORD_LENGTH`), which a test keeps true.
 */
export const MIN_REGISTERED_SECRET_LENGTH = 12;

/** Registered literal secrets, longest first so a secret that contains another goes whole. */
let registeredSecrets: readonly string[] = [];

/**
 * Registers literal secret values (bearer token, operator password) to be removed from all
 * output. Registration is additive: each caller adds its own values and none drops another's.
 * A value shorter than {@link MIN_REGISTERED_SECRET_LENGTH} is not registered, so it is not
 * removed from output; the count tells the caller to say so. Each value's written forms are
 * registered beside it: JSON-escaped, percent- and form-encoded, shell single-quoted, and base64
 * and base64url of the whole value (`redaction/secret-forms.ts`, which names what is not covered).
 * Secrets are found in the rows joined without their breaks, so a value or form with line breaks
 * in it is found by its lines: each line that is long enough is registered too, and a shorter line
 * of it is not removed on its own.
 *
 * @param values - Secret values; empty and undefined entries are ignored.
 * @returns How many non-empty values were too short to register.
 */
export function registerSecretValues(values: readonly (string | undefined)[]): number {
  const present = values.filter((value): value is string => Boolean(value));
  const added = present.filter((value) => value.length >= MIN_REGISTERED_SECRET_LENGTH);
  const forms = added
    .flatMap((value) => [value, ...writtenForms(value)])
    .flatMap((form) => [form, ...splitRows(form).rows])
    .filter((form) => form.length >= MIN_REGISTERED_SECRET_LENGTH);
  const unique = new Set([...registeredSecrets, ...forms]);
  registeredSecrets = [...unique].sort((first, second) => second.length - first.length);
  return present.length - added.length;
}

/** Forgets every registered secret. For test isolation only. */
export function clearSecretValues(): void {
  registeredSecrets = [];
}

/**
 * A count of the string work of removing literal values: each character read, building the
 * matcher or scanning a text, and each fallback link followed. Tests pass one to bound the work;
 * callers leave it out.
 */
export interface LiteralWork {
  /** The steps taken so far. */
  steps: number;
}

/**
 * Replaces every occurrence of each literal value in a text, leaving existing {@link REDACTED}
 * markers alone, so a value that is part of the marker cannot make a later pass change the text.
 * Occurrences that overlap, of one value or of several, become one marker, so a value holding
 * another, or overlapping it, goes whole; occurrences that only touch keep a marker each.
 *
 * One pass reads the text for all values together (an Aho-Corasick matcher): building the matcher
 * takes at most twice the values' total length in steps, and the pass at most twice the text's
 * length, whatever the number of values.
 *
 * @param text - Any text.
 * @param values - Literal values to remove; empty strings are ignored.
 * @param work - Counts the steps taken, for tests; left out by callers.
 * @returns The text with every value replaced by {@link REDACTED}.
 */
export function redactLiteralValues(
  text: string,
  values: readonly string[],
  work?: LiteralWork,
): string {
  return replaceOutsideMarkers(text, buildLiteralMatcher(values, work));
}

/**
 * Replaces each literal value in every string and key of a JSON-like value, at any depth, as
 * {@link redactLiteralValues} does. For secrets known only for one call, such as a secret
 * parameter's value, which must not join the registered secrets that every later output is
 * scrubbed of. The matcher is built once for the whole value, so the work is at most twice the
 * values' total length plus twice the length of every string and key, however many there are.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @param values - Literal values to remove; empty strings are ignored.
 * @param work - Counts the steps taken, for tests; left out by callers.
 * @returns A copy with every value replaced by {@link REDACTED}; the input is not modified.
 */
export function redactLiteralValuesIn(
  value: unknown,
  values: readonly string[],
  work?: LiteralWork,
): unknown {
  return replaceLiteralsIn(value, buildLiteralMatcher(values, work));
}

/**
 * One node of the matcher: a prefix of some value. Its fallback is the node of its longest proper
 * suffix that is also a prefix (the root has none); `longest` is the length of the longest value
 * that ends at the node, as a suffix of its prefix, 0 for none.
 */
interface MatcherNode {
  readonly children: Map<number, MatcherNode>;
  fallback?: MatcherNode;
  longest: number;
}

/** An Aho-Corasick matcher over literal values, by UTF-16 code unit as `String.split` matches. */
interface LiteralMatcher {
  readonly root: MatcherNode;
  readonly work: LiteralWork;
}

/** A stretch of a text to replace, from `start` up to but not including `end`. */
interface Stretch {
  readonly start: number;
  readonly end: number;
}

/** Builds the matcher for a set of values: a trie of them, then its fallback links. */
function buildLiteralMatcher(
  values: readonly string[],
  work: LiteralWork = { steps: 0 },
): LiteralMatcher {
  const matcher: LiteralMatcher = { root: { children: new Map(), longest: 0 }, work };
  for (const value of values) {
    addValue(matcher, value);
  }
  linkFallbacks(matcher);
  return matcher;
}

/** Adds one value's path to the trie and marks its end; an empty value adds nothing. */
function addValue(matcher: LiteralMatcher, value: string): void {
  let node = matcher.root;
  for (let index = 0; index < value.length; index += 1) {
    node = childOrNew(node, value.charCodeAt(index));
  }
  node.longest = value.length;
  matcher.work.steps += value.length;
}

/** The child of a node for a code unit, made when the trie has none yet. */
function childOrNew(node: MatcherNode, code: number): MatcherNode {
  const existing = node.children.get(code);
  if (existing !== undefined) {
    return existing;
  }
  const created: MatcherNode = { children: new Map(), longest: 0 };
  node.children.set(code, created);
  return created;
}

/**
 * Sets every node's fallback, breadth first from the root, so a node's fallback is set before its
 * children's. The queue grows as it is read, which `for...of` over an array allows.
 */
function linkFallbacks(matcher: LiteralMatcher): void {
  const queue = [matcher.root];
  for (const node of queue) {
    for (const [code, child] of node.children) {
      linkChild(matcher, node, { code, child });
      queue.push(child);
    }
  }
}

/**
 * Sets one node's fallback: the root for a node one character deep, else where its parent's
 * fallback leads on the node's code unit. A node that ends no value takes the longest value its
 * fallback ends, which is a suffix of its own.
 */
function linkChild(
  matcher: LiteralMatcher,
  parent: MatcherNode,
  edge: { readonly code: number; readonly child: MatcherNode },
): void {
  const fallback =
    parent.fallback === undefined ? matcher.root : nextNode(matcher, parent.fallback, edge.code);
  edge.child.fallback = fallback;
  if (edge.child.longest === 0) {
    edge.child.longest = fallback.longest;
  }
}

/**
 * The node after reading one code unit at a node: its child for that unit, else the child of the
 * nearest fallback that has one, else the root. Each fallback followed is a step.
 */
function nextNode(matcher: LiteralMatcher, node: MatcherNode, code: number): MatcherNode {
  let current = node;
  let child = current.children.get(code);
  while (child === undefined && current.fallback !== undefined) {
    current = current.fallback;
    matcher.work.steps += 1;
    child = current.children.get(code);
  }
  return child ?? matcher.root;
}

/** Replaces the values in every string and key of a JSON-like value, with one matcher. */
function replaceLiteralsIn(value: unknown, matcher: LiteralMatcher): unknown {
  if (typeof value === "string") {
    return replaceOutsideMarkers(value, matcher);
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceLiteralsIn(item, matcher));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      replaceOutsideMarkers(key, matcher),
      replaceLiteralsIn(entry, matcher),
    ]),
  );
}

/** Replaces the matcher's values everywhere except inside {@link REDACTED} markers. */
function replaceOutsideMarkers(text: string, matcher: LiteralMatcher): string {
  return text
    .split(REDACTED)
    .map((segment) => replaceStretches(segment, findStretches(segment, matcher)))
    .join(REDACTED);
}

/**
 * The stretches of a text, which holds no marker, that some value covers: at each position the
 * longest value ending there, merged with the stretches it overlaps. The union of these is the
 * union of every occurrence of every value, since a shorter value ending at a position lies inside
 * the longest one ending there.
 */
function findStretches(segment: string, matcher: LiteralMatcher): Stretch[] {
  const stretches: Stretch[] = [];
  let node = matcher.root;
  for (let index = 0; index < segment.length; index += 1) {
    node = nextNode(matcher, node, segment.charCodeAt(index));
    matcher.work.steps += 1;
    if (node.longest > 0) {
      addStretch(stretches, index + 1 - node.longest, index + 1);
    }
  }
  return stretches;
}

/**
 * Adds a stretch that ends at or after every stretch so far, merged with the ones it overlaps.
 * Stretches that only touch stay apart, so each keeps its own marker.
 */
function addStretch(stretches: Stretch[], start: number, end: number): void {
  let merged = start;
  let last = stretches.at(-1);
  while (last !== undefined && last.end > merged) {
    merged = Math.min(merged, last.start);
    stretches.pop();
    last = stretches.at(-1);
  }
  stretches.push({ start: merged, end });
}

/** A text with each stretch, in order and apart, replaced by {@link REDACTED}. */
function replaceStretches(segment: string, stretches: readonly Stretch[]): string {
  if (stretches.length === 0) {
    return segment;
  }
  const pieces: string[] = [];
  let kept = 0;
  for (const stretch of stretches) {
    pieces.push(segment.slice(kept, stretch.start), REDACTED);
    kept = stretch.end;
  }
  pieces.push(segment.slice(kept));
  return pieces.join("");
}

/** A rule's match, replaced whole. */
function wholeMatch(match: RegExpExecArray): Stretch {
  return { start: match.index, end: match.index + match[0].length };
}

/** A rule's match after its first group, which stays: a flag, a header's name, an address. */
function afterFirstGroup(match: RegExpExecArray): Stretch {
  return { start: match.index + match[1].length, end: match.index + match[0].length };
}

/**
 * A credential's value, after its key. A quoted value keeps its quotes, so JSON text stays JSON.
 * A value left open at its row's end keeps only its opening quote, so no quote is added that the
 * text did not have.
 */
function credentialValue(match: RegExpExecArray): Stretch {
  const [whole, key, value] = match;
  const end = match.index + whole.length;
  if (!isQuotedValue(value)) {
    return { start: match.index + key.length, end };
  }
  return { start: match.index + key.length + 1, end: isOpenQuotedValue(value) ? end : end - 1 };
}

/** Whether a credential's value, as {@link KEY_VALUE_PATTERN} takes it, starts with a quote. */
function isQuotedValue(value: string): boolean {
  const quote = value.charAt(0);
  return quote === '"' || quote === "'";
}

/**
 * Whether a quoted value runs to the end of its row with no closing quote. The value holds no
 * other quote of its kind, so one that ends in its quote, past the opening one, is closed.
 */
function isOpenQuotedValue(value: string): boolean {
  return isQuotedValue(value) && (value.length === 1 || !value.endsWith(value.charAt(0)));
}

/**
 * The strict level: everything {@link redactContentText} removes, plus heuristics. Removes
 * secrets from text: registered literal values, `orca://` links (raw or percent-encoded), the
 * token in a loopback browser debugging address, credential URL parameters and command-line
 * flags, credential headers, credential-named key-value pairs, bearer credentials, base64 JSON
 * (bare pairing codes, JWTs, and page cursors too), pieces of a pairing code without their prefix,
 * and QR code rows. The text is read in rows (see the module documentation), so a secret wrapped
 * over several lines goes from each. Idempotent and linear-time. For JSON, parse it and use
 * {@link redactValue} instead: an escaped quote inside a serialized string can end a quoted value
 * early and leave the rest of a secret behind.
 *
 * @param text - Any text that may leave the process and is not observed content.
 * @param budget - The most to redact: {@link REDACTION_BUDGET}, but for tests of the boundary.
 * @returns The text with every secret replaced by {@link REDACTED}; over the budget,
 *   {@link WITHHELD} or {@link WITHHELD_TOO_LONG}.
 * @example redactText("pair with orca://pair?code=eyJ2IjoyfQ now") // "pair with [redacted] now"
 */
export function redactText(text: string, budget = REDACTION_BUDGET): string {
  return redactLines([text], "strict", budget)[0];
}

/**
 * The content level. Removes only what can be recognised with certainty: registered literal
 * values, `orca://` links (raw or percent-encoded), the web client's `pairing=` parameter, the
 * value of a credential-named parameter in a web address's query or fragment, the token in a
 * loopback browser debugging address, JWTs, base64 JSON that holds a credential-named key or a
 * value this level would remove (bare pairing codes, whether after `--pairing-code`, in
 * `ORCA_PAIRING_CODE` or alone), pieces of a pairing code without their prefix (whatever cut them),
 * and QR code rows. It leaves code, configuration and prose alone, so `token = value`,
 * `password: x` and an `Authorization` header in a code sample pass unchanged, and it keeps
 * Orca's base64 JSON page cursors, so a client can send them back. The text is read in rows (see
 * the module documentation). Idempotent and linear-time.
 *
 * @param text - Observed content: terminal output, file contents, diffs, session text.
 * @param budget - The most to redact: {@link REDACTION_BUDGET}, but for tests of the boundary.
 * @returns The text with every recognised secret replaced by {@link REDACTED}, or
 *   {@link WITHHELD} when it has more rows than the budget.
 * @example redactContentText("const token = load(); // orca://pair?code=eyJ2IjoyfQ") // "const token = load(); // [redacted]"
 */
export function redactContentText(text: string, budget = REDACTION_BUDGET): string {
  return redactLines([text], "content", budget)[0];
}

/**
 * Redacts a list of strings that may be consecutive rows of one text, such as the rows of a
 * terminal screen: every line break inside a string and every boundary between two strings is a
 * row break, and a secret wrapped across row breaks is removed from every row it touches (see the
 * module documentation). Use it, not a map over {@link redactText} or {@link redactContentText},
 * for any list of rows. Idempotent and linear in the total size of the lines.
 *
 * @param lines - The strings, in order.
 * @param level - `strict` (the default) or `content`, as for the single-text functions.
 * @param budget - The most to redact: {@link REDACTION_BUDGET}, but for tests of the boundary.
 * @returns One redacted string for each line, in order; over the budget, {@link WITHHELD} or
 *   {@link WITHHELD_TOO_LONG} and then an empty string for each other line.
 * @example redactLines(["orca://pair?code=eyJ2Ijoy", "LCJlbmRwb2ludCI6IndzOi8v"], "content") // ["[redacted]", "[redacted]"]
 */
export function redactLines(
  lines: readonly string[],
  level: RedactionLevel = "strict",
  budget = REDACTION_BUDGET,
): string[] {
  const marker = linesOverBudget(lines, callBudget(budget, level));
  if (marker !== undefined) {
    return withheldLines(lines.length, marker);
  }
  return redactLinesWithinBudget(lines, level);
}

/**
 * The limits of one call at a level: characters count at the strict level, and at the content
 * level only when the budget sets them.
 */
function callBudget(budget: RedactionBudget, level: RedactionLevel): CallBudget {
  const characters =
    level === "strict"
      ? budget.strictCharacters
      : (budget.contentCharacters ?? Number.POSITIVE_INFINITY);
  return { rows: budget.rows, characters };
}

/** As many lines as were given: the marker, then empty strings. */
function withheldLines(count: number, marker: string): string[] {
  const lines = new Array<string>(count).fill("");
  lines[0] = marker;
  return lines;
}

/** {@link redactLines} for lines already known to be within the budget. */
function redactLinesWithinBudget(lines: readonly string[], level: RedactionLevel): string[] {
  return redactLinesWith(lines, level, holdsEncodedOfferPiece);
}

/**
 * {@link redactLinesWithinBudget}, telling pieces of a pairing code with `pieceTest`. The lines are
 * read as consecutive rows. The registered secrets in them go first, whole and cut by row breaks
 * alike; then QR rows, a pairing code wrapped over narrow rows, and each row's own patterns; then,
 * at the strict level, a credential's quoted value left open at a row's end, with what it holds in
 * the rows after it; and last, removals that reach a row's edge are carried across the break.
 */
function redactLinesWith(
  lines: readonly string[],
  level: RedactionLevel,
  pieceTest: PieceTest,
): string[] {
  const splitLines = lines.map(splitRows);
  const rows = splitLines.flatMap((line) => line.rows);
  const isQrRow = findQrRows(rows);
  const read = hideQrRows(removeSecretsFromRows(rows, secretsWithin(rows)), isQrRow);
  const outputs =
    level === "strict"
      ? redactStrictRows(read, valueContinuations(splitLines), pieceTest)
      : redactContentRows(read, pieceTest);
  // Measured against the rows before any rule ran, so a removal at a row's edge by any rule, a
  // registered secret's included, carries across the break.
  return rejoinLines(splitLines, extendRemovalsAcrossRowBreaks(hideQrRows(rows, isQrRow), outputs));
}

/** The rows with each QR row replaced whole by the marker. */
function hideQrRows(rows: readonly string[], isQrRow: readonly boolean[]): string[] {
  return rows.map((row, index) => (isQrRow[index] ? REDACTED : row));
}

/** Joins the redacted rows back into the lines they came from, with each line's own breaks. */
function rejoinLines(splitLines: readonly RowsOfText[], rows: readonly string[]): string[] {
  let next = 0;
  return splitLines.map(({ breaks }) => {
    const own = rows.slice(next, next + breaks.length + 1);
    next += own.length;
    return rejoinRows(own, breaks);
  });
}

/**
 * Redacts consecutive rows that hold no registered secret any more, at the content level: a
 * pairing code wrapped over rows too narrow to judge one at a time goes, then each row goes
 * through the level's patterns.
 */
function redactContentRows(rows: readonly string[], pieceTest: PieceTest): string[] {
  const judge = runJudgeFor("content", pieceTest);
  return removePiecesAcrossNarrowRows(rows).map((row) => redactContentRow(row, judge));
}

/**
 * Redacts consecutive rows that hold no registered secret any more, at the strict level: as
 * {@link redactContentRows}, with the level's patterns, and then each credential's quoted value
 * that a row leaves open at its end goes, with its rest in the rows after it. A row where such a
 * value's rest ends is read in more than one way (see {@link readRowClosingValues}).
 *
 * @param rows - The rows, as each row's own rules read them.
 * @param goesOn - For each row, whether an open value may go on into the next.
 * @param pieceTest - Tells a piece of a pairing code.
 * @returns The rows, redacted one for one.
 */
function redactStrictRows(
  rows: readonly string[],
  goesOn: readonly boolean[],
  pieceTest: PieceTest,
): string[] {
  const judge = runJudgeFor("strict", pieceTest);
  const openValues = findOpenValues(rows, goesOn);
  const closingQuotes = closingQuotesByRow(rows, openValues);
  const outputs = removePiecesAcrossNarrowRows(rows).map((row, index) =>
    readRowClosingValues(row, closingQuotes.get(index), judge),
  );
  return removeOpenValues(openValues, closingQuotes, outputs);
}

/** How one level judges a base64 run, telling pieces of a pairing code with `pieceTest`. */
function runJudgeFor(level: RedactionLevel, pieceTest: PieceTest): RunJudge {
  if (level === "strict") {
    return (run, isEncodedJson) => judgeStrictRun(run, isEncodedJson, pieceTest);
  }
  return (run, isEncodedJson) => judgeContentRun(run, isEncodedJson, pieceTest);
}

/**
 * The registered secrets that occur in the rows, whole or cut by a row break. Searched once in
 * the joined rows, so the rows are then searched only for these, usually none: the work stays
 * linear in the size of the rows however many secrets are registered.
 */
function secretsWithin(rows: readonly string[]): readonly string[] {
  if (registeredSecrets.length === 0) {
    return registeredSecrets;
  }
  const joined = rows.join("");
  return registeredSecrets.filter((secret) => joined.includes(secret));
}

/**
 * For each row, whether a quoted value left open in it may go on into the next row: the next row
 * is in the same string, past a row break other than a line feed. A line feed ends a line
 * everywhere, while the other breaks can sit inside one written line, in a JSON string (U+0085,
 * U+2028, U+2029) or a terminal line a carriage return rewrites; so a value never goes on past a
 * line feed or the end of its string.
 */
function valueContinuations(splitLines: readonly RowsOfText[]): boolean[] {
  return splitLines.flatMap(({ breaks }) => [
    ...breaks.map((rowBreak) => !rowBreak.includes(LINE_FEED)),
    false,
  ]);
}

/**
 * Each credential's quoted value that a row leaves open at its end, in row order, with the row
 * where its rest ends: the first later row that holds its kind of quote, reached before a line
 * feed or the string's end (see {@link valueContinuations}), or -1. Found in the rows as read,
 * before any rule runs. The work stays linear: a scan for a closing quote stops at the first
 * later row that holds that kind of quote, and the next open value of that kind can start no
 * earlier, since its own row holds one, so the scans of one kind never overlap. For the same
 * reason a row ends the rest of at most one value of each kind.
 */
function findOpenValues(rows: readonly string[], goesOn: readonly boolean[]): FoundOpenValue[] {
  return rows.flatMap((row, index) =>
    openQuotesAtRowEnd(row).map((quote, order) => ({
      row: index,
      quote,
      cutsRow: order === 0,
      closing: findClosingRow(rows, goesOn, { row: index, quote }),
    })),
  );
}

/** An open value {@link findOpenValues} found. */
interface FoundOpenValue extends OpenValue {
  /** Whether its quote is the row's first open one, whose cut takes every later one with it. */
  readonly cutsRow: boolean;
  /** The row where its rest ends, or -1 when no closing quote is reached. */
  readonly closing: number;
}

/**
 * For each row where an open value's rest ends, the kinds of quote that end one there, in the
 * order of their first quote in the row. A row ends the rest of at most one value of each kind (see
 * {@link findOpenValues}), so a row has one kind or both. Read in the rows as read. The narrow-row
 * pass removes only base64 runs, so the row the rules read holds the same quotes in the same order.
 * The rules may then remove a quote but never add one, so in the redacted row the last kind's
 * first quote is its closing one or a later one, and a cut there never takes less (see
 * {@link removeBeforeFirstQuote}).
 */
function closingQuotesByRow(
  rows: readonly string[],
  openValues: readonly FoundOpenValue[],
): Map<number, string[]> {
  const byRow = new Map<number, string[]>();
  for (const { closing, quote } of openValues) {
    if (closing !== -1) {
      byRow.set(closing, inFirstQuoteOrder(rows[closing], [...(byRow.get(closing) ?? []), quote]));
    }
  }
  return byRow;
}

/** Kinds of quote in the order their first quote comes in `row`. */
function inFirstQuoteOrder(row: string, quotes: string[]): string[] {
  return quotes.sort((first, second) => row.indexOf(first) - row.indexOf(second));
}

/**
 * A row read by its own rules; where an open value's rest ends in it, read in every way that
 * counts, and losing everything any of those readings removes. The row's own rules may read a
 * closing quote as opening a value of a key before it (`x_password="apiKey": …`), while the open
 * value it closes reads it as its end, so what follows starts right after it (`apiKey": …` is then
 * a key and its value). So the row is read whole, and from each closing quote on (the first quote
 * of each kind that ends a value there), every reading on the row as given, so that no reading's
 * markers hide a key from another. Each reading's removals are traced back to the row's own
 * positions ({@link removalsReadingFrom}) and marked by position, and the row loses their union.
 * The part before the last closing quote is a value's rest and goes later, in
 * {@link removeBeforeFirstQuote}. The row is read three times at most, each reading linear in the
 * row, and the marks are two arrays as long as the row, so the work and the memory stay linear.
 *
 * @param row - The row, as the rules read it.
 * @param closingQuotes - The kinds of quote that end an open value's rest in the row, if any.
 * @param judge - How the strict level judges a base64 run.
 * @returns The row, redacted.
 */
function readRowClosingValues(
  row: string,
  closingQuotes: readonly string[] | undefined,
  judge: RunJudge,
): string {
  if (closingQuotes === undefined) {
    return redactStrictRow(row, judge);
  }
  const cuts: RowCuts = {
    removed: new Uint8Array(row.length),
    markerBefore: new Uint8Array(row.length + 1),
  };
  for (const start of [0, ...closingQuotes.map((quote) => row.indexOf(quote))]) {
    for (const removal of removalsReadingFrom(row, start, judge)) {
      markRemoval(cuts, removal);
    }
  }
  return rowWithCuts(row, cuts);
}

/** What the readings of a row removed, marked by the row's positions. */
interface RowCuts {
  /** 1 for each character of the row that a reading removed. */
  readonly removed: Uint8Array;
  /** 1 where a reading put a marker right before a character, or the row's end, removing none. */
  readonly markerBefore: Uint8Array;
}

/**
 * A row's text from `start` on after some of the strict rules, with what they removed so far: each
 * marker in the text, in order, as the stretch of the row it stands for (the row's characters it
 * replaced, which may be none, and those of the markers it took in). Every other character of the
 * text is the row's own, in order.
 */
interface TracedRow {
  readonly text: string;
  readonly start: number;
  readonly removals: readonly Stretch[];
}

/**
 * The stretches of a row that the strict rules remove when they read it from `start` on, as
 * {@link redactStrictRow} reads a row, in the row's own positions and in order: each rule's
 * removals are mapped back through the markers of the rules before it. Each rule and the base64
 * runs map their removals once, beside the markers so far, so the work is linear in the row, and
 * what a reading holds besides its text grows with its markers only.
 */
function removalsReadingFrom(row: string, start: number, judge: RunJudge): readonly Stretch[] {
  let traced: TracedRow = { text: row.slice(start), start, removals: [] };
  for (const rule of STRICT_ROW_RULES) {
    traced = withStretchesReplaced(traced, findRuleStretches(traced.text, rule));
  }
  return withBase64RunsJudged(traced, judge).removals;
}

/** A traced text with each stretch, in order and apart, replaced by the marker. */
function withStretchesReplaced(traced: TracedRow, stretches: readonly Stretch[]): TracedRow {
  if (stretches.length === 0) {
    return traced;
  }
  return {
    text: replaceStretches(traced.text, stretches),
    start: traced.start,
    removals: removalsAfter(traced, stretches),
  };
}

/** A traced text's removals once each stretch of its text, in order and apart, is a marker. */
function removalsAfter(traced: TracedRow, stretches: readonly Stretch[]): Stretch[] {
  const walk = new MarkerWalk(traced);
  for (const stretch of stretches) {
    walk.replace(stretch);
  }
  return walk.finish();
}

/**
 * Walks the markers of a traced text in order, beside the stretches of the text that a rule
 * replaces, and gives each stretch its place in the row. A stretch that covers a marker, or would
 * start or end inside one, takes in the whole stretch of the row that marker stands for; the markers
 * it does not touch stay as they are. Each marker is passed once, so a rule's walk is linear in its
 * stretches and the markers so far.
 */
class MarkerWalk {
  private readonly removals: Stretch[] = [];
  private next = 0;
  /** A position in the text minus its position in the row, between the markers passed and the next. */
  private shift: number;

  constructor(private readonly traced: TracedRow) {
    this.shift = -traced.start;
  }

  /** Adds the removal of one stretch of the text, after those of the stretches before it. */
  replace(stretch: Stretch): void {
    while (this.nextMarkerStart() + REDACTED.length <= stretch.start) {
      this.removals.push(this.passMarker());
    }
    // A stretch that started inside the next marker starts where that marker does in the row.
    const start = Math.min(stretch.start, this.nextMarkerStart()) - this.shift;
    this.removals.push({ start, end: this.takeMarkersBefore(stretch.end) });
  }

  /** The removals: those of the stretches, with the markers they did not touch. */
  finish(): Stretch[] {
    while (this.next < this.traced.removals.length) {
      this.removals.push(this.passMarker());
    }
    return this.removals;
  }

  /**
   * Takes in every marker that starts before the text's position `end`, and gives the row position
   * that a stretch ending there ends at: never before the end of a marker it took in, so one that
   * ended inside a marker ends where that marker does.
   */
  private takeMarkersBefore(end: number): number {
    let takenEnd = 0;
    while (this.nextMarkerStart() < end) {
      takenEnd = this.passMarker().end;
    }
    return Math.max(end - this.shift, takenEnd);
  }

  /** Where the next marker starts in the text, or past any text when none is left. */
  private nextMarkerStart(): number {
    const marker = this.traced.removals.at(this.next);
    return marker === undefined ? Number.POSITIVE_INFINITY : marker.start + this.shift;
  }

  /** Passes the next marker and returns the stretch of the row it stands for. */
  private passMarker(): Stretch {
    const marker = this.traced.removals[this.next];
    this.shift += REDACTED.length - (marker.end - marker.start);
    this.next += 1;
    return marker;
  }
}

/**
 * A traced text with its base64 runs judged, as {@link redactStrictRow} judges them. At the strict
 * level the judge keeps a run or replaces it with the marker, and it is asked about the runs in
 * order, so the runs it replaced, in order, are known; {@link locateRemovedRuns} finds where.
 */
function withBase64RunsJudged(traced: TracedRow, judge: RunJudge): TracedRow {
  const removedRuns: string[] = [];
  const text = replaceBase64Runs(traced.text, (run, isEncodedJson) => {
    const replacement = judge(run, isEncodedJson);
    if (replacement !== run) {
      removedRuns.push(run);
    }
    return replacement;
  });
  if (removedRuns.length === 0) {
    return traced;
  }
  const stretches = locateRemovedRuns(traced.text, text, removedRuns);
  return { text, start: traced.start, removals: removalsAfter(traced, stretches) };
}

/**
 * Where each removed run sat in a text, from the text before and after its runs were judged. The
 * two agree up to the next removed run, which starts with a base64 character where its marker
 * starts with `[`, so the run starts at the first character from there on where they differ. Each
 * character is compared once, so the work is linear in the text.
 */
function locateRemovedRuns(
  before: string,
  after: string,
  removedRuns: readonly string[],
): Stretch[] {
  const stretches: Stretch[] = [];
  let start = 0;
  let shift = 0;
  for (const run of removedRuns) {
    while (before.charCodeAt(start) === after.charCodeAt(start + shift)) {
      start += 1;
    }
    stretches.push({ start, end: start + run.length });
    start += run.length;
    shift += REDACTED.length - run.length;
  }
  return stretches;
}

/** Marks the row's characters from `start` up to `end`, or a marker before `start` if none. */
function markRemoval(cuts: RowCuts, { start, end }: Stretch): void {
  if (start === end) {
    cuts.markerBefore[start] = 1;
  } else {
    cuts.removed.fill(1, start, end);
  }
}

/**
 * The row with what its readings removed replaced by markers: each run of removed characters, with
 * any marker that touches it, becomes one marker, and a marker that touches none stays one.
 */
function rowWithCuts(row: string, cuts: RowCuts): string {
  const pieces: string[] = [];
  let kept = 0;
  for (let index = 0; index <= row.length; index += 1) {
    if (cuts.removed[index] === 1 || cuts.markerBefore[index] === 1) {
      pieces.push(row.slice(kept, index), REDACTED);
      kept = endOfRemoved(cuts.removed, index);
      index = kept;
    }
  }
  pieces.push(row.slice(kept));
  return pieces.join("");
}

/** The first position at or after `index` whose character was not removed, or the row's end. */
function endOfRemoved(removed: Uint8Array, index: number): number {
  const end = removed.indexOf(0, index);
  return end === -1 ? removed.length : end;
}

/**
 * The rows with each open value removed: its own row from the open quote on, and its rest, the
 * rows after it up to its closing quote when one is reached. A value whose closing quote is not
 * reached loses only the first word after the break, as any removal at a row's edge does. What
 * the rows' own rules removed stays removed.
 *
 * @param openValues - The open values, in row order, from {@link findOpenValues}.
 * @param closingQuotes - For each row where a rest ends, the kinds of its closing quotes, in order.
 * @param outputs - The rows after their own rules, one for one.
 * @returns A copy of `outputs` with the open values removed.
 */
function removeOpenValues(
  openValues: readonly FoundOpenValue[],
  closingQuotes: ReadonlyMap<number, readonly string[]>,
  outputs: readonly string[],
): string[] {
  const result = [...outputs];
  for (const open of openValues) {
    if (open.cutsRow) {
      result[open.row] = removeAfterLastQuote(result[open.row], open.quote);
    }
    removeRowsBetween(result, open.row, open.closing);
  }
  for (const [row, quotes] of closingQuotes) {
    result[row] = removeBeforeFirstQuote(result[row], quotes[quotes.length - 1]);
  }
  return result;
}

/**
 * Replaces each row after `from` and before `to` with the marker: the middle of an open value's
 * rest. An empty row stays empty. With no closing row (`to` is -1) there is no rest to remove.
 */
function removeRowsBetween(rows: string[], from: number, to: number): void {
  for (let index = from + 1; index < to; index += 1) {
    rows[index] = rows[index] === "" ? "" : REDACTED;
  }
}

/** The two kinds of quote a credential's value may open with. */
const VALUE_QUOTES = ['"', "'"] as const;

/**
 * The kinds of quote that open a credential's value left open at the row's end. A value open to
 * the row's end holds no quote of its own kind after its opening one, so that quote is the last
 * of its kind in the row: the row leaves a value of that kind open exactly when a credential's
 * key stands right before that last quote. The key is looked for there wherever it sits, so one
 * that the key-value rule took as part of an earlier key's value (`password=token="…`) or a
 * header's (`Cookie: token="…`) still counts; a quote that closes a value ending in such a key's
 * text (`"mytoken="`) counts too, which only removes more. Each kind is tried once, at one
 * position, so the work is linear in the row however many keys and quotes it holds.
 */
function openQuotesAtRowEnd(row: string): string[] {
  return VALUE_QUOTES.filter((quote) => isCredentialKeyBefore(row, row.lastIndexOf(quote))).sort(
    (first, second) => row.lastIndexOf(first) - row.lastIndexOf(second),
  );
}

/** Whether a credential's key, with its `:` or `=`, stands right before position `at` of a row. */
function isCredentialKeyBefore(row: string, at: number): boolean {
  if (at === -1) {
    return false;
  }
  OPENS_CREDENTIAL_VALUE_PATTERN.lastIndex = at;
  return OPENS_CREDENTIAL_VALUE_PATTERN.test(row);
}

/**
 * A row with everything after its last `quote` replaced by the marker, or the marker alone when
 * the row holds no such quote any more. The open value runs from its quote to the row's end. No
 * rule adds a quote, so the row's last one is that quote or an earlier one, and the cut takes at
 * least the value. A rule can take the open quote itself, inside a value it removed
 * (`api_key='x_password="'…`) or in an earlier value's rest; with no quote left to cut at, the
 * row goes whole. The key's own rule has usually removed the value already; this also covers a
 * value whose key an earlier rule of the row took first (`Cookie: a=b; token="…`).
 */
function removeAfterLastQuote(row: string, quote: string): string {
  const at = row.lastIndexOf(quote);
  if (at === -1) {
    return REDACTED;
  }
  return row.slice(at + 1) === REDACTED ? row : row.slice(0, at + 1) + REDACTED;
}

/** Where a value is left open: its row, and its quote. */
interface OpenValue {
  readonly row: number;
  readonly quote: string;
}

/**
 * The row that holds an open value's closing quote: the first row after its own that holds its
 * kind of quote, reached without passing a line feed or the end of a string; or -1.
 */
function findClosingRow(
  rows: readonly string[],
  goesOn: readonly boolean[],
  open: OpenValue,
): number {
  for (let index = open.row; goesOn[index] === true; index += 1) {
    if (rows[index + 1].includes(open.quote)) {
      return index + 1;
    }
  }
  return -1;
}

/**
 * The row where an open value's rest ends, with everything before its first `quote` replaced by
 * the marker: the rest's end. When the row no longer holds that quote (a rule's removal, an own
 * open value's cut or a middle of another rest took it), the row goes whole.
 */
function removeBeforeFirstQuote(row: string, quote: string): string {
  const end = row.indexOf(quote);
  if (end === -1) {
    return REDACTED;
  }
  return end === 0 ? row : REDACTED + row.slice(end);
}

/** One row at the strict level, its registered secrets already gone: see {@link redactText}. */
function redactStrictRow(row: string, judge: RunJudge): string {
  let text = row;
  for (const rule of STRICT_ROW_RULES) {
    text = replaceStretches(text, findRuleStretches(text, rule));
  }
  return replaceBase64Runs(text, judge);
}

/** The stretches one strict rule removes from a text, in order and apart. */
function findRuleStretches(text: string, rule: StrictRowRule): Stretch[] {
  const stretches: Stretch[] = [];
  rule.pattern.lastIndex = 0;
  for (let match = rule.pattern.exec(text); match !== null; match = rule.pattern.exec(text)) {
    stretches.push(rule.removes(match));
  }
  return stretches;
}

/** One row at the content level, its registered secrets gone: see {@link redactContentText}. */
function redactContentRow(row: string, judge: RunJudge): string {
  const redacted = row
    .replace(ORCA_LINK_PATTERN, REDACTED)
    .replace(ENCODED_ORCA_LINK_PATTERN, REDACTED)
    .replace(PAIRING_URL_PARAMETER_PATTERN, `$1${REDACTED}`)
    .replace(WEB_ADDRESS_PATTERN, redactAddressQuery)
    .replace(LOOPBACK_DEBUGGING_TOKEN_PATTERN, `$1${REDACTED}`);
  return replaceBase64Runs(redacted, judge);
}

/**
 * One base64 run at the strict level (see `redaction/base64-runs.ts` for which runs are judged):
 * base64 JSON is removed, and any other run is removed when it holds a piece of a pairing code.
 */
function judgeStrictRun(run: string, isEncodedJson: boolean, pieceTest: PieceTest): string {
  return isEncodedJson || pieceTest(run) ? REDACTED : run;
}

/**
 * One base64 run at the content level (see `redaction/base64-runs.ts` for which runs are judged):
 * base64 JSON is judged by {@link redactEncodedJsonRun}, and any other run is removed when it holds
 * a piece of a pairing code, unless it is whole base64 JSON too short to count as base64 JSON (a
 * small page cursor such as `{"page":2}`), which is judged as JSON instead.
 */
function judgeContentRun(run: string, isEncodedJson: boolean, pieceTest: PieceTest): string {
  if (isEncodedJson) {
    return redactEncodedJsonRun(run);
  }
  if (!pieceTest(run)) {
    return run;
  }
  return run.startsWith(ENCODED_JSON_START) ? redactEncodedJsonRun(run) : REDACTED;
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
 * `client_secret`, `api_key`; page cursors such as `pageToken` are not credentials. Linear-time:
 * each segment is read once.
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
 * credential-named key or a pairing offer's own key at any depth, or a string the content level
 * would change (a pairing link, a nested pairing code, a registered secret); in decoded text that
 * does not parse (a code cut short, a run longer than {@link MAX_DECODED_RUN_LENGTH}, or runs
 * joined together), a credential key name at any base64 alignment, text the content level would
 * change, or a piece of a pairing code (`holdsEncodedOfferPiece`), which is what a code cut short
 * is.
 * Orca's page cursors (base64url JSON of ids, offsets, hashes and search hits, as
 * `encodeSessionSearchCursor`, `encodeRunListCursor` and `encodeWorkerOutputCursor` build them)
 * are whole JSON and hold none, so they pass; a cursor cut short does not.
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
  const parsed = parsedJson(text);
  if (parsed === NOT_JSON) {
    return holdsEncodedOfferPiece(run) || showsCredential(run, text);
  }
  return hasCredentialAtAnyDepth(parsed);
}

/** What {@link parsedJson} gives for text that does not parse. */
const NOT_JSON: unique symbol = Symbol("not JSON");

/** JSON's white space, which may follow a value: space, tab, line feed and carriage return. */
const JSON_WHITE_SPACE = new Set([" ", "\t", "\n", "\r"]);

/**
 * Decoded base64 JSON parsed, or {@link NOT_JSON}. Every run judged here starts with `eyJ`, which
 * decodes to `{"`, so its text parses only as an object, whose last character before JSON's white
 * space is `}`: text whose last such character is anything else would make the parse throw, and is
 * refused without one. A parse that throws builds an error and its stack, which was most of the
 * time spent on a text of millions of short base64 JSON words.
 */
function parsedJson(text: string): unknown {
  if (lastCharacterBeforeJsonWhiteSpace(text) !== "}") {
    return NOT_JSON;
  }
  try {
    return JSON.parse(text);
  } catch {
    return NOT_JSON;
  }
}

/** The last character of a text that is not JSON's white space, or "" when there is none. */
function lastCharacterBeforeJsonWhiteSpace(text: string): string {
  let end = text.length - 1;
  while (end >= 0 && JSON_WHITE_SPACE.has(text[end])) {
    end -= 1;
  }
  return text.charAt(end);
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
 * credential key or a pairing offer's own key ({@link PAIRING_OFFER_KEYS}), or a string the content
 * level would change.
 */
function isCredentialNode(value: unknown): boolean {
  if (typeof value === "string") {
    return redactContentText(value) !== value;
  }
  if (value === null || typeof value !== "object") {
    return false;
  }
  return Object.keys(value).some(
    (key) => isCredentialKey(key, "content") || PAIRING_OFFER_KEYS.has(normalizeKey(key)),
  );
}

/** The direct children of a parsed JSON value: array items or object values. */
function childrenOf(value: unknown): unknown[] {
  return value !== null && typeof value === "object" ? Object.values(value) : [];
}

/**
 * Whether an object key names a credential, by {@link CREDENTIAL_KEY_WORDS} or
 * {@link CREDENTIAL_KEYS}. Bare `code` is not one: Orca's error envelopes use it for error codes.
 * Nor are page cursors ({@link CURSOR_KEYS}: `pageToken`, `nextPageToken`, `historyToken`) at
 * either level. At the content level the {@link EVIDENCE_ONLY_KEYS} (`attachmentId`,
 * `connectionIncarnation`) are ordinary ids.
 *
 * @param key - An object key.
 * @param level - The redaction level; `strict` by default.
 * @returns True when every string under the key must be redacted outright.
 */
export function isCredentialKey(key: string, level: RedactionLevel = "strict"): boolean {
  const normalized = normalizeKey(key);
  if (CURSOR_KEYS.has(normalized)) {
    return false;
  }
  if (level === "content" && EVIDENCE_ONLY_KEYS.has(normalized)) {
    return false;
  }
  return (
    CREDENTIAL_KEYS.has(normalized) ||
    CREDENTIAL_KEY_WORDS.some((word) => normalized.includes(word))
  );
}

/** A key lowercased with everything but letters and digits dropped, as key sets compare it. */
function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Redacts one string of a JSON-like value. */
type StringRedactor = (text: string) => string;

/** What one level does to a JSON-like value. */
interface LevelRules {
  /** The level, for the rows of an array. */
  readonly level: RedactionLevel;
  /** Redacts every free string and every key. */
  readonly redactText: StringRedactor;
  /** Redacts a string under a page cursor key ({@link CURSOR_KEYS}): see {@link PieceTest}. */
  readonly redactCursor: StringRedactor;
  /** Whether every string under a key is replaced whole. */
  readonly isCredentialKey: (key: string) => boolean;
}

/**
 * The rules of each level. Its text redactor skips the row budget: {@link redactValue} counts the
 * rows of the whole value once, before it redacts any of it.
 */
const LEVEL_RULES: Readonly<Record<RedactionLevel, LevelRules>> = {
  strict: {
    level: "strict",
    redactText: (text) => redactLinesWithinBudget([text], "strict")[0],
    redactCursor: (text) => redactLinesWith([text], "strict", isEncodedOfferPiece)[0],
    isCredentialKey: (key) => isCredentialKey(key, "strict"),
  },
  content: {
    level: "content",
    redactText: (text) => redactLinesWithinBudget([text], "content")[0],
    redactCursor: (text) => redactLinesWith([text], "content", isEncodedOfferPiece)[0],
    isCredentialKey: (key) => isCredentialKey(key, "content"),
  },
};

/** Replaces any string outright: used for everything under a credential-named key. */
const redactWholeString: StringRedactor = () => REDACTED;

/**
 * Removes secrets from a JSON-like value (as `JSON.parse` returns), without changing its shape.
 * At both levels every string anywhere under a credential-named key ({@link isCredentialKey} at
 * that level) is replaced outright, whether the key holds a string, an array or an object; every
 * other string, and every key, goes through the level's text redactor. The strings next to each
 * other in an array are redacted as consecutive rows ({@link redactLines}), so a screen's `tail`
 * or a list of output lines loses a secret wrapped across its rows. Numbers, booleans and null are
 * kept, so counts such as `inputTokens: 1200` survive. The input is not modified.
 *
 * A value over the budget is withheld whole: see {@link withheldValue}.
 *
 * @param value - A JSON-like value: no cycles, no class instances.
 * @param level - `strict` (the default) for logs, errors and audit records; `content` for result
 *   payloads that carry observed content.
 * @param budget - The most to redact: {@link REDACTION_BUDGET}, but for tests of the boundary and
 *   for a content caller that also bounds characters ({@link RedactionBudget}'s
 *   `contentCharacters`).
 * @returns A redacted copy.
 * @example redactValue({ stdout: "token = x", deviceToken: "y" }, "content") // { stdout: "token = x", deviceToken: "[redacted]" }
 */
export function redactValue(
  value: unknown,
  level: RedactionLevel = "strict",
  budget = REDACTION_BUDGET,
): unknown {
  const marker = valueOverBudget(value, callBudget(budget, level));
  if (marker !== undefined) {
    return withheldValue(value, marker);
  }
  const rules = LEVEL_RULES[level];
  return redactValueWith(value, rules.redactText, rules);
}

/**
 * What a value over the budget becomes, of the same kind so a caller that reads an array or an
 * object still gets one: the marker for a string or any other item, `[marker]` for an array, and
 * `{ withheld: marker }` for an object. None of its text is kept.
 */
function withheldValue(value: unknown, marker: string): unknown {
  if (Array.isArray(value)) {
    return [marker];
  }
  if (value !== null && typeof value === "object") {
    return { [WITHHELD_KEY]: marker };
  }
  return marker;
}

/** The one key of the stand-in for an object over the budget. */
const WITHHELD_KEY = "withheld";

/**
 * Whether a value is exactly a stand-in {@link redactValue} gives for a whole value over the row
 * budget: {@link WITHHELD}, `[WITHHELD]`, or an object whose one key `withheld` holds
 * {@link WITHHELD}. Nothing looser counts. It matches the row marker only: answers are redacted at
 * the content level, which has no character budget. A target can send that same value as its own
 * answer; recognising it only lets a target make its own answer unreadable, which it always could.
 *
 * @param value - A redacted value.
 * @returns True when the value is a withheld stand-in.
 */
export function isWithheldValue(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.length === 1 && value[0] === WITHHELD;
  }
  if (value === null || typeof value !== "object") {
    return value === WITHHELD;
  }
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === WITHHELD_KEY && Object.values(value)[0] === WITHHELD;
}

/**
 * Which fields of an object hold fields of their own for {@link redactFieldByField} to redact one
 * by one, and which of theirs in turn: a map from a field's key to the splits below it.
 */
export type FieldSplits = ReadonlyMap<string, FieldSplits>;

/** No field is redacted apart from the rest of its value. */
const NO_SPLITS: FieldSplits = new Map();

/**
 * Redacts an object at the strict level one field at a time, each as its own call on an object
 * holding only that field, and the fields named in `splits` one level further down, so a field
 * over the budget withholds only itself. For what this server writes about a call or an event
 * (an audit record, a log line), where one field from a client or a target must not withhold the
 * rest.
 *
 * Within the budget the output is the same as {@link redactValue} over the whole object: that
 * redacts each value of an object on its own (the `Object.entries(value).map` in
 * {@link redactValueWith}) and reads strings together as rows only inside one array, and each field
 * keeps its key, so a credential-named key still replaces every string below it. A field named in
 * `splits` must not be credential-named. A field over the budget becomes its key, redacted on its
 * own, holding {@link WITHHELD} or {@link WITHHELD_TOO_LONG}.
 *
 * @param fields - An object of JSON-like values.
 * @param splits - The fields whose own fields are redacted one by one; none by default.
 * @param budget - The most to redact in one call: {@link REDACTION_BUDGET}, but for tests.
 * @returns A redacted copy.
 * @example redactFieldByField({ msg: "started", note: "\n".repeat(2_000_000) }) // { msg: "started", note: WITHHELD }
 */
export function redactFieldByField(
  fields: Readonly<Record<string, unknown>>,
  splits: FieldSplits = NO_SPLITS,
  budget = REDACTION_BUDGET,
): Record<string, unknown> {
  // Each part is gathered as entries and built with `Object.fromEntries`, as `redactValue` builds
  // an object: a key such as `__proto__` from parsed JSON stays an own field, where assigning it
  // would set the result's prototype and drop the field.
  const entries = Object.entries(fields).flatMap(([key, value]) => {
    const below = splits.get(key);
    if (below !== undefined && isPlainObject(value)) {
      return [[key, redactFieldByField(value, below, budget)]];
    }
    return Object.entries(redactField(key, value, budget));
  });
  return Object.fromEntries(entries);
}

/** One field, redacted at the strict level as its own call; over the budget, its key and why. */
function redactField(key: string, value: unknown, budget: RedactionBudget): object {
  const field = { [key]: value };
  const marker = valueOverBudget(field, callBudget(budget, "strict"));
  if (marker !== undefined) {
    return { [redactText(key, budget)]: marker };
  }
  return redactValueWith(field, LEVEL_RULES.strict.redactText, LEVEL_RULES.strict) as object;
}

/** Whether a value is an object that is not an array. */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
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
    return redactItems(value, redactString, rules);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      rules.redactText(key),
      redactValueWith(entry, stringRedactorUnder(key, redactString, rules), rules),
    ]),
  );
}

/**
 * How the strings under one key are redacted: whole below a credential-named key, judging base64
 * runs whole below a page cursor key (unless an outer key already replaces them whole), and as
 * the key's parent's strings otherwise.
 */
function stringRedactorUnder(
  key: string,
  redactString: StringRedactor,
  rules: LevelRules,
): StringRedactor {
  if (rules.isCredentialKey(key) || redactString === redactWholeString) {
    return redactWholeString;
  }
  return CURSOR_KEYS.has(normalizeKey(key)) ? rules.redactCursor : redactString;
}

/**
 * Redacts an array's items. Below a credential-named key every item is replaced whole; otherwise
 * each stretch of strings with no other item between them is redacted as consecutive rows, and
 * every other item is walked on its own.
 */
function redactItems(
  items: readonly unknown[],
  redactString: StringRedactor,
  rules: LevelRules,
): unknown[] {
  if (redactString === redactWholeString) {
    return items.map((item) => redactValueWith(item, redactString, rules));
  }
  const redacted: unknown[] = [];
  let rows: string[] = [];
  for (const item of items) {
    if (typeof item === "string") {
      rows.push(item);
      continue;
    }
    appendRedactedRows(redacted, rows, rules.level);
    redacted.push(redactValueWith(item, redactString, rules));
    rows = [];
  }
  appendRedactedRows(redacted, rows, rules.level);
  return redacted;
}

/**
 * Appends a stretch of strings, redacted as consecutive rows. An empty stretch, between two items
 * that are not strings, adds nothing and costs no call.
 */
function appendRedactedRows(
  target: unknown[],
  rows: readonly string[],
  level: RedactionLevel,
): void {
  if (rows.length > 0) {
    appendAll(target, redactLinesWithinBudget(rows, level));
  }
}

/** Appends items one by one: a spread of a long array would overflow the call stack. */
function appendAll(target: unknown[], items: readonly unknown[]): void {
  for (const item of items) {
    target.push(item);
  }
}
