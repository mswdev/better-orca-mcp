import type { DatabaseSync } from "node:sqlite";
import { type Adapter, type AdapterFactory, type AdapterPayload, errors } from "oidc-provider";
import { z } from "zod";
import { inTransaction } from "./oauth-database.js";
import { removeGrant } from "./record-sweep.js";
import {
  isStoredModel,
  MAX_CONSUMED_REFRESH_TOKENS,
  MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT,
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
 *
 * Codes and refresh tokens are used once: the library asks the store to `consume` one only after
 * its `find` gave it back unused, and a second use revokes the grant. Two requests can both find
 * one unused before either uses it, so `consume` is where that second use is caught, in the
 * transaction that marks the first: the grant is removed and the request fails with
 * `invalid_grant` (see {@link SqliteAuthorizationCodeAdapter} and
 * {@link SqliteRefreshTokenAdapter}). Refresh tokens differ again: a used one leaves
 * `oauth_record` for the compact table of used tokens, `consumed_refresh_token`, which keeps it
 * until its grant ends, and using one up is also where each grant's ceiling on refreshes is
 * checked.
 */

const MILLISECONDS_PER_SECOND = 1000;

/**
 * What a refresh refused by the ceiling is told, with the `slow_down` error: by its grant's own,
 * or, rarely, by the server-wide one (see `MAX_REFRESHES_PER_MINUTE` in `web/request-ceiling.ts`).
 */
const REFRESH_CEILING_DESCRIPTION =
  "too many refreshes in the last minute; refresh again in a minute";

/** How many used refresh tokens are kept: for one grant, and in all. */
export interface ConsumedRefreshTokenLimits {
  /** Most for one grant; a grant that has this many is revoked at its next refresh. */
  readonly perGrant: number;
  /** Most in all; a refresh that would add one more is refused. */
  readonly total: number;
}

/** What the adapters need. */
export interface ModelAdapterOptions {
  /** The open OAuth database. */
  readonly database: DatabaseSync;
  /** The current time in milliseconds; `Date.now` outside tests. */
  readonly now?: () => number;
  /**
   * The bounds on used refresh tokens: `MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT` and
   * `MAX_CONSUMED_REFRESH_TOKENS` when unset. Tests set smaller ones.
   */
  readonly consumedRefreshTokenLimits?: ConsumedRefreshTokenLimits;
  /**
   * Told the id of a grant that has used up its refresh tokens, when its next refresh token is
   * looked up, so the server can log why the grant is about to be revoked.
   */
  readonly onRefreshBoundReached?: (grantId: string) => void;
  /**
   * The ceiling on each grant's refreshes; none when unset. The server sets one
   * (`MAX_REFRESHES_PER_GRANT_PER_MINUTE` in `web/request-ceiling.ts`).
   */
  readonly refreshCeiling?: RefreshCeiling;
  /**
   * Told the id of a grant revoked because two requests used one of its codes or refresh tokens
   * at once, and which of the two it was, so the server can log it: the library's own
   * `grant.revoked` event is not sent for it.
   */
  readonly onConcurrentReplay?: (grantId: string, model: UsedOnceModel) => void;
}

/** The models whose records are used once: a second use revokes the grant. */
export type UsedOnceModel = "AuthorizationCode" | "RefreshToken";

/** A ceiling on how often one grant may refresh. */
export interface RefreshCeiling {
  /**
   * Counts one refresh of a grant if its window has room.
   *
   * @param grantId - The grant being refreshed.
   * @returns True when the refresh may go on; false when the grant is past its ceiling.
   */
  tryTake(grantId: string): boolean;
}

/** No ceiling: every refresh may go on. */
const NO_REFRESH_CEILING: RefreshCeiling = { tryTake: () => true };

/** Ignores what it is told. */
const ignoreGrant = (_grantId: string): void => undefined;

/** Ignores a revocation for a second use at once. */
const ignoreConcurrentReplay = (_grantId: string, _model: UsedOnceModel): void => undefined;

/** The bounds on used refresh tokens outside tests. */
const CONSUMED_REFRESH_TOKEN_LIMITS: ConsumedRefreshTokenLimits = {
  perGrant: MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT,
  total: MAX_CONSUMED_REFRESH_TOKENS,
};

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
    if (name === "RefreshToken") {
      return new SqliteRefreshTokenAdapter(options, now);
    }
    if (name === "AuthorizationCode") {
      return new SqliteAuthorizationCodeAdapter(options, now);
    }
    return new SqliteModelAdapter(name, options.database, now);
  };
}

