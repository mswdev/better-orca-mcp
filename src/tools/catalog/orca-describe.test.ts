import { describe, expect, it } from "vitest";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  callToolOnce,
  errorOf,
  type ToolServerSetup,
} from "../../test-support/gate/tool-client.js";
import { fakeInstalledReader } from "../../test-support/installed-cli.js";
import { createOrcaDescribeTool } from "./orca-describe.js";

/**
 * A server with only orca_describe, reading the installed CLI's list from the recorded one; its
 * gate is never called.
 */
function setup(): ToolServerSetup & { gate: FakePolicyGate } {
  const gate = new FakePolicyGate(() => {
    throw new Error("orca_describe must not reach the gate");
  });
  const reader = fakeInstalledReader();
  const tool = createOrcaDescribeTool(() => reader.read);
  return { tools: [tool], gate, targets: new FakeTargetRegistry([]) };
}

/** Describes one operation. */
async function describeOperation(operation: string) {
  return callToolOnce(setup(), "orca_describe", { operation });
}

describe("orca_describe", () => {
  it("describes a command: usage, arguments, flags with types, class and argument rule", async () => {
    const result = await describeOperation("cli:drive read");

    expect(result.structuredContent).toMatchObject({
      operation: "cli:drive read",
      requested: "cli:drive read",
      positionals: ["ref"],
      operationClass: "read",
      argumentRule: { otherwise: "exec" },
      localPathFlags: [
        { flag: "download", direction: "write" },
        { flag: "out", direction: "write" },
      ],
      server: { refusedFlags: expect.arrayContaining(["--environment", "--json"]) },
    });
    expect(result.structuredContent?.flags).toContainEqual({
      name: "download",
      type: "value",
      repeatable: false,
      refusedByServer: false,
      stricterClass: "exec",
    });
  });

  it("says whether one of this server's own tools calls the command", async () => {
    const curated = await describeOperation("cli:agent list");
    const other = await describeOperation("cli:worktree list");

    expect([curated.structuredContent?.curated, other.structuredContent?.curated]).toEqual([
      true,
      false,
    ]);
  });

  it("resolves an alias to its command", async () => {
    const result = await describeOperation("cli:worktree remove");

    expect(result.structuredContent).toMatchObject({
      operation: "cli:worktree rm",
      requested: "cli:worktree remove",
      operationClass: "destructive",
      argumentRule: null,
    });
  });

  it("marks the flags this server refuses from a caller", async () => {
    const result = await describeOperation("cli:cookie set");

    const flags = result.structuredContent?.flags as { name: string; refusedByServer: boolean }[];
    expect(flags.find((flag) => flag.name === "httpOnly")?.refusedByServer).toBe(true);
    expect(flags.find((flag) => flag.name === "name")?.refusedByServer).toBe(false);
  });

  it("gives the facts the class does not show, with their source", async () => {
    const result = await describeOperation("cli:terminal switch");

    expect(result.structuredContent?.serverNotes).toContainEqual(
      expect.objectContaining({ source: expect.any(String), text: expect.any(String) }),
    );
  });

  it("describes an entry point Orca runs before its parser, which the server refuses", async () => {
    const result = await describeOperation("cli:agent-teams-tmux");

    expect(result.structuredContent).toMatchObject({
      summary: "",
      flags: [],
      server: { alwaysRefused: true },
    });
  });

  it("points an unknown command to orca_search", async () => {
    const error = errorOf(await describeOperation("cli:worktree frobnicate"));

    expect(error).toMatchObject({ code: "invalid_arguments" });
    expect(String(error.message)).toContain("orca_search");
  });

  it("describes a runtime method with its schema and what the server does with each parameter", async () => {
    const result = await describeOperation("rpc:git.diff");

    expect(result.structuredContent).toMatchObject({
      operation: "rpc:git.diff",
      operationClass: "read",
      flags: [],
      server: { alwaysRefused: false, refusedFlags: [] },
      method: { streaming: false, params: { kind: "schema", jsonSchema: { type: "object" } } },
    });
    const method = result.structuredContent?.method as
      | { parameterNotes: { parameter: string }[] }
      | undefined;
    expect(method?.parameterNotes.map((row) => row.parameter)).toContain("filePath");
  });

  it("shows a runtime method's parameter rule: the plain paths keep its class, every other gets the stricter", async () => {
    const result = await describeOperation("rpc:agentSession.respondToQuestion");

    const rule = result.structuredContent?.argumentRule as {
      otherwise: string;
      parameters: { plainPaths: { path: string }[]; otherPaths: { path: string }[] };
    };
    expect(result.structuredContent?.operationClass).toBe("message");
    expect(rule.otherwise).toBe("write");
    expect(rule.parameters.plainPaths.map(({ path }) => path)).toContain("answers[].optionIds[]");
    expect(rule.parameters.otherPaths.map(({ path }) => path)).toEqual([
      "answers[].attachments[]",
      "optionId",
    ]);
  });

  it("shows no rule for a runtime method whose row has none", async () => {
    const result = await describeOperation("rpc:agentSession.respondToApproval");

    expect(result.structuredContent).toMatchObject({ operationClass: "exec", argumentRule: null });
  });

  it("says a chat's approval is answered through orca_agent_respond alone, and a question through any tool", async () => {
    const approval = await describeOperation("rpc:agentSession.respondToApproval");
    const question = await describeOperation("rpc:agentSession.respondToQuestion");

    expect(approval.structuredContent?.server).toMatchObject({ alwaysRefused: false });
    expect(approval.structuredContent?.server).toMatchObject({
      refusedArguments: expect.arrayContaining([
        "every call from a tool other than orca_agent_respond",
      ]),
    });
    expect(approval.structuredContent?.serverNotes).toEqual([
      {
        text: expect.stringMatching(
          /^Only orca_agent_respond may call this method: .+ Call orca_agent_respond instead\.$/,
        ),
        source: expect.stringContaining("structured-agent-session-prompt-response.ts"),
      },
    ]);
    expect(question.structuredContent?.serverNotes).toEqual([]);
    expect(JSON.stringify(question.structuredContent?.server)).not.toContain("orca_agent_respond");
  });

  it("describes a method whose parameters cannot be listed as refused, with the reason", async () => {
    const result = await describeOperation("rpc:plugins.panelAction");

    expect(result.structuredContent).toMatchObject({
      server: { alwaysRefused: true },
      method: { params: { kind: "schema" } },
    });
  });

  it("describes a method that takes no parameters", async () => {
    const none = await describeOperation("rpc:accounts.antigravityChatApiKeyStatus");

    expect(none.structuredContent).toMatchObject({ method: { params: { kind: "none" } } });
  });

  it("knows no unknown runtime method", async () => {
    const error = errorOf(await describeOperation("rpc:no.such.method"));

    expect(String(error.message)).toContain("No such runtime method");
  });

  it("refuses a malformed operation", async () => {
    expect(errorOf(await describeOperation("worktree list"))).toMatchObject({
      code: "invalid_arguments",
    });
  });
});
