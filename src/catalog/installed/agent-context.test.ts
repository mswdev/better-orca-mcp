import { describe, expect, it } from "vitest";
import { parseAgentContext } from "./agent-context.js";
import recorded from "./fixtures/agent-context-1.4.302.json" with { type: "json" };

describe("parseAgentContext", () => {
  it("keeps only the fields this server reads from the CLI recorded at the pin", () => {
    const context = parseAgentContext(recorded);

    expect(context?.commands).toHaveLength(recorded.commands.length);
    expect(context?.commands[0]).toEqual({
      command: "account add",
      aliases: [],
      summary: "Add a managed agent account by signing in on this Orca host",
    });
    expect(Object.keys(context ?? {})).toEqual(["schemaVersion", "commands"]);
  });

  it("refuses output of another schema version", () => {
    expect(parseAgentContext({ ...recorded, schemaVersion: 2 })).toBeUndefined();
  });

  it("refuses output that is not an object, or lacks a field it reads", () => {
    expect(parseAgentContext("not json output")).toBeUndefined();
    expect(
      parseAgentContext({ schemaVersion: 1, commands: [{ command: "status" }] }),
    ).toBeUndefined();
  });
});
