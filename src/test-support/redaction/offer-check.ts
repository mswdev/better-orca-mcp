/**
 * TEST SUPPORT ONLY: the integration harness's check that the real pairing offer of the pinned
 * Orca still fits what the redactor assumes of one. The redactor removes a piece of a pairing code
 * when it decodes to offer characters (`isOfferText`), and matches field names from
 * `OFFER_FIELD_NAMES`; an offer that holds another character or another field would slip past it.
 * The problems name a field only, never its value.
 */
import { isOfferText, OFFER_FIELD_NAMES } from "../../redaction/encoded-pieces.js";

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
