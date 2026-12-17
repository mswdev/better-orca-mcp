/**
 * TEST SUPPORT ONLY: the integration harness's checks that the real pairing offer of the pinned
 * Orca still fits what the redactor assumes of one. The redactor removes a piece of a pairing code
 * when it decodes to offer characters (`isOfferText`), and matches field names from
 * `OFFER_FIELD_NAMES`; an offer that holds another character or another field would slip past it.
 * The problems name a field only, never its value, and the rule check names only a function.
 */

import { isOfferText, OFFER_FIELD_NAMES } from "../../redaction/encoded-pieces.js";
import { redactContentText, redactText } from "../../redaction.js";
import { findKeptPiece } from "./fake-offers.js";

/** The query parameter of a pairing link that holds the code (`encodePairingOffer` in Orca's `pairing.ts`). */
const CODE_PARAMETER = "code";

/** Whether a value is a JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * What in a pairing link's offer does not fit the redactor's model of one.
 *
 * @param pairingUrl - An `orca://pair?code=<base64url JSON>` link.
 * @returns One line per problem, naming the field and never its value; empty when it fits.
 * @example offerModelProblems(link) // ["relay.inviteToken holds a character outside the offer's set"]
 */
export function offerModelProblems(pairingUrl: string): string[] {
  const offer = decodedOffer(pairingUrl);
  if (offer === undefined) {
    return ["the pairing link's code is not base64url JSON of an object"];
  }
  return fieldProblems(offer, "");
}

/** The offer a pairing link's code holds, or undefined when it holds none. */
function decodedOffer(pairingUrl: string): Record<string, unknown> | undefined {
  try {
    const code = new URL(pairingUrl).searchParams.get(CODE_PARAMETER) ?? "";
    const value: unknown = JSON.parse(Buffer.from(code, "base64url").toString("utf8"));
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The problems of each field of an object, at any depth. */
function fieldProblems(fields: Record<string, unknown>, parent: string): string[] {
  return Object.entries(fields).flatMap(([name, value]) => {
    const path = parent === "" ? name : `${parent}.${name}`;
    const unknownName = OFFER_FIELD_NAMES.includes(name)
      ? []
      : [`${path} is a field OFFER_FIELD_NAMES lacks`];
    return [...unknownName, ...valueProblems(value, path)];
  });
}

/** The problems of one field's value: its own fields', or its characters as the offer's JSON writes them. */
function valueProblems(value: unknown, path: string): string[] {
  if (isRecord(value)) {
    return fieldProblems(value, path);
  }
  return isOfferText(JSON.stringify(value))
    ? []
    : [`${path} holds a character outside the offer's set`];
}

/** The functions the rule check runs the offer through, each named in a failure. */
export type OfferRuleFunction = "isOfferText" | "redactText" | "redactContentText";

/** What the rule check found: whether the offer fits, and the function it failed when it does not. */
export type OfferRuleCheck =
  | { readonly fits: true }
  | { readonly fits: false; readonly failed: OfferRuleFunction };

/** A redaction entry point, by name. */
export interface NamedRedactor {
  readonly name: OfferRuleFunction;
  readonly redact: (text: string) => string;
}

/** The product's two redaction levels: strict, then content. */
const PRODUCT_REDACTORS: readonly NamedRedactor[] = [
  { name: "redactText", redact: (text) => redactText(text) },
  { name: "redactContentText", redact: (text) => redactContentText(text) },
];

/** Where each function the rule check names is written. */
const FUNCTION_FILES: Readonly<Record<OfferRuleFunction, string>> = {
  isOfferText: "src/redaction/encoded-pieces.ts",
  redactText: "src/redaction.ts",
  redactContentText: "src/redaction.ts",
};

/**
 * Whether a real pairing offer fits the redactor's rule: its whole JSON text holds only offer
 * characters (`isOfferText`), and each redaction level removes its code whole from a line of text
 * that holds it, leaving no piece of 12 characters or more. The offer must not be a registered
 * secret here, or the redactor would remove it without the rule. Nothing of the offer is returned.
 *
 * @param pairingUrl - An `orca://pair?code=<base64url JSON>` link.
 * @param redactors - The redaction entry points; the product's two levels by default.
 * @returns `{ fits: true }`, or `{ fits: false }` with the function it failed.
 */
export function checkOfferRule(
  pairingUrl: string,
  redactors: readonly NamedRedactor[] = PRODUCT_REDACTORS,
): OfferRuleCheck {
  const code = codeOf(pairingUrl);
  const text = Buffer.from(code, "base64url").toString("utf8");
  if (text.length === 0 || !isOfferText(text)) {
    return { fits: false, failed: "isOfferText" };
  }
  const line = `pairing code ${code} for the harness`;
  const leaky = redactors.find(({ redact }) => findKeptPiece([redact(line)], code) !== undefined);
  return leaky === undefined ? { fits: true } : { fits: false, failed: leaky.name };
}

/**
 * The words for a failed rule check: they say the pinned Orca's offer no longer fits the
 * redactor's rule and name the function to look at, and hold nothing of the offer.
 *
 * @param failed - The function the check failed.
 * @returns One sentence.
 */
export function describeOfferRuleFailure(failed: OfferRuleFunction): string {
  return `the pinned Orca's pairing offer no longer fits the redactor's rule for one: look at ${failed} in ${FUNCTION_FILES[failed]}`;
}

/** The code a pairing link holds, or the empty string when it holds none. */
function codeOf(pairingUrl: string): string {
  try {
    return new URL(pairingUrl).searchParams.get(CODE_PARAMETER) ?? "";
  } catch {
    return "";
  }
}
