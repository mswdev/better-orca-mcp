import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  REDACTED,
  REDACTION_BUDGET,
  type RedactionBudget,
  redactContentText,
  redactValue,
} from "./redaction.js";
import { LARGE_TEXTS, MUST_GO, MUST_SURVIVE, SHORT_ROWS } from "./test-support/redaction/corpus.js";
import {
  FAKE_OFFERS,
  fakePairingCode,
  fakePairingLink,
  wrapRows,
} from "./test-support/redaction/fake-offers.js";
import { FAKE_QR_TERMINAL_ROWS, FAKE_QR_UTF8_ROWS } from "./test-support/redaction/fake-qr.js";
import {
  FAKE_REGISTERED_SECRETS,
  randomRedactionInput,
  seededRandom,
} from "./test-support/redaction/random-text.js";
import {
  type ComparisonReport,
  clearSecretsInBoth,
  compareEachText,
  compareOnTexts,
  compareRows,
  compareValue,
  emptyReport,
  registerSecretsInBoth,
} from "./test-support/redaction/redactor-comparison.js";

/**
 * The redactor gives the same output as the copy of the one before it (`develop-redactor/`):
 * reading base64 runs without a callback per word changed what the work costs, not what it removes.
 */

/**
 * Whether to compare everything the acceptance asks for: a million random strings and every cut
 * of each fake code. Set `REDACTION_EQUALITY_FULL=1`; it takes minutes, so `npm test` runs less.
 */
const IS_FULL_RUN = process.env.REDACTION_EQUALITY_FULL === "1";

/** Random strings compared: fewer on an ordinary run. */
const FULL_RANDOM_STRINGS = 1_000_000;
const DEFAULT_RANDOM_STRINGS = 10_000;
const RANDOM_STRINGS = IS_FULL_RUN ? FULL_RANDOM_STRINGS : DEFAULT_RANDOM_STRINGS;

/** The longest cut at each start on an ordinary run, beyond the cuts to either end. */
const LONGEST_SHORT_CUT = 24;

/** The seed of the random strings; `REDACTION_EQUALITY_SEED` chooses another for a full run. */
const RANDOM_SEED = Number(process.env.REDACTION_EQUALITY_SEED ?? 1);

/** Time allowed for each random string, beyond the default limit of a test. */
const MILLISECONDS_PER_RANDOM_STRING = 2;
const DEFAULT_TEST_TIMEOUT_MS = 30_000;
const FULL_RUN_TEST_TIMEOUT_MS = 600_000;
const TEST_TIMEOUT_MS = IS_FULL_RUN ? FULL_RUN_TEST_TIMEOUT_MS : DEFAULT_TEST_TIMEOUT_MS;

/** The widths a screen may wrap a pairing link at, as the row tests use them. */
const NARROWEST_WIDTH = 1;
const WIDEST_WIDTH = 300;

/** Where Orca's recorded output fixtures live. */
const SOURCE_ROOT = new URL(".", import.meta.url).pathname;
const FIXTURE_DIRECTORIES = [
  "backend/cli/fixtures",
  "catalog/installed/fixtures",
  "policy/access/fixtures",
];

/** The fewest characters after `eyJ` that make base64 JSON, and either side of it. */
const JSON_BODY_LENGTHS = [14, 15, 16, 17, 18];

/** One character short of the 16 after `eyJ` that base64 JSON needs. */
const SHORT_OF_JSON = 15;

/** Where in a fake code the boundary cases take their pieces. */
const PIECE_OFFSET = 100;

/** Run lengths either side of the 12 characters a piece needs. */
const RUN_LENGTHS = [10, 11, 12, 13, 14];

/** Base64url of `ABCDEFGHIJKLMNOPQRSTUVWXYZ`, cut to each length the boundary cases need. */
const RUN_SOURCE = Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ").toString("base64url");

/** What may come before a run in the boundary cases. */
const LEADS = [
  ...["", " ", "x", "9", "x-", "x_", "x+", "x/", "-", "=", ".", "%3D", "%41", "%ee", "%4G", "%e"],
  ...["owr1_", "ss2.", "orca.linear.v1.", "AAAAAAAAAAA-", "AAAAAAAAAAAAAAAA_"],
];

/** What may come after a run in the boundary cases. */
const TAILS = [
  ...[
    "",
    " ",
    "\n",
    "=",
    "==",
    "==abc",
    `==eyJ${RUN_SOURCE}`,
    ".",
    ".x",
    ".x.y",
    ".x.=.",
    "=.c2ln",
  ],
  ...[`-eyJ${RUN_SOURCE}`, `_eyJ${RUN_SOURCE.slice(0, SHORT_OF_JSON)}`, "%3D", "&next=1"],
];

/** Base64url of a JSON object. */
function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

