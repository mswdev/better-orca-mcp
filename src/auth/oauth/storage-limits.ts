/**
 * How much the OAuth store keeps. Every limit is sized by who can make the store write a row:
 *
 * - **Anyone who can reach the server:** an `Interaction` per authorization request from an
 *   accepted client, a `Client` per registration while dynamic registration is on, and a
 *   `Session`, which the provider saves once anything is written to it (its logout page writes
 *   to an anonymous one; `lib/actions/end_session.js`). Their limits are separate from
 *   everything else, so filling them never blocks a token, grant or code write. When one of
 *   them is full, its oldest row goes to make room (never a client that holds a grant), so a
 *   flood of requests cannot hold every slot and lock the operator out: it can only push out a
 *   sign-in, session or registration. Losing a session costs nothing lasting, because tokens do
 *   not end with the login session and the password is asked for on every authorization.
 * - **A client the operator approved:** tokens. Each grant keeps at most a fixed number of
 *   live tokens of each kind, so one client refreshing in a loop removes only its own oldest
 *   tokens and never reaches the model-wide limit that other clients share.
 * - **The same client, as it refreshes:** used refresh tokens. Each one's hash is kept until its
 *   grant ends, so presenting it again revokes the grant. Nothing ever removes one to make room:
 *   a grant that has used {@link MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT} is revoked at its next
 *   refresh, and while {@link MAX_CONSUMED_REFRESH_TOKENS} are kept in all, refreshes are refused.
 *   How fast a grant may add them is bounded too (`MAX_REFRESHES_PER_GRANT_PER_MINUTE` in
 *   `web/request-ceiling.ts`).
 * - **The operator:** grants (after consent) and authorization codes (each issued only after
 *   the password).
 *
 * Replay records (`ReplayDetection`) are not kept. The provider writes one for a DPoP proof or a
 * JWT client assertion, and the server offers neither: the bearer lookup refuses
 * sender-constrained tokens, and a client assertion would set its own record's lifetime. A
 * configuration that reached the model fails at the adapter factory instead.
 *
 * When a model is at its row limit the store first removes that model's expired rows. If it is
 * still full, a model that anyone can write evicts its oldest row as above; every other model
 * refuses the write with {@link OAuthStorageLimitError}, because evicting a grant, code or
 * token would revoke access or let a used one be replayed unnoticed.
 */

const BYTES_PER_KIBIBYTE = 1024;
const MILLISECONDS_PER_MINUTE = 60 * 1000;
const MILLISECONDS_PER_HOUR = 60 * MILLISECONDS_PER_MINUTE;
const HOURS_PER_DAY = 24;

/** Most authorization requests in progress at once. */
export const MAX_INTERACTIONS = 500;
/** Most dynamically registered clients at once. */
export const MAX_REGISTERED_CLIENTS = 100;
/** Most login sessions at once. There is one operator; sessions are short-lived. */
export const MAX_SESSIONS = 100;
/** Most grants at once. One per approved authorization; the operator revokes old ones. */
export const MAX_GRANTS = 200;
/** Most access tokens per grant; a new one beyond this removes the grant's oldest. */
export const MAX_ACCESS_TOKENS_PER_GRANT = 20;
/**
 * Most live refresh tokens per grant; a new one beyond this removes the grant's oldest. A grant
 * holds one: each refresh uses it up and issues the next, and two refreshes with the same token
 * revoke the grant, whether one follows the other or both run at once (`consume` in
 * `model-adapter.ts`). A used token leaves this table for the table of used tokens (see
 * {@link MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT}), so this never removes one.
 */
export const MAX_REFRESH_TOKENS_PER_GRANT = 50;
/**
 * How many refreshes a client makes in a grant's life when it refreshes each time its access
 * token runs out: 30 days of 10-minute access tokens (`GRANT_TTL_SECONDS` over
 * `ACCESS_TOKEN_TTL_SECONDS` in `web/provider/provider-configuration.ts`, whose test checks it).
 */
