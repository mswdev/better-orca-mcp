import { afterEach, describe, expect, it } from "vitest";
import {
  clearSecretValues,
  isCredentialKey,
  REDACTED,
  type RedactionLevel,
  redactContentText,
  redactLiteralValues,
  redactLiteralValuesIn,
  redactText,
  redactValue,
  registerSecretValues,
} from "./redaction.js";

/** Base64url JSON, as Orca's `encodePairingOffer` and its cursor encoders build it. */
function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** A pairing offer with fake values, in the shape of Orca's `PairingOfferSchema`. */
const FAKE_OFFER = {
  v: 2,
  endpoint: "ws://orca.example.com:6768",
  deviceToken: "fake-device-token-for-tests",
  publicKeyB64: "ZmFrZS1wdWJsaWMta2V5LWZvci10ZXN0cw",
};

/** A mobile pairing offer with a relay block, whose `inviteToken` is a credential too. */
const FAKE_RELAY_OFFER = {
  ...FAKE_OFFER,
  scope: "mobile",
  relay: {
    v: 1,
    directorUrl: "https://relay.example.com",
    cellUrl: "https://cell.example.com",
    assignmentEpoch: 1,
    relayHostId: "AAAAAAAAAAAAAAAA",
    inviteToken: "fake-invite-token-for-tests",
    e2eeFraming: 2,
    inviteExpiresAt: 1_700_000_000_000,
  },
};

const CODE = base64urlJson(FAKE_OFFER);
const RELAY_CODE = base64urlJson(FAKE_RELAY_OFFER);
const LINK = `orca://pair?code=${CODE}`;
/** The web client link Orca builds with `createWebClientUrl`: the pairing link, percent-encoded. */
const WEB_CLIENT_LINK = `http://orca.example.com:6768/web-index.html#pairing=${encodeURIComponent(LINK)}`;
const FAKE_BEARER = "fake-bearer-value-0123456789";
const FAKE_PASSWORD = "fake-operator-password";

/** Every text fixture with the fragment that must not survive redaction. */
const TEXT_CASES: readonly { name: string; text: string; secret: string }[] = [
  { name: "a pairing link inside a longer line", text: `paste ${LINK} into Orca`, secret: CODE },
  { name: "a pairing link inside JSON text", text: `{"pairingUrl":"${LINK}"}`, secret: CODE },
  { name: "a fragment-form pairing link", text: `open orca://pair#${CODE} now`, secret: CODE },
  { name: "a mixed-case scheme", text: `ORCA://Pair?code=${CODE}`, secret: CODE },
  { name: "the percent-encoded web client link", text: WEB_CLIENT_LINK, secret: CODE },
  {
    name: "a bot access-request link",
    text: "orca://bot/access-request?t=fake-link-token",
    secret: "fake-link-token",
  },
  { name: "a bare pairing code", text: `code: ${CODE}`, secret: CODE },
  { name: "a pairing code right after =", text: `OFFER=${CODE}`, secret: CODE },
  { name: "a pairing code right after /", text: `/pair/${CODE}`, secret: CODE },
  {
    name: "a spaced --pairing-code flag",
    text: "orca environment add --pairing-code fake-flag-code",
    secret: "fake-flag-code",
  },
  {
    name: "an --x-token= flag",
    text: "run --api-token=fake-flag-token",
    secret: "fake-flag-token",
  },
  {
    name: "an OAuth code parameter",
    text: "https://orca.example.com/cb?code=fake-auth-code&state=x",
    secret: "fake-auth-code",
  },
  {
    name: "an env-style assignment",
    text: "ORCA_PAIRING_CODE=fake-env-code",
    secret: "fake-env-code",
  },
  {
    name: "a saved pairing variable",
    text: "ORCA_REMOTE_PAIRING=fake-remote-pairing",
    secret: "fake-remote-pairing",
  },
  {
    name: "a JSON credential member",
    text: '{"deviceToken": "fake-json-token"}',
    secret: "fake-json-token",
  },
  {
    name: "an authorization header",
    text: `Authorization: Bearer ${FAKE_BEARER}`,
    secret: FAKE_BEARER,
  },
  {
    name: "a bearer credential on its own",
    text: `-H "Bearer ${FAKE_BEARER}"`,
    secret: FAKE_BEARER,
  },
  {
    name: "a JWT in an innocent URL parameter",
    text: "https://orca.example.com/cb?state=eyJhbGciOiJub25lIn0.eyJzdWIiOiJmYWtlIn0.ZmFrZQ",
    secret: "eyJzdWIiOiJmYWtlIn0",
  },
  {
    name: "a token-scheme authorization header",
    text: "Authorization: token fake-scheme-credential",
    secret: "fake-scheme-credential",
  },
  {
    name: "a cookie header",
    text: "Cookie: theme=dark; session=fake-session-cookie",
    secret: "fake-session-cookie",
  },
  {
    name: "a quoted header on a command line",
    text: "curl -H 'Proxy-Authorization: Basic ZmFrZTpmYWtl' x",
    secret: "ZmFrZTpmYWtl",
  },
  {
    name: "a JWT",
    text: "jwt eyJhbGciOiJub25lIn0.eyJzdWIiOiJmYWtlIn0.ZmFrZQ end",
    secret: "eyJzdWIiOiJmYWtlIn0",
  },
];