/** The runs the boundary cases put between a lead and a tail. */
function boundaryBodies(): string[] {
  const code = fakePairingCode(FAKE_OFFERS[0]);
  return [
    ...JSON_BODY_LENGTHS.map((length) => `eyJ${RUN_SOURCE.slice(0, length)}`),
    ...RUN_LENGTHS.map((length) => RUN_SOURCE.slice(0, length)),
    ...RUN_LENGTHS.map((length) => code.slice(PIECE_OFFSET, PIECE_OFFSET + length)),
    base64urlJson({ page: 2, cursor: "provider-cursor" }),
    base64urlJson({ token: "fake-token-value-0001" }),
    Buffer.from(JSON.stringify({ page: 2, note: "hello there" })).toString("base64"),
  ];
}

/** JSON objects, short and long, one holding a credential, for the white-space cases. */
const WHITE_SPACE_OBJECTS = [
  '{"a":1}',
  '{"page":2,"note":"hello there"}',
  '{"token":"fake-token-value-0001","page":2}',
];

/** What may follow a JSON object: JSON's own white space, and other text. */
const AFTER_OBJECT = ["\n", "  ", "\r\n", "\t", " \n\t\r ", "x", " trailing words", "}"];

/** How many characters to cut from the end of an object, so it is cut before it ends. */
const OBJECT_CUTS = [1, 2, 5];

/**
 * Base64 JSON whose decoded text ends in white space or other text after the object, or is cut
 * before the object ends, in both alphabets, alone and inside longer text: a random generator does
 * not make these, and they decide whether the decoded text is parsed at all.
 */
function whiteSpaceJsonTexts(): string[] {
  const payloads = WHITE_SPACE_OBJECTS.flatMap((object) => [
    ...AFTER_OBJECT.map((after) => `${object}${after}`),
    ...OBJECT_CUTS.map((cut) => object.slice(0, object.length - cut)),
    `{}${object}`,
  ]);
  const encoded = payloads.flatMap((payload) => [
    Buffer.from(payload).toString("base64"),
    Buffer.from(payload).toString("base64url"),
  ]);
  return encoded.flatMap((run) => [run, `see ${run} and more`, `x=${run}&next=1`]);
}

/** Orca's page cursors at the pinned commit, by prefix, with fake values (see their encoders). */
const CURSOR_PAYLOADS: readonly { prefix: string; payload: Record<string, unknown> }[] = [
  {
    prefix: "owr1_",
    payload: { v: 1, d: "ctx-1", s: "transcript", i: "source-1", p: 1200, c: "checkpoint-1" },
  },
  {
    prefix: "ss2.",
    payload: { v: 2, i: "incarnation-1", g: 3, r: 0, k: "AbCdEfGhIjKlMnOp", o: 40, hits: [] },
  },
  { prefix: "orca.linear.v1.", payload: { workspaceId: "workspace-1", cursor: "provider-cursor" } },
  { prefix: "", payload: { i: "incarnation-1", g: 3, o: 40, k: "AbCdEfGhIjKlMnOp" } },
];

/**
 * The cuts of a code that start at one place: every length on a full run, the short ones
 * otherwise (the cuts to either end are compared on their own).
 */
function cutsFrom(code: string, start: number): string[] {
  const longest = IS_FULL_RUN
    ? code.length - start
    : Math.min(LONGEST_SHORT_CUT, code.length - start);
  return Array.from({ length: longest }, (_unused, index) => code.slice(start, start + 1 + index));
}

/**
 * The budgets the redactor is compared at: its own, which no input here reaches; two row budgets
 * so small that the boundary falls inside most inputs, where a call over it must be withheld; and
 * a strict character budget that does the same.
 */
const BUDGETS: ReadonlyArray<readonly [string, RedactionBudget]> = [
  ["its own budget", REDACTION_BUDGET],
  ["a row budget of 3", { ...REDACTION_BUDGET, rows: 3 }],
  ["a row budget of 7", { ...REDACTION_BUDGET, rows: 7 }],
  ["a strict character budget of 64", { ...REDACTION_BUDGET, strictCharacters: 64 }],
];

/**
 * Expects a report with nothing different, and shows the first difference when there is one.
 * Under the redactor's own budget nothing is withheld; under a small one, something is.
 */
function expectNoDifferences(report: ComparisonReport): void {
  expect(report.differences).toEqual([]);
  if (report.budget === REDACTION_BUDGET) {
    expect(report.withheld).toBe(0);
  }
}

/**
 * Expects a comparison under a small budget to have met the boundary: some calls withheld, and
 * some redacted as before.
 */
function expectBoundaryInside(report: ComparisonReport): void {
  if (report.budget !== REDACTION_BUDGET) {
    expect(report.withheld).toBeGreaterThan(0);
    expect(report.withheld).toBeLessThan(report.calls);
  }
}