export const FULL_CADENCE_REFRESHES_PER_GRANT = 4_320;
/**
 * Most refresh tokens one grant may use up in its life. Each used token's hash is kept until the
 * grant ends, so presenting it again revokes the grant however long ago it was used. A grant
 * that has used this many is revoked at its next refresh, and its client must be approved again;
 * no used token is ever dropped to make room. It is 4.6 times
 * {@link FULL_CADENCE_REFRESHES_PER_GRANT}: a refresh every 2 minutes 10 seconds, day and night,
 * for the grant's 30 days, which leaves room for clients that refresh early (one that refreshes
 * at half its access token's life needs 8,640). At about 200 bytes a used token, a grant at this
 * bound holds about 4 MB.
 */
export const MAX_CONSUMED_REFRESH_TOKENS_PER_GRANT = 20_000;
/**
 * Most used refresh tokens kept in all: enough for {@link MAX_GRANTS} grants that each refresh
 * at full cadence for their whole life. Clients that refresh earlier reach it sooner: about 100
 * grants that refresh at half their access token's life (8,640 each) fill it by the end of their
 * 30 days. When it is reached, every refresh that would add one more is refused with
 * `server_error`, whatever its grant, and its client keeps the token it presented; no grant's
 * used tokens are removed to make room, so refreshes go through again only as grants expire and
 * the sweep removes them, or the operator revokes some. About 172 MB at about 200 bytes each
 * (hash, grant id, two times and the index by grant).
 */
export const MAX_CONSUMED_REFRESH_TOKENS = MAX_GRANTS * FULL_CADENCE_REFRESHES_PER_GRANT;
/**
 * The longest client id stored. A token's client id travels to the policy layer in the caller's
 * context, which refuses a longer one (`MAX_CLIENT_TEXT_LENGTH` in
 * `src/policy/auth-context-transfer.ts`), so a client with a longer id must never get a token.
 */
export const MAX_CLIENT_ID_LENGTH = 2048;
/** The longest record id stored; the provider's own ids are far shorter. */
export const MAX_RECORD_ID_LENGTH = 2048;
/**
 * How long a dynamically registered client with no grant is kept, counted from its registration
 * or from when it last held a grant. Registration needs no credential, so the sweep removes a
 * registration that never reaches consent; a client whose grant is revoked or expires keeps its
 * registration this long, so it can ask for consent again.
 */
export const UNUSED_CLIENT_RETENTION_MS = HOURS_PER_DAY * MILLISECONDS_PER_HOUR;
/**
 * How long a grant that nothing can use any more is kept: one with no live token or code (a
 * client's own revocation removes its tokens but leaves the grant). Counted from the approval,
 * because the grant is saved at consent, before the code that the sign-in's last step issues; so
 * it must outlast a sign-in and its code, which `provider-configuration.test.ts` checks. A token
 * or code used within this time still counts, because the library marks the old one used before
 * it saves the new one when it refreshes or exchanges a code.
 */
export const UNUSED_GRANT_RETENTION_MS = 15 * MILLISECONDS_PER_MINUTE;

/**
 * What a full model does with a new row: `refuse` it, or `evictOldest` to make room, removing
 * the model's oldest row that no grant belongs to.
 */
export type WhenFull = "refuse" | "evictOldest";

/** What the store keeps of one oidc-provider model. */
export interface ModelStorageRule {
  /**
   * True when the record's id is a credential someone presents (a cookie, code or token): the
   * id is stored only as a hash, and masked wherever the record's payload repeats it.
   */
  readonly credentialId: boolean;
  /** Most rows of this model at once. */
  readonly maxRows: number;
  /** Largest stored payload, in bytes of JSON. */
  readonly maxPayloadBytes: number;
  /** Most rows of this model per grant; a new row beyond it removes that grant's oldest. */
  readonly maxRowsPerGrant?: number;
  /** What a new row does when the model is still full after its expired rows are removed. */
  readonly whenFull: WhenFull;
}

/**
 * Payload limit of an authorization request, which holds the request's parameters. A GET
 * request's line is bounded by Node's maximum header size (16 KiB by default).
 */
