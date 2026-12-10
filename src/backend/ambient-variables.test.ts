import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AMBIENT_SELECTION_VARIABLES } from "./ambient-variables.js";

const SECURITY_RULES = new URL("../../.claude/rules/security.md", import.meta.url);
const INVARIANT_THREE = /^3\. \*\*Only the backend chooses the target\.\*\*[\s\S]*?(?=^4\. )/m;
/** The bullet lines under invariant 3, which list the variables and nothing else in code font. */
const BULLET_LINE = /^ {3}- .*$/gm;
const VARIABLE_NAME = /`([A-Z][A-Z0-9_]+)`/g;
/** Named in invariant 3 as the one variable the backend sets itself. */
const BACKEND_SET_VARIABLE = "ORCA_USER_DATA_PATH";

/** The variable names in the bullet list of invariant 3 of the security rules. */
function variablesInInvariantThree(): string[] {
  const section = readFileSync(SECURITY_RULES, "utf8").match(INVARIANT_THREE)?.[0] ?? "";
  const bullets = section.match(BULLET_LINE) ?? [];
  return bullets.flatMap((line) =>
    [...line.matchAll(VARIABLE_NAME)].map((match) => match[1] ?? ""),
  );
}

describe("AMBIENT_SELECTION_VARIABLES", () => {
  it("is exactly the list in invariant 3 of the security rules", () => {
    const documented = variablesInInvariantThree();

    expect([...AMBIENT_SELECTION_VARIABLES].sort()).toEqual(documented.sort());
  });

  it("never includes the variable the backend sets itself", () => {
    expect(AMBIENT_SELECTION_VARIABLES).not.toContain(BACKEND_SET_VARIABLE);
  });

  it("lists each variable once", () => {
    expect(new Set(AMBIENT_SELECTION_VARIABLES).size).toBe(AMBIENT_SELECTION_VARIABLES.length);
  });
});
