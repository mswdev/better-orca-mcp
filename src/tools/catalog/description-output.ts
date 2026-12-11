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
import type { ArgumentRule, RuleFlag } from "../../catalog/classification-row.js";
import type { OperationDescription } from "../../catalog/describe/operation-description.js";
import { OPERATION_CLASSES } from "../../catalog/operation.js";
import { isCallerFlagName } from "./run-command.js";

/** How a flag is written. */
const FLAG_TYPES = ["switch", "value"] as const;

const RuleFlagSchema = z.object({
  name: z.string(),
  reason: z.string(),
  plainValue: z.string().optional().describe("The flag is plain only with one value of this kind."),
});

const FlagSchema = z.object({
  name: z.string().describe("Without dashes."),
  type: z.enum(FLAG_TYPES).describe("`switch`: pass true. `value`: pass a string."),
  repeatable: z.boolean().describe("True when an array of values may be passed."),
  refusedByServer: z
    .boolean()
    .describe("True when this server refuses the flag from a caller, on every call."),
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
    })
    .nullable()
    .describe(
      "When set, a call keeps `operationClass` only if every flag it passes is plain; any other call has the class `otherwise`.",
    ),
  curated: z.boolean().describe("True when one of this server's own tools calls it."),
  server: z.object({
    alwaysRefused: z.boolean(),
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
  const command = description.command;
  return {
    operation: description.address,
    requested: description.requested,
    ...commandFields(command),
    operationClass: description.operationClass ?? null,
    classReason: description.classReason ?? null,
    argumentRule: toRuleOutput(description.argumentRule),
    curated: description.curated,
    server: {
      alwaysRefused: description.backend.alwaysRefused,
      refusedOnPairedTargets: description.backend.refusedOnPairedTargets,
      refusedArguments: [...description.backend.refusedArguments],
      addedFlags: [...description.backend.addedFlags],
      refusedFlags: SERVER_FLAGS,
    },
    localPathFlags: description.localPathFlags.map(({ flag, direction }) => ({ flag, direction })),
    serverNotes: description.notes.map(({ text, source }) => ({ text, source })),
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

/** The fields from Orca's own spec; empty for an entry point Orca runs before its parser. */
function commandFields(command: CliCommandEntry | undefined) {
  if (command === undefined) {
    return NO_SPEC_FIELDS;
  }
  return {
    summary: command.summary,
    usage: command.usage,
    positionals: command.positionals,
    variadicPositional: command.variadicPositional,
    flags: command.flags.map((flag) => toFlagOutput(command.name, flag)),
    orcaNotes: command.notes,
    examples: command.examples,
    hidden: command.hidden,
  };
}

/** One flag: how it is written, and whether the server refuses it from a caller. */
function toFlagOutput(command: string, flag: CliFlag) {
  return {
    name: flag.name,
    type: flag.takesValue ? ("value" as const) : ("switch" as const),
    repeatable: flag.repeatable,
    refusedByServer: !isCallerFlagName(command, flag.name),
  };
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