/**
 * Code, configuration, shell and help text that looks like credentials to a heuristic, or names
 * Orca's pairing flag and variables, but holds none of this system's secrets. The content level
 * must pass it through unchanged.
 */
const CODE_SAMPLE = [
  "diff --git a/src/auth.ts b/src/auth.ts",
  "+const token = loadToken();",
  '+password: "example-password-value"',
  '+  headers: { Authorization: "Bearer " + token },',
  "+curl -H 'Authorization: Bearer sample-value-1234' https://orca.example.com/api",
  "+Cookie: session=sample-cookie-value",
  "+api_key=sample-key-value",
  "+run --token sample-flag-value",
  "+redirect to https://orca.example.com/cb?code=sample-code&state=x",
  '+orca environment add --pairing-code "$CODE"',
  "+export ORCA_PAIRING_CODE=$(cat code.txt)",
  "+unset ORCA_REMOTE_PAIRING",
  "+Pass --pairing-code only by file.",
  "+  --pairing-code string   Pairing code",
].join("\n");

/**
 * A pairing code in standard base64, with `+`, `/` and `=` padding, which Orca also accepts
 * (`normalizePairingBase64`). The token value is chosen to produce all three.
 */
const STANDARD_BASE64_CODE = Buffer.from(
  JSON.stringify({
    v: 2,
    endpoint: "ws://orca.example.com:6768",
    deviceToken: "fake~\u00ff\u00ff~",
  }),
).toString("base64");

/** What the content level must still remove, each inside otherwise ordinary content. */
const CONTENT_CASES: readonly { name: string; text: string; secret: string }[] = [
  { name: "a pairing link", text: `+// pair with ${LINK} later`, secret: CODE },
  { name: "a percent-encoded pairing link", text: `+open ${WEB_CLIENT_LINK}`, secret: CODE },
  { name: "a bare pairing code", text: `+const offer = "${CODE}";`, secret: CODE },
  {
    name: "a standard-base64 pairing code",
    text: `offer: ${STANDARD_BASE64_CODE}`,
    secret: STANDARD_BASE64_CODE,
  },
  {
    name: "a code after a spaced --pairing-code flag",
    text: `orca environment add --pairing-code ${CODE}`,
    secret: CODE,
  },
  {
    name: "a code after --pairing-code=",
    text: `orca environment add --pairing-code=${CODE}`,
    secret: CODE,
  },
  {
    name: "a single-quoted code after --pairing-code",
    text: `orca environment add --pairing-code '${CODE}'`,
    secret: CODE,
  },
  { name: "a code in ORCA_PAIRING_CODE", text: `export ORCA_PAIRING_CODE=${CODE}`, secret: CODE },
  { name: "a quoted code in ORCA_PAIRING_CODE", text: `ORCA_PAIRING_CODE="${CODE}"`, secret: CODE },
  { name: "a link in ORCA_REMOTE_PAIRING", text: `ORCA_REMOTE_PAIRING=${LINK}`, secret: CODE },
  {
    name: "a pairing= URL parameter",
    text: "http://orca.example.com/web-index.html#pairing=fake-param",
    secret: "fake-param",
  },
];

afterEach(() => {
  clearSecretValues();
});

describe("redactText", () => {
  it.each(TEXT_CASES)("removes $name", ({ text, secret }) => {
    const redacted = redactText(text);

    expect(redacted).not.toContain(secret);
    expect(redacted).toContain(REDACTED);
  });

  it.each(TEXT_CASES)("is idempotent on $name", ({ text }) => {
    const once = redactText(text);

    expect(redactText(once)).toBe(once);
  });

  it("keeps the words around a pairing link", () => {
    expect(redactText(`paste ${LINK} into Orca`)).toBe(`paste ${REDACTED} into Orca`);
  });

  it("keeps JSON text parseable when it redacts a quoted value", () => {
    const redacted = redactText('{"deviceToken":"fake-json-token","name":"laptop"}');

    expect(JSON.parse(redacted)).toEqual({ deviceToken: REDACTED, name: "laptop" });
  });

  it("removes the whole credential of an authorization header, not just its scheme", () => {
    expect(redactText(`Authorization: Bearer ${FAKE_BEARER}`)).toBe(`Authorization: ${REDACTED}`);
  });

  it("removes a header's value up to a closing quote and keeps the rest", () => {
    expect(redactText("-H 'Cookie: a=b; s=fake' -v")).toBe(`-H 'Cookie: ${REDACTED}' -v`);
  });

  it("removes a registered literal anywhere", () => {
    registerSecretValues([FAKE_PASSWORD]);

    expect(redactText(`login with ${FAKE_PASSWORD}.`)).toBe(`login with ${REDACTED}.`);
  });

  it("leaves already-redacted text unchanged", () => {
    const text = `token=${REDACTED} ${REDACTED} "password": "${REDACTED}" --pairing-code ${REDACTED}`;

    expect(redactText(text)).toBe(text);
  });

  it("leaves ordinary text alone", () => {
    const text = "error code runtime_unavailable on terminal term_1234, 1200 tokens used";

    expect(redactText(text)).toBe(text);
  });
});

