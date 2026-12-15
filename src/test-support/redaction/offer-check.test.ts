import { describe, expect, it } from "vitest";
import { FAKE_OFFERS, fakePairingLink } from "./fake-offers.js";
import { offerModelProblems } from "./offer-check.js";

/** A pairing link for an offer value. */
function linkOf(offer: Record<string, unknown>): string {
  return `orca://pair?code=${Buffer.from(JSON.stringify(offer)).toString("base64url")}`;
}

describe("offerModelProblems", () => {
  it.each(FAKE_OFFERS)("finds nothing in $name", (fake) => {
    expect(offerModelProblems(fakePairingLink(fake))).toEqual([]);
  });

  it("names a field that OFFER_FIELD_NAMES lacks, at any depth", () => {
    const link = linkOf({
      v: 2,
      extra: "x",
      relay: { cellUrl: "https://cell.example.com", hint: 1 },
    });

    expect(offerModelProblems(link)).toEqual([
      "extra is a field OFFER_FIELD_NAMES lacks",
      "relay.hint is a field OFFER_FIELD_NAMES lacks",
    ]);
  });

  it("names a field holding a character outside the set, never its value", () => {
    const value = "wss://orca.example.com/rt?via=edge";

    const problems = offerModelProblems(linkOf({ v: 2, endpoint: value, deviceToken: 'a"b' }));

    expect(problems).toEqual([
      "endpoint holds a character outside the offer's set",
      "deviceToken holds a character outside the offer's set",
    ]);
    expect(problems.join("\n")).not.toContain("orca.example.com");
  });

  it.each([
    ["a link with no code", "orca://pair"],
    ["a code that is not JSON", "orca://pair?code=bm90IGpzb24"],
    ["a code of a JSON array", `orca://pair?code=${Buffer.from("[1]").toString("base64url")}`],
    ["text that is not a link", "not a link"],
  ])("says the code holds no offer for %s", (_name, link) => {
    expect(offerModelProblems(link)).toEqual([
      "the pairing link's code is not base64url JSON of an object",
    ]);
  });
});
