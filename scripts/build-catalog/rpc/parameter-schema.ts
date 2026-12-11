/**
 * Turns a runtime method's Zod parameter schema into JSON Schema that says what a caller may send.
 *
 * Zod's own converter runs on the input side (`io: "input"`), with two changes for Orca's schemas:
 * - **Coercing wrappers.** Orca writes many parameters as `z.unknown().transform(coerce).pipe(T)`
 *   (`src/shared/rpc-contract/rpc-param-primitives.ts`, `.../source-control/git-core-params.ts`):
 *   any value is taken, coerced, then checked against `T`. On the input side Zod sees only
 *   `unknown` and writes `{}`. Such a wrapper is written as `T`, the type the method validates.
 * - **`undefined` in a union.** JSON has no `undefined`, so a `z.undefined()` branch (an absent
 *   value, which `required` already expresses) is dropped rather than written as "any value".
 *
 * Anything else JSON Schema cannot express (a `z.custom` predicate, a date, ...) is written as `{}`
 * and recorded as a fallback with its place, so a reader knows the schema is wider than Orca's.
 */
import type { RpcParams, SchemaFallback } from "../../../src/catalog/catalog-entry.js";
import { compareCodeUnits } from "../command-entries.js";
import type { JsonSchemaConverter, ZodSchemaLike } from "./rpc-registry.js";

/** A JSON Schema object. */
type JsonObject = Record<string, unknown>;

/** What a conversion shares across the nested conversions of coercing wrappers. */
interface Conversion {
  readonly convert: JsonSchemaConverter;
  readonly fallbacks: SchemaFallback[];
}

/** The schema no value matches; JSON's stand-in for `undefined`. */
const NEVER = { not: {} } as const;
/** Zod types that mean "no value", which JSON expresses by leaving a property out. */
const ABSENT_TYPES: ReadonlySet<string> = new Set(["undefined", "void"]);
/** Zod types that accept any value. */
const ANY_VALUE_TYPES: ReadonlySet<string> = new Set(["unknown", "any"]);
/** Wrappers that keep the type of what they wrap for this purpose. */
const TRANSPARENT_WRAPPERS: ReadonlySet<string> = new Set(["optional", "nullable", "default"]);
/** Keywords whose members are alternatives. */
const ALTERNATIVE_KEYWORDS = ["anyOf", "oneOf"] as const;

/** A Zod definition, read only for the parts a wrapper check needs. */
interface ZodDefinition {
  readonly type: string;
  readonly in?: ZodSchemaLike;
  readonly out?: ZodSchemaLike;
  readonly innerType?: ZodSchemaLike;
}

/** A schema's definition. */
function definitionOf(schema: ZodSchemaLike): ZodDefinition {
  return schema._zod.def;
}

/** True when a schema takes any value: `unknown` or `any`, possibly optional or nullable. */
function acceptsAnyValue(schema: ZodSchemaLike): boolean {
  const definition = definitionOf(schema);
  if (TRANSPARENT_WRAPPERS.has(definition.type) && definition.innerType !== undefined) {
    return acceptsAnyValue(definition.innerType);
  }
  return ANY_VALUE_TYPES.has(definition.type);
}

/**
 * The type a coercing wrapper validates: for `pipe(pipe(<any value>, transform), T)`, `T`.
 *
 * @param schema - Any Zod schema.
 * @returns `T`, or undefined when the schema is not a coercing wrapper.
 */
export function coercedTarget(schema: ZodSchemaLike): ZodSchemaLike | undefined {
  const definition = definitionOf(schema);
  if (definition.type !== "pipe" || definition.in === undefined) {
    return undefined;
  }
  const inner = definitionOf(definition.in);
  if (inner.type !== "pipe" || inner.in === undefined || inner.out === undefined) {
    return undefined;
  }
  const coerces = acceptsAnyValue(inner.in) && definitionOf(inner.out).type === "transform";
  return coerces ? definition.out : undefined;
}

/** A JSON Pointer from a converter path, under a prefix. */
function pointerOf(prefix: string, path: readonly (string | number)[]): string {
  const tokens = path.map((token) => String(token).replaceAll("~", "~0").replaceAll("/", "~1"));
  return [prefix, ...tokens].join("/").replace(/^\/$/, "");
}

