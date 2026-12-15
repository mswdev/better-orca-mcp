import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clearSecretValues,
  type FieldSplits,
  REDACTED,
  REDACTION_BUDGET,
  type RedactionBudget,
  redactFieldByField,
  redactValue,
  registerSecretValues,
  WITHHELD,
  WITHHELD_TOO_LONG,
} from "./redaction.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
  wrapRows,
} from "./test-support/redaction/fake-offers.js";
import { FAKE_QR_UTF8_ROWS } from "./test-support/redaction/fake-qr.js";
import { FAKE_REGISTERED_SECRETS } from "./test-support/redaction/random-text.js";

/** The splits an audit record uses: each argument, and each flag and parameter, on its own. */
const ARGUMENT_SPLITS: FieldSplits = new Map([
  [
    "args",
    new Map([
      ["flags", new Map()],
      ["params", new Map()],
    ]),
  ],
]);

/** A pairing link, and the same link wrapped across the strings of one list. */
const LINK = fakePairingLink(FAKE_OFFERS[0]);
const WRAPPED_LINK = wrapRows(LINK, 20);

/** A small budget, so the boundary falls inside short fields. */
const SMALL_BUDGET: RedactionBudget = { rows: 4, strictCharacters: 64 };

/** The envelope of an audit record of a call, as this server writes it. */
const ENVELOPE = {
  time: "2026-01-02T03:04:05.006Z",
  event: "decision",
  callId: "call-1",
  client: { id: "client-1", scheme: "oauth", name: "Test client" },
  tool: "orca_terminal_send",
  target: "alpha",
  operation: "cli:terminal send",
  class: "exec",
  decision: "allowed",
};

/** Records and log lines that hold every kind of secret the redactor reads across fields for. */
const SAME_OUTPUT_CASES: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  [
    "a secret in an argument",
    { ...ENVELOPE, args: { kind: "cli", positionals: [`paste ${LINK}`], flags: { note: LINK } } },
  ],
  ["a credential-named key at the top level", { ...ENVELOPE, token: "fake-token-value" }],
  [
    "a credential-named key inside the arguments",
    { ...ENVELOPE, args: { kind: "rpc", password: "fake-password", params: {} } },
  ],
  [
    "a credential-named key two and three levels down",
    {
      ...ENVELOPE,
      args: { kind: "rpc", params: { apiKey: "fake-key", auth: { secret: ["a", { x: "b" }] } } },
    },
  ],
  [
    "a registered secret",
    { ...ENVELOPE, args: { kind: "cli", positionals: [FAKE_REGISTERED_SECRETS[0]], flags: {} } },
  ],
  [
    "an array of strings in an argument, read as rows",
    { ...ENVELOPE, args: { kind: "rpc", params: { rows: FAKE_QR_UTF8_ROWS } } },
  ],
  [
    "a pairing link wrapped across the strings of one list",
    {
      ...ENVELOPE,
      args: { kind: "cli", positionals: WRAPPED_LINK, flags: { lines: WRAPPED_LINK } },
    },
  ],
  [
    "a log line with a link in its message and an error",
    { level: 30, time: 1, msg: `paste ${LINK}`, err: { message: LINK, stack: WRAPPED_LINK } },
  ],
];

describe("redactFieldByField", () => {
  beforeAll(() => {
    registerSecretValues(FAKE_REGISTERED_SECRETS);
  });

  afterAll(() => {
    clearSecretValues();
  });

  it.each(SAME_OUTPUT_CASES)(
    "gives what one call over the whole object gives: %s",
    (_n, fields) => {
      const whole = redactValue(fields);

      expect(redactFieldByField(fields, ARGUMENT_SPLITS)).toEqual(whole);
      expect(redactFieldByField(fields)).toEqual(whole);
      expect(JSON.stringify(whole)).not.toContain(LINK);
    },
  );

  it("keeps no piece of a pairing code wrapped across a list", () => {
    const fields = { args: { kind: "cli", positionals: WRAPPED_LINK } };

    const redacted = redactFieldByField(fields, ARGUMENT_SPLITS);

    expect(findKeptPiece([JSON.stringify(redacted)], fakePairingCode(FAKE_OFFERS[0]))).toBe(
      undefined,
    );
  });

  it("withholds only the field over the row budget, under its own key", () => {
    const fields = { msg: "ok", note: "a\nb\nc\nd\ne", args: { kind: "cli", flags: { x: "1" } } };

    const redacted = redactFieldByField(fields, ARGUMENT_SPLITS, SMALL_BUDGET);

    expect(redacted).toEqual({
      msg: "ok",
      note: WITHHELD,
      args: { kind: "cli", flags: { x: "1" } },
    });
  });

  it("withholds only the argument over the character budget, one level down", () => {
    const long = "x".repeat(SMALL_BUDGET.strictCharacters);
    const fields = { msg: "ok", args: { kind: "rpc", params: { long, short: "kept" } } };

    const redacted = redactFieldByField(fields, ARGUMENT_SPLITS, SMALL_BUDGET);

    expect(redacted).toEqual({
      msg: "ok",
      args: { kind: "rpc", params: { long: WITHHELD_TOO_LONG, short: "kept" } },
    });
  });

  it("withholds a field whose own key is over the budget under the marker", () => {
    const fields = { msg: "ok", "a\nb\nc\nd\ne": 1 };

    expect(redactFieldByField(fields, ARGUMENT_SPLITS, SMALL_BUDGET)).toEqual({
      msg: "ok",
      [WITHHELD]: WITHHELD,
    });
  });

  it("redacts a field named for splitting whole when it is not an object", () => {
    const fields = { args: `see ${LINK}` };

    expect(redactFieldByField(fields, ARGUMENT_SPLITS)).toEqual({ args: `see ${REDACTED}` });
  });

  it("keeps a field named __proto__ from parsed JSON as its own field, redacted", () => {
    const fields = JSON.parse('{"msg":"ok","__proto__":{"token":"fake-token-value"}}');

    const redacted = redactFieldByField(fields, ARGUMENT_SPLITS);

    expect(redacted).toEqual(redactValue(fields));
    expect(JSON.stringify(redacted)).toBe(`{"msg":"ok","__proto__":{"token":"${REDACTED}"}}`);
    expect(Object.getPrototypeOf(redacted)).toBe(Object.prototype);
  });

  it("uses the redactor's own budget by default", () => {
    const fields = { msg: "ok", note: "\n".repeat(REDACTION_BUDGET.rows) };

    expect(redactFieldByField(fields)).toEqual({ msg: "ok", note: WITHHELD });
  });
});
