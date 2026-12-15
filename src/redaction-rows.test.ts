import { afterEach, describe, expect, it } from "vitest";
import {
  clearSecretValues,
  MIN_REGISTERED_SECRET_LENGTH,
  REDACTED,
  type RedactionLevel,
  redactContentText,
  redactLines,
  redactText,
  redactValue,
  registerSecretValues,
} from "./redaction.js";
import {
  deviceTokenCharactersIn,
  FAKE_OFFERS,
  type FakeOffer,
  FOREIGN_CHARACTER_OFFERS,
  FOREIGN_OFFER_REMOVED_CUT_LENGTH,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
  HOSTILE_DEVICE_ID_OFFER,
  KEPT_PIECE_LENGTH,
  wrapRows,
} from "./test-support/redaction/fake-offers.js";
import { FAKE_QR_TERMINAL_ROWS, FAKE_QR_UTF8_ROWS } from "./test-support/redaction/fake-qr.js";

const NARROWEST_WIDTH = 1;
const WIDEST_WIDTH = 300;
const LEVELS = ["strict", "content"] as const;

/**
 * Time for a test that redacts every cut of a code: about 1 s on a laptop and up to 8 s on a
 * shared CI runner under coverage, so the 5 s default is too tight.
 */
const EVERY_CUT_TIMEOUT_MS = 30_000;

/**
 * Every offer the redactor must remove from a wrapped screen. Not {@link HOSTILE_DEVICE_ID_OFFER}:
 * rows of its device id are kept, a named hole pinned below.
 */
const EVERY_OFFER: readonly FakeOffer[] = [...FAKE_OFFERS, ...FOREIGN_CHARACTER_OFFERS];

/**
 * Prefix and suffix cuts are wrapped at every width, for every this-many-th length: a prime, so
 * the lengths fall at every place in a base64 group. Every length is too slow for a unit test.
 */
const WRAPPED_CUT_LENGTH_STEP = 29;

/**
 * The longest cut of a {@link FOREIGN_CHARACTER_OFFERS} code each level keeps: pinned, so a change
 * that moves this named hole shows here. The strict level's patterns take one more.
 */
const FOREIGN_LONGEST_KEPT_CUT: Readonly<Record<RedactionLevel, number>> = {
  strict: FOREIGN_OFFER_REMOVED_CUT_LENGTH - 2,
  content: FOREIGN_OFFER_REMOVED_CUT_LENGTH - 1,
};

/**
 * The most device-token characters a kept cut of a {@link FOREIGN_CHARACTER_OFFERS} code holds: the
 * token follows the endpoint, so a cut that judges too little of the endpoint can reach into it.
 */
const MOST_TOKEN_CHARACTERS_KEPT_BESIDE_A_FOREIGN_ONE = 1;

/** The longest cut of {@link HOSTILE_DEVICE_ID_OFFER}'s code the redactor keeps: pinned, as above. */
const HOSTILE_LONGEST_KEPT_CUT = 224;

/** One cut of a code: `[start, end)`. */
type Cut = readonly [number, number];

/**
 * Every cut of a code at least `shortest` characters long that a level keeps. Each start's cuts are
 * redacted together, a space apart: the same runs, far fewer calls.
 */
function keptCuts(code: string, shortest: number, level: RedactionLevel): Cut[] {
  const kept: Cut[] = [];
  for (let start = 0; start + shortest <= code.length; start += 1) {
    const cuts: string[] = [];
    for (let end = start + shortest; end <= code.length; end += 1) {
      cuts.push(code.slice(start, end));
    }
    const redacted = redactLines([cuts.join(" ")], level)[0].split(" ");
    kept.push(...keptOf(redacted, start, shortest));
  }
  return kept;
}

/** The cuts from one start that a redaction did not replace with the marker. */
function keptOf(redacted: readonly string[], start: number, shortest: number): Cut[] {
  return redacted.flatMap((cut, index): Cut[] =>
    cut === REDACTED ? [] : [[start, start + shortest + index]],
  );
}

/** The longest of some cuts, 0 for none. */
function longestOf(cuts: readonly Cut[]): number {
  return Math.max(0, ...cuts.map(([start, end]) => end - start));
}

/** The prefix and suffix cuts of a code at least `shortest` long, every step-th length. */
function prefixAndSuffixCuts(code: string, shortest: number): string[] {
  const cuts: string[] = [];
  for (let length = shortest; length <= code.length; length += WRAPPED_CUT_LENGTH_STEP) {
    cuts.push(code.slice(0, length), code.slice(code.length - length));
  }
  return cuts;
}

