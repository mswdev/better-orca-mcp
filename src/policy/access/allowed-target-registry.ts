import type { Target, TargetName } from "../../fleet/target.js";
import type { TargetRegistry } from "../../fleet/target-registry.js";

/** Answers whether the operator allows a target (`ORCA_MCP_TARGETS`, through `isTargetAllowed`). */
export type TargetAllowance = (name: TargetName) => boolean;

/**
 * The target registry that tools, resources and prompts receive: the full registry with the
 * operator's target allow-list applied. A target outside the allow-list does not exist for them:
 * `list` leaves it out and `get` answers `undefined`, so its name never reaches a result or an
 * error. The policy gate still checks every call against the same allow-list.
 */
export class AllowedTargetRegistry implements TargetRegistry {
  /**
   * @param registry - Every target this server knows (`SavedTargetRegistry`).
   * @param isAllowed - The operator's allow-list as a predicate; the entry point passes
   *   `(name) => isTargetAllowed(policyConfig, name)`.
   */
  constructor(
    private readonly registry: TargetRegistry,
    private readonly isAllowed: TargetAllowance,
  ) {}

  /** {@inheritDoc TargetRegistry.list} */
  async list(): Promise<readonly Target[]> {
    return (await this.registry.list()).filter((target) => this.isAllowed(target.name));
  }

  /** {@inheritDoc TargetRegistry.get} */
  async get(name: TargetName): Promise<Target | undefined> {
    return this.isAllowed(name) ? this.registry.get(name) : undefined;
  }
}