describe("redactContentText", () => {
  it("has a standard-base64 fixture that really uses +, / and padding", () => {
    expect(STANDARD_BASE64_CODE).toMatch(/\+.*=$/);
    expect(STANDARD_BASE64_CODE).toContain("/");
  });

  it("passes code, configuration and headers in content through unchanged", () => {
    expect(redactContentText(CODE_SAMPLE)).toBe(CODE_SAMPLE);
  });

  it("differs from the strict level, which rewrites the same sample", () => {
    expect(redactText(CODE_SAMPLE)).not.toBe(CODE_SAMPLE);
  });

  it.each(CONTENT_CASES)("removes $name", ({ text, secret }) => {
    const redacted = redactContentText(text);

    expect(redacted).not.toContain(secret);
    expect(redacted).toContain(REDACTED);
  });

  it.each(CONTENT_CASES)("is idempotent on $name", ({ text }) => {
    const once = redactContentText(text);

    expect(redactContentText(once)).toBe(once);
  });

  it.each(CONTENT_CASES)("leaves nothing the strict level keeps: $name", ({ text, secret }) => {
    expect(redactText(text)).not.toContain(secret);
  });

  it("removes this system's secrets from content and keeps everything else", () => {
    registerSecretValues([FAKE_PASSWORD]);
    const secrets = [
      `+// ${LINK}`,
      `+open ${WEB_CLIENT_LINK}`,
      `+offer = ${CODE}`,
      `+pw ${FAKE_PASSWORD}`,
    ];
    const content = [CODE_SAMPLE, ...secrets].join("\n");

    const redacted = redactContentText(content);

    expect(redacted.startsWith(CODE_SAMPLE)).toBe(true);
    expect(redacted).not.toContain(CODE);
    expect(redacted).not.toContain(encodeURIComponent(LINK));
    expect(redacted).not.toContain(FAKE_PASSWORD);
  });

  it("is idempotent on mixed content", () => {
    const once = redactContentText(`${CODE_SAMPLE}\n${LINK}`);

    expect(redactContentText(once)).toBe(once);
  });
});

/** A ranked session search cursor, `ss2.` and base64url JSON (`encodeRankedSessionSearchCursor`). */
const RANKED_CURSOR = `ss2.${base64urlJson({
  v: 2,
  i: "incarnation-1",
  g: 3,
  r: "phrase",
  k: "AbCdEfGhIjKlMnOp",
  o: 20,
  hits: [{ s: 1, m: 2, score: 0.5, d: 3 }],
})}`;

/** A search hit as the merged cursor embeds it, with session text that mentions a token. */
const SEARCH_HIT = {
  accountHome: null,
  agent: "claude",
  executionHostId: "local",
  sessionId: "session-1",
  title: "Fix the token refresh",
  cwd: "/path/to/project",
  branch: "main",
  updatedAt: "2026-01-01T00:00:00.000Z",
  messageCount: 12,
  score: 0.9,
  source: { presence: "present" },
  evidence: { snippet: "const token = load();", role: "assistant", timestamp: null },
  resumeCommand: "claude --resume session-1",
  structuredSession: { sessionId: "chat-1", workspaceId: "workspace-1" },
};