/** The adapter for one model. */
class SqliteModelAdapter implements Adapter {
  private readonly rule: ModelStorageRule;

  constructor(
    protected readonly model: StoredModelName,
    protected readonly database: DatabaseSync,
    protected readonly now: () => number,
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

/** What marking a code used did, decided in one transaction. */
type MarkOutcome =
  | { readonly kind: "marked" }
  | { readonly kind: "missing" }
  | { readonly kind: "replayed"; readonly grantId: string | undefined };

/**
 * The adapter for authorization codes. The library exchanges a code in one token request
 * (`lib/actions/grants/authorization_code.js` at 9.16.1): it finds the code, checks it, then
 * `consumeGrantSource` (`lib/helpers/grant_source.js` 23-32) revokes the grant if `find` gave
 * the code back marked used, and otherwise calls `consume` and issues tokens. Two exchanges of
 * one code can both find it unused before either marks it; marking it in place without a
 * condition, as the other models do, then let both get tokens. RFC 6749 section 4.1.2 says the
 * second use must be refused, and should revoke what the first was issued.
 */
class SqliteAuthorizationCodeAdapter extends SqliteModelAdapter {
  private readonly onConcurrentReplay: (grantId: string, model: UsedOnceModel) => void;

  constructor(options: ModelAdapterOptions, now: () => number) {
    super("AuthorizationCode", options.database, now);
    this.onConcurrentReplay = options.onConcurrentReplay ?? ignoreConcurrentReplay;
  }

  /**
   * Marks the code used, only if it is not used yet. The library calls this only for a code its
   * `find` gave back unused, so a code already marked was used by another exchange between this
   * one's `find` and now. Its grant is removed with every token and code of it, in the same
   * transaction, and the exchange fails with `invalid_grant`, as the library's own branch does
   * for a code that comes back later; tokens the other exchange saves after that belong to no
   * grant and are refused (the bearer lookup and the library's grant check both need the grant).
   *
   * A code with no row is refused, with nothing to remove: it expired and was removed (by the
   * sweep, or by a full store making room), or its grant was removed, while the exchange ran. A
   * code lives a minute and its grant thirty days, so the grant may still be live, and going on
   * would give live tokens for a code no longer kept, to every exchange that found it. A used code
   * without a grant, which the library never issues, is refused with nothing to remove.
   *
   * @throws errors.InvalidGrant when the code was already used, and its grant is gone; or when
   *   the code is no longer kept.
   */
  override async consume(id: string): Promise<void> {
    const key = recordKey(this.model, id);
    const now = this.now();
    const outcome = inTransaction(this.database, () => this.markUsedOnce(key, now));
    if (outcome.kind === "marked") {
      return;
    }
    if (outcome.kind === "missing") {
      throw new errors.InvalidGrant("authorization code not found");
    }
    if (outcome.grantId !== undefined) {
      this.onConcurrentReplay(outcome.grantId, "AuthorizationCode");
    }
    throw new errors.InvalidGrant("authorization code already used");
  }

  /**
   * The work of {@link SqliteAuthorizationCodeAdapter.consume}, inside its transaction. A replay
   * is returned, not thrown, so that the grant's removal is kept.
   */
  private markUsedOnce(key: string, now: number): MarkOutcome {
    const marked = this.database
      .prepare(
        `UPDATE oauth_record SET consumed_at = ?
         WHERE model = ? AND record_key = ? AND consumed_at IS NULL`,
      )
      .run(Math.floor(now / MILLISECONDS_PER_SECOND), this.model, key);
    if (Number(marked.changes) > 0) {
      return { kind: "marked" };
    }
    const row = this.database
      .prepare("SELECT grant_id FROM oauth_record WHERE model = ? AND record_key = ?")
      .get(this.model, key) as { grant_id: string | null } | undefined;
    if (row === undefined) {
      return { kind: "missing" };
    }
    if (row.grant_id !== null) {
      removeGrant(this.database, row.grant_id, now);
    }
    return { kind: "replayed", grantId: row.grant_id ?? undefined };
  }
}

/** What using up a refresh token did, decided in one transaction. */
type UseUpOutcome =
  | { readonly kind: "moved" }
  | { readonly kind: "notMovable" }
  | { readonly kind: "replayed"; readonly grantId: string };

/**
 * The adapter for refresh tokens. The library rotates them: each refresh marks the presented
 * token used (`consume`) and issues the next, and a used token presented again revokes the whole
 * grant. It decides by what `find` returns (`lib/actions/grants/refresh_token.js` at 9.16.1):
 * nothing means "not found" (lines 45-49), refused without revoking anything; a record marked
 * `consumed` that passes the client, expiry, grant, scope and account checks reaches the replay
 * branch (lines 101-107), which removes it and revokes the grant with every token of it.
 *
 * So no used token may ever be "not found" while its grant lives. `consume` moves the token's
 * row to the table of used tokens ({@link ConsumedRefreshTokens}), which keeps only its hash,
 * grant and times, and removes nothing until its grant ends; `find` gives a used token back as a
 * record the library takes into its replay branch. When a grant has used up its bound, `find`
 * gives its live token back marked used as well, so the library's same branch revokes the grant
 * at its next refresh instead of the store dropping its oldest used token.
 *
 * `consume` also catches what `find` cannot: two refreshes that both found the token live before
 * either used it up (see {@link SqliteRefreshTokenAdapter.consume}), and a grant refreshing past
 * its ceiling.
 */
class SqliteRefreshTokenAdapter extends SqliteModelAdapter {
  private readonly consumedTokens: ConsumedRefreshTokens;
  private readonly ceiling: RefreshCeiling;
  private readonly onBoundReached: (grantId: string) => void;
  private readonly onConcurrentReplay: (grantId: string, model: UsedOnceModel) => void;

  constructor(options: ModelAdapterOptions, now: () => number) {
    super("RefreshToken", options.database, now);
    const limits = options.consumedRefreshTokenLimits ?? CONSUMED_REFRESH_TOKEN_LIMITS;
    this.consumedTokens = new ConsumedRefreshTokens(options.database, limits);
    this.ceiling = options.refreshCeiling ?? NO_REFRESH_CEILING;
    this.onBoundReached = options.onRefreshBoundReached ?? ignoreGrant;
    this.onConcurrentReplay = options.onConcurrentReplay ?? ignoreConcurrentReplay;
  }

  /**
   * Finds a live token, or a used one as a record marked used. A live token of a grant that has
   * used up its bound is marked used too, so the library revokes the grant.
   */
  override async find(id: string): Promise<AdapterPayload | undefined> {
    const live = await super.find(id);
    if (live === undefined) {
      return this.consumedTokens.find(id, this.now());
    }
    const grantId = live.grantId;
    if (live.consumed !== undefined || grantId === undefined) {
      return live;
    }
    if (!this.consumedTokens.hasReachedBound(grantId)) {
      return live;
    }
    this.onBoundReached(grantId);
    return { ...live, consumed: Math.floor(this.now() / MILLISECONDS_PER_SECOND) };
  }

  /**
   * Uses the token up: moves it to the used tokens. The library calls this only for a token its
   * `find` gave back live, so a token already among the used tokens here was used up by another
   * refresh between this one's `find` and now: two refreshes with one token, the replay the
   * library revokes for when they come one after the other. In one process the second one's
   * `find` usually comes after the first one's `consume`, and the library revokes then; this
   * catches the rest. The grant is removed with every token and code of it, in the same
   * transaction, and the refresh fails with `invalid_grant`; tokens the other refresh saves
   * after that belong to no grant and are refused (the bearer lookup and the library's grant
   * check both need the grant). As the library advises for `consume`, the second use is
   * rejected, not ignored.
   *
   * A token without an expiry or a grant, which the library never issues here, or whose grant
   * has just been removed, is marked used in place, as the other models are. A token with no row
   * at all, live or used, changes nothing: the third of three refreshes at once (the second
   * removed the grant and its tokens), or one whose grant `grants revoke` or the sweep removed
   * while it ran. That refresh still answers with new tokens, for a grant that no longer
   * exists, so they are refused at their first use, as above.
   *
   * @throws errors.InvalidGrant when the token was already used; the grant is gone.
   * @throws errors.SlowDown when its grant is past its ceiling; nothing changes, and the token
   *   stays live.
   * @throws OAuthStorageLimitError when the grant or the store is at its bound; nothing changes,
   *   and the token stays live.
   */
  override async consume(id: string): Promise<void> {
    const key = recordKey(this.model, id);
    const now = this.now();
    const outcome = inTransaction(this.database, () => this.useUp(key, now));
    if (outcome.kind === "replayed") {
      this.onConcurrentReplay(outcome.grantId, "RefreshToken");
      throw new errors.InvalidGrant("refresh token already used");
    }
    if (outcome.kind === "notMovable") {
      await super.consume(id);
    }
  }

  /** Removes a token, live or used. */
  override async destroy(id: string): Promise<void> {
    await super.destroy(id);
    this.consumedTokens.remove(recordKey(this.model, id));
  }

  // `revokeByGrantId` is the base one: it removes the grant's live tokens and keeps its used
  // ones. The library calls it with the grant kept when a client revokes its own access token
  // (`revokeGrantPolicy`, `lib/helpers/defaults.js`), and a used token presented afterwards must
  // still revoke that grant. The used tokens go when the grant's row does.

  /**
   * The work of {@link SqliteRefreshTokenAdapter.consume}, inside its transaction. A throw rolls
   * it back; a replay is returned, not thrown, so that the grant's removal is kept.
   */
  private useUp(key: string, now: number): UseUpOutcome {
    const live = this.consumedTokens.movableRow(key);
    if (live === undefined) {
      return this.revokeIfUsed(key, now);
    }
    if (!this.ceiling.tryTake(live.grant_id)) {
      throw new errors.SlowDown(REFRESH_CEILING_DESCRIPTION);
    }
    this.consumedTokens.move(key, live, now);
    return { kind: "moved" };
  }

  /** Removes the grant of a token that is already used; otherwise the token is not movable. */
  private revokeIfUsed(key: string, now: number): UseUpOutcome {
    const grantId = this.consumedTokens.grantOf(key);
    if (grantId === undefined) {
      return { kind: "notMovable" };
    }
    removeGrant(this.database, grantId, now);
    return { kind: "replayed", grantId };
  }
}

/** A used token as {@link ConsumedRefreshTokens.find} reads it, with its grant's payload. */
interface ConsumedTokenRow {
  grant_id: string;
  expires_at: number;
  consumed_at: number;
  grant_payload: string;
}

/** A live refresh token that can move to the used tokens: its grant and expiry. */
interface MovableRow {
  grant_id: string;
  expires_at: number;
}

/** The parts of a stored grant that a used token's record is built from. */
const GrantPayloadSchema = z.object({
  accountId: z.string(),
  clientId: z.string(),
  openid: z.object({ scope: z.string().optional() }).optional(),
  resources: z.record(z.string(), z.string()).optional(),
});

/** A stored grant, as far as {@link GrantPayloadSchema} reads it. */
type GrantPayload = z.infer<typeof GrantPayloadSchema>;

/**
 * The used refresh tokens (`consumed_refresh_token`): for each, its SHA-256, its grant, its
 * expiry and when it was used. A grant's rows go with the grant's own row (a trigger removes them
 * when it is deleted, see `oauth-database.ts`), and one at a time when the library destroys a
 * token it was shown; never to make room. The bounds are checked against the counts the
 * database keeps (`consumed_refresh_token_count` and `consumed_refresh_token_total`), so every
 * read here is of at most one row of each table.
 */
class ConsumedRefreshTokens {
  constructor(
    private readonly database: DatabaseSync,
    private readonly limits: ConsumedRefreshTokenLimits,
  ) {}

  /**
   * A refresh token's row in `oauth_record` with an expiry and a grant that still exists: one
   * that {@link ConsumedRefreshTokens.move} can move.
   *
   * @param key - The token's record key (its SHA-256, hex).
   */
  movableRow(key: string): MovableRow | undefined {
    return this.database
      .prepare(
        `SELECT token.grant_id, token.expires_at FROM oauth_record AS token
         JOIN oauth_record AS grant_record
           ON grant_record.model = 'Grant' AND grant_record.record_key = token.grant_id
         WHERE token.model = 'RefreshToken' AND token.record_key = ?
           AND token.expires_at IS NOT NULL`,
      )
      .get(key) as MovableRow | undefined;
  }

  /**
   * Moves a live token's row here. Call inside a transaction, with the row
   * {@link ConsumedRefreshTokens.movableRow} just read, so every row here has a grant whose
   * deletion removes it.
   *
   * @param key - The token's record key (its SHA-256, hex).
   * @param row - Its grant and expiry.
   * @param now - The current time in milliseconds.
   * @throws OAuthStorageLimitError when the grant or the table is at its bound.
   */
  move(key: string, row: MovableRow, now: number): void {
    this.makeRoom(row.grant_id);
    this.database
      .prepare(
        `INSERT INTO consumed_refresh_token (token_key, grant_id, expires_at, consumed_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(tokenKey(key), row.grant_id, row.expires_at, Math.floor(now / MILLISECONDS_PER_SECOND));
    this.database
      .prepare("DELETE FROM oauth_record WHERE model = 'RefreshToken' AND record_key = ?")
      .run(key);
  }

  /**
   * The grant of a used token, if it is one.
   *
   * @param key - The token's record key (its SHA-256, hex).
   */
  grantOf(key: string): string | undefined {
    const row = this.database
      .prepare("SELECT grant_id FROM consumed_refresh_token WHERE token_key = ?")
      .get(tokenKey(key)) as { grant_id: string } | undefined;
    return row?.grant_id;
  }

  /**
   * Finds a used token that has not expired and whose grant still exists.
   *
   * @param id - The token as presented.
   * @param now - The current time in milliseconds.
   * @returns Its record marked used, or `undefined`.
   */
  find(id: string, now: number): AdapterPayload | undefined {
    const row = this.database
      .prepare(
        `SELECT used.grant_id, used.expires_at, used.consumed_at,
           grant_record.payload AS grant_payload
         FROM consumed_refresh_token AS used
         JOIN oauth_record AS grant_record
           ON grant_record.model = 'Grant' AND grant_record.record_key = used.grant_id
         WHERE used.token_key = ? AND used.expires_at > ?`,
      )
      .get(tokenKey(recordKey("RefreshToken", id)), now) as ConsumedTokenRow | undefined;
    return row === undefined ? undefined : consumedTokenPayload(id, row);
  }

  /** True when a grant has used as many refresh tokens as it may. */
  hasReachedBound(grantId: string): boolean {
    return this.usedByGrant(grantId) >= this.limits.perGrant;
  }

  /** Removes one used token by its record key. */
  remove(key: string): void {
    this.database
      .prepare("DELETE FROM consumed_refresh_token WHERE token_key = ?")
      .run(tokenKey(key));
  }

  /**
   * Refuses a new row past either bound. Nothing is removed to make room: a grant's rows go with
   * the grant, and the sweep removes an expired grant (`record-sweep.ts`, every
   * `OAUTH_SWEEP_INTERVAL_MS`), so the rows of an expired grant count toward the total until
   * then.
   */
  private makeRoom(grantId: string): void {
    if (this.hasReachedBound(grantId)) {
      throw new OAuthStorageLimitError(
        `A grant already used the most refresh tokens the OAuth store keeps for one (${this.limits.perGrant})`,
      );
    }
    if (this.usedInAll() >= this.limits.total) {
      throw new OAuthStorageLimitError(
        `The OAuth store already holds the most used refresh tokens it keeps (${this.limits.total})`,
      );
    }
  }

  /** How many used tokens a grant has, as the database keeps the count. */
  private usedByGrant(grantId: string): number {
    const row = this.database
      .prepare("SELECT used FROM consumed_refresh_token_count WHERE grant_id = ?")
      .get(grantId) as { used: number } | undefined;
    return row?.used ?? 0;
  }

  /**
   * How many used tokens are kept in all, as the database keeps the count. The row is written
   * with the schema; were it missing, the store is taken as full, so refreshes are refused
   * rather than counted wrong.
   */
  private usedInAll(): number {
    const row = this.database
      .prepare("SELECT used FROM consumed_refresh_token_total WHERE singleton = 1")
      .get() as { used: number } | undefined;
    return row?.used ?? Number.POSITIVE_INFINITY;
  }
}

/** A used token's key: its SHA-256 as 32 bytes, half the size of the hex record key. */
function tokenKey(recordKeyHex: string): Buffer {
  return Buffer.from(recordKeyHex, "hex");
}

/**
 * The record of a used token, as the library needs it to reach its replay branch: the checks
 * before it read the client, expiry, grant, account and scope, and `consumed` sends it in. The
 * client, account and scope are the grant's. Every token of a grant carries the grant's client
 * and account, and no more scope than the grant holds, so a replay that the token's own record
 * would have taken into that branch, with or without a `scope` parameter, this one takes too.
 *
 * @returns The record, or `undefined` when the stored grant cannot be read.
 */
function consumedTokenPayload(id: string, row: ConsumedTokenRow): AdapterPayload | undefined {
  const grant = GrantPayloadSchema.safeParse(
    fromStoredPayload("Grant", row.grant_payload, undefined),
  );
  if (!grant.success) {
    return undefined;
  }
  return {
    jti: id,
    kind: "RefreshToken",
    grantId: row.grant_id,
    clientId: grant.data.clientId,
    accountId: grant.data.accountId,
    scope: grantedScope(grant.data),
    exp: Math.floor(row.expires_at / MILLISECONDS_PER_SECOND),
    consumed: row.consumed_at,
  };
}

/** Every scope a grant holds, for OpenID and for each resource, once each. */
function grantedScope(grant: GrantPayload): string {
  const scopes = [grant.openid?.scope ?? "", ...Object.values(grant.resources ?? {})];
  const words = scopes.flatMap((scope) => scope.split(" ")).filter((word) => word.length > 0);
  return [...new Set(words)].join(" ");
}
