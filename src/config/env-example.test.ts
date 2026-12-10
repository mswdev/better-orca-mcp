import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RawEnvSchema } from "./env-schema.js";

const ENV_EXAMPLE = new URL("../../.env.example", import.meta.url);
const ASSIGNMENT = /^([A-Z][A-Z0-9_]*)=/gm;

describe(".env.example", () => {
  it("lists exactly the variables of the configuration schema", () => {
    const listed = [...readFileSync(ENV_EXAMPLE, "utf8").matchAll(ASSIGNMENT)].map(
      (match) => match[1],
    );

    expect([...listed].sort()).toEqual(Object.keys(RawEnvSchema.shape).sort());
  });

  it("puts a comment directly above every variable", () => {
    const lines = readFileSync(ENV_EXAMPLE, "utf8").split("\n");

    const uncommented = lines.filter(
      (line, index) => /^[A-Z]/.test(line) && !lines[index - 1]?.startsWith("#"),
    );

    expect(uncommented).toEqual([]);
  });
});
