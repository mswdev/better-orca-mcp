import { describe, expect, it } from "vitest";
import { REDACTED, redactContentText, redactLines, redactText, redactValue } from "./redaction.js";

/**
 * A credential's quoted value at the strict level ends at its closing quote or at the end of its
 * row, at every row break alike, so a quote left open never pairs with a quote in another row,
 * where that quote may open or close a value of that row's own. After every row's own rules have
 * read it, the open value goes from its quote on, with what it holds in the rows after it up to a
 * closing quote, but never past a line feed or the end of its string.
 */

/** A fake credential, the value each shape must lose. */
const VALUE = "fakeCredential0001";

/** Every row break the redactor splits at, by name, `\r\n` as one. */
const ROW_BREAKS = [
  ["LF", "\n"],
  ["CR", "\r"],
  ["VT", "\v"],
  ["FF", "\f"],
  ["NEL", "\u0085"],
  ["LS", "\u2028"],
  ["PS", "\u2029"],
  ["CRLF", "\r\n"],
] as const;

/**
 * Seven ways a quote left open before a break can sit beside a credential written after it: the
 * next quote opens that credential's own value, closes a word before it, or closes the open value
 * itself.
 */
const SHAPES = [
  (rowBreak: string) => `password:'${rowBreak}password='${VALUE}'`,
  (rowBreak: string) => `password: '${rowBreak}password='${VALUE}'`,
  (rowBreak: string) => `token="${rowBreak}token="${VALUE}"`,
  (rowBreak: string) => `api_key: "${rowBreak}x" api_key="${VALUE}"`,
  (_rowBreak: string) => `password='${VALUE}'`,
  (rowBreak: string) => `secret: '${rowBreak}'; secret='${VALUE}'; done`,
  (rowBreak: string) => `password='${rowBreak}${VALUE}'`,
];

/** The breaks a value goes on past: every break but a line feed, with or without `\r` before it. */
const BREAKS_INSIDE_A_LINE = ROW_BREAKS.filter(([, rowBreak]) => !rowBreak.includes("\n"));

/** The breaks that end a line, which a value never goes on past. */
const LINE_BREAKS = ROW_BREAKS.filter(([, rowBreak]) => rowBreak.includes("\n"));

/** Each break with each shape. */
const CASES = ROW_BREAKS.flatMap(([name, rowBreak]) =>
  SHAPES.map((shape, index) => [name, index, shape(rowBreak)] as const),
);

/** A text read each way the strict level reads one: a text, one line, and a string in an object. */
function strictReadings(text: string): string[] {
  const [line] = redactLines([text], "strict");
  const value = redactValue({ note: text }) as { note: string };
  return [redactText(text), line ?? "", value.note];
}

describe("a quote left open before a row break, at the strict level", () => {
  it.each(CASES)("loses the credential written after it: %s, shape %i", (_name, _index, text) => {
    const shown = strictReadings(text);

    expect(shown.filter((reading) => reading.includes(VALUE))).toEqual([]);
  });
});

describe.each(ROW_BREAKS)("a credential's quoted value and the row break %s", (_name, rowBreak) => {
  it("leaves the next row's key to that row's own rules, when the next quote ends that key", () => {
    const text = `password="${rowBreak}token": "${VALUE}"`;

    const shown = strictReadings(text);

    expect(shown.filter((reading) => reading.includes(VALUE))).toEqual([]);
  });

  it("removes an open value with no closing quote after it to its row's end and one word after (a named hole, pinned)", () => {
    const text = `token="front${rowBreak}back rest`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}${rowBreak}${REDACTED} rest`);
  });

  it("adds no quote the text did not have, when the value is open", () => {
    const text = `token="front${rowBreak}`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}${rowBreak}`);
  });
});

