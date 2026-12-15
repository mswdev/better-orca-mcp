import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import {
  type GrantRecord,
  listGrants,
  revokeAllGrants,
  revokeGrant,
} from "../auth/oauth/grant-records.js";
import {
  type ClearedLogin,
  clearLoginState,
  type LoginCounter,
} from "../auth/oauth/login-state.js";
import { openOAuthDatabase } from "../auth/oauth/oauth-database.js";
import { readSingleTier } from "../auth/oauth/web/tier-scopes.js";
import { OperatorUsageError, parseOperatorOptions } from "./operator-arguments.js";
import {
  EXIT_FAILURE,
  EXIT_SUCCESS,
  type OAuthStoreOpening,
  type OperatorDependencies,
} from "./operator-context.js";
import { printable } from "./terminal-text.js";

/**
 * The OAuth operator commands. They read and change the server's OAuth database directly, so
 * they work while the server runs: the server reads grants, tokens and the login state from the
 * database on every request. They never print a token or code; the database holds none.
 */

/** The option that revokes every grant. */
const REVOKE_ALL_OPTION = "--all";
const JSON_INDENT = 2;
const LIST_HEADER = "GRANT\tTIER\tLIVE TOKENS\tCREATED\tCLIENT NAME\tCLIENT ID";
const NO_TIER = "(none)";
const NO_NAME = "(no name)";

/**
 * Opens the OAuth database at a path if it exists. It is never created here: a command run with
 * the wrong data directory says so instead of creating an empty database there.
 *
 * @param databasePath - The database file, or undefined when no data directory is configured.
 * @returns The open database, or the problem in words that name the variable to check.
 */
export function openExistingOAuthStore(databasePath: string | undefined): OAuthStoreOpening {
  if (databasePath === undefined) {
    return { problem: "Set ORCA_MCP_DATA_DIR to the server's data directory." };
  }
  if (!existsSync(databasePath)) {
    return {
      problem:
        "No OAuth database in ORCA_MCP_DATA_DIR: the server has not run there with MCP_OAUTH_ENABLED=true.",
    };
  }
  return { database: openOAuthDatabase(databasePath) };
}

/**
 * `grants list [--json]`: lists the grants the operator approved that have not expired.
 *
 * @param args - Arguments after `grants list`.
 * @param dependencies - Standard streams and the OAuth database.
 * @returns The exit code: failure when the database cannot be opened.
 * @throws OperatorUsageError for a bad command line.
 */
export async function grantsList(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const { json } = parseOperatorOptions(args, ["json"]);
  return withOAuthStore(dependencies, (database) => {
    const grants = listGrants(database, Date.now()).map(describeGrant);
    dependencies.stdout.write(json ? grantsJson(grants) : grantsText(grants));
    return EXIT_SUCCESS;
  });
}

/**
 * `grants revoke <grant-id>` or `grants revoke --all`: revokes grants with every token and code
 * of them. A client holding one of their tokens is refused from its next request on, even while
 * the server runs. The id typed is never printed back.
 *
 * @param args - Arguments after `grants revoke`: one grant id, or `--all`.
 * @param dependencies - Standard streams and the OAuth database.
 * @returns The exit code: failure when no grant has that id or the database cannot be opened.
 * @throws OperatorUsageError unless given exactly one grant id or `--all`.
 */
export async function grantsRevoke(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  const target = readRevokeTarget(args);
  return withOAuthStore(dependencies, (database) => {
    if (target === REVOKE_ALL_OPTION) {
      const count = revokeAllGrants(database, Date.now());
      dependencies.stdout.write(`Revoked ${count} grant${count === 1 ? "" : "s"}.\n`);
      return EXIT_SUCCESS;
    }
    if (!revokeGrant(database, target, Date.now())) {
      dependencies.stderr.write("No grant has that id; see `grants list`.\n");
      return EXIT_FAILURE;
    }
    dependencies.stdout.write("Revoked the grant and its tokens.\n");
    return EXIT_SUCCESS;
  });
}

/**
 * `oauth unlock`: clears every sign-in lock and count of wrong passwords, server-wide and for
 * every source, and says which locks were in force and when they would have ended. Approvals
 * already given are not touched.
 *
 * @param args - Arguments after `oauth unlock`; none are accepted.
 * @param dependencies - Standard streams and the OAuth database.
 * @returns The exit code: failure when the database cannot be opened.
 * @throws OperatorUsageError when given any argument.
 */
export async function oauthUnlock(
  args: readonly string[],
  dependencies: OperatorDependencies,
): Promise<number> {
  parseOperatorOptions(args, []);
  return withOAuthStore(dependencies, (database) => {
    const cleared = clearLoginState(database);
    dependencies.stdout.write(`${describeClearedLogin(cleared, Date.now())}\n`);
    return EXIT_SUCCESS;
  });
}

