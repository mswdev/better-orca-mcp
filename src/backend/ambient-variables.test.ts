import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AMBIENT_SELECTION_VARIABLES } from "./ambient-variables.js";

const SECURITY_RULES = new URL("../../.claude/rules/security.md", import.meta.url);
const INVARIANT_THREE = /^3\. \*\*Only the backend chooses the target\.\*\*[\s\S]*?(?=^4\. )/m;
const VARIABLE_NAME = /`(ORCA_[A-Z0-9_]+)`/g;
/** Named in invariant 3 as the one variable the backend sets itself. */
const BACKEND_SET_VARIABLE = "ORCA_USER_DATA_PATH";

/** The `ORCA_*` names invariant 3 of the security rules lists. */
function variablesInInvariantThree(): string[] {
  const section = readFileSync(SECURITY_RULES, "utf8").match(INVARIANT_THREE)?.[0] ?? "";
  return [...section.matchAll(VARIABLE_NAME)].map((match) => match[1] ?? "");
}

describe("AMBIENT_SELECTION_VARIABLES", () => {
  it("is exactly the list in invariant 3 of the security rules", () => {
    const documented = new Set(variablesInInvariantThree());
    documented.delete(BACKEND_SET_VARIABLE);

    expect([...AMBIENT_SELECTION_VARIABLES].sort()).toEqual([...documented].sort());
  });

  it("never includes the variable the backend sets itself", () => {
    expect(AMBIENT_SELECTION_VARIABLES).not.toContain(BACKEND_SET_VARIABLE);
  });

  it("lists each variable once", () => {
    expect(new Set(AMBIENT_SELECTION_VARIABLES).size).toBe(AMBIENT_SELECTION_VARIABLES.length);
  });
});