/** Orca's page cursors at the pinned commit, built the way their encoders build them (fake values). */
const CURSORS: readonly { name: string; cursor: string }[] = [
  {
    name: "a session search cursor",
    cursor: base64urlJson({ i: "incarnation-1", g: 3, o: 40, k: "AbCdEfGhIjKlMnOp" }),
  },
  {
    name: "a run-list cursor",
    cursor: base64urlJson({ createdAt: "2026-01-01T00:00:00.000Z", id: "run-1" }),
  },
  {
    name: "a worker-list cursor",
    cursor: base64urlJson({
      version: 1,
      snapshot: { createdAt: "2026-01-01T00:00:00.000Z", dispatchId: "ctx-1" },
      after: { createdAt: "2026-01-01T00:00:00.000Z", dispatchId: "ctx-2", databaseId: 7 },
      inventory: { total: 3, counts: { active: 2, released: 1 } },
    }),
  },
  {
    name: "a prefixed worker-output cursor",
    cursor: `owr1_${base64urlJson({ v: 1, d: "ctx-1", s: "transcript", i: "source-1", p: 1200, c: "checkpoint-1" })}`,
  },
  { name: "a ranked session search cursor", cursor: RANKED_CURSOR },
  {
    name: "a merged all-hosts search cursor",
    cursor: base64urlJson({
      v: 2,
      k: "query-key",
      a: "local",
      l: 20,
      s: "relevance",
      h: {
        local: { c: RANKED_CURSOR, e: 1, g: 3, p: [SEARCH_HIT] },
        "ssh:ssh-1700000000000-abc123": { c: null, e: 0, g: 1 },
      },
    }),
  },
  {
    name: "a prefixed Linear issue-list cursor",
    cursor: `orca.linear.v1.${base64urlJson({ workspaceId: "workspace-1", cursor: "provider-cursor" })}`,
  },
];

/** Pairing offers in the places content shows them: each must be removed. */
const OFFER_PLACEMENTS: readonly { name: string; text: string; secret: string }[] = [
  { name: "a bare pairing code", text: CODE, secret: CODE },
  { name: "a pairing code after =", text: `ORCA_PAIRING_CODE=${CODE}`, secret: CODE },
  { name: "a pairing code inside prose", text: `pair with ${CODE} today.`, secret: CODE },
  { name: "a relay pairing code", text: RELAY_CODE, secret: RELAY_CODE },
  { name: "a relay pairing code after =", text: `code=${RELAY_CODE}`, secret: RELAY_CODE },
  {
    name: "a relay pairing code inside prose",
    text: `pair with ${RELAY_CODE} today.`,
    secret: RELAY_CODE,
  },
  { name: "a pairing code followed by a path", text: `${CODE}/segment`, secret: CODE },
];

/** Longer than any pairing code Orca accepts (`PAIRING_CODE_MAX_CHARACTERS`, 128 KiB). */
const LONGER_THAN_ANY_PAIRING_CODE = 200_000;

/** The base64 of a JSON source map, as an inline `sourceMappingURL` carries it. */
function inlineSourceMap(sourcesContent: string): string {
  const map = {
    version: 3,
    sources: ["index.ts"],
    sourcesContent: [sourcesContent],
    names: [],
    mappings: "AAAA",
  };
  return `//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify(map)).toString("base64")}`;
}

/** Wraps a value in base64url JSON `layers` times, each layer holding the one inside. */
function nestBase64Json(inner: string, layers: number): string {
  let wrapped = inner;
  for (let layer = 0; layer < layers; layer += 1) {
    wrapped = base64urlJson({ d: wrapped });
  }
  return wrapped;
}

/** JSON nested this many objects deep, to prove the decoded-JSON walk needs no recursion. */
const DEEP_NESTING = 16_000;

describe("a credential in a web address's query", () => {
  /** A saved search session link, as ui.get returns it, with a sentinel for its token. */
  const SESSION_LINK = "https://search.example.com/search?token=session-sentinel-91c2&q=orca";
  const SESSION_TOKEN = "session-sentinel-91c2";

  it("is removed under its own key at any depth, at both levels", () => {
    const answer = { persisted: { ui: { browserKagiSessionLink: SESSION_LINK } } };

    for (const level of ["strict", "content"] as const) {
      expect(JSON.stringify(redactValue(answer, level))).not.toContain(SESSION_TOKEN);
    }
  });

  it("is removed from a bare link in a list and inside longer text, keeping the rest", () => {
    const answer = { links: [SESSION_LINK], note: `Open ${SESSION_LINK} to search.` };

    expect(redactValue(answer, "content")).toEqual({
      links: ["https://search.example.com/search?token=[redacted]&q=orca"],
      note: "Open https://search.example.com/search?token=[redacted]&q=orca to search.",
    });
  });

  it.each([
    [
      "access_token in a fragment",
      "https://e.example/cb#access_token=v1&state=s",
      "#access_token=[redacted]&state=s",
    ],
    ["client_secret", "https://e.example/a?client_secret=v1", "?client_secret=[redacted]"],
    ["api_key on a socket", "wss://e.example/s?api_key=v1", "?api_key=[redacted]"],
    [
      "a token in an address nested in a value",
      "https://e.example/login?next=https://x.example/?token=v1",
      "?next=https://x.example/?token=[redacted]",
    ],
    [
      "a token after a stray second query",
      "https://e.example/p?a=b?token=v1",
      "?a=b?token=[redacted]",
    ],
    [
      "a token with a question mark in it",
      "https://e.example/p?token=v1?v1&x=1",
      "?token=[redacted]&x=1",
    ],
    [
      "a token that starts with a question mark",
      "https://e.example/p?token=?v1#f",
      "?token=[redacted]#f",
    ],
  ])("removes the value of %s, keeping its name", (_name, text, kept) => {
    expect(redactContentText(text)).toContain(kept);
    expect(redactContentText(text)).not.toContain("v1");
  });

  it.each([
    ["prose", "set token=abc in the file"],
    ["a path", "https://e.example/token/abc"],
    ["other parameters", "https://e.example/search?q=token&page=2"],
    ["an empty value", "https://e.example/p?token=&x=1"],
    ["an address without a scheme, which this rule does not reach", "e.example/p?token=abc"],
    ["a code parameter, which the strict level removes", "https://e.example/cb?code=abc"],
    ["a page token, which is a cursor", "https://e.example/list?pageToken=v1&page=2"],
  ])("leaves %s alone", (_name, text) => {
    expect(redactContentText(text)).toBe(text);
  });

  it("is idempotent", () => {
    const once = redactContentText(SESSION_LINK);

    expect(redactContentText(once)).toBe(once);
  });
});

