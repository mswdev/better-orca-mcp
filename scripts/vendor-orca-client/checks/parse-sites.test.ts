import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkBundle } from "./bundle-checks.js";
import { parseSites } from "./parse-sites.js";

const BUNDLE = readFileSync(
  new URL("../../../src/backend/native/vendored/orca-client.js", import.meta.url),
  "utf8",
);
/** The request router's counted call, as the vendored bundle holds it. */
const COUNTED_ROUTER_CALL = "raw = parseRemoteRuntimeJsonText2(plaintext);";
/** The counted binding, as the vendored bundle holds it. */
const COUNTED_BINDING =
  "var parseRemoteRuntimeJsonText2 = countedRequestFrameParse(parseRemoteRuntimeJsonText);";

/** The bundle with one text replaced, which must be in it once. */
function replacedOnce(from: string, to: string): string {
  expect(BUNDLE.split(from)).toHaveLength(2);
  return BUNDLE.replace(from, to);
}

describe("parseSites", () => {
  it("finds every parse of the vendored bundle at a pinned site", () => {
    expect(parseSites(BUNDLE)).toEqual([]);
  });

  it("fails on a new reference to Orca's frame parse", () => {
    const code = `${BUNDLE}\nconst again = parseRemoteRuntimeJsonText(text);\n`;

    expect(parseSites(code)).toEqual([
      expect.stringMatching(
        /^parseRemoteRuntimeJsonText occurs 8 times, pinned 7\. Look at the site/,
      ),
    ]);
  });

  it("fails when the request router parses with Orca's function, uncounted", () => {
    const code = replacedOnce(COUNTED_ROUTER_CALL, "raw = parseRemoteRuntimeJsonText(plaintext);");

    expect(parseSites(code)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^reference to Orca's frame parse "stream": found 2, pinned 1/),
        expect.stringMatching(/the counted parse parseRemoteRuntimeJsonText2 is called 0 times/),
      ]),
    );
  });

  it("fails when the router's parse is not counted at all", () => {
    const code = replacedOnce(
      COUNTED_BINDING,
      "var parseRemoteRuntimeJsonText2 = parseRemoteRuntimeJsonText;",
    );

    expect(parseSites(code)).toEqual(
      expect.arrayContaining(["the request router's parse is not counted: 0 counted bindings"]),
    );
  });

  it("fails on a new JSON.parse, a parse written around Orca's function", () => {
    const code = `${BUNDLE}\nconst frame = JSON.parse(plaintext);\n`;

    expect(parseSites(code)).toEqual([
      expect.stringMatching(/^JSON\.parse occurs 8 times, pinned 7\./),
    ]);
  });

  it.each([
    ["destructured", "const { parse } = JSON;"],
    ["read by a computed key", 'const parse = JSON["parse"];'],
  ])("fails on JSON.parse %s, a parse by another name", (_how, line) => {
    const code = `${BUNDLE}\n${line}\n`;

    expect(parseSites(code)).toEqual([
      expect.stringMatching(
        /^JSON, other than its parse and stringify, occurs 11 times, pinned 10\./,
      ),
    ]);
  });

  it("fails when a pinned site is gone", () => {
    const code = replacedOnce("parseJson: parseRemoteRuntimeJsonText,", "parseJson: JSON.parse,");

    expect(parseSites(code)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^reference to Orca's frame parse "handshake": found 0, pinned 1/),
      ]),
    );
  });

  it("is one of the checks every fresh bundle passes", () => {
    const code = `${BUNDLE}\nconst again = parseRemoteRuntimeJsonText(text);\n`;
    const metafile = { inputs: {}, outputs: {} };

    const problems = checkBundle(
      { code, metafile },
      { checkout: "/path/to/orca", repositoryRoot: "/path/to/repo" },
    );

    expect(problems).toEqual(
      expect.arrayContaining([expect.stringMatching(/^parseRemoteRuntimeJsonText occurs 8 times/)]),
    );
  });
});
