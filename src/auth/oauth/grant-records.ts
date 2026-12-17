import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { cleanClientName } from "./client-name.js";
import { inTransaction } from "./oauth-database.js";
import { markClientsActive } from "./record-sweep.js";

/**
 * The grants the operator approved, as the `grants` commands list and revoke them. A grant is
 * oidc-provider's record of one consent (`lib/models/grant.js`); its tokens and codes carry its
 * id in the `grant_id` column, so revoking a grant removes them in the same transaction, and its
 * used refresh tokens go with its row (a trigger, see `oauth-database.ts`).
 */

/** One grant as the operator sees it. */
export interface GrantRecord {
  /** The grant's id, which `grants revoke` takes. */
  readonly grantId: string;
  /** The client it was granted to. */
  readonly clientId: string;
  /** The client's name as the consent page showed it, if it gave one. */
  readonly clientName?: string;
  /** The scopes granted for each resource: `{ "<resource>": ["<scope>", …] }`. */
  readonly resourceScopes: Readonly<Record<string, readonly string[]>>;
  /** When the operator approved it, in milliseconds since the epoch. */
  readonly createdAt: number;
  /** When it expires, in milliseconds since the epoch, if it does. */
  readonly expiresAt?: number;
  /** Access and refresh tokens of the grant that are neither expired nor used. */
  readonly liveTokenCount: number;
}

/** The parts of a stored grant payload the listing reads. */
const GrantPayloadSchema = z.object({
  resources: z.record(z.string(), z.string()).optional(),
});

/** One grant row with its live token count. */
interface GrantRow {
  record_key: string;
  client_id: string;
  client_name: string | null;
  payload: string;
  created_at: number;
  expires_at: number | null;
  live_tokens: number;
}

/**
 * Lists the grants that have not expired, oldest first.
 *
 * @param database - The open OAuth database.
 * @param now - The current time in milliseconds.
 * @returns The grants; never a token or code.
 */
export function listGrants(database: DatabaseSync, now: number): GrantRecord[] {
  const rows = database
    .prepare(
      `SELECT grant_record.record_key, grant_record.client_id, grant_record.client_name,
         grant_record.payload, grant_record.created_at, grant_record.expires_at,
         (SELECT COUNT(*) FROM oauth_record AS token
           WHERE token.grant_id = grant_record.record_key
             AND token.model IN ('AccessToken', 'RefreshToken') AND token.consumed_at IS NULL
             AND (token.expires_at IS NULL OR token.expires_at > :now)) AS live_tokens
       FROM oauth_record AS grant_record
       WHERE grant_record.model = 'Grant'
         AND (grant_record.expires_at IS NULL OR grant_record.expires_at > :now)
       ORDER BY grant_record.created_at, grant_record.rowid`,
    )
    .all({ now }) as unknown as GrantRow[];
  return rows.map(toGrantRecord);
}

/**
 * Whether a client holds a grant that has not expired, that is, whether the operator approved it
 * and has not revoked it since.
 *
 * @param database - The open OAuth database.
 * @param clientId - The client id; for a metadata-document client, its document's address.
 * @param now - The current time in milliseconds.
 * @returns True when the client holds at least one such grant.
 */
export function clientHoldsGrant(database: DatabaseSync, clientId: string, now: number): boolean {
  const row = database
    .prepare(
      `SELECT 1 FROM oauth_record WHERE model = 'Grant' AND client_id = ?
         AND (expires_at IS NULL OR expires_at > ?) LIMIT 1`,
    )
    .get(clientId, now);
  return row !== undefined;
}

/**
 * Records the name of the client a grant was given to, cleaned as the consent page shows it.
 *
 * @param database - The open OAuth database.
 * @param grantId - The grant the operator just approved.
 * @param clientName - The name as the client gave it; untrusted.
 * @returns True when the grant exists and the name had something printable to keep.
 */
export function nameGrantClient(
  database: DatabaseSync,
  grantId: string,
  clientName: unknown,
): boolean {
  const cleaned = cleanClientName(clientName);
  if (cleaned === undefined) {
    return false;
  }
  const named = database
    .prepare("UPDATE oauth_record SET client_name = ? WHERE model = 'Grant' AND record_key = ?")
    .run(cleaned, grantId);
  return Number(named.changes) > 0;
}

/**
 * Revokes one grant: removes it and every token, code and pending authorization of it at once.
 * A client holding one of its tokens is refused from its next request on. A registered client
 * keeps its registration for the retention period, so it can ask for consent again.
 *
 * @param database - The open OAuth database.
 * @param grantId - The grant's id, as {@link listGrants} gives it.
 * @param now - The current time in milliseconds.
 * @returns True when the grant existed.
 */
export function revokeGrant(database: DatabaseSync, grantId: string, now: number): boolean {
  return inTransaction(database, () => {
    markClientsActive(database, now, grantId);
    database.prepare("DELETE FROM oauth_record WHERE grant_id = ?").run(grantId);
    const removed = database
      .prepare("DELETE FROM oauth_record WHERE model = 'Grant' AND record_key = ?")
      .run(grantId);
    return Number(removed.changes) > 0;
  });
}

/**
 * Revokes every grant, with every token and code of them. Registered clients keep their
 * registrations for the retention period, as with {@link revokeGrant}.
 *
 * @param database - The open OAuth database.
 * @param now - The current time in milliseconds.
 * @returns How many grants there were.
 */
export function revokeAllGrants(database: DatabaseSync, now: number): number {
  return inTransaction(database, () => {
    markClientsActive(database, now);
    database.prepare("DELETE FROM oauth_record WHERE grant_id IS NOT NULL").run();
    const removed = database.prepare("DELETE FROM oauth_record WHERE model = 'Grant'").run();
    return Number(removed.changes);
  });
}

/** One row as the operator sees it; a payload that does not parse lists no scopes. */
function toGrantRecord(row: GrantRow): GrantRecord {
  return {
    grantId: row.record_key,
    clientId: row.client_id,
    ...namedClient(row.client_name),
    resourceScopes: readResourceScopes(row.payload),
    createdAt: row.created_at,
    ...(row.expires_at === null ? {} : { expiresAt: row.expires_at }),
    liveTokenCount: row.live_tokens,
  };
}

/** The client name field of a row, cleaned again in case the file was written by other means. */
function namedClient(stored: string | null): { clientName?: string } {
  const clientName = cleanClientName(stored);
  return clientName === undefined ? {} : { clientName };
}

/**
 * The scopes of each resource in a stored grant payload, or none when it cannot be read. The
 * provider keeps each resource's scopes as one space-separated string, with a trailing space.
 */
function readResourceScopes(payload: string): Readonly<Record<string, readonly string[]>> {
  let resources: Record<string, string>;
  try {
    resources = GrantPayloadSchema.parse(JSON.parse(payload)).resources ?? {};
  } catch {
    return {};
  }
  return Object.fromEntries(
    Object.entries(resources).map(([resource, scope]) => [resource, splitScope(scope)]),
  );
}

/** The scopes of a space-separated scope string. */
function splitScope(scope: string): string[] {
  return scope.split(" ").filter((entry) => entry.length > 0);
}
