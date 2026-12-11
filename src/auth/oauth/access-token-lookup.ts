import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { cleanClientName } from "./client-name.js";
import { MAX_CLIENT_ID_LENGTH } from "./storage-limits.js";
import { fromStoredPayload, hashCredential } from "./stored-record.js";

/**
 * Finds the access token a request presents, with one indexed read of the OAuth database, so a
 * revoked token or grant is refused from the next request on. Access tokens are opaque
 * oidc-provider `AccessToken` records, stored under the token's SHA-256 (`stored-record.ts`).
 */

const MILLISECONDS_PER_SECOND = 1000;

/** A token that may be used now. */
export interface LiveAccessToken {
  /** The client the token was issued to. */
  readonly clientId: string;
  /** The client's name as stored with its grant, cleaned, if any. It came from the client. */
  readonly clientName?: string;
  /** The grant it belongs to. */
  readonly grantId: string;
  /** The scopes it carries. */
  readonly scopes: readonly string[];
  /** The resources (audiences) it was issued for. */
  readonly audiences: readonly string[];
  /** When it expires, in milliseconds since the epoch. */
  readonly expiresAt: number;
}

/**
 * The parts of a stored access token this lookup trusts. A token in another format, or bound to
 * a DPoP key or a client certificate (`jkt`, `x5t#S256`), is not a bearer token and is refused:
 * presenting it without its proof must not work.
 */
const AccessTokenPayloadSchema = z.object({
  clientId: z.string().min(1).max(MAX_CLIENT_ID_LENGTH),
  grantId: z.string().min(1),
  exp: z.number(),
  scope: z.string().optional(),
  aud: z.union([z.string(), z.array(z.string())]).optional(),
  format: z.literal("opaque").optional(),
  // oidc-provider binds a token to the login session when `expiresWithSession` is set, and checks
  // that binding only in `AccessToken.find` (`lib/models/token_helpers.js`). This lookup reads
  // the record directly, so it refuses such a token instead. Tokens here outlive the login
  // session, so the provider must be configured never to issue one.
  expiresWithSession: z.literal(false).optional(),
  jkt: z.undefined().optional(),
  "x5t#S256": z.undefined().optional(),
});

/**
 * Looks up a presented access token. It is live when its record exists, has neither expired nor
 * been used, and its grant still exists and has not expired.
 *
 * @param database - The open OAuth database.
 * @param token - The bearer value as presented.
 * @param now - The current time in milliseconds.
 * @returns The token's client, grant, scopes and audiences, or `undefined` when it is not live.
 */
export function findLiveAccessToken(
  database: DatabaseSync,
  token: string,
  now: number,
): LiveAccessToken | undefined {
  const row = database
    .prepare(
      `SELECT token.payload, grant_record.client_name FROM oauth_record AS token
       JOIN oauth_record AS grant_record
         ON grant_record.model = 'Grant' AND grant_record.record_key = token.grant_id
       WHERE token.model = 'AccessToken' AND token.record_key = :key
         AND token.expires_at > :now AND token.consumed_at IS NULL
         AND (grant_record.expires_at IS NULL OR grant_record.expires_at > :now)`,
    )
    .get({ key: hashCredential(token), now }) as TokenRow | undefined;
  return row === undefined ? undefined : readLiveToken(row, token, now);
}

/** A live token's row, with its grant's client name. */
interface TokenRow {
  payload: string;
  client_name: string | null;
}

/** The token's details, when its payload is a bearer token that has not expired. */
function readLiveToken(row: TokenRow, token: string, now: number): LiveAccessToken | undefined {
  const stored = fromStoredPayload("AccessToken", row.payload, token);
  const parsed = AccessTokenPayloadSchema.safeParse(stored);
  if (!parsed.success || parsed.data.exp * MILLISECONDS_PER_SECOND <= now) {
    return undefined;
  }
  const { clientId, grantId, scope, aud, exp } = parsed.data;
  const clientName = cleanClientName(row.client_name);
  return {
    clientId,
    ...(clientName === undefined ? {} : { clientName }),
    grantId,
    scopes: scope === undefined ? [] : scope.split(" ").filter((entry) => entry.length > 0),
    audiences: aud === undefined ? [] : [aud].flat(),
    expiresAt: exp * MILLISECONDS_PER_SECOND,
  };
}
