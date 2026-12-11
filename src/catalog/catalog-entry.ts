import { z } from "zod";

/**
 * The shape of the generated operation catalog: what Orca registers at the pinned release,
 * written by `scripts/build-catalog` and checked in under `src/catalog/generated/`.
 *
 * Entries are a union keyed by `surface`: CLI commands (`orca-cli-catalog.json`) and runtime RPC
 * methods (`orca-rpc-catalog.json`, with a parameter schema instead of flags). Each surface has its
 * own document, so a change to one never rewrites the other.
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

/** Every catalog entry. */
export type CatalogEntry = CliCommandEntry | RpcMethodEntry;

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

/**
 * The permission a runtime method declares (`RpcMethodPermission` in
 * `src/main/runtime/rpc/callers/rpc-method-permission.ts`). It decides which callers Orca lets
 * call the method; it is evidence for a class, not the class.
 */
export const RPC_METHOD_PERMISSIONS = [
  "workspace",
  "desktop-control",
  "accounts-admin",
  "settings-write",
  "skills-admin",
  "pairing-admin",
  "host-admin",
  "device-self",
] as const;

/** One of {@link RPC_METHOD_PERMISSIONS}. */
export type RpcMethodPermission = (typeof RPC_METHOD_PERMISSIONS)[number];

/**
 * What a teammate on a shared agent may call (`RpcMethodShare` in
 * `src/shared/bots/bot-share-rpc-methods.ts`): `not-shared`, or the kind of check a shared call
 * passes (`chat`, `bot`, `scoped`, `self`, `attachment`, `bot-folder`).
 */
export const RPC_METHOD_SHARES = [
  "not-shared",
  "chat",
  "bot",
  "scoped",
  "self",
  "attachment",
  "bot-folder",
] as const;

/**
 * The access declaration Orca requires on every `orchestration.*` method
 * (`OrchestrationMethodAccessDeclaration` in
 * `src/main/runtime/rpc/methods/orchestration/access/orchestration-method-access.ts`). No other
 * method carries one.
 */
export const OrchestrationAccessSchema = z.strictObject({
  /** `reads`, `writes`, or `localOnly` (acts on this Orca as a whole). */
  kind: z.enum(["reads", "writes", "localOnly"]),
  /** The parameter naming who is calling, when the method takes one. */
  caller: z.string().min(1).optional(),
  /** The parameter carrying the caller's pane key, when the method takes one. */
  callerPane: z.string().min(1).optional(),
  /** The parameter that sends the call on to a paired server (`on`), when the method takes one. */
  server: z.string().min(1).optional(),
  /** Each parameter naming something the call acts on, and what it names. */
  targets: z.record(z.string(), z.string()),
  /** True for a read that returns a collection. */
  collection: z.boolean(),
  /** True when the method declares its own access rule on top of the common check. */
  rule: z.boolean(),
});

/** An orchestration method's access declaration. */
export type OrchestrationAccess = z.infer<typeof OrchestrationAccessSchema>;

/** A place in a parameter schema whose accepted values JSON Schema cannot express. */
export const SchemaFallbackSchema = z.strictObject({
  /** A JSON Pointer into the method's parameter schema; empty for the whole schema. */
  pointer: z.string(),
  /** The Zod type that has no JSON Schema form there (`custom`, `transform`, `date`, ...). */
  zodType: z.string().min(1),
});

/** One fallback in a parameter schema. */
export type SchemaFallback = z.infer<typeof SchemaFallbackSchema>;

/**
 * A runtime method's parameters:
 * - `none`: Orca declares no schema; the handler reads no parameters.
 * - `schema`: the parameters as JSON Schema, describing what the method accepts once Orca's own
 *   coercing wrappers have run. `fallbacks` lists the places JSON Schema could not express, each
 *   written as `{}` (any value).
 * - `unconverted`: the schema could not be converted at all; `reason` says why.
 */
export const RpcParamsSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({
    kind: z.literal("schema"),
    jsonSchema: z.record(z.string(), z.unknown()),
    fallbacks: z.array(SchemaFallbackSchema),
  }),
  z.strictObject({ kind: z.literal("unconverted"), reason: z.string().min(1) }),
]);

/** A runtime method's parameters. */
export type RpcParams = z.infer<typeof RpcParamsSchema>;

/** One runtime RPC method at the pinned release. */
export const RpcMethodEntrySchema = z.strictObject({
  surface: z.literal("rpc"),
  /** The method name, for example `git.diff`. */
  name: z.string().min(1),
  /** True when the method streams results (a subscription) instead of answering once. */
  streaming: z.boolean(),
  permission: z.enum(RPC_METHOD_PERMISSIONS),
  share: z.enum(RPC_METHOD_SHARES),
  /** The orchestration access declaration, or null for a method that has none. */
  orchestrationAccess: OrchestrationAccessSchema.nullable(),
  /** True for a method Orca defines as a layout write (`defineLayoutWriteMethod`). */
  layoutWrite: z.boolean(),
  params: RpcParamsSchema,
});

/** One runtime RPC method at the pinned release. */
export type RpcMethodEntry = z.infer<typeof RpcMethodEntrySchema>;

/** A count for each value of a field, keys sorted. */
const TallySchema = z.record(z.string(), z.number().int());

/** Counts of the generated runtime-method document, for review. */
const RpcCatalogCountsSchema = z.strictObject({
  methods: z.number().int(),
  streaming: z.number().int(),
  layoutWrite: z.number().int(),
  byPermission: TallySchema,
  byShare: TallySchema,
  byOrchestrationAccess: TallySchema,
  /** Methods by the kind of their parameters, with `schema` split by whether it has fallbacks. */
  byParams: z.strictObject({
    none: z.number().int(),
    schema: z.number().int(),
    schemaWithFallbacks: z.number().int(),
    unconverted: z.number().int(),
  }),
});

/** The whole generated runtime-method document. */
export const RpcCatalogDocumentSchema = z.strictObject({
  /** Bumped when the document's shape changes. */
  schemaVersion: z.literal(1),
  /** The Orca release it was generated from (`orca-pin.json`). */
  orca: z.strictObject({ version: z.string(), tag: z.string(), commit: z.string() }),
  /** The JSON Schema dialect of every parameter schema. */
  jsonSchemaDialect: z.string(),
  counts: RpcCatalogCountsSchema,
  rpc: z.strictObject({
    /** Every registered method, sorted by name. */
    methods: z.array(RpcMethodEntrySchema),
  }),
});

/** The whole generated runtime-method document. */
export type RpcCatalogDocument = z.infer<typeof RpcCatalogDocumentSchema>;
