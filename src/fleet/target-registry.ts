import type { Target, TargetName } from "./target.js";

/** The targets this server knows about: `local` in stdio mode, plus every saved pairing. */
export interface TargetRegistry {
  /**
   * Lists every known target.
   *
   * @returns Targets in a stable order, `local` first when present.
   */
  list(): Promise<readonly Target[]>;

  /**
   * Looks up one target by name.
   *
   * @param name - The target's name.
   * @returns The target, or `undefined` when no target has that name.
   */
  get(name: TargetName): Promise<Target | undefined>;
}
