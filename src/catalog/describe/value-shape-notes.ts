import {
  RPC_VALUE_SHAPE_RULES,
  type ValueShape,
  type ValueShapeRule,
} from "../_shared/rpc-value-shapes.js";
import type { OperationNote } from "./operation-notes.js";

/**
 * Each value shape in words. A record over every shape, so a shape added to `ValueShape` without
 * words here fails to compile.
 */
const VALUE_SHAPE_WORDS: Readonly<Record<ValueShape, string>> = {
  "url-path":
    "a `/`-separated path with no empty, `.` or `..` segment, also once every percent escape is decoded and with `\\` read as a separator too",
  "github-owner": "Orca's own pattern for a GitHub owner",
  "github-repository": "Orca's own pattern for a GitHub repository name, less `.` and `..`",
};

/**
 * The notes on the shapes a runtime method's parameters must have (`RPC_VALUE_SHAPE_RULES`): one
 * per rule, naming the parameter and the shape. The policy gate and the native backend refuse a
 * call whose string at that parameter does not fit.
 *
 * @param method - The method name, without the `rpc:` prefix.
 * @param rules - The rules to read; the checked-in table by default.
 * @returns The notes, in table order; empty for a method with no rule.
 */
export function valueShapeNotesOf(
  method: string,
  rules: readonly ValueShapeRule[] = RPC_VALUE_SHAPE_RULES,
): OperationNote[] {
  return rules.filter((rule) => rule.method === method).map(toValueShapeNote);
}

/** One rule's note. */
function toValueShapeNote(rule: ValueShapeRule): OperationNote {
  const shape = `\`${rule.shape}\`, ${VALUE_SHAPE_WORDS[rule.shape]}`;
  return {
    text: `This server refuses a call whose \`${rule.parameter}\` does not have the shape ${shape}: ${rule.reason}.`,
    source: rule.source,
  };
}
