// A small stand-in for Orca's spec list, shaped like `src/cli/specs/index.ts` at the pin.
import { z } from "zod";

/** Proves Orca's own `zod` import resolves from this repository's packages. */
const WAIT_SECONDS = z.number().parse(5);

export const COMMAND_SPECS = [
  {
    path: ["worktree", "rm"],
    aliases: [["worktree", "remove"]],
    destructive: true,
    summary: "Remove a worktree",
    usage: "orca worktree rm <worktree>",
    allowedFlags: ["worktree", "force", "json"],
    positionalArgs: ["worktree"],
    examples: ["orca worktree rm feature-a --json"],
  },
  {
    path: ["account", "list"],
    summary: "List accounts",
    usage: "orca account list",
    allowedFlags: [],
    notes: [`Waits ${WAIT_SECONDS} seconds at most.`],
  },
  {
    path: ["sheets", "read"],
    hidden: true,
    summary: "Read a sheet",
    usage: "orca sheets read --tab <name> --label <label>...",
    allowedFlags: ["tab", "label", "pretty"],
    valueFlags: ["tab"],
    booleanFlags: ["pretty"],
    repeatableFlags: ["label"],
    positionalArgs: ["sheet", "cells"],
    variadicPositional: true,
    browserPageTarget: true,
    identityFlagRoles: { from: "caller", terminal: "target" },
  },
  {
    path: ["claude-teams"],
    argumentMode: "passthrough",
    summary: "Start agent teams",
    usage: "orca claude-teams [args...]",
    allowedFlags: ["model"],
  },
];
