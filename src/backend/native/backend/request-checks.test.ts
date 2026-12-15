import { describe, expect, it } from "vitest";
import { RPC_SENDER_LABEL } from "../../../catalog/_shared/rpc-backend-handling.js";
import { MAX_RPC_PARAMS_DEPTH } from "../../../catalog/_shared/rpc-parameter-walk.js";
import { type LocalTarget, parseTargetName } from "../../../fleet/target.js";
import type { BackendRequest } from "../../request.js";
import { checkRequest } from "./request-checks.js";

const TARGET: LocalTarget = { kind: "local", name: parseTargetName("local") };

/** An rpc request with the given parameters. */
function rpcRequest(params: unknown, method = "worktree.list"): BackendRequest {
  return {
    target: TARGET,
    operation: { surface: "rpc", name: method },
    args: { kind: "rpc", params } as BackendRequest["args"],
  };
}

/** Parameters nested `depth` objects deep. */
function nested(depth: number): Record<string, unknown> {
  let value: Record<string, unknown> = { leaf: true };
  for (let level = 0; level < depth; level += 1) {
    value = { child: value };
  }
  return value;
}

describe("checkRequest", () => {
  it("returns the method, parameters and context of an rpc request", () => {
    const params = { limit: 1, executionHostId: "ssh:build-box" };

    const checked = checkRequest(rpcRequest(params));

    expect(checked).toEqual({
      target: TARGET,
      method: "worktree.list",
      params,
      context: { target: TARGET.name, operation: { surface: "rpc", name: "worktree.list" } },
    });
  });

  it("accepts absent parameters and a null-prototype object", () => {
    const bare = Object.assign(Object.create(null), { limit: 1 });

    expect(checkRequest(rpcRequest(undefined)).params).toBeUndefined();
    expect(checkRequest(rpcRequest(bare)).params).toBe(bare);
  });

  it("refuses a cli operation as not_supported", () => {
    const request: BackendRequest = {
      target: TARGET,
      operation: { surface: "cli", name: "worktree list" },
      args: { kind: "cli", argv: [] } as unknown as BackendRequest["args"],
    };

    expect(() => checkRequest(request)).toThrow(expect.objectContaining({ code: "not_supported" }));
  });

  it("refuses arguments of the wrong kind and unusable limits", () => {
    const wrongKind = {
      ...rpcRequest(undefined),
      args: { kind: "cli" },
    } as unknown as BackendRequest;
    const badLimit = { ...rpcRequest(undefined), options: { timeoutMs: 0 } };

    expect(() => checkRequest(wrongKind)).toThrow();
    expect(() => checkRequest(badLimit)).toThrow(
      expect.objectContaining({ code: "invalid_arguments" }),
    );
  });

  it.each([
    ["an array", [1, 2]],
    ["a string", "limit=1"],
    ["null", null],
    ["a class instance", new Date(0)],
  ])("refuses %s as parameters", (_case, params) => {
    expect(() => checkRequest(rpcRequest(params))).toThrow(
      expect.objectContaining({
        code: "invalid_arguments",
        message: "params must be a plain JSON object.",
      }),
    );
  });

  it.each([
    ["executionHostId", { executionHostId: "runtime:env-2" }],
    ["a padded id", { executionHostId: "  runtime:env-2" }],
    ["a nested hostId", { worktree: { hostId: "runtime:env-2" } }],
    ["a list of host ids", { visibleExecutionHostIds: ["local", "runtime:env-2"] }],
    ["a host id nested under a host key", { executionHost: { targetId: "runtime:env-2" } }],
    ["a host key deep in a list", { tabs: [{ layout: { connection: ["runtime:env-2"] } }] }],
  ])("refuses another runtime named as an execution host: %s", (_case, params) => {
    expect(() => checkRequest(rpcRequest(params))).toThrow(
      expect.objectContaining({
        code: "invalid_arguments",
        message: expect.stringMatching(/is refused by this server for worktree\.list/),
      }),
    );
  });

  it("allows runtime: text under keys that do not name a host", () => {
    const params = { content: "runtime: node", title: "runtime:notes", host: "orca.example.com" };

    expect(checkRequest(rpcRequest(params)).params).toEqual(params);
  });

  it("refuses parameters nested deeper than the policy gate reads", () => {
    // MAX_RPC_PARAMS_DEPTH counts the value under the deepest object as a level too.
    expect(() => checkRequest(rpcRequest(nested(MAX_RPC_PARAMS_DEPTH - 1)))).not.toThrow();
    expect(() => checkRequest(rpcRequest(nested(MAX_RPC_PARAMS_DEPTH)))).toThrow(
      expect.objectContaining({
        code: "invalid_arguments",
        message: expect.stringMatching(/nest deeper than/),
      }),
    );
  });
});

describe("checkRequest: the backend's second line", () => {
  it("refuses a runtime host under a connection key and in any case, which the gate also refuses", () => {
    expect(() => checkRequest(rpcRequest({ connectionId: "runtime:env" }))).toThrow(
      /`connectionId` is refused by this server/,
    );
    expect(() => checkRequest(rpcRequest({ hostId: " RUNTIME:env" }))).toThrow(
      /`hostId` is refused by this server/,
    );
  });

  it("applies the backend's pins to the parameters it returns", () => {
    const checked = checkRequest(rpcRequest({ subject: "s" }, "orchestration.send"));

    expect(checked.params).toEqual({ subject: "s", from: RPC_SENDER_LABEL });
  });
});
