/**
 * The output of `orca_describe`: one operation as the catalog, the classification table and the
 * backend see it, shaped for a model deciding how to call it.
 */
import { z } from "zod";
import {
  BACKEND_OWNED_FLAG_NAMES,
  TARGET_SELECTION_FLAG_NAMES,
} from "../../catalog/backend-handling.js";
import type { CliCommandEntry, CliFlag } from "../../catalog/catalog-entry.js";
import type {
  ArgumentRule,
  ParameterRule,
  RuleFlag,
  RuleParameter,
} from "../../catalog/classification-row.js";
import type { MethodDescription } from "../../catalog/describe/method-description.js";
import type { OperationDescription } from "../../catalog/describe/operation-description.js";
import { OPERATION_CLASSES, type OperationClass } from "../../catalog/operation.js";
import type { InstalledOnlyEntry } from "../../policy/access/installed-cli/installed-view.js";
import { describeInstalledOnly } from "../../policy/access/installed-cli/installed-words.js";
import { classWithLocalPathFloor } from "../../policy/engine/argument-check.js";
import type { TransportMode } from "../../policy/tier.js";
import { type DescribedInstalledCli, DescribedInstalledCliSchema } from "./installed-listing.js";
import { isCallerFlagName } from "./run-command.js";

/** How a flag is written. */
const FLAG_TYPES = ["switch", "value"] as const;

const RuleFlagSchema = z.object({
  name: z.string(),
  reason: z.string(),
  plainValue: z.string().optional().describe("The flag is plain only with one value of this kind."),
});

const RuleParameterSchema = z.object({
  path: z.string().describe("Property names joined by `.`, with `[]` for each element of a list."),
  reason: z.string(),
});

const FlagSchema = z.object({
  name: z.string().describe("Without dashes."),
  type: z.enum(FLAG_TYPES).describe("`switch`: pass true. `value`: pass a string."),
  repeatable: z.boolean().describe("True when an array of values may be passed."),
  refusedByServer: z
    .boolean()
    .describe("True when this server refuses the flag from a caller, on every call."),
  stricterClass: z
    .enum(OPERATION_CLASSES)
    .optional()
    .describe(
      "Present when passing this flag, or a positional that fills it, gives the call a stricter class than `operationClass`: the class the gate then applies over stdio on `local`. orca_run_read refuses such a call; a tier that does not allow the class refuses it too. A flag in `localPathFlags` is refused over HTTP and on a paired target instead.",
    ),
  keepsClassOnlyWith: z
    .string()
    .optional()
    .describe(
      "With `stricterClass`: the flag keeps `operationClass` when it has one value of this kind, such as `terminal-handle`.",
    ),
});

/** The output of `orca_describe`. */
export const DescriptionOutputSchema = z.object({
  operation: z
    .string()
    .describe("The canonical address; pass it to orca_run_read or orca_run_write."),
  requested: z.string().describe("The address as asked for; an alias resolves to its command."),
  summary: z.string(),
  usage: z.string(),
  positionals: z.array(z.string()).describe("Positional argument names, in order."),
  variadicPositional: z.boolean().describe("True when extra positionals all go to the last one."),
  flags: z.array(FlagSchema).describe("The command's own flags at the pinned Orca release."),
  orcaNotes: z.array(z.string()),
  examples: z.array(z.string()),
  hidden: z.boolean().describe("Kept off Orca's own discovery surfaces."),
  operationClass: z
    .enum(OPERATION_CLASSES)
    .nullable()
    .describe(
      "The class of an ordinary call; null when unclassified (only the full tier runs it).",
    ),
  classReason: z.string().nullable(),
  argumentRule: z
    .object({
      plainFlags: z.array(RuleFlagSchema),
      otherFlags: z.array(RuleFlagSchema),
      otherwise: z.enum(OPERATION_CLASSES),
      parameters: z
        .object({
          plainPaths: z.array(RuleParameterSchema),
          otherPaths: z.array(RuleParameterSchema),
        })
        .optional()
        .describe(
          "For an rpc: method: a call keeps `operationClass` only if `params` is one JSON object and every value in it sits at one of `plainPaths`; any other call, or one whose params are absent, has the class `otherwise`.",
        ),
    })
    .nullable()
    .describe(
      "When set, a call keeps `operationClass` only if every flag it passes is plain (for an rpc: method, every parameter path, under `parameters`); any other call has the class `otherwise`. Each flag that raises the class also carries `stricterClass` in `flags`.",
    ),
  curated: z.boolean().describe("True when one of this server's own tools calls it."),
  server: z.object({
    alwaysRefused: z.boolean(),
    refusal: z
      .string()
      .nullable()
      .describe(
        "For a command this server refuses on every call: why, and what to use instead. Null otherwise; a runtime method's whole-call refusal is in `refusedArguments`.",
      ),
    refusedOnPairedTargets: z.boolean().describe("True when it acts on this server's own machine."),
    refusedArguments: z.array(z.string()),
    addedFlags: z.array(z.string()).describe("Flags the server sets on every call of it."),
    refusedFlags: z
      .array(z.string())
      .describe("Flags the server sets or chooses on every command."),
  }),
  localPathFlags: z
    .array(z.object({ flag: z.string(), direction: z.enum(["read", "write"]) }))
    .describe(
      "Flags that open a path on the machine running this server: refused over HTTP and on a paired target, and at least exec over stdio.",
    ),
  serverNotes: z
    .array(z.object({ text: z.string(), source: z.string() }))
    .describe("Facts the class and the flags do not show, with the Orca source checked."),
  method: z
    .object({
      streaming: z
        .boolean()
        .describe("True when it streams: this server refuses every call of it."),
      params: z
        .object({
          kind: z.enum(["none", "schema", "unconverted"]),
          jsonSchema: z
            .unknown()
            .optional()
            .describe("The parameters' JSON Schema at the pinned release."),
          reason: z.string().optional().describe("Why the schema could not be listed."),
        })
        .describe("What to pass as `params`: nothing, an object of this schema, or not listable."),
      parameterNotes: z
        .array(z.object({ parameter: z.string(), notes: z.array(z.string()) }))
        .describe(
          "What this server refuses or sets, and what each parameter reaches on the target, by property path.",
        ),
    })
    .optional()
    .describe("Present for an rpc: method; positionals, flags and usage are then empty."),
  installedCli: DescribedInstalledCliSchema.optional().describe(
    "For a cli: command: the Orca CLI installed beside this server, compared with this server's catalog, and this command's standing on it. Classes and rules always come from the catalog.",
  ),
  untrusted: z
    .object({ summary: z.string() })
    .optional()
    .describe("For a command only the installed CLI lists: that CLI's own summary, untrusted."),
});