const INTERACTION_PAYLOAD_BYTES = 32 * BYTES_PER_KIBIBYTE;
/** Payload limit of a registered client's metadata. */
const CLIENT_PAYLOAD_BYTES = 16 * BYTES_PER_KIBIBYTE;
/** Payload limit of sessions, grants, codes and tokens. */
const SMALL_PAYLOAD_BYTES = 8 * BYTES_PER_KIBIBYTE;

/**
 * The oidc-provider 9.16.1 models the store keeps, and nothing else: an adapter for any other
 * model is refused, so a configuration that reaches an unexpected model fails loudly instead of
 * storing what this table does not describe. Model names are the provider's class names
 * (`lib/models/index.js`).
 */
export const MODEL_STORAGE_RULES = {
  // Anyone: one per authorization request from an accepted client.
  Interaction: {
    credentialId: true,
    maxRows: MAX_INTERACTIONS,
    maxPayloadBytes: INTERACTION_PAYLOAD_BYTES,
    whenFull: "evictOldest",
  },
  // Anyone, only while dynamic registration is on. Never expires; the sweep removes unused ones.
  Client: {
    credentialId: false,
    maxRows: MAX_REGISTERED_CLIENTS,
    maxPayloadBytes: CLIENT_PAYLOAD_BYTES,
    whenFull: "evictOldest",
  },
  // Anyone: an anonymous session is saved as soon as anything is written to it.
  Session: {
    credentialId: true,
    maxRows: MAX_SESSIONS,
    maxPayloadBytes: SMALL_PAYLOAD_BYTES,
    whenFull: "evictOldest",
  },
  // The operator, after consent.
  Grant: {
    credentialId: false,
    maxRows: MAX_GRANTS,
    maxPayloadBytes: SMALL_PAYLOAD_BYTES,
    whenFull: "refuse",
  },
  // The operator: a code is issued only after the password, which every authorization asks for.
  AuthorizationCode: {
    credentialId: true,
    maxRows: MAX_GRANTS,
    maxPayloadBytes: SMALL_PAYLOAD_BYTES,
    whenFull: "refuse",
  },
  // Clients the operator approved: tokens, bounded per grant as well.
  AccessToken: {
    credentialId: true,
    maxRows: MAX_GRANTS * MAX_ACCESS_TOKENS_PER_GRANT,
    maxPayloadBytes: SMALL_PAYLOAD_BYTES,
    maxRowsPerGrant: MAX_ACCESS_TOKENS_PER_GRANT,
    whenFull: "refuse",
  },
  RefreshToken: {
    credentialId: true,
    maxRows: MAX_GRANTS * MAX_REFRESH_TOKENS_PER_GRANT,
    maxPayloadBytes: SMALL_PAYLOAD_BYTES,
    maxRowsPerGrant: MAX_REFRESH_TOKENS_PER_GRANT,
    whenFull: "refuse",
  },
} as const satisfies Record<string, ModelStorageRule>;

/** The name of a model the store keeps. */
export type StoredModelName = keyof typeof MODEL_STORAGE_RULES;

/**
 * Most payload bytes the model limits above allow in all: the models' records stay below this
 * plus their indexes. A test keeps the sum of every model's rows times its payload limit under
 * it. The used refresh tokens are bounded apart, by {@link MAX_CONSUMED_REFRESH_TOKENS}.
 */
export const MAX_TOTAL_PAYLOAD_BYTES = 256 * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE;

/**
 * Tells whether the store keeps a model.
 *
 * @param name - A model name as oidc-provider passes it to the adapter.
 * @returns True for a key of {@link MODEL_STORAGE_RULES}.
 */
export function isStoredModel(name: string): name is StoredModelName {
  return Object.hasOwn(MODEL_STORAGE_RULES, name);
}

/** A write the store refused because a limit was reached. Its message names no stored value. */
export class OAuthStorageLimitError extends Error {
  /** @param message - Which limit was reached. */
  constructor(message: string) {
    super(message);
    this.name = "OAuthStorageLimitError";
  }
}
