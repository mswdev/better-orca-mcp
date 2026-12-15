import { createHash } from "node:crypto";
import { CursorError } from "../../policy/access/item-pages.js";
import {
  MAX_ORCA_SEARCH_CURSOR_LENGTH,
  ORCA_SEARCH_CURSOR_PATTERN,
  type SessionSearchScope,
} from "../../policy/access/operations/session-search.js";

/**
 * The cursor `orca_session_search` gives out: Orca's own page cursor, unchanged, behind a prefix
 * and a fingerprint of the target, query and scope it belongs to.
 *
 * Orca's cursor belongs to one query and scope on one host and is kept whole: Orca decodes it, so
 * this server never rewrites it. The fingerprint binds it to its target, so a cursor from another
 * target, query or scope is refused here with `invalid_arguments` before Orca sees it. The
 * fingerprint is no guard against a client that rewrites Orca's cursor: Orca builds every cursor
 * page in the scope of the request, whatever the cursor holds. The
 * whole cursor is printable text (`osc1.<16 hex>.ss2.<base64url>`): the content-level redactor
 * leaves Orca's base64 JSON cursors alone, so it survives every layer of a result.
 */

/** The prefix of a cursor this server gives out. */
export const SEARCH_CURSOR_PREFIX = "osc1";
/** Hex digits of the fingerprint. */
const FINGERPRINT_LENGTH = 16;
/** The longest cursor accepted: the prefix, the fingerprint, two dots and Orca's cursor. */
export const MAX_SEARCH_CURSOR_LENGTH =
  SEARCH_CURSOR_PREFIX.length + FINGERPRINT_LENGTH + 2 + MAX_ORCA_SEARCH_CURSOR_LENGTH;

/** What a cursor is bound to. */
export interface SearchBinding {
  readonly target: string;
  readonly query: string;
  readonly scope: SessionSearchScope;
}

/**
 * Wraps Orca's cursor for the client.
 *
 * @param orcaCursor - The cursor Orca returned.
 * @param binding - The target, query and scope it belongs to.
 * @returns The cursor to give out, or `undefined` when Orca's cursor is not in its own shape
 *   (it cannot be passed back, so no next page is offered).
 */
export function wrapSearchCursor(orcaCursor: string, binding: SearchBinding): string | undefined {
  if (!isOrcaCursor(orcaCursor)) {
    return undefined;
  }
  return `${SEARCH_CURSOR_PREFIX}.${fingerprintOf(binding)}.${orcaCursor}`;
}

/**
 * Reads a cursor a client sent back.
 *
 * @param cursor - The cursor, as given out.
 * @param binding - The target, query and scope of this call.
 * @returns Orca's cursor, unchanged.
 * @throws CursorError when the cursor is not one this server gave out, or belongs to another
 *   target, query or scope.
 */
export function unwrapSearchCursor(cursor: string, binding: SearchBinding): string {
  const [prefix, fingerprint, ...rest] = cursor.split(".");
  const orcaCursor = rest.join(".");
  if (prefix !== SEARCH_CURSOR_PREFIX || fingerprint === undefined || !isOrcaCursor(orcaCursor)) {
    throw new CursorError("The cursor is not valid; search again without one.");
  }
  if (fingerprint !== fingerprintOf(binding)) {
    throw new CursorError(
      "The cursor belongs to another target, query or scope; pass it with the target, query and scope that returned it, or search again without one.",
    );
  }
  return orcaCursor;
}

/** Whether a value is a cursor in Orca's shape that can be passed back as one argument. */
function isOrcaCursor(value: string): boolean {
  return value.length <= MAX_ORCA_SEARCH_CURSOR_LENGTH && ORCA_SEARCH_CURSOR_PATTERN.test(value);
}

/** A short digest of the binding: it does not reveal the query. */
function fingerprintOf(binding: SearchBinding): string {
  const identity = JSON.stringify([binding.target, binding.query, binding.scope]);
  const digest = createHash("sha256").update(identity);
  return digest.digest("hex").slice(0, FINGERPRINT_LENGTH);
}