describe("redactContentText on base64 JSON", () => {
  it.each(CURSORS)("keeps $name unchanged", ({ cursor }) => {
    expect(redactContentText(cursor)).toBe(cursor);
  });

  it.each(CURSORS)("keeps $name unchanged inside JSON text", ({ cursor }) => {
    const text = JSON.stringify({ page: { cursor, hasMore: true } });

    expect(redactContentText(text)).toBe(text);
  });

  it.each(CURSORS)("keeps $name in a result value at the content level", ({ cursor }) => {
    const result = { page: { cursor, items: [{ id: "item-1" }] } };

    expect(redactValue(result, "content")).toEqual(result);
  });

  it.each(CURSORS)("still removes $name at the strict level", ({ cursor }) => {
    expect(redactText(cursor)).toContain(REDACTED);
  });

  it.each(OFFER_PLACEMENTS)("removes $name", ({ text, secret }) => {
    const redacted = redactContentText(text);

    expect(redacted).not.toContain(secret.slice(0, 40));
    expect(redacted).toContain(REDACTED);
  });

  it.each(OFFER_PLACEMENTS)("is idempotent on $name", ({ text }) => {
    const once = redactContentText(text);

    expect(redactContentText(once)).toBe(once);
  });

  it("removes a pairing code cut short once its device token key shows", () => {
    const json = JSON.stringify(FAKE_OFFER);
    const shown = json.indexOf('"deviceToken":"') + '"deviceToken":"fake'.length;
    const cutShort = CODE.slice(0, Math.ceil(shown / 3) * 4);

    expect(redactContentText(`code ${cutShort}`)).toBe(`code ${REDACTED}`);
  });

  it("removes a pairing code cut short before any credential key, as a piece of a code", () => {
    const cutShort = CODE.slice(0, 40);

    expect(redactContentText(cutShort)).toBe(REDACTED);
  });

  it("removes a JWT", () => {
    const jwt = `${base64urlJson({ alg: "HS256", typ: "JWT" })}.${base64urlJson({ sub: "fake" })}.ZmFrZQ`;

    expect(redactContentText(`bearer ${jwt} end`)).toBe(`bearer ${REDACTED} end`);
  });

  it.each([
    ["a pairing link", () => base64urlJson({ page: { note: `pair with ${LINK}` } })],
    ["a nested pairing code", () => base64urlJson({ page: { blob: CODE } })],
    ["a registered secret", () => base64urlJson({ page: { note: FAKE_PASSWORD } })],
  ])("removes base64 JSON whose string value holds %s", (_name, build) => {
    registerSecretValues([FAKE_PASSWORD]);

    expect(redactContentText(build())).toBe(REDACTED);
  });

  it.each([0, 1, 2, 3])(
    "removes a pairing code joined to a run %i characters out of alignment",
    (shift) => {
      const joined = `eyJ${"a".repeat(16 + shift)}${CODE}`;

      expect(redactContentText(joined)).toBe(REDACTED);
    },
  );

  it("removes base64 JSON with a credential key at any depth", () => {
    const nested = base64urlJson({
      data: { items: [{ session: { accessToken: "fake-access" } }] },
    });

    expect(redactContentText(nested)).toBe(REDACTED);
  });

  it("keeps an inline source map", () => {
    const line = inlineSourceMap("const token = load();");

    expect(redactContentText(line)).toBe(line);
  });

  it("judges a run longer than any pairing code by its decoded start", () => {
    const longOffer = `${CODE}${"A".repeat(LONGER_THAN_ANY_PAIRING_CODE)}`;
    const longSourceMap = inlineSourceMap("x".repeat(LONGER_THAN_ANY_PAIRING_CODE));

    expect(redactContentText(longOffer)).toBe(REDACTED);
    expect(redactContentText(longSourceMap)).toBe(longSourceMap);
  });

  it("walks deeply nested JSON without recursion", () => {
    const opening = '{"a":'.repeat(DEEP_NESTING);
    const closing = "}".repeat(DEEP_NESTING);
    const deep = Buffer.from(`${opening}1${closing}`).toString("base64url");
    const deepCredential = Buffer.from(`${opening}{"deviceToken":"fake"}${closing}`).toString(
      "base64url",
    );

    expect(redactContentText(deep)).toBe(deep);
    expect(redactContentText(deepCredential)).toBe(REDACTED);
  });
});

