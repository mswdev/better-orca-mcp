import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NEVER_EMPTY_SETTINGS, RawEnvSchema } from "./env-schema.js";

const ENV_EXAMPLE = new URL("../../.env.example", import.meta.url);
const ASSIGNMENT = /^([A-Z][A-Z0-9_]*)=/gm;

describe(".env.example", () => {
  it("lists exactly the variables of the configuration schema", () => {
    const listed = [...readFileSync(ENV_EXAMPLE, "utf8").matchAll(ASSIGNMENT)].map(
      (match) => match[1],
    );

    expect([...listed].sort()).toEqual(Object.keys(RawEnvSchema.shape).sort());
  });

  it('marks each setting whose empty value stops startup "Never empty", and no other', () => {
    const lines = readFileSync(ENV_EXAMPLE, "utf8").split("\n");

    const marked = lines
      .map((line, index) => ({ line, comment: commentAbove(lines, index) }))
      .filter(({ line, comment }) => /^[A-Z]/.test(line) && comment.includes("Never empty"))
      .map(({ line }) => line.split("=")[0]);

    expect(marked.sort()).toEqual([...NEVER_EMPTY_SETTINGS].sort());
  });

  it("puts a comment directly above every variable", () => {
    const lines = readFileSync(ENV_EXAMPLE, "utf8").split("\n");

    const uncommented = lines.filter(
      (line, index) => /^[A-Z]/.test(line) && !lines[index - 1]?.startsWith("#"),
    );

    expect(uncommented).toEqual([]);
  });
});

/** The comment block directly above a line, joined. */
function commentAbove(lines: readonly string[], index: number): string {
  const comment: string[] = [];
  for (let above = index - 1; lines[above]?.startsWith("#"); above -= 1) {
    comment.unshift(lines[above] ?? "");
  }
  return comment.join(" ");
}
