/**
 * HOW TO ADD A TOOL (read this first; `tools/_shared/define-tool.ts` has the tool side).
 *
 * 1. Name the Orca operations the tool calls in `catalog/curated-operations.ts`; each must be
 *    classified in the checked-in table (ask before adding a class).
 * 2. Define each operation once, in `policy/access/operations/`, as a {@link CuratedOperation}: its
 *    address, a validator per positional argument, an allow-list of flags with a rule per flag,
 *    and a zod schema of the CLI answer written from a recorded answer (`z.object` ignores fields
 *    it does not name; name only what the tool reads). See `operations/worktree-ps.ts` and
 *    `operations/target-health.ts`.
 * 3. Resolve the caller's target names with `resolveTarget` / `resolveTargets`
 *    (`target-resolution.ts`); never build a `Target` in a tool.
 * 4. Call Orca with `callGated` (one target) or `fanOutGated` (several, with the per-target
 *    timeout and partial results). Both go through the policy gate, which authorizes and audits
 *    every call, and both return a typed {@link GatedOutcome}: never a raw backend result.
 * 5. Page lists by item with `readPageStart` / `createPageCursor` (`item-pages.ts`).
 *
 * A runtime method (`rpc:`) is defined instead as a `RuntimeOperation`
 * (`operations/runtime-operation.ts`): its address, a strict zod schema of the parameters the tool
 * builds, and a zod schema of the part of Orca's answer the tool reads. Call it with
 * `callRuntimeGated`, and ask first with `authorizeRuntimeGated` where the tool reads before it
 * acts. Parameters outside the schema are refused before the gate; the rest are sent as the JSON
 * they are written as, so the gate classifies exactly what Orca receives (a method's class can
 * depend on its parameter paths: see `classifyParameters`). See `operations/chats/`.
 *
 * Arguments: text from the MCP client goes into flag values only, which the backend renders as
 * one `--name=value` token (for a runtime method, into the one parameter the operation names for
 * it, never as a key or a structure). A positional is accepted only when it matches its operation's strict
 * pattern (an id, a handle), and no flag outside the operation's allow-list is ever passed, so
 * nothing a client sends can add a flag, choose a target or turn one command into another.
 */

import type { z } from "zod";
import type { CliArgs, CliFlags, TargetSelectionFlag } from "../../backend/request.js";
import type { OperationAddress } from "../../catalog/operation.js";

/** How one allowed flag may be passed. */
export type FlagRule =
  /** A bare flag such as `--json`: only `true` is accepted. */
  | { readonly kind: "switch" }
  /** A valued flag: the whole value must match `pattern`. */
  | { readonly kind: "value"; readonly pattern: RegExp };

/** One positional argument, accepted only when the whole value matches `pattern`. */
export interface PositionalRule {
  /** What the positional is, for error messages (for example `terminal handle`). */
  readonly name: string;
  /** A strict pattern for the whole value (an id or a handle, never free text). */
  readonly pattern: RegExp;
}

/** The flags an operation allows, by name without `--`. Target-selection flags cannot be named. */
export type FlagRules = Readonly<Record<string, FlagRule>> & {
  readonly [Flag in TargetSelectionFlag]?: never;
};

/** One Orca operation a curated tool calls, with its argument rules and its answer's schema. */
export interface CuratedOperation<Answer> {
  /** The operation, for example `cli:worktree ps`. */
  readonly address: OperationAddress;
  /** One rule per positional argument, in order; the operation takes exactly these. */
  readonly positionals: readonly PositionalRule[];
  /** Every flag the operation may be called with. */
  readonly flags: FlagRules;
  /** The part of the CLI answer (the envelope's `result`) the tools read. */
  readonly answer: z.ZodType<Answer>;
}

/** The arguments for one call: positionals in order, flags by name. */
export interface CuratedInput {
  readonly positionals?: readonly string[];
  readonly flags?: Readonly<Record<string, string | true>>;
}

/** Arguments that break their operation's rules. The message names the rule, never the value. */
export class CuratedArgumentError extends Error {
  /**
   * @param message - Client-safe: which rule was broken.
   */
  constructor(message: string) {
    super(message);
    this.name = "CuratedArgumentError";
  }
}

/** The NUL character, which no argument passed to a process may contain. */
const NUL = "\u0000";

/**
 * Builds the CLI arguments for one call of a curated operation, refusing anything its rules do
 * not allow before the policy gate is called.
 *
 * @param operation - The operation and its rules.
 * @param input - Positionals and flags; values may come from the MCP client.
 * @returns The arguments for the backend.
 * @throws CuratedArgumentError when a positional or flag breaks its rule, or a flag is not allowed.
 * @example buildCliArgs(WORKTREE_PS_OPERATION, { flags: { limit: "100" } })
 */
export function buildCliArgs(operation: CuratedOperation<unknown>, input: CuratedInput): CliArgs {
  const positionals = input.positionals ?? [];
  assertPositionals(operation.positionals, positionals);
  const flags = input.flags ?? {};
  for (const [name, value] of Object.entries(flags)) {
    assertFlag(operation, name, value);
  }
  // Every flag name was checked against the operation's rules, which cannot name a selection flag.
  return { kind: "cli", positionals: [...positionals], flags: { ...flags } as CliFlags };
}

/** Each positional must be present and match its rule; no extra ones are accepted. */
function assertPositionals(rules: readonly PositionalRule[], values: readonly string[]): void {
  if (values.length !== rules.length) {
    throw new CuratedArgumentError(
      `This operation takes ${rules.length} positional argument(s), not ${values.length}.`,
    );
  }
  rules.forEach((rule, index) => {
    if (!isWholeMatch(rule.pattern, values[index])) {
      throw new CuratedArgumentError(`The ${rule.name} is not in the form this operation takes.`);
    }
  });
}

/** A flag must be on the operation's allow-list and fit its rule. */
function assertFlag(
  operation: CuratedOperation<unknown>,
  name: string,
  value: string | true,
): void {
  const rule = Object.hasOwn(operation.flags, name) ? operation.flags[name] : undefined;
  if (rule === undefined) {
    throw new CuratedArgumentError(`A flag is not allowed for this operation.`);
  }
  const fits =
    rule.kind === "switch"
      ? value === true
      : typeof value === "string" && isWholeMatch(rule.pattern, value);
  if (!fits) {
    throw new CuratedArgumentError(
      `The value of --${name} is not in the form this operation takes.`,
    );
  }
}

/** True when the pattern matches the whole value, which holds no NUL character. */
function isWholeMatch(pattern: RegExp, value: string | undefined): boolean {
  if (value === undefined || value.includes(NUL)) {
    return false;
  }
  // Anchored here, so a rule written without ^ and $ still has to match the whole value.
  const whole = new RegExp(`^(?:${pattern.source})$`, pattern.flags.replace(/[gy]/g, ""));
  return whole.test(value);
}