describe.each(BREAKS_INSIDE_A_LINE)("a credential's quoted value holding %s", (_name, rowBreak) => {
  it("is removed whole, every row of it, and what follows is kept", () => {
    const text = `{"token": "front${rowBreak}middle${rowBreak}back more"} after`;

    const shown = strictReadings(text);

    const expected = `{"token": "${REDACTED}${rowBreak}${REDACTED}${rowBreak}${REDACTED}"} after`;
    expect(shown).toEqual([expected, expected, expected]);
  });

  it("keeps an empty row inside the value empty", () => {
    const text = `token="front${rowBreak}${rowBreak}back" after`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}${rowBreak}${rowBreak}${REDACTED}" after`);
  });

  it("is removed whole when an earlier rule of its row took its key, as a header's value does", () => {
    const text = `Cookie: a=b; token="front${rowBreak}back" tail`;

    const redacted = redactText(text);

    expect(redacted).toBe(`Cookie: ${REDACTED}"${REDACTED}${rowBreak}${REDACTED}" tail`);
  });
});

describe.each(LINE_BREAKS)("a credential's quoted value cut by %s", (_name, rowBreak) => {
  it("goes no further than its line: the next line loses only its first word", () => {
    const text = `{"token": "front${rowBreak}back more"} after`;

    const shown = strictReadings(text);

    const expected = `{"token": "${REDACTED}${rowBreak}${REDACTED} more"} after`;
    expect(shown).toEqual([expected, expected, expected]);
  });
});

describe.each([
  ["NEL", "\u0085"],
  ["LS", "\u2028"],
  ["PS", "\u2029"],
])("a JSON string that holds a raw %s", (_name, rowBreak) => {
  it("stays JSON when its credential's value is removed", () => {
    const text = `{"deviceToken": "front${rowBreak}back", "count": 1}`;

    const parsed = JSON.parse(redactText(text)) as { deviceToken: string; count: number };

    expect(parsed).toEqual({ deviceToken: `${REDACTED}${rowBreak}${REDACTED}`, count: 1 });
  });
});

describe("an open quoted value's rest", () => {
  it("stops at the end of a string of a list: the next string loses only its first word", () => {
    const lines = ['token="front', 'back more" ok'];

    const redacted = redactLines(lines, "strict");

    expect(redacted).toEqual([`token="${REDACTED}`, `${REDACTED} more" ok`]);
  });

  it("stops at a line feed when the rows before it hold no closing quote", () => {
    const text = `token="front\rmiddle\nback more" ok`;

    const redacted = redactText(text);

    // The rest is not taken: the removal that reaches the first row's end takes the next row's
    // first word, and no more (a named hole, pinned).
    expect(redacted).toBe(`token="${REDACTED}\r${REDACTED}\nback more" ok`);
  });

  it("ends at the later closing quote when one row ends the rests of two values", () => {
    const text = `token="front\rpassword='middle\rback' more" after`;

    const redacted = redactText(text);

    // The double-quoted value's rest takes the middle row whole; the last row ends both rests, the
    // single quote first, so it goes up to its double quote, and what follows both stays.
    expect(redacted).toBe(`token="${REDACTED}\r${REDACTED}\r${REDACTED}" after`);
  });

  it("is left alone when the row's last credential value is closed", () => {
    const text = `token="front" and "open\nnext row`;

    const redacted = redactText(text);

    expect(redacted).toBe(`token="${REDACTED}" and "open\nnext row`);
  });

  it("is left alone at the content level, which reads no key-value pairs", () => {
    const text = `token="front\rback" ok`;

    const redacted = redactContentText(text);

    expect(redacted).toBe(text);
  });
});

/**
 * Where a credential's key sits before a quote left open at its row's end, as the row's rules
 * read it: also inside what the key-value rule took as an earlier key's value, or a header's.
 */
const KEYS_TAKEN_EARLIER = [
  ["another key's unquoted value", 'password=token="', `password=${REDACTED}"`, '"'],
  ["a header's value", 'Cookie: token="', `Cookie: ${REDACTED}"`, '"'],
  [
    "a header's value, a password's key",
    'Authorization: x_password="',
    `Authorization: ${REDACTED}"`,
    '"',
  ],
  [
    "one of several keys' values",
    "secret=x a_token=api_key='",
    `secret=${REDACTED} a_token=${REDACTED}'`,
    "'",
  ],
] as const;