describe("the token in a loopback browser debugging address", () => {
  /** A fake 64-character hex token, the shape of Orca's debugging proxy token. */
  const TOKEN = "0123456789abcdef".repeat(4);

  it.each([
    ["Orca's debugging proxy address", `ws://127.0.0.1:41235/${TOKEN}`, "ws://127.0.0.1:41235/"],
    ["an https address on localhost", `see https://localhost/${TOKEN}.`, "see https://localhost/"],
    ["an [::1] address", `http://[::1]:9222/json/${TOKEN}`, "http://[::1]:9222/json/"],
    [
      "a DevTools-style path",
      `wss://LOCALHOST:9222/devtools/browser/${TOKEN.toUpperCase()}`,
      "wss://LOCALHOST:9222/devtools/browser/",
    ],
  ])("removes the token from %s at both levels", (_name, text, kept) => {
    for (const redacted of [redactText(text), redactContentText(text)]) {
      expect(redacted).not.toContain(TOKEN);
      expect(redacted.toLowerCase()).not.toContain(TOKEN);
      expect(redacted).toContain(`${kept}${REDACTED}`);
    }
  });

  it("removes it from a JSON answer and from a terminal screen", () => {
    const answer = { result: { cdpUrl: `ws://127.0.0.1:41235/${TOKEN}` } };
    const screen = `$ orca get --what cdp-url\nws://127.0.0.1:41235/${TOKEN}\n$ `;

    const redacted = JSON.stringify(redactValue(answer, "content")) + redactContentText(screen);

    expect(redacted).not.toContain(TOKEN);
  });

  it.each([
    ["a remote host", `ws://192.0.2.10:9222/${TOKEN}`],
    ["a short hex segment", "http://localhost:5173/assets/0123abcd.js"],
    ["a commit page deeper in the path", `http://localhost:3000/org/repo/commit/${TOKEN}`],
    ["a hex run that is part of a longer word", `ws://127.0.0.1:1/${TOKEN}g`],
  ])("keeps %s", (_name, text) => {
    expect(redactContentText(text)).toBe(text);
  });

  it("is idempotent", () => {
    const once = redactText(`ws://127.0.0.1:41235/${TOKEN}`);

    expect(redactText(once)).toBe(once);
  });
});

describe("registerSecretValues", () => {
  it("is additive, so one caller cannot drop another's secrets", () => {
    registerSecretValues([FAKE_PASSWORD]);
    registerSecretValues([FAKE_BEARER, undefined, ""]);

    expect(redactText(`${FAKE_PASSWORD} ${FAKE_BEARER}`)).toBe(`${REDACTED} ${REDACTED}`);
  });

  it("removes the longer of two overlapping secrets whole", () => {
    registerSecretValues(["fake-secret", "fake-secret-longer"]);

    expect(redactText("fake-secret-longer")).toBe(REDACTED);
  });

  it("registers a value with a lone surrogate, and every other value of the same call", () => {
    const lone = "\ud800fake-lone-surrogate-secret";

    const tooShort = registerSecretValues([lone, FAKE_PASSWORD]);

    expect(tooShort).toBe(0);
    expect(redactText(`a ${lone} b ${FAKE_PASSWORD} c`)).toBe(`a ${REDACTED} b ${REDACTED} c`);
  });

  it("is undone by clearSecretValues", () => {
    registerSecretValues([FAKE_PASSWORD]);
    clearSecretValues();

    expect(redactText(FAKE_PASSWORD)).toBe(FAKE_PASSWORD);
  });
});

describe("redactLiteralValues", () => {
  it("ignores empty values and never rewrites the marker", () => {
    expect(redactLiteralValues(`red ${REDACTED}`, ["", "red"])).toBe(`${REDACTED} ${REDACTED}`);
  });
});

describe("redactLiteralValuesIn", () => {
  it("removes a value from every string and key at any depth, and keeps other values", () => {
    const value = { "per-call-secret": ["a per-call-secret b", { n: 1, t: true, z: null }] };

    expect(redactLiteralValuesIn(value, ["per-call-secret"])).toEqual({
      [REDACTED]: [`a ${REDACTED} b`, { n: 1, t: true, z: null }],
    });
  });
});

