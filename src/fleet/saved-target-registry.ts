import { createLocalTarget, type Target, type TargetName } from "./target.js";
import {
  type DerivedTargets,
  derivePairedTargets,
  type SavedEnvironment,
  type SkippedEnvironment,
} from "./target-naming.js";
import type { TargetRegistry } from "./target-registry.js";

/** Where the registry's targets come from. */
export interface SavedTargetSources {
  /**
   * Whether this machine's own Orca is a target: true in stdio mode, where the server runs beside
   * the operator's Orca; false over HTTP, where the server's machine is a container.
   */
  readonly includeLocal: boolean;
  /**
   * Lists Orca's saved environments. In production this is the machine CLI's `listEnvironments`:
   * `orca environment list --json` through the machine-scoped path, so Orca's own store reader
   * stays the source of truth and this process never reads the store file, which also holds
   * pairing credentials. Its answer comes from a listing that started after the call, one at a
   * time in this process.
   */
  readonly listEnvironments: () => Promise<readonly SavedEnvironment[]>;
}

/** Every target, and the saved environments that have none. */
export interface TargetInventory {
  /** `local` first when present, then paired targets by name. */
  readonly targets: readonly Target[];
  /** Saved environments left out, with the reason. */
  readonly skipped: readonly SkippedEnvironment[];
}

/**
 * The target registry: `local` (stdio mode only) plus one paired target per saved Orca
 * environment. It keeps nothing between calls: each call's answer comes from a listing of Orca's
 * store that started after the call, so a pairing added or removed before a call is in that call's
 * answer, or missing from it. Calls that ask before a listing starts share it.
 */
export class SavedTargetRegistry implements TargetRegistry {
  /**
   * @param sources - Whether `local` is a target, and how to list saved environments.
   */
  constructor(private readonly sources: SavedTargetSources) {}

  /**
   * Lists the targets and the environments left out.
   *
   * @returns The inventory.
   * @throws Whatever `listEnvironments` throws.
   */
  async inventory(): Promise<TargetInventory> {
    const derived: DerivedTargets = derivePairedTargets(await this.sources.listEnvironments());
    const local = this.sources.includeLocal ? [createLocalTarget()] : [];
    return { targets: [...local, ...derived.targets], skipped: derived.skipped };
  }

  /** {@inheritDoc TargetRegistry.list} */
  async list(): Promise<readonly Target[]> {
    return (await this.inventory()).targets;
  }

  /** {@inheritDoc TargetRegistry.get} */
  async get(name: TargetName): Promise<Target | undefined> {
    return (await this.list()).find((target) => target.name === name);
  }
}