/** What `oauth unlock` says it cleared: each lock in force, and whether any count was kept. */
function describeClearedLogin(cleared: ClearedLogin, now: number): string {
  const isLockedAt = (counter: LoginCounter): counter is LockedCounter =>
    (counter.lockedUntil ?? 0) > now;
  const lockedSources = cleared.sources.filter(isLockedAt);
  const locks: string[] = [];
  if (isLockedAt(cleared.server)) {
    locks.push(`Sign-in was locked for everyone until ${isoTime(cleared.server.lockedUntil)}.`);
  }
  if (lockedSources.length > 0) {
    locks.push(describeSourceLocks(lockedSources));
  }
  const counts = [cleared.server, ...cleared.sources].some((counter) => counter.failures > 0);
  const reset = counts ? " The counts of wrong passwords are reset." : "";
  const summary =
    locks.length === 0 ? "Sign-in was not locked." : `${locks.join(" ")} Every lock is cleared.`;
  return `${summary}${reset}`;
}

/** A counter whose lock was in force. */
type LockedCounter = LoginCounter & { readonly lockedUntil: number };

/** How many addresses were locked, and until when the last of them was. */
function describeSourceLocks(locked: readonly LockedCounter[]): string {
  const latest = isoTime(Math.max(...locked.map((counter) => counter.lockedUntil)));
  return locked.length === 1
    ? `Sign-in from 1 address was locked until ${latest}.`
    : `Sign-in from ${locked.length} addresses was locked, the last until ${latest}.`;
}

/** A time in milliseconds since the epoch, as ISO 8601. */
function isoTime(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}

/** One grant as the commands print it. */
interface GrantDescription {
  readonly grantId: string;
  readonly clientId: string;
  readonly clientName?: string;
  readonly tier?: string;
  readonly createdAt: string;
  readonly expiresAt?: string;
  readonly liveTokenCount: number;
}

/** Runs work on the open database and closes it; reports a database that cannot be opened. */
function withOAuthStore(
  dependencies: OperatorDependencies,
  work: (database: DatabaseSync) => number,
): number {
  const opening = dependencies.oauth.open();
  if ("problem" in opening) {
    dependencies.stderr.write(`error: ${opening.problem}\n`);
    return EXIT_FAILURE;
  }
  try {
    return work(opening.database);
  } finally {
    opening.database.close();
  }
}

/**
 * The grant id to revoke, or `--all`; refuses anything else without echoing it. Only `--all` is
 * an option: the library's grant ids are random base64url and may begin with `-`, so any other
 * single argument is taken as an id.
 */
function readRevokeTarget(args: readonly string[]): string {
  const [target] = args;
  if (args.length !== 1 || target === undefined || target.length === 0) {
    throw new OperatorUsageError("Give one grant id, or --all.");
  }
  return target;
}

/** A stored grant, with the tier its scopes name; times as ISO 8601. */
function describeGrant(grant: GrantRecord): GrantDescription {
  const scopes = Object.values(grant.resourceScopes).flat();
  const tier = readSingleTier(scopes);
  return {
    grantId: grant.grantId,
    clientId: grant.clientId,
    ...(grant.clientName === undefined ? {} : { clientName: grant.clientName }),
    ...(tier === undefined ? {} : { tier }),
    createdAt: new Date(grant.createdAt).toISOString(),
    ...(grant.expiresAt === undefined
      ? {}
      : { expiresAt: new Date(grant.expiresAt).toISOString() }),
    liveTokenCount: grant.liveTokenCount,
  };
}

/**
 * The listing as JSON. `JSON.stringify` escapes C0 control characters in strings but not DEL or
 * C1; `printable` on each line escapes those too, and leaves valid JSON with the same values.
 * Only the line breaks between lines are raw, and splitting on them keeps them.
 */
function grantsJson(grants: readonly GrantDescription[]): string {
  const lines = JSON.stringify({ grants }, null, JSON_INDENT).split("\n");
  return `${lines.map(printable).join("\n")}\n`;
}

/** The listing as tab-separated lines under a header. */
function grantsText(grants: readonly GrantDescription[]): string {
  if (grants.length === 0) {
    return "No grants.\n";
  }
  const lines = grants.map((grant) =>
    [
      grant.grantId,
      grant.tier ?? NO_TIER,
      String(grant.liveTokenCount),
      grant.createdAt,
      grant.clientName ?? NO_NAME,
      grant.clientId,
    ]
      .map(printable)
      .join("\t"),
  );
  return `${[LIST_HEADER, ...lines].join("\n")}\n`;
}
