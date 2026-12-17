import { describe, expect, it } from "vitest";
import { redactText } from "../../redaction.js";
import {
  FAKE_OFFERS,
  FOREIGN_CHARACTER_OFFERS,
  fakePairingCode,
  fakePairingLink,
  findKeptPiece,
  HOSTILE_DEVICE_ID_OFFER,
  LONGEST_OFFERS,
} from "./fake-offers.js";
import {
  checkOfferRule,
  describeOfferRuleFailure,
  type OfferRuleFunction,
  offerModelProblems,
} from "./offer-check.js";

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

describe("checkOfferRule", () => {
  it.each([...FAKE_OFFERS, ...LONGEST_OFFERS])("finds that $name fits the rule", (fake) => {
    expect(checkOfferRule(fakePairingLink(fake))).toEqual({ fits: true });
  });

  it.each([...FOREIGN_CHARACTER_OFFERS, HOSTILE_DEVICE_ID_OFFER])(
    "finds that $name fails isOfferText",
    (fake) => {
      expect(checkOfferRule(fakePairingLink(fake))).toEqual({ fits: false, failed: "isOfferText" });
    },
  );

  it.each([
    ["a link with no code", "orca://pair"],
    ["text that is not a link", "not a link"],
  ])("finds that %s fails isOfferText", (_name, link) => {
    expect(checkOfferRule(link)).toEqual({ fits: false, failed: "isOfferText" });
  });

  it("names the first redaction level that keeps a piece of the code", () => {
    const link = fakePairingLink(FAKE_OFFERS[0]);
    const keepsEverything = (text: string) => text;

    const check = checkOfferRule(link, [
      { name: "redactText", redact: (text) => redactText(text) },
      { name: "redactContentText", redact: keepsEverything },
    ]);

    expect(check).toEqual({ fits: false, failed: "redactContentText" });
  });
});

describe("describeOfferRuleFailure", () => {
  it.each<[OfferRuleFunction, string]>([
    ["isOfferText", "src/redaction/encoded-pieces.ts"],
    ["redactText", "src/redaction.ts"],
    ["redactContentText", "src/redaction.ts"],
  ])("says the offer no longer fits and names %s, with nothing of the offer", (failed, file) => {
    const fake = FOREIGN_CHARACTER_OFFERS[0];
    const code = fakePairingCode(fake);

    const words = describeOfferRuleFailure(failed);

    expect(words).toBe(
      `the pinned Orca's pairing offer no longer fits the redactor's rule for one: look at ${failed} in ${file}`,
    );
    expect(findKeptPiece([words], code)).toBeUndefined();
    expect(words).not.toMatch(/orca\.example\.com|\d/);
  });
});
