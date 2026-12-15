import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import {
  describeOperation,
  type OperationDescription,
} from "../../catalog/describe/operation-description.js";
import { type DescriptionOutput, toDescriptionOutput } from "./description-output.js";

/** The description of a catalogued command, which every test here names. */
function described(name: string): OperationDescription {
  const description = describeOperation({ surface: "cli", name });
  if (description === undefined) {
    throw new Error(`${name} is not catalogued`);
  }
  return description;
}

/** Each flag that raises the class, as `name -> class`, with the kind that keeps it plain. */
function stricterFlags(output: DescriptionOutput): string[] {
  return output.flags
    .filter((flag) => flag.stricterClass !== undefined)
    .map((flag) => {
      const keeps =
        flag.keepsClassOnlyWith === undefined ? "" : ` unless ${flag.keepsClassOnlyWith}`;
      return `${flag.name} -> ${flag.stricterClass}${keeps}`;
    });
}

describe("toDescriptionOutput", () => {
  it("says why a command refused on every call is refused, and what to use instead", () => {
    const approve = toDescriptionOutput(described("orchestration approve"));
    const deny = toDescriptionOutput(described("orchestration deny"));

    expect(approve.server).toMatchObject({ alwaysRefused: true, addedFlags: [] });
    expect(approve.server.refusal).toContain("only through orca_agent_respond");
    expect(deny.server).toMatchObject({ alwaysRefused: false, refusal: null });
  });

  it("gives null class, reason and rule for an unclassified command", () => {
    const sources = { catalog: getCliCatalog(), table: [], curated: [] };
    const description = describeOperation({ surface: "cli", name: "worktree list" }, sources);

    const output = description === undefined ? undefined : toDescriptionOutput(description);

    expect(output).toMatchObject({ operationClass: null, classReason: null, argumentRule: null });
  });

  it("names the kind of value that keeps a flag plain", () => {
    const description = describeOperation({ surface: "cli", name: "orchestration send" });

    const output = description === undefined ? undefined : toDescriptionOutput(description);

    expect(output?.argumentRule?.plainFlags).toContainEqual(
      expect.objectContaining({ name: "to", plainValue: "terminal-handle" }),
    );
  });

  it("says which flags make a read stricter, and to which class", () => {
    const output = toDescriptionOutput(described("slack read"));

    expect(output.operationClass).toBe("read");
    expect(stricterFlags(output)).toEqual(["download -> exec", "out -> exec"]);
  });

  it("names the kind of value that keeps a flag at the operation's class", () => {
    const output = toDescriptionOutput(described("orchestration send"));

    expect(stricterFlags(output)).toContain("to -> write unless terminal-handle");
    expect(stricterFlags(output)).toContain("interrupt -> write");
    expect(stricterFlags(output)).not.toContainEqual(expect.stringMatching(/^subject /));
  });

  it("raises a local-path flag on a row without a rule to at least exec", () => {
    const description = { ...described("artifacts share"), operationClass: "write" as const };

    expect(stricterFlags(toDescriptionOutput(description))).toEqual(["file -> exec"]);
  });

  it("gives no stricter class to a local-path flag of a row already at exec or above", () => {
    const description = { ...described("artifacts share"), operationClass: "exec" as const };

    expect(stricterFlags(toDescriptionOutput(description))).toEqual([]);
  });

  it("does not say a value keeps the class when the flag also opens a local path", () => {
    const send = described("orchestration send");
    const localTo = [
      { command: "orchestration send", flag: "to", direction: "read" as const, source: "x.ts" },
    ];

    const output = toDescriptionOutput({ ...send, localPathFlags: localTo });

    expect(stricterFlags(output)).toContain("to -> exec");
  });

  it("gives no stricter class on an unclassified command", () => {
    const sources = { catalog: getCliCatalog(), table: [], curated: [] };
    const description = describeOperation({ surface: "cli", name: "slack read" }, sources);

    const output = description === undefined ? undefined : toDescriptionOutput(description);

    expect(output === undefined ? ["missing"] : stricterFlags(output)).toEqual([]);
  });
});
