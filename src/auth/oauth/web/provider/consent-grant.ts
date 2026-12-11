import type Provider from "oidc-provider";
import type { Tier } from "../../../../policy/tier.js";
import { tierScope } from "../tier-scopes.js";
import { OPERATOR_ACCOUNT_ID } from "./provider-configuration.js";

/** The scope a refresh token needs in the OIDC sense; the only one ever granted besides a tier. */
const OFFLINE_ACCESS = "offline_access";

/** What one approval is made of. */
export interface ConsentInput {
  /** The OAuth library. */
  readonly provider: Provider;
  /** The client being approved. */
  readonly clientId: string;
  /** The scopes the authorization request asked for, space-separated, if any. */
  readonly requestedScope: unknown;
  /** The tier the operator chose. */
  readonly tier: Tier;
  /** The resource, `<origin>/mcp`. */
  readonly resource: string;
}

/**
 * Saves the operator's approval as a library grant: the chosen tier on the resource, and
 * `offline_access` if asked for. Every other requested scope is recorded as rejected, both on the
 * resource and in the OIDC sense: the library asks for consent again while any requested scope is
 * neither granted nor rejected (`lib/helpers/interaction_policy/prompts/consent.js`), which would
 * loop the client.
 *
 * @param input - Client, requested scope, chosen tier and resource.
 * @returns The new grant's id.
 * @throws OAuthStorageLimitError when the store holds as many grants as it may.
 */
export async function saveConsentGrant(input: ConsentInput): Promise<string> {
  const grant = new input.provider.Grant({
    accountId: OPERATOR_ACCOUNT_ID,
    clientId: input.clientId,
  });
  const chosen = tierScope(input.tier);
  const requested = splitScope(input.requestedScope);
  grant.addResourceScope(input.resource, chosen);
  rejectIfAny(
    requested.filter((scope) => scope !== chosen),
    (scopes) => grant.rejectResourceScope(input.resource, scopes),
  );
  if (requested.includes(OFFLINE_ACCESS)) {
    grant.addOIDCScope(OFFLINE_ACCESS);
  }
  rejectIfAny(
    requested.filter((scope) => scope !== OFFLINE_ACCESS),
    (scopes) => grant.rejectOIDCScope(scopes),
  );
  return await grant.save();
}

/** The scopes of a space-separated scope parameter; none for anything else. */
function splitScope(scope: unknown): string[] {
  return typeof scope === "string" ? scope.split(" ").filter((entry) => entry.length > 0) : [];
}

/** Calls `reject` with the scopes joined, when there are any. */
function rejectIfAny(scopes: readonly string[], reject: (scopes: string) => void): void {
  if (scopes.length > 0) {
    reject(scopes.join(" "));
  }
}
