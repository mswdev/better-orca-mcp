import { afterEach, describe, expect, it } from "vitest";
import {
  clearSecretValues,
  isCredentialKey,
  REDACTED,
  type RedactionLevel,
  redactContentText,
  redactLiteralValues,
  redactText,
  redactValue,
  registerSecretValues,
} from "./redaction.js";

/** A pairing code built the way Orca's `encodePairingOffer` builds one, from fake values. */
function fakePairingCode(): string {
  const offer = {
    v: 2,
    endpoint: "ws://orca.example.com:6768",
    deviceToken: "fake-device-token-for-tests",
    publicKeyB64: "ZmFrZS1wdWJsaWMta2V5LWZvci10ZXN0cw",
  };
  return Buffer.from(JSON.stringify(offer)).toString("base64url");
}

const CODE = fakePairingCode();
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
  /** Time limit per input: linear runs take milliseconds; a quadratic run takes minutes. */
  const TIME_LIMIT_MS = 2_000;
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
  ])("handles %s within the time limit at both levels", (_name, text) => {
    for (const redact of [redactText, redactContentText]) {
      const started = performance.now();

      redact(text);

      expect(performance.now() - started).toBeLessThan(TIME_LIMIT_MS);
    }
  });
});
