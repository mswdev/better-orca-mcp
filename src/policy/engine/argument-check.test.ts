import { describe, expect, it } from "vitest";
import { getCliCatalog } from "../../catalog/cli-catalog.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import { pairedTarget } from "../../test-support/gate/gate-fakes.js";
import { checkCallArguments, classWithLocalPathFloor } from "./argument-check.js";
import { describeDenial } from "./denial-messages.js";

const catalog = getCliCatalog();

describe("checkCallArguments", () => {
  it("checks an RPC operation's parameters with the runtime method check", () => {
    const operation = parseOperationAddress("rpc:git.diff");
    const args = { kind: "rpc", params: { path: "a.txt" } } as const;

    const overHttp = checkCallArguments(
      { mode: "http", target: pairedTarget("p"), operation, args, tool: "orca_run_write" },
      catalog,
    );
    const overStdio = checkCallArguments(
      { mode: "stdio", target: createLocalTarget(), operation, tool: "orca_run_write" },
      catalog,
    );

    expect(overHttp.refusal).toEqual({
      reason: "arguments_refused",
      detail: "`path` is not a parameter of git.diff.",
    });
    expect(overStdio).toEqual({ opensLocalPath: false });
  });

  it("says a call opens a local path only when it is accepted on local over stdio", () => {
    const operation = parseOperationAddress("cli:gmail read");
    const args = { kind: "cli", positionals: ["ref"], flags: { out: "mail.eml" } } as const;

    const check = checkCallArguments(
      { mode: "stdio", target: createLocalTarget(), operation, args, tool: "orca_run_write" },
      catalog,
    );

    expect(check).toEqual({ opensLocalPath: true });
  });
});

describe("classWithLocalPathFloor", () => {
  it.each([
    ["read", "exec"],
    ["message", "exec"],
    ["write", "exec"],
    ["exec", "exec"],
    ["destructive", "destructive"],
    ["admin", "admin"],
    ["self", "self"],
  ] as const)("raises %s to %s", (operationClass, expected) => {
    expect(classWithLocalPathFloor(operationClass)).toBe(expected);
  });

  it("leaves an unclassified operation unclassified", () => {
    expect(classWithLocalPathFloor(undefined)).toBeUndefined();
  });
});

describe("the arguments_refused message", () => {
  it("reads as one sentence without details", () => {
    const message = describeDenial("arguments_refused", { tier: "full", column: "write" });

    expect(message).toBe(
      "The arguments do not fit this operation at the Orca release this server was built for.",
    );
  });

  it("leads a refusal of the whole operation with that, not with the arguments", () => {
    const detail = "Run `orca pair` on that machine itself.";

    const message = describeDenial("arguments_refused", {
      tier: "full",
      column: "admin",
      detail,
      refusedWhole: true,
    });

    expect(message).toBe(
      `This server refuses this operation in every tier, whatever its arguments. ${detail}`,
    );
  });
});

describe("checkCallArguments on a command refused whole", () => {
  it("says the command is refused whole, with its refusal as the detail", () => {
    const operation = parseOperationAddress("cli:pair");
    const args = { kind: "cli", positionals: [], flags: {} } as const;

    const check = checkCallArguments(
      { mode: "stdio", target: createLocalTarget(), operation, args, tool: "orca_run_write" },
      catalog,
    );

    expect(check.refusal).toEqual({
      reason: "arguments_refused",
      detail: expect.stringContaining("Run `orca pair` on that machine itself"),
      refusedWhole: true,
    });
  });

  it("never says a refusal of a command's arguments is a refusal of the whole command", () => {
    const operation = parseOperationAddress("cli:pair devices");
    const args = { kind: "cli", positionals: [], flags: { "not-a-flag": true } } as const;

    const check = checkCallArguments(
      { mode: "stdio", target: createLocalTarget(), operation, args, tool: "orca_run_write" },
      catalog,
    );

    expect(check.refusal?.reason).toBe("arguments_refused");
    expect(check.refusal).not.toHaveProperty("refusedWhole");
  });
});

describe("the tool_only_method message", () => {
  it("names the tool to use when the detail gives it, and reads as one sentence without it", () => {
    const detail =
      "Only orca_agent_respond may call x.y: it checks. Call orca_agent_respond instead.";

    const withTool = describeDenial("tool_only_method", { tier: "full", column: "exec", detail });
    const bare = describeDenial("tool_only_method", { tier: "full", column: "exec" });

    expect(withTool).toBe(
      `This runtime method is reachable through one tool only, and not through this one. ${detail}`,
    );
    expect(bare).toBe(
      "This runtime method is reachable through one tool only, and not through this one.",
    );
  });
});