/** The output of `orca_describe`. */
export type DescriptionOutput = z.infer<typeof DescriptionOutputSchema>;

/** The flags the server sets or chooses on every command, with dashes. */
const SERVER_FLAGS = [...TARGET_SELECTION_FLAG_NAMES, ...BACKEND_OWNED_FLAG_NAMES].map(
  (flag) => `--${flag}`,
);

/**
 * Shapes a description for the tool.
 *
 * @param description - The catalog's description of a command.
 * @returns The tool's output.
 */
export function toDescriptionOutput(description: OperationDescription): DescriptionOutput {
  const scope: FlagClassScope = {
    operationClass: description.operationClass,
    rule: description.argumentRule,
    localPathFlags: new Set(description.localPathFlags.map(({ flag }) => flag)),
  };
  return {
    operation: description.address,
    requested: description.requested,
    ...commandFields(description.command, scope),
    operationClass: description.operationClass ?? null,
    classReason: description.classReason ?? null,
    argumentRule: toRuleOutput(description.argumentRule),
    curated: description.curated,
    server: {
      alwaysRefused: description.backend.alwaysRefused,
      refusal: description.backend.refusal ?? null,
      refusedOnPairedTargets: description.backend.refusedOnPairedTargets,
      refusedArguments: [...description.backend.refusedArguments],
      addedFlags: [...description.backend.addedFlags],
      refusedFlags: SERVER_FLAGS,
    },
    localPathFlags: description.localPathFlags.map(({ flag, direction }) => ({ flag, direction })),
    serverNotes: description.notes.map(({ text, source }) => ({ text, source })),
  };
}

/**
 * Shapes a runtime method's description for the tool: an operation's fields, the method's
 * parameters and the notes on them. No CLI flag applies to it, so `refusedFlags` is empty.
 *
 * @param description - The catalog's description of a runtime method.
 * @returns The tool's output.
 */
export function toMethodDescriptionOutput(description: MethodDescription): DescriptionOutput {
  const output = toDescriptionOutput(description);
  const { params, streaming } = description.method;
  return {
    ...output,
    server: { ...output.server, refusedFlags: [] },
    method: {
      streaming,
      params:
        params.kind === "schema" ? { kind: params.kind, jsonSchema: params.jsonSchema } : params,
      parameterNotes: description.parameterNotes.map((row) => ({ ...row, notes: [...row.notes] })),
    },
  };
}

/** What describes a command only the installed CLI lists, besides the command itself. */
export interface InstalledOnlyDescription {
  /** The address as asked for: the command or one of its aliases. */
  readonly requested: string;
  /** The caller's transport, which decides whether the gate could ever run it. */
  readonly mode: TransportMode;
  /** The comparison as a whole. */
  readonly installedCli: DescribedInstalledCli;
}

/**
 * Describes a command only the installed CLI lists. This server has nothing of it but its name and
 * the CLI's own summary: no usage, flags, class or argument rules, so `classReason` says what the
 * policy gate does with it (only the full tier runs it over stdio, nothing over HTTP; a name that
 * folds into a pinned command is refused as written).
 *
 * @param entry - The installed-only command.
 * @param context - The address as asked for, the transport and the comparison.
 * @returns The tool's output.
 */
