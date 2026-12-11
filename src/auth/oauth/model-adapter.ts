import type { DatabaseSync } from "node:sqlite";
import type { Adapter, AdapterFactory, AdapterPayload } from "oidc-provider";
import { inTransaction } from "./oauth-database.js";
import {
  isStoredModel,
  MODEL_STORAGE_RULES,
  type ModelStorageRule,
  OAuthStorageLimitError,
  type StoredModelName,
} from "./storage-limits.js";
import {
  fromStoredPayload,
  recordKey,
  type StoredRecord,
  toStoredRecord,
} from "./stored-record.js";

/**
 * oidc-provider's storage adapter on the OAuth database. The provider builds one adapter per
 * model, lazily, by calling the factory with the model's class name (`getBaseModel` in
 * `lib/models/base_model.js`), and expects the contract of its own in-memory adapter
 * (`lib/adapters/memory_adapter.js`): `find` returns nothing for an expired record, `consume`
 * marks a record with the time in seconds, and `revokeByGrantId` removes a model's records of
 * one grant. How a record avoids writing a credential to disk is described in
 * `stored-record.ts`; how much is kept, in `storage-limits.ts`.
 */

const MILLISECONDS_PER_SECOND = 1000;

/** What the adapters need. */
export interface ModelAdapterOptions {
  /** The open OAuth database. */
  readonly database: DatabaseSync;
  /** The current time in milliseconds; `Date.now` outside tests. */
  readonly now?: () => number;
}

/** One stored row as the reads below select it. */
interface PayloadRow {
  payload: string;
  expires_at: number | null;
  consumed_at: number | null;
}

/**
 * Builds the factory for oidc-provider's `adapter` option.
 *
 * @param options - The database and the clock.
 * @returns A factory that gives an adapter for each model the store keeps.
 * @throws Error, from the factory, for a model the store does not keep (see
 *   `MODEL_STORAGE_RULES`); its message names only the model.
 * @example new Provider(issuer, { adapter: createModelAdapterFactory({ database }) });
 */
export function createModelAdapterFactory(options: ModelAdapterOptions): AdapterFactory {
  const now = options.now ?? Date.now;
  return (name) => {
    if (!isStoredModel(name)) {
      throw new Error(`The OAuth store does not keep ${name} records`);
    }
    return new SqliteModelAdapter(name, options.database, now);
  };
}

/** The adapter for one model. */
class SqliteModelAdapter implements Adapter {
  private readonly rule: ModelStorageRule;

  constructor(
    private readonly model: StoredModelName,
    private readonly database: DatabaseSync,
    private readonly now: () => number,
  ) {
    this.rule = MODEL_STORAGE_RULES[model];
  }

  /** Stores a record, making room first when it is new (see `storage-limits.ts`). */
  async upsert(id: string, payload: AdapterPayload, expiresIn?: number): Promise<void> {
    const record = toStoredRecord(this.model, id, payload);
    const now = this.now();
    const expiresAt = expiresIn === undefined ? null : now + expiresIn * MILLISECONDS_PER_SECOND;
    inTransaction(this.database, () => {
      if (!this.exists(record.key)) {
        this.makeRoom(record, now);
      }
      this.write(record, now, expiresAt);
    });
  }

  /** Finds a live record by the id oidc-provider presents. */
  async find(id: string): Promise<AdapterPayload | undefined> {
    const row = this.database
      .prepare(
        "SELECT payload, expires_at, consumed_at FROM oauth_record WHERE model = ? AND record_key = ?",
      )
      .get(this.model, recordKey(this.model, id)) as PayloadRow | undefined;
    return this.toLivePayload(row, id);
  }