describe.each(BREAKS_INSIDE_A_LINE)(
  "a value left open over %s whose key an earlier rule took",
  (_name, rowBreak) => {
    it.each(KEYS_TAKEN_EARLIER)(
      "is found by its key inside %s",
      (_shape, keys, shownKeys, quote) => {
        const text = `${keys}front${rowBreak}${VALUE}${quote} after`;

        const redacted = redactText(text);

        expect(redacted).toBe(`${shownKeys}${REDACTED}${rowBreak}${REDACTED}${quote} after`);
      },
    );

    it("takes its row whole when a rule took the open quote inside a closed value", () => {
      const text = `api_key='x_password="'${VALUE}'more api_key='${rowBreak}back"; after`;

      const redacted = redactText(text);

      expect(redacted).toBe(`${REDACTED}${rowBreak}${REDACTED}"; after`);
    });
  },
);

/**
 * A row where an open value's rest ends, its closing quote read both ways: as the open value's
 * end, so what follows it starts there, and as the row's own rules read it, on the row alone.
 */
const CLOSING_ROWS = [
  [
    "a quoted key after the closing quote",
    (rowBreak: string) => `password="one${rowBreak}x_password="apiKey": ${VALUE}`,
    (rowBreak: string) => `password="${REDACTED}${rowBreak}${REDACTED}"${REDACTED}": ${REDACTED}`,
  ],
  [
    "a key and its quoted value after the closing quote",
    (rowBreak: string) => `api_key='one${rowBreak}api_key='api_key='${VALUE}'`,
    (rowBreak: string) => `api_key='${REDACTED}${rowBreak}${REDACTED}'${REDACTED}'${REDACTED}'`,
  ],
  [
    "a header's quoted key after the closing quote",
    (rowBreak: string) => `token="one${rowBreak}Cookie: "apiKey": ${VALUE}" after`,
    (rowBreak: string) =>
      `token="${REDACTED}${rowBreak}${REDACTED}"${REDACTED}": ${REDACTED}" after`,
  ],
  [
    "the row's own reading: a key's value that the closing quote opens",
    (rowBreak: string) => `token="a${rowBreak}password="${VALUE}" after`,
    (rowBreak: string) => `token="${REDACTED}${rowBreak}${REDACTED}"${REDACTED}" after`,
  ],
] as const;

/**
 * A row that ends a value of each kind, the one quote kind's value open inside the other's over the
 * break before it: the first quote that closes a value is not the last, and a quoted key just
 * after it, after a key or a header, has a value of its own.
 */
const OTHER_KIND_CLOSING_ROWS = [
  [
    "a quoted key's value after a key",
    (rowBreak: string) => `password: "a token='b${rowBreak}x_password:"apiKey"='${VALUE}'`,
    (rowBreak: string) => `password: "${REDACTED}${rowBreak}${REDACTED}'${REDACTED}'`,
  ],
  [
    "a quoted key's value after a key, with text after it",
    (rowBreak: string) => `password="a token='b${rowBreak}x_password:"apiKey": '${VALUE}' tail`,
    (rowBreak: string) => `password="${REDACTED}${rowBreak}${REDACTED}'${REDACTED}' tail`,
  ],
  [
    "a quoted key's value after a header",
    (rowBreak: string) => `password="a token='b${rowBreak}Cookie: "apiKey": '${VALUE}' tail`,
    (rowBreak: string) => `password="${REDACTED}${rowBreak}${REDACTED}'${REDACTED}' tail`,
  ],
] as const;

