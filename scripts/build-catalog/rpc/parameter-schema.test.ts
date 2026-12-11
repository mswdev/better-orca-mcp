import { describe, expect, it } from "vitest";
import { z } from "zod";
import { lazySchema } from "../fixtures/synthetic-orca/src/shared/schema/lazy-schema.js";
import { coercedTarget, convertParameters } from "./parameter-schema.js";
import type { JsonSchemaConverter, ZodSchemaLike } from "./rpc-registry.js";

const convert = z.toJSONSchema as unknown as JsonSchemaConverter;

/** Orca's coercing primitive. */
const requiredString = () =>
  z
    .unknown()
    .transform((value) => (typeof value === "string" ? value : ""))
    .pipe(z.string().min(1));

/** Converts a schema and returns its JSON Schema, failing the test for any other result. */
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const params = convertParameters(schema as unknown as ZodSchemaLike, convert);
  if (params.kind !== "schema") {
    throw new Error(`expected a schema, got ${params.kind}`);
  }
  return params.jsonSchema;
}

describe("coercedTarget", () => {
  it("finds the type a coercing wrapper validates", () => {
    const target = z.string().min(1);
    const wrapper = z
      .unknown()
      .transform((value) => value)
      .pipe(target);

    expect(coercedTarget(wrapper as unknown as ZodSchemaLike)).toBe(target);
  });

  it("finds it when the coerced value may be missing", () => {
    const target = z.boolean();
    const wrapper = z
      .unknown()
      .optional()
      .transform((value) => value === true)
      .pipe(target);

    expect(coercedTarget(wrapper as unknown as ZodSchemaLike)).toBe(target);
  });

  it.each([
    ["a plain string", z.string()],
    ["a pipe from a typed value", z.string().pipe(z.string().min(1))],
    ["a transform alone", z.unknown().transform((value) => value)],
    [
      "a pipe whose input is typed",
      z
        .string()
        .transform((value) => value)
        .pipe(z.string()),
    ],
  ])("leaves %s alone", (_label, schema) => {
    expect(coercedTarget(schema as unknown as ZodSchemaLike)).toBeUndefined();
  });
});

describe("convertParameters", () => {
  it("gives `none` for a method that takes no parameters", () => {
    expect(convertParameters(null, convert)).toEqual({ kind: "none" });
  });

  it("writes a coercing wrapper as the type it validates, required or optional", () => {
    const schema = z.object({ worktree: requiredString(), note: requiredString().optional() });

    expect(jsonSchemaOf(schema)).toEqual({
      type: "object",
      properties: {
        worktree: { type: "string", minLength: 1 },
        note: { type: "string", minLength: 1 },
      },
      required: ["worktree"],
    });
  });

  it("unwraps coercing wrappers inside arrays, unions, extensions and lazy schemas", () => {
    const base = lazySchema(() => z.object({ worktree: requiredString() }));
    const schema = base.extend({
      paths: z.array(requiredString()),
      mode: z.union([z.literal("full"), requiredString()]),
    });

    expect(jsonSchemaOf(schema).properties).toEqual({
      worktree: { type: "string", minLength: 1 },
      paths: { type: "array", items: { type: "string", minLength: 1 } },
      mode: {
        anyOf: [
          { type: "string", const: "full" },
          { type: "string", minLength: 1 },
        ],
      },
    });
  });

  it("drops an `undefined` branch, which JSON expresses by leaving the property out", () => {
    const optionalString = z
      .unknown()
      .transform((value) => (typeof value === "string" ? value : undefined))
      .pipe(z.union([z.string(), z.undefined()]))
      .optional();

    expect(jsonSchemaOf(z.object({ text: optionalString })).properties).toEqual({
      text: { type: "string" },
    });
  });

  it("keeps an alternative that has other keywords beside it", () => {
    const schema = z.union([z.string(), z.undefined()]).describe("A name");

    expect(jsonSchemaOf(z.object({ name: schema })).properties).toEqual({
      name: { anyOf: [{ type: "string" }], description: "A name" },
    });
  });

  it("keeps an alternative list whose members all match nothing", () => {
    const schema = z.object({ never: z.union([z.undefined(), z.never()]) });

    expect(jsonSchemaOf(schema).properties).toEqual({
      never: { anyOf: [{ not: {} }, { not: {} }] },
    });
  });

  it("records each place JSON Schema cannot express, once, by pointer", () => {
    const url = z.custom<string>((value) => typeof value === "string");
    const schema = z.object({ "a/b": url, when: z.date(), list: z.array(url) });

    const params = convertParameters(schema as unknown as ZodSchemaLike, convert);

    expect(params).toMatchObject({
      kind: "schema",
      fallbacks: [
        { pointer: "/properties/a~1b", zodType: "custom" },
        { pointer: "/properties/when", zodType: "date" },
      ],
    });
  });

  it("records a fallback inside a coerced type under the wrapper's place", () => {
    const schema = z.object({
      at: z
        .unknown()
        .transform((value) => value)
        .pipe(z.object({ when: z.date() })),
    });

    const params = convertParameters(schema as unknown as ZodSchemaLike, convert);

    expect(params).toMatchObject({
      fallbacks: [{ pointer: "/properties/at/properties/when", zodType: "date" }],
    });
  });

  it("records the whole schema as one fallback when it is itself unrepresentable", () => {
    const params = convertParameters(z.custom(() => true) as unknown as ZodSchemaLike, convert);

    expect(params).toEqual({
      kind: "schema",
      jsonSchema: {},
      fallbacks: [{ pointer: "", zodType: "custom" }],
    });
  });

  it("lists a schema it cannot convert, with the reason, instead of dropping it", () => {
    type Tree = { readonly children: readonly Tree[] };
    const tree: z.ZodType<Tree> = z.lazy(() => z.object({ children: z.array(tree) }));
    const schema = z.object({
      tree: z
        .unknown()
        .transform((value) => value)
        .pipe(tree),
    });

    expect(convertParameters(schema as unknown as ZodSchemaLike, convert)).toEqual({
      kind: "unconverted",
      reason: "A coerced parameter's type holds a reference, which cannot be moved.",
    });
  });

  it("gives the converter's first line as the reason for any other failure", () => {
    const failing: JsonSchemaConverter = () => {
      throw new Error("first line\nsecond line");
    };

    expect(convertParameters(z.string() as unknown as ZodSchemaLike, failing)).toEqual({
      kind: "unconverted",
      reason: "first line",
    });
  });

  it("gives a reason even when the converter throws a value that is not an error", () => {
    const failing: JsonSchemaConverter = () => {
      throw "";
    };

    expect(convertParameters(z.string() as unknown as ZodSchemaLike, failing)).toEqual({
      kind: "unconverted",
      reason: "conversion failed",
    });
  });
});