/** Whether a level keeps a piece of a code from any cut wrapped at any width from 1 to 300. */
function keepsWrappedCut(cuts: readonly string[], code: string, level: RedactionLevel): string[] {
  const failures: string[] = [];
  for (let width = NARROWEST_WIDTH; width <= WIDEST_WIDTH; width += 1) {
    const kept = cuts.filter((cut) =>
      findKeptPiece(redactLines(wrapRows(cut, width), level), code),
    );
    failures.push(...kept.map((cut) => `${cut.length} characters at width ${width}`));
  }
  return failures;
}

/** Base64url JSON, as Orca's page cursors are encoded. */
function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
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

afterEach(() => {
  clearSecretValues();
});

/** The rows from the first one that starts inside the code: the link's own row scrolled away. */
function rowsFromInsideCode(rows: readonly string[], codeStart: number, width: number): string[] {
  return rows.filter((_row, index) => index * width >= codeStart);
}

describe.each(EVERY_OFFER)("$name, wrapped by a screen", (fake) => {
  const code = fakePairingCode(fake);
  const text = `Pair with: ${fakePairingLink(fake)} to pair`;
  const codeStart = text.indexOf(code);

  it("keeps no piece of the code in any row, at every width, at both levels", () => {
    for (let width = NARROWEST_WIDTH; width <= WIDEST_WIDTH; width += 1) {
      const rows = wrapRows(text, width);
      for (const level of LEVELS) {
        expect(findKeptPiece(redactLines(rows, level), code), `width ${width}`).toBeUndefined();
      }
    }
  });

  it("keeps no piece of the code without the link's first row, at every width", () => {
    for (let width = NARROWEST_WIDTH; width <= WIDEST_WIDTH; width += 1) {
      const rows = rowsFromInsideCode(wrapRows(text, width), codeStart, width);
      for (const level of LEVELS) {
        expect(findKeptPiece(redactLines(rows, level), code), `width ${width}`).toBeUndefined();
      }
    }
  });

  it("removes the code from every row it touches, even its last few characters", () => {
    for (let width = NARROWEST_WIDTH; width <= WIDEST_WIDTH; width += 1) {
      const firstRow = Math.floor(codeStart / width);
      const lastRow = Math.floor((codeStart + code.length - 1) / width);
      for (const level of LEVELS) {
        const redacted = redactLines(wrapRows(text, width), level);
        expect(redacted[firstRow], `width ${width}`).toMatch(/\[redacted\]$/);
        expect(redacted.slice(firstRow + 1, lastRow).every((row) => row === REDACTED)).toBe(true);
        expect(redacted[lastRow], `width ${width}`).toMatch(/^\[redacted\]/);
      }
    }
  });

  it("removes the code wrapped inside one string with line breaks", () => {
    const wrapped = wrapRows(text, NARROWEST_WIDTH + 1).join("\n");

    expect(findKeptPiece([redactContentText(wrapped)], code)).toBeUndefined();
  });
});

describe.each(FAKE_OFFERS)("$name, cut at both ends", (fake) => {
  const code = fakePairingCode(fake);

  it.each(LEVELS)(
    "removes every cut of 12 characters or more at the %s level",
    (level) => {
      expect(keptCuts(code, KEPT_PIECE_LENGTH, level)).toEqual([]);
    },
    EVERY_CUT_TIMEOUT_MS,
  );

  it.each(LEVELS)(
    "removes every prefix and suffix cut wrapped at every width, at the %s level",
    (level) => {
      const cuts = prefixAndSuffixCuts(code, KEPT_PIECE_LENGTH);

      expect(keepsWrappedCut(cuts, code, level)).toEqual([]);
    },
    EVERY_CUT_TIMEOUT_MS,
  );

  it("removes a cut wherever it sits in a line, at both levels", () => {
    const cut = code.slice(101, 160);
    for (const line of [`snippet …${cut}… more`, `"${cut}"`, `x=${cut}&y=1`, `[${cut}]`]) {
      expect(findKeptPiece([redactText(line), redactContentText(line)], code)).toBeUndefined();
    }
  });
});

