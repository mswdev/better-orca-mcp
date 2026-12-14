import { describe, expect, it } from "vitest";
import {
  RPC_PAIRING_MATERIAL_METHODS,
  RPC_REFUSED_METHODS,
  RPC_SELECTOR_VALUE_RULES,
  RPC_SENDER_LABEL,
  RPC_SUBSCRIPTION_ENDING_METHODS,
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

  it.each(Object.keys(RPC_SUBSCRIPTION_ENDING_METHODS))(
    "refuses %s, which ends a subscription, as a second line",
    (method) => {
      expect(() => pin(method, { subscriptionId: "s-1" })).toThrow(/ends a subscription/);
    },
  );

  it.each(Object.keys(RPC_PAIRING_MATERIAL_METHODS))(
    "refuses %s, which hands out pairing material, as a second line",
    (method) => {
      expect(() => pin(method, {})).toThrow(/returns pairing material/);
    },
  );

  it.each(Object.entries(RPC_REFUSED_METHODS))(
    "refuses %s, which the gate refuses whole, with the gate's reason",
    (method, reason) => {
      expect(() => pin(method, {})).toThrow(`${method} is refused by this server: ${reason}.`);
    },
  );

  it("refuses the debugging address however a command line quotes it", () => {
    expect(() => pin("browser.exec", { command: 'get "cdp"-url' })).toThrow(/`command`/);
  });

  it("refuses a caller-relative parent nested in an agent launch", () => {
    const params = { target: { create: { parentWorktree: "active" } } };

    expect(() => pin("agent.launch", params)).toThrow(/`target.create.parentWorktree`/);
    expect(pin("agent.launch", { target: [] })).toEqual({ target: [] });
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

  it("treats a parent that is not a string as no parent named", () => {
    expect(pin("worktree.create", { repo: "r", parentWorktree: null })).toEqual({
      repo: "r",
      parentWorktree: null,
      noParent: true,
    });
  });

  it("refuses a caller-relative parent workspace", () => {
    expect(() => pin("worktree.create", { repo: "r", parentWorkspace: "current" })).toThrow(
      /`parentWorkspace`/,
    );
  });

  it("leaves other methods' parameters as they are", () => {
    const params = { worktree: "id:w" };

    expect(pin("git.diff", params)).toBe(params);
  });
});
