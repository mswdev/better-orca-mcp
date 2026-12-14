import type { ClassificationLookup } from "../classification.js";
import type { ArgumentRule } from "../classification-row.js";
import type { OperationAddress, OperationClass } from "../operation.js";

/**
 * The class of a runtime-method call by the parameters it passes. A method's row may carry an
 * argument rule with {@link ArgumentRule.parameters}: the parameter paths that can do no more than
 * the row's class allows. A call keeps the row's class only when every value it passes sits at one
 * of those paths; anything else, including parameters this server cannot read as plain JSON, gets
 * the rule's stricter class. Nothing a caller sends can lower a class.
 */

/**
 * The deepest a call's parameters may nest and still be read: one level per object or list. A
 * call nested deeper is not plain. The deepest plain path of any rule is far shallower.
 */
export const MAX_PARAMETER_DEPTH = 8;

/** Joins a property name to its parent's path. */
const PATH_SEPARATOR = ".";
/** Follows a list's path to name each of its elements. */
const ELEMENT_SUFFIX = "[]";
/**
 * Characters a path is written with. A key holding one could forge another path (a key named
 * `answers[].questionId` would read as that path), so such a call is not plain.
 */
const PATH_SYNTAX_PATTERN = /[.[\]{}]/;
/** Where a path steps into an object's property or a list's elements. */
const PATH_BOUNDARY_PATTERN = /\.|\[\]/g;

/** The plain paths a walk checks against, and every container on the way to one. */
interface PlainPaths {
  /** The rule's plain paths. */
  readonly leaves: ReadonlySet<string>;
  /** Every path an object or a list on the way to a plain path has, so an empty one is plain. */
  readonly containers: ReadonlySet<string>;
}

/**
 * The class of one runtime-method call: the row's class when the call's `params` is a plain JSON
 * object (or has nothing in it) and every value in it sits at one of the rule's plain paths;
 * otherwise the rule's `otherwise` class. That covers absent or unknown parameters, a value that is
 * not an object, a path outside the list, a key that holds path syntax, an object that is not plain
 * data (a class instance, an accessor, a list hole), a value JSON does not hold (`undefined`, a
 * function) and anything nested past {@link MAX_PARAMETER_DEPTH}. A rule without parameter paths
 * gives every call its `otherwise` class.
 *
 * @param rowClass - The class of the method's row.
 * @param rule - The row's argument rule.
 * @param params - The call's parameters, or `undefined` when they are not known.
 * @returns The class to decide by.
 * @example
 * // `answers[].attachments[]` is not a plain path of `agentSession.respondToQuestion`:
 * classifyParameters("message", rule, { itemId: "i", answers: [{ questionId: "q", optionIds: [] }] }); // "message"
 * classifyParameters("message", rule, { itemId: "i", answers: [{ questionId: "q", optionIds: [], attachments: ["/p"] }] }); // "write"
 */
export function classifyParameters(
  rowClass: OperationClass,
  rule: ArgumentRule,
  params: unknown,
): OperationClass {
  if (rule.parameters === undefined || !isPlainRecord(params)) {
    return rule.otherwise;
  }
  const leaves = rule.parameters.plainPaths.map(({ path }) => path);
  const scope: PlainPaths = { leaves: new Set(leaves), containers: containerPaths(leaves) };
  return hasOnlyPlainPaths(params, "", { scope, depth: 0 }) ? rowClass : rule.otherwise;
}

/**
 * The class of a runtime-method call by the checked-in lookup: the row's class with no argument
 * rule, otherwise {@link classifyParameters}.
 *
 * @param operation - The method's address.
 * @param params - The call's parameters, or `undefined` when they are not known.
 * @param lookup - The classification lookup.
 * @returns The class, or `undefined` when the method is unclassified.
 */
export function classifyRpcCall(
  operation: OperationAddress,
  params: unknown,
  lookup: ClassificationLookup,
): OperationClass | undefined {
  const rowClass = lookup.lookup(operation);
  const rule = lookup.argumentRule(operation);
  if (rowClass === undefined || rule === undefined) {
    return rowClass;
  }
  return classifyParameters(rowClass, rule, params);
}

/** Where a walk is: the plain paths, and how deep it has gone. */
interface WalkPosition {
  readonly scope: PlainPaths;
  readonly depth: number;
}

/** Whether every value in an object sits at a plain path. An empty object must lead to one. */
function hasOnlyPlainPaths(record: object, path: string, position: WalkPosition): boolean {
  const keys = Object.keys(record);
  if (keys.length === 0) {
    return path === "" || position.scope.containers.has(path);
  }
  const inner = { ...position, depth: position.depth + 1 };
  return keys.every(
    (key) =>
      isPlainKey(record, key) && isPlainValue(Reflect.get(record, key), joinPath(path, key), inner),
  );
}

/** Whether every element of a list sits at a plain path. An empty list must lead to one. */
function hasOnlyPlainElements(
  values: readonly unknown[],
  path: string,
  position: WalkPosition,
): boolean {
  const elementPath = `${path}${ELEMENT_SUFFIX}`;
  if (values.length === 0) {
    return position.scope.leaves.has(elementPath) || position.scope.containers.has(elementPath);
  }
  const inner = { ...position, depth: position.depth + 1 };
  // Array.from turns a hole into `undefined`, which is not plain; `every` would skip it.
  return Array.from(values).every((value) => isPlainValue(value, elementPath, inner));
}

/** Whether one value, at its path, is plain: a JSON leaf at a plain path, or plain all through. */
function isPlainValue(value: unknown, path: string, position: WalkPosition): boolean {
  if (position.depth > MAX_PARAMETER_DEPTH) {
    return false;
  }
  if (Array.isArray(value)) {
    return hasOnlyPlainElements(value, path, position);
  }
  if (isPlainRecord(value)) {
    return hasOnlyPlainPaths(value, path, position);
  }
  return isJsonLeaf(value) && position.scope.leaves.has(path);
}

/** Whether a key is an own data property whose name holds no path syntax. */
function isPlainKey(record: object, key: string): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  const isData = descriptor !== undefined && "value" in descriptor;
  return isData && key !== "" && !PATH_SYNTAX_PATTERN.test(key);
}

/** Whether a value is a plain object: made by `{}` or `JSON.parse`, or with no prototype. */
function isPlainRecord(value: unknown): value is object {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Whether a value is one JSON writes as itself: a string, a finite number, a boolean or null. */
function isJsonLeaf(value: unknown): boolean {
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  return value === null || typeof value === "string" || typeof value === "boolean";
}

/** A property's path under its parent's. */
function joinPath(parent: string, key: string): string {
  return parent === "" ? key : `${parent}${PATH_SEPARATOR}${key}`;
}

/**
 * Every path at which an object or a list on the way to a plain path sits, in the form an empty one
 * is checked by: an object by its own path (`envelope`, `answers[]`), a list by its elements' path
 * (`answers[]`). An empty object or list at one of these paths is plain.
 */
function containerPaths(leaves: readonly string[]): ReadonlySet<string> {
  const containers = new Set<string>();
  for (const leaf of leaves) {
    for (const match of leaf.matchAll(PATH_BOUNDARY_PATTERN)) {
      containers.add(
        leaf.slice(0, match.index + (match[0] === ELEMENT_SUFFIX ? match[0].length : 0)),
      );
    }
  }
  return containers;
}
