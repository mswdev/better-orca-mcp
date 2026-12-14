/**
 * The shapes of what a script passes to `orca.run` and `orca.search`, checked on the server. The
 * engine has already copied the arguments out as bounded JSON data; these schemas say which data
 * the host accepts. Anything else is refused before the gate or the catalog is asked.
 */
import { z } from "zod";
import type { CliFlags, RpcArgs } from "../../backend/request.js";
import {
  type CommandSearchOptions,
  MAX_SEARCH_LIMIT,
} from "../../catalog/search/command-search.js";
import type { JsonObject, JsonValue } from "../../sandbox/json-data.js";

/**
 * A flag name as Orca spells it, without dashes in front: a lowercase letter, then lowercase
 * letters, digits and dashes, the same rule `orca_run_read` applies. It keeps out names such as
 * `__proto__`, which a plain object would not hold as its own key.
 */
const FLAG_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * What Orca's parser reads as a flag rather than a positional (`src/cli/arguments/args.ts` at the
 * pinned commit). The gate refuses such a positional for every caller; refusing it here as well
 * gives the script the same early answer `orca_run_read` gives.
 */
const FLAG_PREFIX = "--";

/** A positional: any string Orca will not read as a flag. */
const PositionalSchema = z.string().refine((value) => !value.startsWith(FLAG_PREFIX));

/** A flag's value: `true` for a switch, a string, or strings for a flag given more than once. */
const FlagValueSchema = z.union([z.literal(true), z.string(), z.array(z.string())]);

/**
 * A runtime method's parameters: one JSON object, kept exactly as the script wrote it, so a key
 * such as `__proto__` reaches the gate, which refuses any name the method does not declare.
 */
const ParamsSchema = z
  .unknown()
  .refine((value) => typeof value === "object" && value !== null && !Array.isArray(value));

/** `orca.run`'s third argument: positionals and flags for a command, or params for a method. */
const RunArgumentsSchema = z.strictObject({
  positionals: z.array(PositionalSchema).optional(),
  flags: z.record(z.string().regex(FLAG_NAME_PATTERN), FlagValueSchema).optional(),
  params: ParamsSchema.optional(),
});

/** `orca.search`'s options, as `searchCommands` takes them. */
const SearchOptionsSchema = z.strictObject({
  limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).optional(),
  includeHidden: z.boolean().optional(),
  includeRefused: z.boolean().optional(),
  includeMethods: z.boolean().optional(),
});

/**
 * The arguments of one `orca.run` call, as the gate gets them: each only when the script gave it,
 * so that `callCatalogOperation` refuses a command's arguments on a method and the reverse.
 */
export interface RunArguments {
  readonly positionals?: readonly string[];
  /**
   * Flags by name. A flag that chooses a target can be named here: the gate refuses the call for
   * it (`arguments_refused`), and the backend would refuse it again.
   */
  readonly flags?: CliFlags;
  /** A runtime method's parameters. */
  readonly params?: RpcArgs["params"];
}

/**
 * Reads `orca.run`'s third argument.
 *
 * @param args - What the script passed; `undefined` when it passed nothing.
 * @returns The arguments, or `undefined` when they do not have the accepted shape.
 */
export function readRunArguments(args: JsonValue | undefined): RunArguments | undefined {
  const parsed = RunArgumentsSchema.safeParse(args ?? {});
  if (!parsed.success || hasDroppedFlag(args, parsed.data.flags)) {
    return undefined;
  }
  const { positionals, flags, params } = parsed.data;
  return {
    ...(positionals === undefined ? {} : { positionals }),
    // The type forbids target selection flags so code cannot name them by mistake; a script can,
    // and the gate decides on them like on any other flag it does not know.
    ...(flags === undefined ? {} : { flags: flags as CliFlags }),
    // The schema let through only a JSON object.
    ...(params === undefined ? {} : { params: params as RpcArgs["params"] }),
  };
}

/**
 * Whether the schema left out a flag the script named. zod does not copy a key named
 * `__proto__` into a record, so such a flag would vanish without a word instead of being refused.
 */
function hasDroppedFlag(args: JsonValue | undefined, flags: object | undefined): boolean {
  const named = (args as { flags?: object } | undefined)?.flags;
  return Object.keys(named ?? {}).length !== Object.keys(flags ?? {}).length;
}

/**
 * Reads `orca.search`'s options.
 *
 * @param options - What the script passed; `undefined` when it passed nothing.
 * @returns The options, or `undefined` when they do not have the accepted shape.
 */
export function readSearchOptions(
  options: JsonObject | undefined,
): CommandSearchOptions | undefined {
  const parsed = SearchOptionsSchema.safeParse(options ?? {});
  return parsed.success ? parsed.data : undefined;
}