describe.each(FOREIGN_CHARACTER_OFFERS)("$name, cut at both ends", (fake) => {
  const code = fakePairingCode(fake);

  it.each(LEVELS)(
    "removes every cut of the stated length or more, and keeps at most one device-token character, at the %s level",
    (level) => {
      const kept = keptCuts(code, KEPT_PIECE_LENGTH, level);

      expect(longestOf(kept)).toBeLessThan(FOREIGN_OFFER_REMOVED_CUT_LENGTH);
      expect(
        Math.max(...kept.map(([start, end]) => deviceTokenCharactersIn(fake, start, end))),
      ).toBeLessThanOrEqual(1);
    },
    EVERY_CUT_TIMEOUT_MS,
  );

  it.each(LEVELS)(
    "removes every prefix and suffix cut of the stated length wrapped at every width, at the %s level",
    (level) => {
      const cuts = prefixAndSuffixCuts(code, FOREIGN_OFFER_REMOVED_CUT_LENGTH);

      expect(keepsWrappedCut(cuts, code, level)).toEqual([]);
    },
    EVERY_CUT_TIMEOUT_MS,
  );
});

describe("what the redactor still keeps of a pairing code (named holes, pinned)", () => {
  it.each(LEVELS)(
    "keeps a cut just shorter than the stated length around a foreign character, holding at most one device-token character, at the %s level",
    (level) => {
      const keptByOffer = FOREIGN_CHARACTER_OFFERS.map((fake) => ({
        fake,
        kept: keptCuts(fakePairingCode(fake), KEPT_PIECE_LENGTH, level),
      }));
      const tokenCharacters = keptByOffer.flatMap(({ fake, kept }) =>
        kept.map(([start, end]) => deviceTokenCharactersIn(fake, start, end)),
      );

      expect(longestOf(keptByOffer.flatMap(({ kept }) => kept))).toBe(
        FOREIGN_LONGEST_KEPT_CUT[level],
      );
      expect(Math.max(0, ...tokenCharacters)).toBe(MOST_TOKEN_CHARACTERS_KEPT_BESIDE_A_FOREIGN_ONE);
    },
    EVERY_CUT_TIMEOUT_MS,
  );

  it.each(LEVELS)(
    "keeps cuts around a hostile paired device id, none holding a device-token character, at the %s level",
    (level) => {
      const kept = keptCuts(fakePairingCode(HOSTILE_DEVICE_ID_OFFER), KEPT_PIECE_LENGTH, level);

      expect(longestOf(kept)).toBe(HOSTILE_LONGEST_KEPT_CUT);
      expect(
        kept.filter(
          ([start, end]) => deviceTokenCharactersIn(HOSTILE_DEVICE_ID_OFFER, start, end) > 0,
        ),
      ).toEqual([]);
    },
    EVERY_CUT_TIMEOUT_MS,
  );

  it.each(LEVELS)("keeps a piece with a 20-character word glued to it at the %s level", (level) => {
    const code = fakePairingCode(FAKE_OFFERS[0]);
    const piece = code.slice(100, 140);

    expect(redactLines([`WaitingForThePairing${piece}`], level)[0]).toContain(piece);
  });
});

describe("a pairing code the redactor sees only in part", () => {
  const code = fakePairingCode(FAKE_OFFERS[0]);

  it("removes a code cut exactly around its host descriptor, which parses as JSON", () => {
    const descriptor = Buffer.from(
      JSON.stringify((FAKE_OFFERS[0].offer as { hostDescriptor: unknown }).hostDescriptor),
    ).toString("base64url");

    expect(redactContentText(`seen: ${descriptor}`)).toBe(`seen: ${REDACTED}`);
  });

  it("removes a code after a percent-encoded equals sign", () => {
    expect(redactContentText(`pair%3Fcode%3D${code}`)).not.toContain(code.slice(0, 20));
  });

  it("removes a code straight after base64url punctuation", () => {
    expect(redactContentText(`x-${code}`)).toBe(`x-${REDACTED}`);
  });
});

describe("a QR code drawn in text", () => {
  it.each([
    ["the terminal drawing", FAKE_QR_TERMINAL_ROWS],
    ["the UTF-8 drawing", FAKE_QR_UTF8_ROWS],
  ])("removes every drawn row of %s, as rows or as one string", (_name, rows) => {
    for (const level of LEVELS) {
      const asRows = redactLines(rows, level);
      const asText = redactLines([rows.join("\n")], level)[0].split("\n");
      for (const redacted of [asRows, asText]) {
        expect(redacted.filter((row) => /[▀▄█]/.test(row))).toEqual([]);
      }
    }
  });

  it("keeps a progress bar", () => {
    const bar = "████████████        ";

    expect(redactLines(["building", bar, "done"], "content")).toEqual(["building", bar, "done"]);
  });
});

describe("a registered secret across a row break", () => {
  const SECRET = "fake-registered-secret-0001";

  it("is removed from both rows, at both levels", () => {
    registerSecretValues([SECRET]);
    const rows = [`token ${SECRET.slice(0, 9)}`, `${SECRET.slice(9)} end`];

    for (const level of LEVELS) {
      const redacted = redactLines(rows, level);
      expect(redacted.join("")).not.toContain(SECRET.slice(0, 9));
      expect(redacted.join("")).not.toContain(SECRET.slice(9));
    }
  });
});

