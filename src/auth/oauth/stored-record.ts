import { createHash } from "node:crypto";
import type { AdapterPayload } from "oidc-provider";
import {
  MAX_CLIENT_ID_LENGTH,
  MAX_RECORD_ID_LENGTH,
  MODEL_STORAGE_RULES,
  OAuthStorageLimitError,
  type StoredModelName,
} from "./storage-limits.js";

/**
 * How one oidc-provider record is written to the `oauth_record` table without writing a
 * credential to disk.
 *
 * oidc-provider gives the adapter the credential itself as the id of opaque tokens, codes,
 * sessions and interactions (`getValueAndPayload` in `lib/models/formats/opaque.js` returns
 * `{ value: token.jti, payload }`, and `BaseModel.save` passes `this.jti` to `upsert`), and
 * repeats it inside the payload: as `jti`, and in an interaction's `returnTo`
 * (`<issuer>/oauth/authorize/<uid>`, where the uid is the `_interaction` cookie value). So for
 * those models the row is keyed by the id's SHA-256, `jti` is dropped, and every other copy of
 * the id is replaced by a marker that `find` swaps back, since `find` is always called with the
 * presented id. An interaction also carries its login session's cookie value
 * (`session.cookie`, `lib/models/interaction.js`), which nothing in oidc-provider reads back; it
 * is dropped.
 */

/**
 * Stands in for a record's own id inside its stored payload. `JSON.stringify` always escapes
 * U+0001, so the marker never occurs in a serialized payload, and swapping it back restores the
 * exact text.
 */
const OWN_ID_MARKER = "\u0001";

/** The digest that keys credential records and that the token lookup recomputes. */
const CREDENTIAL_DIGEST = "sha256";

/** The columns of one row, before the times the adapter adds. */
export interface StoredRecord {
  /** The id, or its SHA-256 for a credential model. */
  readonly key: string;
  /** The grant the record belongs to, when it has one. */
  readonly grantId?: string;
  /** The client the record belongs to: the id itself for a `Client` record. */
  readonly clientId?: string;
  /** A session's uid, which `findByUid` searches. */
  readonly sessionUid?: string;
  /** The payload as JSON, holding no credential. */
  readonly payload: string;
}

/**
 * Hashes a credential the way the store keys it.
 *
 * @param credential - A token, code or cookie value as presented.
 * @returns Its SHA-256 as lowercase hex.
 */
export function hashCredential(credential: string): string {
  return createHash(CREDENTIAL_DIGEST).update(credential, "utf8").digest("hex");
}

/**
 * Computes the key a record is stored under.
 *
 * @param model - The record's model.
 * @param id - The id oidc-provider passed.
 * @returns The id, or its hash for a credential model.
 */
export function recordKey(model: StoredModelName, id: string): string {
  return MODEL_STORAGE_RULES[model].credentialId ? hashCredential(id) : id;
}

/**
 * Builds the row for one record.
 *
 * @param model - The record's model.
 * @param id - The id oidc-provider passed: non-empty, at most `MAX_RECORD_ID_LENGTH`.
 * @param payload - The payload oidc-provider passed.
 * @returns The columns to store.
 * @throws OAuthStorageLimitError when the id, client id or payload is larger than the store keeps.
 */
export function toStoredRecord(
  model: StoredModelName,
  id: string,
  payload: AdapterPayload,
): StoredRecord {
  if (id.length === 0 || id.length > MAX_RECORD_ID_LENGTH) {
    throw new OAuthStorageLimitError(`A ${model} id is empty or longer than the store keeps`);
  }
  const clientId = model === "Client" ? id : payload.clientId;
  if (clientId !== undefined && clientId.length > MAX_CLIENT_ID_LENGTH) {
    throw new OAuthStorageLimitError(`A ${model} client id is longer than the store keeps`);
  }
  const text = serializePayload(model, id, payload);
  if (Buffer.byteLength(text, "utf8") > MODEL_STORAGE_RULES[model].maxPayloadBytes) {
    throw new OAuthStorageLimitError(`A ${model} record is larger than the store keeps`);
  }
  return {
    key: recordKey(model, id),
    grantId: payload.grantId,
    clientId,
    sessionUid: model === "Session" ? payload.uid : undefined,
    payload: text,
  };
}

/**
 * Reads a stored payload back into what oidc-provider saved.
 *
 * @param model - The record's model.
 * @param text - The stored JSON.
 * @param id - The presented id, which is put back into the payload; `undefined` when the record
 *   was found another way (a session by its uid), and then it gets no `jti`.
 * @returns The payload.
 * @throws Error naming no stored value when the text is not JSON.
 */
export function fromStoredPayload(
  model: StoredModelName,
  text: string,
  id: string | undefined,
): AdapterPayload {
  if (!MODEL_STORAGE_RULES[model].credentialId) {
    return parsePayload(model, text);
  }
  const payload = parsePayload(model, text.replaceAll(OWN_ID_MARKER, id ?? ""));
  return id === undefined ? payload : { ...payload, jti: id };
}

/** The payload as JSON, with a credential model's own id and foreign credentials removed. */
function serializePayload(model: StoredModelName, id: string, payload: AdapterPayload): string {
  if (!MODEL_STORAGE_RULES[model].credentialId) {
    return JSON.stringify(payload);
  }
  const { jti: _ownId, ...rest } = withoutSessionCookie(payload);
  return JSON.stringify(rest).replaceAll(id, OWN_ID_MARKER);
}

/** An interaction's copy of its login session's cookie value is dropped. */
function withoutSessionCookie(payload: AdapterPayload): AdapterPayload {
  if (payload.session?.cookie === undefined) {
    return payload;
  }
  const { cookie: _cookie, ...session } = payload.session;
  return { ...payload, session };
}

/** Parses stored JSON, replacing the parser's error, which would quote the text. */
function parsePayload(model: StoredModelName, text: string): AdapterPayload {
  try {
    return JSON.parse(text) as AdapterPayload;
  } catch {
    throw new Error(`A stored ${model} record could not be read`);
  }
}
