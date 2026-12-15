import { getCliCatalog } from "../../../catalog/cli-catalog.js";

/** A command Orca parses as usual that the backend refuses on every call, whatever its arguments. */
export interface RefusedCommand {
  /** The canonical command path. */
  readonly command: string;
  /** Orca reference (pinned commit). */
  readonly source: string;
  /** The refusal, with what to use instead. */
  readonly message: string;
}

/**
 * Commands the backend refuses whole. Only the command itself: a longer path under it, such as
 * `pair devices` or `serve service install`, is another command and runs as its own rows say.
 */
export const REFUSED_COMMANDS: readonly RefusedCommand[] = [
  {
    command: "orchestration approve",
    source:
      "src/cli/specs/orchestration-worker-specs.ts:107-119; src/main/runtime/rpc/methods/orchestration/access/worker-approval-access.ts:33-60",
    // orca_agent_respond shows an approval and checks it before allowing it; a deny still runs here.
    message: "This server allows an approval only through orca_agent_respond.",
  },
  {
    command: "pair",
    source:
      "src/cli/specs/pair.ts:6-36; src/cli/server/pair.ts:87-113; src/main/runtime/rpc/methods/pairing/pairing.ts:49",
    // The offer's code is removed from every answer, so a minted offer would stay live unseen.
    message: "pair mints a pairing offer this server never shows; run orca pair on that machine.",
  },
  {
    command: "serve",
    source:
      "src/cli/specs/serve.ts:6,29,35-39; src/cli/runtime/commands/cli-lifecycle-handlers.ts:90-110,114,143-157; src/main/server/serve-pairing-readiness.ts:19-30",
    // A foreground server outlives no call's time limit, and unless --no-pairing it mints an offer.
    message: "serve runs a foreground server that mints a pairing offer; run it on that machine.",
  },
];

/**
 * The canonical command Orca dispatches for a call: the longest candidate the pinned catalog has.
 * None of the refused commands takes a positional or has an alias, so Orca never reaches one of
 * them through a shorter command's positionals (`normalizeCommandPositionals` in
 * `src/cli/arguments/args.ts`); it takes the longest leading words that name a command. A word
 * past that (`serve foo`) leaves the shorter command dispatched, so its refusal still holds.
 *
 * @param candidates - The call's candidate command paths, shortest first (`commandCandidates`).
 * @returns The canonical command, or undefined when the catalog has none of them.
 */
export function dispatchedCommandOf(candidates: readonly string[]): string | undefined {
  const catalog = getCliCatalog();
  const known = candidates.flatMap((candidate) => catalog.findCommand(candidate) ?? []);
  return known.at(-1)?.name;
}