export function toInstalledOnlyDescriptionOutput(
  entry: InstalledOnlyEntry,
  context: InstalledOnlyDescription,
): DescriptionOutput {
  const reason = describeInstalledOnly(entry, context.mode);
  const isFolded = entry.foldsInto !== undefined;
  return {
    operation: `cli:${entry.name}`,
    requested: context.requested,
    ...NO_SPEC_FIELDS,
    operationClass: null,
    classReason: reason,
    argumentRule: null,
    curated: false,
    server: {
      alwaysRefused: isFolded,
      refusal: isFolded ? reason : null,
      refusedOnPairedTargets: false,
      refusedArguments: [],
      addedFlags: [],
      refusedFlags: SERVER_FLAGS,
    },
    localPathFlags: [],
    serverNotes: [],
    installedCli: { ...context.installedCli, status: "unclassified" },
    ...(entry.untrustedSummary === "" ? {} : { untrusted: { summary: entry.untrustedSummary } }),
  };
}

/** The spec fields of an entry point Orca runs before its parser: it has no spec. */
const NO_SPEC_FIELDS = {
  summary: "",
  usage: "",
  positionals: [],
  variadicPositional: false,
  flags: [],
  orcaNotes: [],
  examples: [],
  hidden: false,
};

/** What decides the class a call gets by passing one flag. */
interface FlagClassScope {
  /** The operation's class; undefined when unclassified. */
  readonly operationClass: OperationClass | undefined;
  /** The operation's argument rule, if it has one. */
  readonly rule: ArgumentRule | undefined;
  /** The names of the flags that open a path on the machine running this server. */
  readonly localPathFlags: ReadonlySet<string>;
}

/** The fields from Orca's own spec; empty for an entry point Orca runs before its parser. */
function commandFields(command: CliCommandEntry | undefined, scope: FlagClassScope) {
  if (command === undefined) {
    return NO_SPEC_FIELDS;
  }
  return {
    summary: command.summary,
    usage: command.usage,
    positionals: command.positionals,
    variadicPositional: command.variadicPositional,
    flags: command.flags.map((flag) => toFlagOutput(command.name, flag, scope)),
    orcaNotes: command.notes,
    examples: command.examples,
    hidden: command.hidden,
  };
}

/** One flag: how it is written, whether the server refuses it, and the class it gives a call. */
function toFlagOutput(command: string, flag: CliFlag, scope: FlagClassScope) {
  return {
    name: flag.name,
    type: flag.takesValue ? ("value" as const) : ("switch" as const),
    repeatable: flag.repeatable,
    refusedByServer: !isCallerFlagName(command, flag.name),
    ...stricterClassFields(flag.name, scope),
  };
}

/**
 * The class a call gets by passing one flag, when it is stricter than the operation's own, as the
 * gate decides it: the argument rule's `otherwise` for a flag that is not plain (or plain only with
 * one kind of value), then at least `exec` for a flag that opens a local path.
 */
function stricterClassFields(name: string, scope: FlagClassScope) {
  const plainValue = scope.rule?.plainFlags.find((flag) => flag.name === name)?.plainValue;
  const isLocalPath = scope.localPathFlags.has(name);
  const ruled = ruledClassOf(name, scope);
  const applied = isLocalPath ? classWithLocalPathFloor(ruled) : ruled;
  if (applied === undefined || applied === scope.operationClass) {
    return {};
  }
  const keepsClass =
    plainValue === undefined || isLocalPath ? {} : { keepsClassOnlyWith: plainValue };
  return { stricterClass: applied, ...keepsClass };
}

/** The class a call has by the argument rule when it passes one flag, with any value. */
function ruledClassOf(name: string, scope: FlagClassScope): OperationClass | undefined {
  const { operationClass, rule } = scope;
  if (rule === undefined) {
    return operationClass;
  }
  const plain = rule.plainFlags.find((flag) => flag.name === name);
  return plain === undefined || plain.plainValue !== undefined ? rule.otherwise : operationClass;
}

/** The argument rule, or null. */
function toRuleOutput(rule: ArgumentRule | undefined): DescriptionOutput["argumentRule"] {
  if (rule === undefined) {
    return null;
  }
  return {
    plainFlags: rule.plainFlags.map(toRuleFlagOutput),
    otherFlags: rule.otherFlags.map(toRuleFlagOutput),
    otherwise: rule.otherwise,
    ...(rule.parameters === undefined
      ? {}
      : { parameters: toParameterRuleOutput(rule.parameters) }),
  };
}

/** A runtime method's parameter paths, plain and not. */
function toParameterRuleOutput(parameters: ParameterRule): {
  plainPaths: RuleParameter[];
  otherPaths: RuleParameter[];
} {
  const copy = ({ path, reason }: RuleParameter): RuleParameter => ({ path, reason });
  return {
    plainPaths: parameters.plainPaths.map(copy),
    otherPaths: parameters.otherPaths.map(copy),
  };
}

/** One flag of an argument rule. */
function toRuleFlagOutput(flag: RuleFlag): z.infer<typeof RuleFlagSchema> {
  return {
    name: flag.name,
    reason: flag.reason,
    ...(flag.plainValue === undefined ? {} : { plainValue: flag.plainValue }),
  };
}
