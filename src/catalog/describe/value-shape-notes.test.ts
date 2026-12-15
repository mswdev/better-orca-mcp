import { describe, expect, it } from "vitest";
import { getRpcCatalog } from "../_shared/rpc-catalog.js";
import { RPC_VALUE_SHAPE_RULES, type ValueShapeRule } from "../_shared/rpc-value-shapes.js";
import { describeMethod } from "./method-description.js";
import { valueShapeNotesOf } from "./value-shape-notes.js";

/** The start of every value-shape note. */
const SHAPE_NOTE_START = "This server refuses a call whose";

/** The methods `orca_describe` shows a value-shape note on. */
function methodsWithNote(): string[] {
  return getRpcCatalog()
    .names.filter((name) =>
      describeMethod(name)?.notes.some((note) => note.text.startsWith(SHAPE_NOTE_START)),
    )
    .sort();
}

describe("valueShapeNotesOf", () => {
  it("is on every method with a shape rule, and on no other", () => {
    const expected = [...new Set(RPC_VALUE_SHAPE_RULES.map((rule) => rule.method))].sort();

    expect(methodsWithNote()).toEqual(expected);
  });

  it.each(RPC_VALUE_SHAPE_RULES.map((rule) => [rule.method, rule.parameter, rule] as const))(
    "describes %s's %s: the parameter, the shape and why",
    (method, parameter, rule) => {
      const notes = describeMethod(method)?.notes ?? [];

      const note = notes.find((entry) => entry.text.includes(`\`${parameter}\` does not have`));

      expect(note?.text).toContain(`the shape \`${rule.shape}\`, `);
      expect(note?.text).toContain(rule.reason);
      expect(note?.source).toBe(rule.source);
    },
  );

  it("fails a rule added without words for its shape or a reason", () => {
    for (const rule of RPC_VALUE_SHAPE_RULES) {
      const [note] = valueShapeNotesOf(rule.method, [rule]);

      expect(note?.text).not.toContain("undefined");
      expect(rule.reason.trim()).not.toBe("");
      expect(note?.text).toMatch(new RegExp(`\`${rule.shape}\`, \\S`));
    }
  });

  it("gives a rule for another method no note here", () => {
    const rule: ValueShapeRule = { ...firstRule(), method: "git.diff" };

    expect(valueShapeNotesOf("github.prFileContents", [rule])).toEqual([]);
  });
});

/** The first checked-in rule. */
function firstRule(): ValueShapeRule {
  const [rule] = RPC_VALUE_SHAPE_RULES;
  if (rule === undefined) {
    throw new Error("No value-shape rule is checked in.");
  }
  return rule;
}
