/**
 * Registered secrets are removed before any other rule reads the text: whole, in each written
 * form, and cut by row breaks. A rule that ran first could take part of one, such as a credential's
 * quoted value that ends on a quote inside the secret, or the narrow-row rule joining the secret's
 * last word to the rows after it, and nothing would recognise the rest.
 */
import { afterEach, describe, expect, it } from "vitest";
import { splitRows } from "./redaction/row-breaks.js";
import { writtenForms } from "./redaction/secret-forms.js";
import {
  clearSecretValues,
  MIN_REGISTERED_SECRET_LENGTH,
  REDACTED,
  type RedactionLevel,
  redactLines,
  registerSecretValues,
} from "./redaction.js";
import {
  type RandomSource,
  randomRedactionInput,
  seededRandom,
} from "./test-support/redaction/random-text.js";

const LEVELS: readonly RedactionLevel[] = ["strict", "content"];

/** An operator's password may hold quotes, spaces and punctuation. */
const QUOTED_SECRET = 'pass "word" with spaces & more';

/** Every row break, `\r\n` as one. */
const ROW_BREAKS = ["\n", "\r\n", "\r", "\v", "\f", "\u0085", "\u2028", "\u2029"];

/** Whether a text shows `length` or more consecutive characters of a string. */
function showsRunOf(text: string, secret: string, length: number): boolean {
  for (let start = 0; start + length <= secret.length; start += 1) {
    if (text.includes(secret.slice(start, start + length))) {
      return true;
    }
  }
  return false;
}

/** A text with its row breaks taken out, so the parts of a cut secret would join again. */
function withoutRowBreaks(text: string): string {
  return splitRows(text).rows.join("");
}

/** The secret and every form it is registered in. */
function registeredStringsOf(secret: string): string[] {
  return [secret, ...writtenForms(secret)];
}

/** Whether the redacted lines show 12 or more consecutive characters of a secret or its forms. */
function showsSecret(outputs: readonly string[], secret: string): boolean {
  const joined = outputs.map(withoutRowBreaks).join("");
  return registeredStringsOf(secret).some((written) =>
    showsRunOf(joined, written, MIN_REGISTERED_SECRET_LENGTH),
  );
}

describe("registered secrets go before every other rule", () => {
  afterEach(() => {
    clearSecretValues();
  });

  const jsonForm = JSON.stringify(QUOTED_SECRET).slice(1, -1);
  const [head, tail] = [QUOTED_SECRET.slice(0, 9), QUOTED_SECRET.slice(9)];

  it.each([
    [
      "a credential's quoted value opened before it, a vertical tab in the value",
      `password:"x\vy ${QUOTED_SECRET} z`,
    ],
    ["narrow rows after it, ending in a carriage return", `${QUOTED_SECRET}mFdWUtQ\nk\r`],
    ["narrow rows after it, ending in a line feed", `${QUOTED_SECRET}mFdWUtQ\nk\n`],
    ["its JSON-escaped form after a carriage return in a quoted value", `Cookie:"a\r${jsonForm} z`],
    ["its JSON-escaped form after a line feed in a quoted value", `Cookie:"a\n${jsonForm} z`],
    [
      "cut twice by line separators in a credential's open quoted value",
      `token="k\u2028${head}\u2028${tail} z`,
    ],
  ])("is not cut short by another rule: %s", (_name, text) => {
    registerSecretValues([QUOTED_SECRET]);

    const shown = LEVELS.map((level) => redactLines([text], level));

    expect(shown.map((outputs) => showsSecret(outputs, QUOTED_SECRET))).toEqual([false, false]);
  });
});

/**
 * Secrets with spaces, quotes, punctuation and backslashes, and a plain token. Each holds `Zq9`,
 * which the random text never writes, so a part of one cannot appear there by chance.
 */
const PLANTED_SECRETS = [
  'Zq9 "wörd" with spaces & more!',
  "it's 'Zq9' x=1; y=2, ok?",
  "Zq9tqkenVALUE0123456789fedcbaGH",
  "C:\\Zq9\\path with\\back slashes",
  "Zq9%+/=?&#plus_signs-and.dots",
];

/** How many random texts get a planted secret, their seed, and time for a slow runner. */
const PLANTED_TEXTS = 10_000;
const PLANTED_SEED = 7;
const PLANTED_TIMEOUT_MS = 60_000;

/** One chance in two. */
const HALF = 0.5;

/** The most row breaks that cut one planted secret. */
const MOST_CUTS = 3;

/** The most narrow rows put beside a planted secret, and the widest of them. */
const MOST_NARROW_ROWS = 4;
const WIDEST_NARROW_ROW = 11;

/**
 * A part of a cut secret this long appears in no other part of the text by chance, so it must not
 * appear in the output: a cut secret goes from every row it touches.
 */
const DISTINCT_PART_LENGTH = 6;

/** What may come just before a planted secret: credential keys and open quotes. */
const LEADS = [
  'password="',
  "token='",
  '"deviceToken": "',
  "Cookie: ",
  "Authorization: Bearer ",
  "--pairing-code ",
  "note=",
  '"',
  "'",
];

/** Characters of base64 runs, for narrow rows. */
const RUN_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** A planted secret, the lines it was planted in, and its parts between the breaks that cut it. */
interface Plant {
  readonly secret: string;
  readonly parts: readonly string[];
  readonly lines: readonly string[];
}

/** One item of a list, chosen at random. */
function pick<T>(random: RandomSource, items: readonly T[]): T {
  return items[Math.floor(random() * items.length)];
}

/** A whole number from 1 to `most`, chosen at random. */
function upTo(random: RandomSource, most: number): number {
  return 1 + Math.floor(random() * most);
}

