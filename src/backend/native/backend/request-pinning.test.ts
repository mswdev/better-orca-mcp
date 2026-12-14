import { describe, expect, it } from "vitest";
import {
  RPC_SELECTOR_VALUE_RULES,
  RPC_SENDER_LABEL,
} from "../../../catalog/_shared/rpc-backend-handling.js";
import { parseTargetName } from "../../../fleet/target.js";
import type { RpcParams, TargetContext } from "./request-checks.js";
import { pinRpcParams } from "./request-pinning.js";

const CONTEXT: TargetContext = {
  target: parseTargetName("local"),
  operation: { surface: "rpc", name: "orchestration.send" },
};

/** A value a refusal must never repeat. */
const SENTINEL = "sentinel-value-91c2";

/** Pins one call. */
function pin(method: string, params: RpcParams): RpcParams {
  return pinRpcParams({ method, params, context: CONTEXT });
}

describe("pinRpcParams", () => {
  it("sets the server's own sender on orchestration mail, with or without parameters", () => {
    expect(pin("orchestration.send", { subject: "s" })).toEqual({
      subject: "s",
      from: RPC_SENDER_LABEL,
    });
    expect(pin("orchestration.send", undefined)).toEqual({ from: RPC_SENDER_LABEL });
  });

  it("refuses a caller's sender, naming the parameter and never its value", () => {
    const call = () => pin("orchestration.send", { subject: "s", from: SENTINEL });

    expect(call).toThrow(/`from` is refused by this server for orchestration.send/);
    expect(call).not.toThrow(new RegExp(SENTINEL));
  });

  it("refuses every value of a selector that names a paired server or another Orca server", () => {
    expect(() => pin("orchestration.send", { subject: "s", onClient: "laptop" })).toThrow(
      /`onClient`/,
    );
    expect(() => pin("runtimeEnvironment.wakeRecipeVm", { environment: "env" })).toThrow(
      /`environment`/,
    );
  });

  it("covers every selector whose every value is refused, all of them top-level", () => {
    const everyValue = RPC_SELECTOR_VALUE_RULES.filter((rule) => rule.values === "every-value");

    expect(everyValue.every((rule) => !rule.parameter.includes("."))).toBe(true);
  });

  it("refuses the browser's debugging address, alone or in a list", () => {
    expect(() => pin("browser.get", { what: "CDP-URL" })).toThrow(/`what`/);
    expect(() => pin("browser.exec", { command: ["get cdp-url"] })).toThrow(/`command`/);
    expect(pin("browser.get", { what: "url" })).toEqual({ what: "url" });
  });

  it("keeps a new worktree unnested unless the caller names a parent", () => {
    expect(pin("worktree.create", { repo: "r" })).toEqual({ repo: "r", noParent: true });
    expect(pin("worktree.create", { repo: "r", parentWorktree: "id:p" })).toEqual({
      repo: "r",
      parentWorktree: "id:p",
    });
    expect(pin("worktree.create", { repo: "r", noParent: false })).toEqual({
      repo: "r",
      noParent: true,
    });
  });

  it("leaves other methods' parameters as they are", () => {
    const params = { worktree: "id:w" };

    expect(pin("git.diff", params)).toBe(params);
  });
});