describe("isCredentialKey", () => {
  it.each([
    "deviceToken",
    "inviteToken",
    "pairingUrl",
    "pairing_code",
    "ORCA_PAIRING_CODE",
    "ORCA_REMOTE_PAIRING",
    "publicKeyB64",
    "webClientUrl",
    "qr",
    "Authorization",
    "set-cookie",
    "clientSecret",
    "launchToken",
    "attachmentId",
    "connectionIncarnation",
    "browserKagiSessionLink",
    "httpProxyUrl",
  ])("treats %s as a credential", (key) => {
    expect(isCredentialKey(key)).toBe(true);
  });

  it.each(["code", "message", "name", "endpoint", "handle", "runtimeId"])(
    "does not treat %s as one",
    (key) => {
      expect(isCredentialKey(key)).toBe(false);
    },
  );

  it.each(["attachmentId", "connectionIncarnation"])(
    "treats %s as an ordinary id at the content level only",
    (key) => {
      expect(isCredentialKey(key, "strict")).toBe(true);
      expect(isCredentialKey(key, "content")).toBe(false);
    },
  );

  it.each(["compatibilityEvidence", "orchestrationCompatibilityEvidence", "deviceToken", "qr"])(
    "still treats %s as a credential at the content level",
    (key) => {
      expect(isCredentialKey(key, "content")).toBe(true);
    },
  );
});

describe("redactValue levels", () => {
  it("keeps observed content intact at the content level", () => {
    const value = { result: { stdout: CODE_SAMPLE } };

    expect(redactValue(value, "content")).toEqual(value);
  });

  it("removes pairing links from free strings at the content level", () => {
    expect(redactValue({ stdout: `pair: ${LINK}` }, "content")).toEqual({
      stdout: `pair: ${REDACTED}`,
    });
  });

  it.each<RedactionLevel>(["strict", "content"])(
    "replaces every string under a credential-named key at the %s level",
    (level) => {
      const value = { environment: { deviceToken: "fake-device" }, tokens: ["fake-a", "fake-b"] };

      expect(redactValue(value, level)).toEqual({
        environment: { deviceToken: REDACTED },
        tokens: [REDACTED, REDACTED],
      });
    },
  );

  it("is strict by default", () => {
    expect(redactValue({ stdout: "token = fake-value" })).toEqual({
      stdout: `token = ${REDACTED}`,
    });
  });

  it("keeps workspace attachment and chat image ids at the content level", () => {
    const value = {
      attachments: [{ attachmentId: "attachment-1", name: "notes.md" }],
      image: { attachmentId: "image-1" },
      connectionIncarnation: "incarnation-1",
    };

    expect(redactValue(value, "content")).toEqual(value);
  });

  it("replaces those ids at the strict level", () => {
    const value = { attachments: [{ attachmentId: "attachment-1" }], connectionIncarnation: "x" };

    expect(redactValue(value, "strict")).toEqual({
      attachments: [{ attachmentId: REDACTED }],
      connectionIncarnation: REDACTED,
    });
  });

  it("still replaces compatibility evidence whole at the content level", () => {
    const value = {
      orchestrationCompatibilityEvidence: {
        attachmentId: "fake-a",
        connectionIncarnation: "fake-c",
      },
      compatibilityEvidence: [{ attachmentId: "fake-b" }],
    };

    expect(redactValue(value, "content")).toEqual({
      orchestrationCompatibilityEvidence: {
        attachmentId: REDACTED,
        connectionIncarnation: REDACTED,
      },
      compatibilityEvidence: [{ attachmentId: REDACTED }],
    });
  });
});

describe("redactValue", () => {
  it("redacts a credential key at any depth and keeps the shape", () => {
    const value = { result: { environments: [{ name: "laptop", deviceToken: "fake-nested" }] } };

    expect(redactValue(value)).toEqual({
      result: { environments: [{ name: "laptop", deviceToken: REDACTED }] },
    });
  });

  it("redacts every string under a credential key, whatever it holds", () => {
    const value = {
      credentials: { user: "fake-user", pass: "fake-pass", expiresIn: 3600 },
      tokens: ["fake-first", "fake-second"],
    };

    expect(redactValue(value)).toEqual({
      credentials: { user: REDACTED, pass: REDACTED, expiresIn: 3600 },
      tokens: [REDACTED, REDACTED],
    });
  });

  it("applies redactText to every other string", () => {
    expect(redactValue({ result: { pairingHint: `use ${LINK}` } })).toEqual({
      result: { pairingHint: `use ${REDACTED}` },
    });
  });

  it("keeps error codes, numbers, booleans and null", () => {
    const value = { error: { code: "runtime_unavailable" }, inputTokens: 1200, ok: false, x: null };

    expect(redactValue(value)).toEqual(value);
  });

  it("redacts a registered secret used as a key", () => {
    registerSecretValues([FAKE_PASSWORD]);

    expect(redactValue({ [FAKE_PASSWORD]: 1 })).toEqual({ [REDACTED]: 1 });
  });

  it("does not modify its input and is idempotent", () => {
    const value = { qr: "fake-qr-text", nested: [{ pairingUrl: LINK }] };
    const once = redactValue(value);

    expect(value.qr).toBe("fake-qr-text");
    expect(redactValue(once)).toEqual(once);
  });
});