describe("redactLines", () => {
  it("returns one string for each line, with its own line breaks", () => {
    const lines = ["one\ntwo", "", "three"];

    expect(redactLines(lines)).toEqual(lines);
  });

  it("returns nothing for no lines", () => {
    expect(redactLines([])).toEqual([]);
  });

  it("is idempotent, so a backend and a tool can both redact the same rows", () => {
    const fake = FAKE_OFFERS[1];
    const rows = [...wrapRows(`see ${fakePairingLink(fake)} now`, 37), ...FAKE_QR_UTF8_ROWS];

    for (const level of LEVELS) {
      const once = redactLines(rows, level);
      expect(redactLines(once, level)).toEqual(once);
    }
  });
});

describe("redactValue on arrays", () => {
  const code = fakePairingCode(FAKE_OFFERS[2]);
  const rows = wrapRows(fakePairingLink(FAKE_OFFERS[2]), 40);

  it("reads consecutive strings as rows, at both levels", () => {
    for (const level of LEVELS) {
      const redacted = redactValue({ terminal: { tail: rows } }, level) as {
        terminal: { tail: string[] };
      };
      expect(findKeptPiece(redacted.terminal.tail, code)).toBeUndefined();
    }
  });

  it("reads strings either side of another item as separate texts", () => {
    const value = ["note: eyJ2IjoyLCJlbmRwb2lu", 7, "next", { a: "b" }, "last"];

    expect(redactValue(value, "content")).toEqual([
      `note: ${REDACTED}`,
      7,
      "next",
      { a: "b" },
      "last",
    ]);
  });

  it("still replaces every item under a credential key", () => {
    expect(redactValue({ token: ["a", 1, "b"] })).toEqual({ token: [REDACTED, 1, REDACTED] });
  });
});

describe("page cursors", () => {
  it.each(["pageToken", "nextPageToken", "historyToken"])(
    "keeps the value of %s at both levels",
    (key) => {
      const value = { [key]: "CiAKGjBpNDd2Nmp2Zml2cXRwYjBpOXA" };

      for (const level of LEVELS) {
        expect(redactValue(value, level)).toEqual(value);
      }
    },
  );

  it("still removes a secret held in a cursor key", () => {
    const value = { pageToken: fakePairingLink(FAKE_OFFERS[0]) };

    expect(redactValue(value, "content")).toEqual({ pageToken: REDACTED });
  });

  it("keeps a page token in a web address's query", () => {
    const address = "https://e.example/list?pageToken=v1&page=2";

    expect(redactContentText(address)).toBe(address);
  });

  describe.each(CURSOR_PAYLOADS)("one of Orca's that starts '$prefix'", ({ prefix, payload }) => {
    const clean = `${prefix}${base64urlJson(payload)}`;
    const holdingCredential = `${prefix}${base64urlJson({ ...payload, accessToken: "fake-access-token-0001" })}`;

    it("is kept whole at the content level when it holds no credential, as text and as a value", () => {
      expect(redactContentText(clean)).toBe(clean);
      expect(redactValue({ nextPageToken: clean }, "content")).toEqual({ nextPageToken: clean });
    });

    it("loses its encoded part at both levels when it holds a credential", () => {
      expect(redactContentText(holdingCredential)).toBe(`${prefix}${REDACTED}`);
      expect(redactText(holdingCredential)).toBe(`${prefix}${REDACTED}`);
    });
  });
});

describe("registerSecretValues", () => {
  it("refuses a value shorter than the floor and says how many it refused", () => {
    const short = "s".repeat(MIN_REGISTERED_SECRET_LENGTH - 1);
    const long = "l".repeat(MIN_REGISTERED_SECRET_LENGTH);

    const refused = registerSecretValues([short, long, undefined, ""]);

    expect(refused).toBe(1);
    expect(redactText(`${short} ${long}`)).toBe(`${short} ${REDACTED}`);
  });

  it("removes each long line of a secret with line breaks, since rows are redacted one by one", () => {
    const secret = "fake-first-line-0123\r\nshort\nfake-third-line-4567";
    registerSecretValues([secret]);

    const redacted = redactText(`before ${secret} after`);

    // The short middle line is not registered; it goes only as the word after a removal.
    expect(redacted).toBe(`before ${REDACTED}\r\n${REDACTED}\n${REDACTED} after`);
  });
});
