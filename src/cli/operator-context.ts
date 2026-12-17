import type { DatabaseSync } from "node:sqlite";
import type { OrcaBackend } from "../backend/backend.js";
import type { NewPairing, SavedPairing } from "../backend/cli/machine/machine-cli.js";
import type { TargetInventory } from "../fleet/saved-target-registry.js";
import type { TargetName } from "../fleet/target.js";
import type { SavedEnvironment } from "../fleet/target-naming.js";
import type { CliVersionReader } from "../policy/access/doctor-checks.js";
import type { InstalledCatalogReader } from "../policy/access/installed-cli/installed-catalog.js";
import type { PairingCodeSource } from "./pairing-code-input.js";

/** Exit code: the command did what was asked. */
export const EXIT_SUCCESS = 0;
/** Exit code: the command failed, or `doctor` found an unhealthy target. */
export const EXIT_FAILURE = 1;
/** Exit code: the command line was wrong. */
export const EXIT_USAGE = 2;

/** Somewhere to write text, such as `process.stdout`. */
export interface TextSink {
  write(text: string): unknown;
}

/** The saved pairings on this machine (the CLI backend's machine-scoped path). */
export interface PairingStore {
  /** Lists saved environments. */
  listEnvironments(): Promise<readonly SavedEnvironment[]>;
  /** Saves a pairing from a one-time code, returning what Orca saved. */
  addEnvironment(pairing: NewPairing): Promise<SavedPairing>;
  /** Removes a paired target's saved environment. */
  removeEnvironment(target: { name: TargetName; environmentName: string }): Promise<void>;
}

/** The targets, with the environments left out (the saved-target registry). */
export interface TargetInventorySource {
  /** Lists targets and skipped environments. */
  inventory(): Promise<TargetInventory>;
}

/** The OAuth database, open, or why it could not be opened. */
export type OAuthStoreOpening = { readonly database: DatabaseSync } | { readonly problem: string };

/** Where the OAuth commands find the server's OAuth database. */
export interface OAuthStoreSource {
  /** Opens the database the server keeps, never creating one; the caller closes it. */
  open(): OAuthStoreOpening;
}

/** Everything the operator commands need; injected so tests use fakes. */
export interface OperatorDependencies {
  readonly stdout: TextSink;
  readonly stderr: TextSink;
  /** Standard input: where `pair add` reads the pairing code. */
  readonly stdin: PairingCodeSource;
  readonly pairings: PairingStore;
  readonly registry: TargetInventorySource;
  /** Runs `status` on each target for `doctor`. */
  readonly backend: OrcaBackend;
  /** The Orca version the catalog was built from (`version` in `orca-pin.json`). */
  readonly pinnedOrcaVersion: string;
  /** How long each target gets to answer `doctor` (`ORCA_MCP_TARGET_TIMEOUT_MS`). */
  readonly targetTimeoutMs: number;
  /** How many targets `doctor` checks at once (`fanOutTargetsFor` of `ORCA_MCP_CLI_PROCESSES`). */
  readonly doctorConcurrency: number;
  /** Reads the Orca CLI's version for `doctor`, as the `orca://doctor` resource does. */
  readonly readCliVersion: CliVersionReader;
  /** Reads the Orca CLI's own command list for `doctor`, as the `orca://doctor` resource does. */
  readonly readInstalledCli: InstalledCatalogReader;
  /** The OAuth database, for `grants` and `oauth unlock`. */
  readonly oauth: OAuthStoreSource;
}