describe.each(BUDGETS)(
  "the redactor at %s, against the copy of the one before it",
  (_name, budget) => {
    beforeAll(() => {
      registerSecretsInBoth(FAKE_REGISTERED_SECRETS);
    });

    afterAll(() => {
      clearSecretsInBoth();
    });

    it(
      "gives the same output on the corpus",
      () => {
        const report = emptyReport(budget);
        const lines = [...MUST_SURVIVE.map(([, line]) => line), ...MUST_GO.map(([, line]) => line)];

        compareOnTexts(lines, report);
        compareEachText(
          LARGE_TEXTS.map(([, text]) => text),
          report,
        );
        compareRows(SHORT_ROWS, report);
        compareRows([...FAKE_QR_UTF8_ROWS, ...FAKE_QR_TERMINAL_ROWS], report);

        expectNoDifferences(report);
        expectBoundaryInside(report);
      },
      TEST_TIMEOUT_MS,
    );

    it("gives the same output on every recorded fixture, as text, rows, each line and values", () => {
      const report = emptyReport(budget);
      const files = FIXTURE_DIRECTORIES.flatMap((directory) =>
        readdirSync(join(SOURCE_ROOT, directory)).map((name) => join(SOURCE_ROOT, directory, name)),
      );

      for (const file of files) {
        const text = readFileSync(file, "utf8");
        compareEachText([text], report);
        compareRows(text.split("\n"), report);
        compareEachText(text.split("\n"), report);
        compareValue(JSON.parse(text), report);
      }

      expect(files.length).toBeGreaterThan(0);
      expectNoDifferences(report);
      expectBoundaryInside(report);
    });

    it("gives the same output at every lead, length and tail around the thresholds", () => {
      const texts = LEADS.flatMap((lead) =>
        boundaryBodies().flatMap((body) => TAILS.map((tail) => `${lead}${body}${tail}`)),
      );

      const report = compareOnTexts(texts, emptyReport(budget));

      expectNoDifferences(report);
    });

    it("gives the same output on base64 JSON with white space or text after it, or cut short", () => {
      const report = compareOnTexts(whiteSpaceJsonTexts(), emptyReport(budget));

      expectNoDifferences(report);
    });

    it.each(FAKE_OFFERS)(
      "gives the same output on the cuts of $name",
      (fake) => {
        const code = fakePairingCode(fake);
        const texts: string[] = [];
        for (let start = 0; start < code.length; start += 1) {
          texts.push(cutsFrom(code, start).join(" "), code.slice(0, start + 1), code.slice(start));
        }

        const report = compareEachText(texts, emptyReport(budget));

        expectNoDifferences(report);
      },
      TEST_TIMEOUT_MS,
    );

    it.each(FAKE_OFFERS)("gives the same output on every wrap of $name", (fake) => {
      const report = emptyReport(budget);
      const text = `$ orca pair: ${fakePairingLink(fake)} done`;

      for (let width = NARROWEST_WIDTH; width <= WIDEST_WIDTH; width += 1) {
        const rows = wrapRows(text, width);
        compareRows(rows, report);
        compareOnTexts([rows.join("\n")], report);
      }

      expectNoDifferences(report);
      expectBoundaryInside(report);
    });

    it(
      `gives the same output on ${RANDOM_STRINGS} random strings`,
      () => {
        const random = seededRandom(RANDOM_SEED);
        const texts = Array.from({ length: RANDOM_STRINGS }, () => randomRedactionInput(random));

        const report = compareOnTexts(texts, emptyReport(budget));

        expectNoDifferences(report);
        expect(report.changed.content).toBeGreaterThan(RANDOM_STRINGS / 2);
        expect(report.changed.content).toBeLessThan(RANDOM_STRINGS);
        expectBoundaryInside(report);
      },
      Math.max(TEST_TIMEOUT_MS, RANDOM_STRINGS * MILLISECONDS_PER_RANDOM_STRING),
    );
  },
);

describe.each(CURSOR_PAYLOADS)("a page cursor that starts '$prefix'", ({ prefix, payload }) => {
  const clean = `${prefix}${base64urlJson(payload)}`;
  const holdingCredential = `${prefix}${base64urlJson({ ...payload, accessToken: "fake-access-token-0001" })}`;

  it("is kept whole when it holds no credential, removed when it does, as before", () => {
    const report = emptyReport();

    compareOnTexts([clean, holdingCredential], report);
    compareValue({ nextPageToken: clean, pageToken: holdingCredential }, report);

    expectNoDifferences(report);
    expect(redactContentText(clean)).toBe(clean);
    expect(redactValue({ nextPageToken: clean }, "content")).toEqual({ nextPageToken: clean });
    expect(redactContentText(holdingCredential)).toBe(`${prefix}${REDACTED}`);
  });
});