  /** Finds a live login session by its uid. Only sessions have one. */
  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    const row = this.database
      .prepare(
        `SELECT payload, expires_at, consumed_at FROM oauth_record
         WHERE model = ? AND session_uid = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(this.model, uid) as PayloadRow | undefined;
    return this.toLivePayload(row, undefined);
  }

  /** Device codes are the only records with a user code, and the store keeps none. */
  async findByUserCode(): Promise<undefined> {
    return undefined;
  }

  /** Marks a record used, as oidc-provider's `consumed` (seconds since the epoch). */
  async consume(id: string): Promise<void> {
    this.database
      .prepare("UPDATE oauth_record SET consumed_at = ? WHERE model = ? AND record_key = ?")
      .run(Math.floor(this.now() / MILLISECONDS_PER_SECOND), this.model, recordKey(this.model, id));
  }

  /** Removes a record. */
  async destroy(id: string): Promise<void> {
    this.database
      .prepare("DELETE FROM oauth_record WHERE model = ? AND record_key = ?")
      .run(this.model, recordKey(this.model, id));
  }

  /** Removes this model's records of one grant. */
  async revokeByGrantId(grantId: string): Promise<void> {
    this.database
      .prepare("DELETE FROM oauth_record WHERE model = ? AND grant_id = ?")
      .run(this.model, grantId);
  }

  /** The payload of a row that exists and has not expired, with the presented id put back. */
  private toLivePayload(
    row: PayloadRow | undefined,
    id: string | undefined,
  ): AdapterPayload | undefined {
    if (row === undefined || (row.expires_at !== null && row.expires_at <= this.now())) {
      return undefined;
    }
    const payload = fromStoredPayload(this.model, row.payload, id);
    return row.consumed_at === null ? payload : { ...payload, consumed: row.consumed_at };
  }

  /** True when a record with this key is already stored. */
  private exists(key: string): boolean {
    return (
      this.database
        .prepare("SELECT 1 FROM oauth_record WHERE model = ? AND record_key = ?")
        .get(this.model, key) !== undefined
    );
  }

  /**
   * Before a new record: trims its grant's oldest records of this model to leave room for it,
   * then checks the model's row limit, removing expired rows first. When it is still full, a
   * model that anyone can write evicts its oldest row; any other refuses the write.
   */
  private makeRoom(record: StoredRecord, now: number): void {
    if (this.rule.maxRowsPerGrant !== undefined && record.grantId !== undefined) {
      this.trimGrant(record.grantId, this.rule.maxRowsPerGrant - 1);
    }
    if (this.countRows() < this.rule.maxRows) {
      return;
    }
    this.database
      .prepare("DELETE FROM oauth_record WHERE model = ? AND expires_at <= ?")
      .run(this.model, now);
    if (this.countRows() < this.rule.maxRows) {
      return;
    }
    if (this.rule.whenFull === "evictOldest" && this.evictOldest()) {
      return;
    }
    throw new OAuthStorageLimitError(
      `The OAuth store already holds the most ${this.model} records it keeps (${this.rule.maxRows})`,
    );
  }

  /**
   * Removes this model's oldest row that no grant belongs to. Only a registered client can have
   * a grant (its id is the grant's client id); an interaction or a session never does.
   *
   * @returns False when every row has a grant, so nothing could be removed.
   */
  private evictOldest(): boolean {
    const removed = this.database
      .prepare(
        `DELETE FROM oauth_record WHERE rowid = (
           SELECT candidate.rowid FROM oauth_record AS candidate WHERE candidate.model = ?
           AND NOT EXISTS (SELECT 1 FROM oauth_record AS grant_record
             WHERE grant_record.model = 'Grant' AND grant_record.client_id = candidate.record_key)
           ORDER BY candidate.created_at ASC, candidate.rowid ASC LIMIT 1)`,
      )
      .run(this.model);
    return Number(removed.changes) > 0;
  }

  /** Removes all but the newest `keep` records of this model for one grant. */
  private trimGrant(grantId: string, keep: number): void {
    this.database
      .prepare(
        `DELETE FROM oauth_record WHERE rowid IN (
           SELECT rowid FROM oauth_record WHERE model = ? AND grant_id = ?
           ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ?)`,
      )
      .run(this.model, grantId, keep);
  }

  /** How many records of this model are stored. */
  private countRows(): number {
    const row = this.database
      .prepare("SELECT COUNT(*) AS count FROM oauth_record WHERE model = ?")
      .get(this.model) as { count: number };
    return row.count;
  }

  /** Inserts the record, or replaces the payload and times of an existing one. */
  private write(record: StoredRecord, now: number, expiresAt: number | null): void {
    this.database
      .prepare(
        `INSERT INTO oauth_record
           (model, record_key, grant_id, client_id, session_uid, payload, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (model, record_key) DO UPDATE SET grant_id = excluded.grant_id,
           client_id = excluded.client_id, session_uid = excluded.session_uid,
           payload = excluded.payload, expires_at = excluded.expires_at`,
      )
      .run(
        this.model,
        record.key,
        record.grantId ?? null,
        record.clientId ?? null,
        record.sessionUid ?? null,
        record.payload,
        now,
        expiresAt,
      );
  }
}
