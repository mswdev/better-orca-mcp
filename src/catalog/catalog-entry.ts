import { z } from "zod";

/**
 * The shape of the generated operation catalog: what Orca registers at the pinned release,
 * written by `scripts/build-catalog` and checked in under `src/catalog/generated/`.
 *
 * Entries are a union keyed by `surface`. Today only CLI commands exist. Runtime RPC methods will
 * join as a second member (`surface: "rpc"`, with a parameter schema instead of flags) in their
 * own section of the document, without changing the CLI entries.
 */

/** How a CLI flag is written. */
export const CliFlagSchema = z.strictObject({
  /** Flag name without `--`. */
  name: z.string().min(1),
  /** True when the flag takes a value (`--name <value>`); false for a switch (`--name`). */
  takesValue: z.boolean(),
  /** True when the command accepts the flag more than once. */
  repeatable: z.boolean(),
});

/** One flag a CLI command accepts. */
export type CliFlag = z.infer<typeof CliFlagSchema>;

/**
 * Why Orca treats a command as acting on the machine running the CLI, whatever target is named:
 * - `ignores-remote-selection`: dispatch ignores `--environment` (`ignoresRemoteSelection`).
 * - `refuses-remote-selection`: its handler module refuses a remote selection or a remote client.
 * - `pre-parser`: Orca's entry point runs it before the argument parser.
 */
export const LOCAL_ONLY_REASONS = [
  "ignores-remote-selection",
  "refuses-remote-selection",
  "pre-parser",
] as const;

/** One of {@link LOCAL_ONLY_REASONS}. */
export type LocalOnlyReason = (typeof LOCAL_ONLY_REASONS)[number];

/** Who an identity flag names: the acting agent session, or another session. */
const IdentityRoleSchema = z.enum(["caller", "target"]);

/** One CLI command at the pinned release. */
export const CliCommandEntrySchema = z.strictObject({
  surface: z.literal("cli"),
  /** The command path, words joined by single spaces (`worktree list`). */
  name: z.string().min(1),
  /** Other paths that run the same command, in the same form. */
  aliases: z.array(z.string().min(1)),
  /** Position in Orca's registered spec list; its parser matches positionals in this order. */
  order: z.number().int().nonnegative(),
  summary: z.string(),
  usage: z.string(),
  notes: z.array(z.string()),
  examples: z.array(z.string()),
  /** `passthrough` hands every argument to the command untouched. */
  argumentMode: z.enum(["parsed", "passthrough"]),
  /** The command's own flags, without the global ones; sorted by name. */
  flags: z.array(CliFlagSchema),
  /** Positional argument names, in order. Each one is also a flag of the same name. */
  positionals: z.array(z.string().min(1)),
  /** True when extra positionals all go to the last positional name. */
  variadicPositional: z.boolean(),
  /** Registered but kept off Orca's discovery surfaces (`agent-context`, help). */
  hidden: z.boolean(),
  /** Orca's own `destructive` marker (it stops typo suggestions; it is not a complete list). */
  destructive: z.boolean(),
  /** True when the command takes `--page <browserPageId>`. */
  browserPageTarget: z.boolean(),
  /** Identity flags and whom they name. */
  identityFlagRoles: z.strictObject({
    from: IdentityRoleSchema.optional(),
    terminal: IdentityRoleSchema.optional(),
  }),
  /** Why Orca treats it as local-only; empty when it acts on the selected runtime. */
  localOnly: z.array(z.enum(LOCAL_ONLY_REASONS)),
});

/** One CLI command at the pinned release. */
export type CliCommandEntry = z.infer<typeof CliCommandEntrySchema>;

/** Every catalog entry. A runtime-method entry will join this union. */
export type CatalogEntry = CliCommandEntry;

/** A command Orca's entry point runs before its parser that has no command spec. */
export const PreParserEntryPointSchema = z.strictObject({
  /** The command words, joined by single spaces. */
  name: z.string().min(1),
  /** The Orca source file that runs it, relative to the Orca repository. */
  source: z.string().min(1),
});

/** A pre-parser entry point with no spec. */
export type PreParserEntryPoint = z.infer<typeof PreParserEntryPointSchema>;

/** Counts of the generated document, for review. */
const CatalogCountsSchema = z.strictObject({
  commands: z.number().int(),
  aliases: z.number().int(),
  hidden: z.number().int(),
  destructive: z.number().int(),
  localOnly: z.number().int(),
  preParserEntryPoints: z.number().int(),
});

/** The whole generated catalog document. */
export const CatalogDocumentSchema = z.strictObject({
  /** Bumped when the document's shape changes. */
  schemaVersion: z.literal(1),
  /** The Orca release it was generated from (`orca-pin.json`). */
  orca: z.strictObject({ version: z.string(), tag: z.string(), commit: z.string() }),
  counts: CatalogCountsSchema,
  cli: z.strictObject({
    /** Flags every parsed command accepts. */
    globalFlags: z.array(CliFlagSchema),
    preParserEntryPoints: z.array(PreParserEntryPointSchema),
    /** Every registered command, sorted by name. */
    commands: z.array(CliCommandEntrySchema),
  }),
});

/** The whole generated catalog document. */
export type CatalogDocument = z.infer<typeof CatalogDocumentSchema>;