describe("redaction time on large inputs", () => {
  /**
   * Limit on the CPU time this thread spends redacting one input at one level. It measures the
   * thread's own CPU time (`process.threadCpuUsage`, which leaves out V8's helper threads), not
   * wall-clock time, because CPU time ignores the other work on the machine: with eight full test
   * suites running at once, the wall-clock time of these runs rose up to a hundredfold (past 3 s),
   * while the CPU time of every run longer than a few milliseconds rose at most 1.5-fold (worst
   * 231 ms). The slowest inputs cost twice as much at twice the size; one quadratic pattern tried
   * here took 8 to 16 s of CPU, so the limit still separates the two by far. The growth between
   * sizes is not checked as well: the CPU time of runs under a millisecond varies up to threefold
   * under load, so a ratio would flake where the absolute limit does not.
   */
  const CPU_TIME_LIMIT_MS = 2_000;
  const MICROSECONDS_PER_MILLISECOND = 1_000;
  const ONE_MEGABYTE = 1_000_000;
  const FIVE_MEGABYTES = 5_000_000;

  it.each([
    ["one unbroken word run", "a".repeat(FIVE_MEGABYTES)],
    ["one run of dashes", "-".repeat(FIVE_MEGABYTES)],
    ["one encoded-JSON run", `eyJ${"a".repeat(FIVE_MEGABYTES)}`],
    ["repeated eyJ- starts", "eyJ-".repeat(ONE_MEGABYTE / 4)],
    ["repeated =eyJ starts", "=eyJ".repeat(ONE_MEGABYTE / 4)],
    ["repeated short eyJ words", "eyJabc ".repeat(ONE_MEGABYTE / 7)],
    ["repeated cookie headers", "Cookie: ".repeat(ONE_MEGABYTE / 8)],
    ["repeated credential keys", "token=".repeat(ONE_MEGABYTE / 6)],
    ["repeated unclosed quoted values", 'password: "'.repeat(ONE_MEGABYTE / 11)],
    ["repeated links", "orca://".repeat(ONE_MEGABYTE / 7)],
    ["repeated bearer words", "Bearer ".repeat(ONE_MEGABYTE / 7)],
    ["repeated secret flags", "--token ".repeat(ONE_MEGABYTE / 8)],
    ["a long key before a colon", `${"x".repeat(ONE_MEGABYTE)}token${" ".repeat(ONE_MEGABYTE)}`],
    ["repeated pairing flags", "--pairing-code ".repeat(ONE_MEGABYTE / 15)],
    ["repeated pairing parameters", "?pairing=".repeat(ONE_MEGABYTE / 9)],
    ["repeated web address starts", "https://".repeat(ONE_MEGABYTE / 8)],
    ["a long query with no value", `https://e.example/?${"a".repeat(FIVE_MEGABYTES)}`],
    ["repeated query credentials", `https://e.example/?${"token=x&".repeat(ONE_MEGABYTE / 8)}`],
    ["repeated loopback addresses", "ws://127.0.0.1:1/a/".repeat(ONE_MEGABYTE / 19)],
    ["a loopback address before a long hex run", `ws://localhost/${"a".repeat(FIVE_MEGABYTES)}g`],
    ["many runs just under the decode bound", `eyJ${"a".repeat(130_000)} `.repeat(38)],
    [
      "many key names in decoded runs",
      `${Buffer.from(`{${'"x":0,'.repeat(16_000)}`).toString("base64url")} `.repeat(40),
    ],
    [
      "quotes and backslashes in decoded runs",
      `${Buffer.from(`{"${'\\"'.repeat(40_000)}`).toString("base64url")} `.repeat(40),
    ],
    ["nested base64 JSON layers", `${nestBase64Json("x".repeat(1_000), 15)} `.repeat(60)],
    [
      "many short cursors",
      `${base64urlJson({ i: "i", g: 1, o: 2, k: "k" })} `.repeat(ONE_MEGABYTE / 40),
    ],
  ])("handles %s within the CPU-time limit at both levels", (_name, text) => {
    for (const redact of [redactText, redactContentText]) {
      const before = process.threadCpuUsage();

      redact(text);

      expect(threadCpuMillisecondsSince(before)).toBeLessThan(CPU_TIME_LIMIT_MS);
    }
  });

  /** The user and system CPU time this thread has used since `before`, in milliseconds. */
  function threadCpuMillisecondsSince(before: NodeJS.CpuUsage): number {
    const used = process.threadCpuUsage(before);
    return (used.user + used.system) / MICROSECONDS_PER_MILLISECOND;
  }
});
