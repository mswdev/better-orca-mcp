// Stand-in for Orca's `effectiveAllowedFlags` (src/cli/arguments/args.ts at the pin).
import { CLI_GLOBAL_FLAGS } from "../../shared/cli/cli-argument-boundary.js";

interface Spec {
  readonly argumentMode?: string;
  readonly allowedFlags: readonly string[];
  readonly browserPageTarget?: boolean;
}

export function effectiveAllowedFlags(spec: Spec): string[] {
  if (spec.argumentMode === "passthrough") {
    return [];
  }
  const page = spec.browserPageTarget === true ? ["page"] : [];
  return [...new Set([...CLI_GLOBAL_FLAGS, ...spec.allowedFlags, ...page])];
}
