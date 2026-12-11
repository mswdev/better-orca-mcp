import type { DatabaseSync } from "node:sqlite";
import { inTransaction } from "./oauth-database.js";
import { UNUSED_CLIENT_RETENTION_MS } from "./storage-limits.js";

/** What one sweep removed. */
export interface SweepResult {
  /** Records past their expiry time. */
  readonly expiredRecords: number;
  /** Dynamically registered clients that have had no grant for the retention period. */
  readonly unusedClients: number;
}

/**
 * Removes what the OAuth store no longer needs: every record past its expiry time (lookups
 * already ignore them, so this only frees space), and dynamically registered clients that have
 * had no grant for `UNUSED_CLIENT_RETENTION_MS`. Clients never expire on their own, and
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
    const expired = database.prepare("DELETE FROM oauth_record WHERE expires_at <= ?").run(now);
    const unused = database
      .prepare(
        `DELETE FROM oauth_record WHERE model = 'Client' AND COALESCE(active_at, created_at) <= ?
         AND NOT EXISTS (SELECT 1 FROM oauth_record AS grant_record
           WHERE grant_record.model = 'Grant' AND grant_record.client_id = oauth_record.record_key)`,
      )
      .run(now - UNUSED_CLIENT_RETENTION_MS);
    return { expiredRecords: Number(expired.changes), unusedClients: Number(unused.changes) };
  });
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
