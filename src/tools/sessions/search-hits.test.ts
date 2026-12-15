import { describe, expect, it } from "vitest";
import { REDACTED } from "../../redaction.js";
import {
  FAKE_OFFERS,
  type FakeOffer,
  fakePairingLink,
  wrapRows,
} from "../../test-support/redaction/fake-offers.js";
import { identifierTerms } from "../../test-support/redaction/identifier-terms.js";
import { seededRandom } from "../../test-support/redaction/random-text.js";
import { isIdentifierIndexForm, toSearchHits, WITHHELD_IDENTIFIER_SNIPPET } from "./search-hits.js";

/** The widths a terminal wraps a pairing link at, from 40 to 120 columns. */
const WIDTHS: readonly number[] = [40, 44, 48, 52, 56, 60, 64, 72, 76, 80, 90, 100, 110, 120];

/** Random device tokens put in each fake offer: with the widths, 1,680 cases. */
const TOKEN_SAMPLES = 30;

/** A device token's random bytes, written as hex (`device-credential.ts` at the pinned commit). */
const DEVICE_TOKEN_BYTES = 24;

/** The terms in one snippet, as FTS5's `snippet()` returns them. */
const SNIPPET_TERMS = 12;

/** Values a byte can take. */
const BYTE_VALUES = 256;

/** Every fake offer with each of the random device tokens, made the same on every run. */
function offersWithRandomTokens(): FakeOffer[] {
  const random = seededRandom(TOKEN_SAMPLES);
  const offers: FakeOffer[] = [];
  for (let sample = 0; sample < TOKEN_SAMPLES; sample += 1) {
    for (const fake of FAKE_OFFERS) {
      const bytes = Array.from({ length: DEVICE_TOKEN_BYTES }, () =>
        Math.floor(random() * BYTE_VALUES),
      );
      const deviceToken = Buffer.from(bytes).toString("hex");
      offers.push({ ...fake, offer: { ...fake.offer, deviceToken } });
    }
  }
  return offers;
}

/** Every 12-term snippet of the identifier column of a wrapped link, the middle term marked. */
function identifierSnippetsOfWrappedLink(link: string, width: number): string[] {
  const text = `Pair with:\n${wrapRows(link, width).join("\n")}\nwaiting for the device`;
  const terms = identifierTerms(text);
  const snippets: string[] = [];
  for (let first = 0; first < terms.length; first += 1) {
    const window = terms.slice(first, first + SNIPPET_TERMS);
    const marked = window.map((term, index) =>
      index === window.length >> 1 ? `[[${term}]]` : term,
    );
    snippets.push(marked.join(" "));
  }
  return snippets;
}

describe("a wrapped pairing link in Orca's identifier index", () => {
  it("shows nothing of it: every snippet of the index is withheld, for 1,680 tokens and widths", () => {
    const kept: string[] = [];
    let snippetCount = 0;

    for (const offer of offersWithRandomTokens()) {
      for (const width of WIDTHS) {
        const snippets = identifierSnippetsOfWrappedLink(fakePairingLink(offer), width);
        snippetCount += snippets.length;
        kept.push(...snippets.filter((snippet) => !isIdentifierIndexForm(snippet)));
      }
    }

    expect(snippetCount).toBeGreaterThan(FAKE_OFFERS.length * TOKEN_SAMPLES * WIDTHS.length);
    expect(kept).toEqual([]);
  });
});

describe("isIdentifierIndexForm", () => {
  it.each([
    ["lowercase letters", "external [[there]] after guard"],
    ["digits", "0100007f 1a0b [[1a85]] 92 24"],
    ["letters and digits in one term", "status bar [[85d8985d9e089ba779efb3aa83b7364a32e1edf2]]"],
    ["one term", "[[snapshot]]"],
    ["a snippet cut at both ends", "…zephyr [[marker]] build7k2m9…"],
    ["a match inside a term", "abc [[a1b2c3]]d4e5f6g7 xyz"],
    ["prose that happens to be all lowercase: the stated cost", "the same [[start]]"],
    [
      "the rest of one in which the backend's redaction removed a run",
      `status [[bar]] ${REDACTED} 85d8985d9e089ba779efb3aa83b7364a32e1edf2`,
    ],
  ])("withholds %s", (_name, snippet) => {
    expect(isIdentifierIndexForm(snippet)).toBe(true);
  });

  it.each([
    ["a capital", "Fix the [[parser]] now"],
    ["an underscore", "run [[step]] args_list"],
    ["a hyphen", "the [[build]] at build-7k2m9"],
    ["a dot or a slash", "see [[src]] main.ts or a/b"],
    ["punctuation", "it [[failed]]: retry"],
    ["a letter outside ASCII", "café [[menu]] open"],
    ["a line break", "first [[line]]\nsecond"],
    ["nothing", ""],
    ["only the marks and an ellipsis", "[[]]…"],
    ["only the redaction marker", `[[${REDACTED}]]`],
  ])("keeps a snippet with %s", (_name, snippet) => {
    expect(isIdentifierIndexForm(snippet)).toBe(false);
  });
});

/** A hit as Orca sends it, with a snippet. */
function orcaHit(snippet: string) {
  return {
    agent: "claude",
    sessionId: "session-1",
    title: "pairing",
    cwd: "/path/to/data",
    branch: null,
    updatedAt: "2026-01-01T00:00:00Z",
    messageCount: 3,
    score: 1.5,
    source: { presence: "present" },
    evidence: { snippet, role: "user", timestamp: "2026-01-01T00:00:00Z" },
  };
}

/** A snippet in the form of the identifier index: an all-lowercase status line and a hash. */
const IDENTIFIER_FORM_SNIPPET = "status [[bar]] 85d8985d9e089ba779efb3aa83b7364a32e1edf2";

describe("toSearchHits and the snippet guard", () => {
  it("at scope all keeps the hit, its session, role and time, and shows the withheld text", () => {
    const { hits, unreadable } = toSearchHits([orcaHit(IDENTIFIER_FORM_SNIPPET)], "all");

    expect(unreadable).toBe(0);
    expect(hits[0]).toMatchObject({
      matchRole: "user",
      matchAt: "2026-01-01T00:00:00Z",
      untrusted: { sessionId: "session-1", snippet: WITHHELD_IDENTIFIER_SNIPPET },
    });
  });

  it("at scope conversation shows the same snippet as Orca sent it", () => {
    const { hits } = toSearchHits([orcaHit(IDENTIFIER_FORM_SNIPPET)], "conversation");

    expect(hits[0]?.untrusted.snippet).toBe(IDENTIFIER_FORM_SNIPPET);
  });

  it("at scope conversation shows a message typed all in lowercase", () => {
    const typed = "yes please do that and [[run]] the tests again";

    const { hits } = toSearchHits([orcaHit(typed)], "conversation");

    expect(hits[0]?.untrusted.snippet).toBe(typed);
  });

  it.each(["conversation", "all"] as const)(
    "at scope %s shows a snippet not in that form",
    (scope) => {
      const snippet = "Status [[bar]]: the build passed.";

      const { hits } = toSearchHits([orcaHit(snippet)], scope);

      expect(hits[0]?.untrusted.snippet).toBe(snippet);
    },
  );
});