describe.each(BREAKS_INSIDE_A_LINE)(
  "the row where a value open over %s ends",
  (_name, rowBreak) => {
    it.each(CLOSING_ROWS)(
      "loses the credential either reading finds: %s",
      (_shape, text, expected) => {
        const redacted = redactText(text(rowBreak));

        expect(redacted).toBe(expected(rowBreak));
      },
    );

    it("loses a value whose key the reading from the closing quote takes as a value, which the row read alone finds", () => {
      const text = `password="one${rowBreak}x_password="apiKey": password: ${VALUE}`;

      const redacted = redactText(text);

      expect(redacted).toBe(
        `password="${REDACTED}${rowBreak}${REDACTED}"${REDACTED}": ${REDACTED} ${REDACTED}`,
      );
    });

    it("keeps the words between what its readings remove, base64 JSON among them", () => {
      const first = Buffer.from('{"fake":"first value for tests"}').toString("base64url");
      const second = Buffer.from('{"fake":"second"}').toString("base64url");
      const text = `token="a${rowBreak}b" key=${first} ok token=x ${second} done`;

      const redacted = redactText(text);

      expect(redacted).toBe(
        `token="${REDACTED}${rowBreak}${REDACTED}" key=${REDACTED} ok token=${REDACTED} ${REDACTED} done`,
      );
    });

    it("keeps the marker of an empty value it reads after the closing quote", () => {
      const text = `token="a${rowBreak}b" api_key="" after`;

      const redacted = redactText(text);

      expect(redacted).toBe(
        `token="${REDACTED}${rowBreak}${REDACTED}" api_key="${REDACTED}" after`,
      );
    });

    it("keeps an earlier rule's marker after what a later rule removes before it", () => {
      const text = `token="a${rowBreak}b" password=x then orca://pair?code=fake after`;

      const redacted = redactText(text);

      expect(redacted).toBe(
        `token="${REDACTED}${rowBreak}${REDACTED}" password=${REDACTED} then ${REDACTED} after`,
      );
    });

    it("removes a value whole when a later rule takes in an earlier rule's marker", () => {
      const text = `token="a${rowBreak}b" password="see orca://pair?code=fake now" after`;

      const redacted = redactText(text);

      expect(redacted).toBe(
        `token="${REDACTED}${rowBreak}${REDACTED}" password="${REDACTED}" after`,
      );
    });

    it.each(OTHER_KIND_CLOSING_ROWS)(
      "loses %s, read from the other kind's closing quote",
      (_shape, text, expected) => {
        const redacted = redactText(text(rowBreak));

        expect(redacted).toBe(expected(rowBreak));
      },
    );

    it("goes whole when the row's own open value took the closing quote", () => {
      const text = `password="one${rowBreak}api_key='c"${VALUE} more`;

      const redacted = redactText(text);

      expect(redacted).toBe(`password="${REDACTED}${rowBreak}${REDACTED}`);
    });
  },
);

describe("a credential's quoted value open at the end of a row of its own", () => {
  it("goes when an earlier rule of the row took its key", () => {
    const text = `password=token="${VALUE}`;

    const redacted = redactText(text);

    expect(redacted).toBe(`password=${REDACTED}"${REDACTED}`);
  });

  it("is cut once, at the earlier open quote, and keeps what comes before the key", () => {
    const text = `2026 INFO token='{"password":"${VALUE}`;

    const redacted = redactText(text);

    expect(redacted).toBe(`2026 INFO token='${REDACTED}`);
  });

  it("leaves a closed value's own reading alone: a quoted key an earlier key took keeps its value (a named hole, pinned)", () => {
    const text = `x_password="apiKey": ${VALUE}`;

    const redacted = redactText(text);

    expect(redacted).toBe(`x_password="${REDACTED}": ${VALUE}`);
  });
});

describe("rows that each end one value and open another", () => {
  it("lose what any reading of a closing row removes, each read on the row as given", () => {
    const text =
      "Secret:\t'a\ftoken=Secret='b c\f\"password\":\t'k13588secret':\t'v13589-v13590-v13591 {k13592cookie:\t'v13593' {token=token = 'v13596 v13597'";

    const redacted = redactText(text);

    // The second row's quote ends the first row's value and opens another, which the third row's
    // first quote ends. Read from that quote, the third row's quoted key takes `k13592cookie:` into
    // its value; read alone, the row finds that key and its value `v13593` too.
    expect(redacted).toBe(
      `Secret:\t'${REDACTED}\f${REDACTED}'${REDACTED}\f${REDACTED}'${REDACTED}':\t'${REDACTED}'${REDACTED}' {token=${REDACTED} = 'v13596 v13597'`,
    );
  });
});