/** A few rows too narrow to hold a 12-character piece, each after a row break. */
function narrowRows(random: RandomSource): string {
  let text = "";
  for (let row = upTo(random, MOST_NARROW_ROWS); row > 0; row -= 1) {
    const width = upTo(random, WIDEST_NARROW_ROW);
    const characters = Array.from({ length: width }, () => pick(random, [...RUN_CHARACTERS]));
    text += pick(random, ROW_BREAKS) + characters.join("");
  }
  return text;
}

/** What the generator puts beside a planted secret. */
const CONTEXTS: readonly ((random: RandomSource) => string)[] = [
  () => "",
  (random) => pick(random, LEADS),
  (random) => narrowRows(random),
  (random) => pick(random, ROW_BREAKS),
  (random) => randomRedactionInput(random),
];

/** Two contexts, one after the other. */
function context(random: RandomSource): string {
  return pick(random, CONTEXTS)(random) + pick(random, CONTEXTS)(random);
}

/** A written string whole, or cut at one to three places chosen at random. */
function partsOf(random: RandomSource, written: string): string[] {
  if (random() < HALF) {
    return [written];
  }
  const cuts = new Set<number>();
  for (let count = upTo(random, MOST_CUTS); count > 0; count -= 1) {
    cuts.add(upTo(random, written.length - 1));
  }
  const ends = [...cuts].sort((first, second) => first - second);
  return [0, ...ends].map((start, index) => written.slice(start, ends[index] ?? written.length));
}

/**
 * A registered secret planted in random text with credential keys, open quotes and narrow rows
 * around it: as written or in one of its forms, whole or cut by row breaks inside one string or
 * across consecutive lines.
 */
function plantedLines(random: RandomSource): Plant {
  const secret = pick(random, PLANTED_SECRETS);
  const parts = partsOf(random, pick(random, registeredStringsOf(secret)));
  const [before, after] = [context(random), context(random)];
  const last = parts.length - 1;
  if (last > 0 && random() < HALF) {
    const middle = parts.slice(1, last);
    return { secret, parts, lines: [before + parts[0], ...middle, parts[last] + after] };
  }
  const cut = parts.map((part, index) => (index === 0 ? part : pick(random, ROW_BREAKS) + part));
  return { secret, parts, lines: [before + cut.join("") + after] };
}

/** The parts of a cut secret long enough to tell apart, that the output still shows. */
function partsShown(plant: Plant, outputs: readonly string[]): string[] {
  const shown = outputs.join("\n");
  return plant.parts.filter((part) => part.length >= DISTINCT_PART_LENGTH && shown.includes(part));
}

describe("a registered secret planted in random text", () => {
  afterEach(() => {
    clearSecretValues();
  });

  it(
    "never shows 12 consecutive characters of the secret or a form, nor a part of a cut one",
    () => {
      registerSecretValues(PLANTED_SECRETS);
      const random = seededRandom(PLANTED_SEED);
      const plants = Array.from({ length: PLANTED_TEXTS }, () => plantedLines(random));

      const failures = plants.flatMap((plant, index) =>
        LEVELS.filter((level) => {
          const outputs = redactLines(plant.lines, level);
          return showsSecret(outputs, plant.secret) || partsShown(plant, outputs).length > 0;
        }).map((level) => `${level}, text ${index}`),
      );

      expect(failures).toEqual([]);
    },
    PLANTED_TIMEOUT_MS,
  );
});

/** A fake secret 30 characters long, so its base64 has no padding and joins a longer run cleanly. */
const UNPADDED_SECRET = "fake-registered-secret-0001234";

describe("what stays beside a removed piece, kept on purpose", () => {
  afterEach(() => {
    clearSecretValues();
  });

  it("keeps the rest of a word after a piece and the text glued to it, past an `=`", () => {
    // The piece and its glue go; the row now starts with the marker, so the row before takes
    // nothing more from it, as for a piece with nothing glued to it.
    const text = "CNjQiOiJBVlZ\nWFlQMkV1bTdUY1MySEhWd3RFZVJ3PSJ9st=9aae6859";

    const shown = LEVELS.map((level) => redactLines([text], level));

    expect(shown).toEqual(Array(LEVELS.length).fill([`${REDACTED}\n${REDACTED}=9aae6859`]));
  });

  it("keeps up to 11 characters of a longer base64 run either side of a secret's base64", () => {
    // The form goes exactly; the base64 of other text either side is too short to judge alone.
    registerSecretValues([UNPADDED_SECRET]);
    const [left, right] = ["plainw", "ordsxy"].map((text) => Buffer.from(text).toString("base64"));
    const text = `see ${left}${Buffer.from(UNPADDED_SECRET).toString("base64")}${right} end`;

    const shown = LEVELS.map((level) => redactLines([text], level));

    expect(shown).toEqual(Array(LEVELS.length).fill([`see ${left}${REDACTED}${right} end`]));
  });

  it("keeps a longer base64 run beside a secret's base64 when the rules keep it as a run of its own", () => {
    // Base64 JSON with no credential key, such as a page cursor, is kept in a tool result at any
    // length; the strict level removes all base64 JSON.
    registerSecretValues([UNPADDED_SECRET]);
    const cursor = Buffer.from('{"offset":120,"sort":"date","q":"x"}').toString("base64");
    const text = `see ${cursor}${Buffer.from(UNPADDED_SECRET).toString("base64")} end`;

    const shown = LEVELS.map((level) => redactLines([text], level));

    expect(shown).toEqual([[`see ${REDACTED}${REDACTED} end`], [`see ${cursor}${REDACTED} end`]]);
  });
});
