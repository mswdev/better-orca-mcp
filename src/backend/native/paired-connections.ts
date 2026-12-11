import type { PairedTarget } from "../../fleet/target.js";
import { isCredentialKey, registerSecretValues } from "../../redaction.js";
import { type CallContext, callError } from "../_shared/error-shaping.js";
import type { OrcaBackendError } from "../errors.js";
import type { OrcaClient, PairedRuntimeConnection } from "./orca-client.js";

/** How deep {@link registerCredentialSecrets} looks; pairing records are shallow. */
const MAX_CREDENTIAL_DEPTH = 6;

/** The same words the CLI backend uses when no single saved pairing matches a target. */
const NO_SINGLE_PAIRING_MESSAGE =
  "No single saved pairing matches this target; list the targets again or re-pair it.";

/**
 * Registers every string under a credential-named key (a device token, a public key, a local
 * auth token) as a secret, so the redactor removes it from any later output or log.
 *
 * @param value - A pairing record, connection or runtime metadata.
 */
export function registerCredentialSecrets(value: unknown): void {
  registerSecretValues(credentialStrings(value, 0));
}

/** Strings under credential-named keys, searched to {@link MAX_CREDENTIAL_DEPTH}. */
function credentialStrings(value: unknown, depth: number): string[] {
  if (typeof value !== "object" || value === null || depth > MAX_CREDENTIAL_DEPTH) {
    return [];
  }
  return Object.entries(value).flatMap(([key, entry]) =>
    typeof entry === "string" && isCredentialKey(key)
      ? [entry]
      : credentialStrings(entry, depth + 1),
  );
}

/**
 * Turns a paired target into a connection by reading Orca's saved pairings, the way the CLI does
 * for `--environment <name>`: `resolveEnvironmentFromStore` with the target's environment name,
 * then the pairing's preferred endpoint. The store is only read; pairing, re-pairing and removal
 * stay with the CLI. The E2EE v2 host latch is pointed at the data directory once, before the
 * first connection. Every token and key found is registered as a secret, and the store reader's
 * warnings (which name the store's path) go to the given sink, never to the console.
 */
export class PairedConnections {
  private isLatchConfigured = false;

  /**
   * @param client - Orca's client.
   * @param orcaUserDataPath - The Orca data directory holding the saved pairings.
   * @param warn - Receives the store reader's warnings.
   */
  constructor(
    private readonly client: OrcaClient,
    private readonly orcaUserDataPath: string,
    warn: (message: string) => void,
  ) {
    client.setEnvironmentStoreWarningSink(warn);
  }

  /**
   * The connection for a paired target.
   *
   * @param target - The target; only its environment name selects the pairing.
   * @param context - The call, for errors.
   * @returns The connection. Never log or throw it.
   * @throws OrcaBackendError `target_unauthenticated` when no single pairing matches.
   */
  resolve(target: PairedTarget, context: CallContext): PairedRuntimeConnection {
    this.configureLatchOnce();
    try {
      const store = this.client.readPersistedEnvironmentStore(this.orcaUserDataPath);
      const environment = this.client.resolveEnvironmentFromStore(store, target.environmentName);
      registerCredentialSecrets(environment);
      const connection = this.client.getPreferredPairedRuntimeConnection(environment);
      registerCredentialSecrets(connection);
      registerSecretValues([connection.hostPublicKeyB64]);
      return connection;
    } catch {
      // Orca's messages name the store's path or list other pairings; use the CLI backend's words.
      throw this.noSinglePairing(context);
    }
  }

  /** Points the host latch at the data directory, once. */
  private configureLatchOnce(): void {
    if (!this.isLatchConfigured) {
      this.client.configureRemoteRuntimeE2EEV2HostLatch(this.orcaUserDataPath);
      this.isLatchConfigured = true;
    }
  }

  /** The error for a target with no single usable pairing. */
  private noSinglePairing(context: CallContext): OrcaBackendError {
    return callError(context, "target_unauthenticated", NO_SINGLE_PAIRING_MESSAGE);
  }
}
