/**
 * TEST SUPPORT ONLY: hand-written fakes for the operator commands' dependencies.
 */
import { Readable } from "node:stream";
import type { BackendResult, OrcaBackend } from "../backend/backend.js";
import type { NewPairing, SavedPairing } from "../backend/cli/machine/machine-cli.js";
import type { BackendRequest } from "../backend/request.js";
import { openExistingOAuthStore } from "../cli/oauth-commands.js";
import type { OperatorDependencies, PairingStore, TextSink } from "../cli/operator-context.js";
import type { PairingCodeSource } from "../cli/pairing-code-input.js";
import { SavedTargetRegistry } from "../fleet/saved-target-registry.js";
import type { TargetName } from "../fleet/target.js";
import type { SavedEnvironment } from "../fleet/target-naming.js";
import type { CliVersionReading } from "../policy/access/doctor-checks.js";
import type { InstalledCatalogView } from "../policy/access/installed-cli/installed-view.js";
import { fakeInstalledReader } from "./installed-cli.js";

/** Collects written text. */
export class TextCollector implements TextSink {
  /** Everything written, joined. */
  text = "";

  /** {@inheritDoc TextSink.write} */
  write(text: string): void {
    this.text += text;
  }
}

/** An in-memory pairing store. */
export class FakePairingStore implements PairingStore {
  /** Pairings added, codes included, for assertions. */
  readonly added: NewPairing[] = [];
  /** Environments removed. */
  readonly removed: string[] = [];
  /** An error every call throws, when set. */
  failure?: Error;
  /** What the next `addEnvironment` reports Orca saved, when set; else the asked name, added. */
  nextSave?: SavedPairing;

  /**
   * @param environments - The saved environments to start with.
   */
  constructor(readonly environments: SavedEnvironment[] = []) {}

  /** {@inheritDoc PairingStore.listEnvironments} */
  async listEnvironments(): Promise<readonly SavedEnvironment[]> {
    this.throwIfFailing();
    return this.environments;
  }

  /** {@inheritDoc PairingStore.addEnvironment} */
  async addEnvironment(pairing: NewPairing): Promise<SavedPairing> {
    this.throwIfFailing();
    this.added.push(pairing);
    const saved = this.nextSave ?? {
      environment: { id: `id-${pairing.name}`, name: pairing.name },
      updatedExisting: false,
    };
    this.environments.push(saved.environment);
    return saved;
  }

  /** {@inheritDoc PairingStore.removeEnvironment} */
  async removeEnvironment(target: { name: TargetName; environmentName: string }): Promise<void> {
    this.throwIfFailing();
    this.removed.push(target.environmentName);
  }

  private throwIfFailing(): void {
    if (this.failure !== undefined) {
      throw this.failure;
    }
  }
}

/** A backend that answers each target's call from a table, and records requests. */
export class FakeStatusBackend implements OrcaBackend {
  readonly kind = "cli" as const;
  /** Every request received. */
  readonly requests: BackendRequest[] = [];

  /**
   * @param answers - Per target name: the status `result` to return, or an error to throw.
   */
  constructor(private readonly answers: Record<string, unknown>) {}

  /** {@inheritDoc OrcaBackend.call} */
  async call(request: BackendRequest): Promise<BackendResult> {
    this.requests.push(request);
    const answer = this.answers[request.target.name];
    if (answer instanceof Error) {
      throw answer;
    }
    return {
      data: answer,
      meta: {
        target: request.target.name,
        operation: request.operation,
        backend: "cli",
        durationMs: 1,
        truncated: false,
      },
    };
  }
}

/** Standard input holding the given text, piped (not a terminal). */
export function pipedInput(text: string): PairingCodeSource {
  return Readable.from([Buffer.from(text, "utf8")]);
}

/** Fake dependencies, with collectors for both output streams. */
export interface FakeOperatorSetup {
  readonly dependencies: OperatorDependencies;
  readonly stdout: TextCollector;
  readonly stderr: TextCollector;
  readonly pairings: FakePairingStore;
}

/**
 * Builds operator dependencies over fakes.
 *
 * @param options - Saved environments, status answers, standard input, whether `local` exists,
 *   what the CLI says about its version (the pinned release by default) and its command list (the
 *   one recorded at the pin by default), and the OAuth
 *   database file the OAuth commands open (none by default).
 * @returns The dependencies and the fakes behind them.
 */
export function fakeOperatorSetup(
  options: {
    environments?: SavedEnvironment[];
    statuses?: Record<string, unknown>;
    stdin?: PairingCodeSource;
    includeLocal?: boolean;
    cliVersion?: CliVersionReading;
    installedCli?: InstalledCatalogView;
    oauthDatabasePath?: string;
  } = {},
): FakeOperatorSetup {
  const stdout = new TextCollector();
  const stderr = new TextCollector();
  const pairings = new FakePairingStore(options.environments ?? []);
  const registry = new SavedTargetRegistry({
    includeLocal: options.includeLocal ?? false,
    listEnvironments: () => pairings.listEnvironments(),
  });
  const dependencies: OperatorDependencies = {
    stdout,
    stderr,
    stdin: options.stdin ?? pipedInput(""),
    pairings,
    registry,
    backend: new FakeStatusBackend(options.statuses ?? {}),
    pinnedOrcaVersion: "1.4.302",
    targetTimeoutMs: 1000,
    doctorConcurrency: 7,
    readCliVersion: async () => options.cliVersion ?? { status: "found", version: "1.4.302" },
    readInstalledCli: fakeInstalledReader(options.installedCli).read,
    oauth: { open: () => openExistingOAuthStore(options.oauthDatabasePath) },
  };
  return { dependencies, stdout, stderr, pairings };
}
