import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "./oauth-database.js";
import { UNUSED_CLIENT_RETENTION_MS, UNUSED_GRANT_RETENTION_MS } from "./storage-limits.js";

const MILLISECONDS_PER_SECOND = 1000;

/**
 * Unexpired grants approved at least `UNUSED_GRANT_RETENTION_MS` ago with no access token,
 * refresh token or code that is unexpired and either unused or used since then (an expired grant
 * is removed with the other expired records). A refresh token, once used, is in
 * `consumed_refresh_token`. `consumed_at` is in seconds.
 */
const UNUSED_GRANTS_QUERY = `
  SELECT record_key FROM oauth_record AS grant_record
  WHERE grant_record.model = 'Grant' AND grant_record.created_at <= :cutoff
    AND (grant_record.expires_at IS NULL OR grant_record.expires_at > :now)
    AND NOT EXISTS (SELECT 1 FROM oauth_record AS credential
      WHERE credential.grant_id = grant_record.record_key
        AND credential.model IN ('AccessToken', 'RefreshToken', 'AuthorizationCode')
        AND (credential.consumed_at IS NULL OR credential.consumed_at > :cutoffSeconds)
        AND (credential.expires_at IS NULL OR credential.expires_at > :now))
    AND NOT EXISTS (SELECT 1 FROM consumed_refresh_token AS used
      WHERE used.grant_id = grant_record.record_key AND used.consumed_at > :cutoffSeconds
        AND used.expires_at > :now)`;

/** What one sweep removed. */
export interface SweepResult {
  /** Records past their expiry time. */
  readonly expiredRecords: number;
  /** Dynamically registered clients that have had no grant for the retention period. */
  readonly unusedClients: number;
  /** Grants with nothing left to use, removed with their used and expired tokens. */
  readonly unusedGrants: number;
}

/**
 * Removes what the OAuth store no longer needs: grants that nothing can use any more (see
 * {@link removeUnusedGrants}), every record past its expiry time (lookups already ignore them, so
 * this only frees space; an expired grant takes its used refresh tokens with it, see
 * `oauth-database.ts`), and dynamically registered clients that have had no grant for
 * `UNUSED_CLIENT_RETENTION_MS`. Clients never expire on their own, and
 * registration needs no credential, so without this an abandoned registration would hold one of
 * the store's client slots for ever. Clients that hold a grant are first marked active, so one
 * whose grant expires in this sweep is kept for the full period after it.
 *
 * @param database - The open OAuth database.
 * @param now - The current time in milliseconds.
 * @returns How many records of each kind were removed.
 */
export function sweepOAuthRecords(database: DatabaseSync, now: number): SweepResult {
  return inTransaction(database, () => {
    markClientsActive(database, now);
    const unusedGrants = removeUnusedGrants(database, now);
    const expired = database.prepare("DELETE FROM oauth_record WHERE expires_at <= ?").run(now);
    const unused = database
      .prepare(
        `DELETE FROM oauth_record WHERE model = 'Client' AND COALESCE(active_at, created_at) <= ?
         AND NOT EXISTS (SELECT 1 FROM oauth_record AS grant_record
           WHERE grant_record.model = 'Grant' AND grant_record.client_id = oauth_record.record_key)`,
      )
      .run(now - UNUSED_CLIENT_RETENTION_MS);
    return {
      expiredRecords: Number(expired.changes),
      unusedClients: Number(unused.changes),
      unusedGrants,
    };
  });
}

/**
 * Removes the grants that nothing can use any more, with every record of them and their used
 * refresh tokens, as revoking one does ({@link removeGrant}). Each counts toward the grant limit
 * (`MAX_GRANTS`), past which approvals fail, so without this the grants of clients that revoked
 * their own tokens would fill it. A grant is kept for `UNUSED_GRANT_RETENTION_MS` after its
 * approval, and while any of its tokens or codes is live or was used within that time (see the
 * constant for why).
 *
 * @param database - The open OAuth database, inside a transaction.
 * @param now - The current time in milliseconds.
 * @returns How many grants were removed.
 */
function removeUnusedGrants(database: DatabaseSync, now: number): number {
  const cutoff = now - UNUSED_GRANT_RETENTION_MS;
  const unused = database
    .prepare(UNUSED_GRANTS_QUERY)
    .all({ cutoff, cutoffSeconds: cutoff / MILLISECONDS_PER_SECOND, now }) as Array<{
    record_key: string;
  }>;
  for (const { record_key: grantId } of unused) {
    removeGrant(database, grantId, now);
  }
  return unused.length;
}

/**
 * Removes one grant with every token, code and pending authorization of it, and its used refresh
 * tokens with its row (a trigger, see `oauth-database.ts`): the one removal behind the operator's
 * `grants revoke`, the sweep of unused grants, and a refresh token used by two refreshes at once
 * (`model-adapter.ts`). Its registered client is first marked active, so it keeps its
 * registration for `UNUSED_CLIENT_RETENTION_MS` and can ask for consent again.
 *
 * @param database - The open OAuth database, inside a transaction.
 * @param grantId - The grant's id.
 * @param now - The current time in milliseconds.
 * @returns True when the grant existed.
 */
export function removeGrant(database: DatabaseSync, grantId: string, now: number): boolean {
  markClientsActive(database, now, grantId);
  database.prepare("DELETE FROM oauth_record WHERE grant_id = ?").run(grantId);
  const removed = database
    .prepare("DELETE FROM oauth_record WHERE model = 'Grant' AND record_key = ?")
    .run(grantId);
  return Number(removed.changes) > 0;
}

/**
 * Marks the registered clients that hold a grant as active now, restarting their retention
 * period (`UNUSED_CLIENT_RETENTION_MS`). Called before grants are removed, so a client keeps its
 * registration for that period after its last grant goes. Clients named only by a URL (client
 * metadata documents) have no stored row, so nothing changes for them.
 *
 * @param database - The open OAuth database, inside a transaction.
 * @param now - The current time in milliseconds.
 * @param grantId - Only the client of this grant; every client with a grant when absent.
 */
export function markClientsActive(database: DatabaseSync, now: number, grantId?: string): void {
  database
    .prepare(
      `UPDATE oauth_record SET active_at = ?1 WHERE model = 'Client' AND record_key IN (
         SELECT client_id FROM oauth_record WHERE model = 'Grant'
         AND (?2 IS NULL OR record_key = ?2))`,
    )
    .run(now, grantId ?? null);
}