/** Converts a schema found at `prefix` inside the method's schema. */
function convertAt(schema: ZodSchemaLike, prefix: string, conversion: Conversion): JsonObject {
  return conversion.convert(schema, {
    io: "input",
    cycles: "ref",
    reused: "inline",
    unrepresentable: (site) => {
      const zodType = definitionOf(site.zodSchema).type;
      if (ABSENT_TYPES.has(zodType)) {
        return { ...NEVER };
      }
      conversion.fallbacks.push({ pointer: pointerOf(prefix, site.path), zodType });
      return "any";
    },
    override: (site) => replaceCoercion(site, prefix, conversion),
  });
}

/** One schema the converter has finished, as its override hook sees it. */
interface ConvertedSite {
  readonly zodSchema: ZodSchemaLike;
  readonly jsonSchema: JsonObject;
  readonly path: (string | number)[];
}

/** Rewrites a coercing wrapper's `{}` as the JSON Schema of the type it validates. */
function replaceCoercion(site: ConvertedSite, prefix: string, conversion: Conversion): void {
  const target = coercedTarget(site.zodSchema);
  if (target === undefined) {
    return;
  }
  const { $schema: _dialect, ...replacement } = convertAt(
    target,
    pointerOf(prefix, site.path),
    conversion,
  );
  // A reference is relative to the schema it was written in; moved here it would point elsewhere.
  if (JSON.stringify(replacement).includes('"$ref"')) {
    throw new Error("A coerced parameter's type holds a reference, which cannot be moved.");
  }
  for (const key of Object.keys(site.jsonSchema)) {
    delete site.jsonSchema[key];
  }
  Object.assign(site.jsonSchema, replacement);
}

/** True for the schema no value matches. */
function isNever(value: unknown): boolean {
  return JSON.stringify(value) === JSON.stringify(NEVER);
}

/**
 * Drops never-matching members from `anyOf` and `oneOf`, everywhere in a JSON value. An object
 * left with a single alternative and nothing else becomes that alternative.
 */
function dropNeverAlternatives(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(dropNeverAlternatives);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const entries = Object.entries(value).map(([key, member]) => [
    key,
    dropNeverAlternatives(member),
  ]);
  const object: JsonObject = Object.fromEntries(entries);
  for (const keyword of ALTERNATIVE_KEYWORDS) {
    const members = object[keyword];
    // An alternative list must keep a member; one of only never-matching members stays as it is.
    if (Array.isArray(members) && members.some((member) => !isNever(member))) {
      object[keyword] = members.filter((member) => !isNever(member));
    }
  }
  return collapseSingleAlternative(object);
}

/** `{ anyOf: [x] }` (or `oneOf`) with no other keyword is `x`. */
function collapseSingleAlternative(object: JsonObject): JsonObject {
  const keys = Object.keys(object);
  const keyword = ALTERNATIVE_KEYWORDS.find(
    (candidate) => keys.length === 1 && keys[0] === candidate,
  );
  const members = keyword === undefined ? undefined : object[keyword];
  if (Array.isArray(members) && members.length === 1) {
    return members[0] as JsonObject;
  }
  return object;
}

/** Orders fallbacks by place, then type, and keeps each once. */
function sortedFallbacks(fallbacks: readonly SchemaFallback[]): SchemaFallback[] {
  const unique = new Map(fallbacks.map((fallback) => [JSON.stringify(fallback), fallback]));
  return [...unique.values()].sort(
    (left, right) =>
      compareCodeUnits(left.pointer, right.pointer) ||
      compareCodeUnits(left.zodType, right.zodType),
  );
}

/**
 * Converts a method's parameters.
 *
 * @param params - The method's Zod schema, or null when it takes none.
 * @param convert - The converter of the `zod` that built the schema.
 * @returns `none`, the JSON Schema with its fallbacks, or `unconverted` with the converter's reason.
 */
export function convertParameters(
  params: ZodSchemaLike | null,
  convert: JsonSchemaConverter,
): RpcParams {
  if (params === null) {
    return { kind: "none" };
  }
  const conversion: Conversion = { convert, fallbacks: [] };
  try {
    const { $schema: _dialect, ...converted } = convertAt(params, "", conversion);
    const jsonSchema = dropNeverAlternatives(converted) as JsonObject;
    return { kind: "schema", jsonSchema, fallbacks: sortedFallbacks(conversion.fallbacks) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "unconverted", reason: message.split("\n")[0] || "conversion failed" };
  }
}
