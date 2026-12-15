import { describe, expect, it } from "vitest";
import {
  RPC_PAIRING_MATERIAL_METHODS,
  RPC_REFUSED_METHODS,
  RPC_SELECTOR_VALUE_RULES,
  RPC_SENDER_LABEL,
  RPC_SUBSCRIPTION_ENDING_METHODS,
} from "../../../catalog/_shared/rpc-backend-handling.js";
import { getRpcCatalog } from "../../../catalog/_shared/rpc-catalog.js";
import { MAX_RPC_PARAMS_DEPTH } from "../../../catalog/_shared/rpc-parameter-walk.js";
import { parseTargetName } from "../../../fleet/target.js";
import { findRpcRefusals } from "../../../policy/engine/rpc-check.js";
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

  it("refuses a paired server nested in any item of a list, and passes the list without it", () => {
    for (const method of ["bots.groups.create", "bots.groups.update"]) {
      const first = { remoteBots: [{ environmentId: SENTINEL }, { botId: "b" }] };
      const later = { remoteBots: [{ botId: "a" }, { botId: "b", environmentId: SENTINEL }] };
      const absent = { remoteBots: [{ botId: "a" }] };

      expect(() => pin(method, first)).toThrow(/`remoteBots\[\]\.environmentId`/);
      expect(() => pin(method, later)).toThrow(/`remoteBots\[\]\.environmentId`/);
      expect(pin(method, absent)).toBe(absent);
    }
  });

  it("refuses a paired server nested in an object, and passes the object without it", () => {
    const named = { takeOver: { workspace: { id: "w", environment: SENTINEL } } };
    const absent = { takeOver: { workspace: { id: "w" } } };

    expect(() => pin("bots.takeOver", named)).toThrow(/`takeOver\.workspace\.environment`/);
    expect(pin("bots.takeOver", absent)).toBe(absent);
  });

  it("refuses a nested `runtime:` host id, and passes another host", () => {
    const local = { location: { executionHostId: "ssh:box" } };

    expect(() =>
      pin("agentSession.create", { location: { executionHostId: " Runtime:env" } }),
    ).toThrow(/`location\.executionHostId`/);
    expect(pin("agentSession.create", local)).toBe(local);
  });

  it("refuses parameters nested deeper than the gate reads", () => {
    let deep: unknown = "x";
    for (let level = 0; level <= MAX_RPC_PARAMS_DEPTH; level += 1) {
      deep = { a: deep };
    }

    expect(() => pin("git.diff", deep as RpcParams)).toThrow(/nest deeper than/);
  });

  it.each(RPC_SELECTOR_VALUE_RULES.filter((rule) => rule.values !== "none"))(
    "refuses $method $parameter, as the gate does, at whatever depth it lies",
    (rule) => {
      const value = rule.values === "every-value" ? "any" : "runtime:env";
      const params = paramsAt(rule.parameter, value);
      const entry = getRpcCatalog().findMethod(rule.method);

      expect(() => pin(rule.method, params)).toThrow(/is refused by this server/);
      expect(findRpcRefusals(rule.method, entry, { kind: "rpc", params })).not.toEqual([]);
    },
  );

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

  it.each(["plugins.panelAction", "ui.recordFeatureInteraction"])(
    "refuses %s, whose parameter names cannot be listed, whole, whatever it is sent",
    (method) => {
      const call = () => pin(method, { callerSessionId: SENTINEL, executionHostId: "runtime:x" });

      expect(call).toThrow(expect.objectContaining({ code: "not_supported" }));
      expect(call).toThrow(/its parameters cannot be listed/);
    },
  );

  it("refuses a value of the wrong shape, naming the parameter and never the value", () => {
    const climbing = { repo: "id:r", path: `../../${SENTINEL}`, status: "added" };
    const call = () => pin("github.prFileContents", climbing);

    expect(call).toThrow(/`path` is refused by this server for github.prFileContents/);
    expect(call).not.toThrow(new RegExp(SENTINEL));
    expect(() =>
      pin("github.workItemByOwnerRepo", { owner: "x", ownerRepo: "../../user?", host: "h" }),
    ).toThrow(/`ownerRepo` is refused/);
  });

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

/** Parameters holding one value at a rules-table path: lists of one item, and maps of one key. */
function paramsAt(path: string, value: string): Record<string, unknown> {
  const [head = "", ...rest] = path.split(".");
  const name = head.replaceAll("[]", "").replaceAll("{}", "");
  const inner = rest.length === 0 ? value : paramsAt(rest.join("."), value);
  return { [name]: wrapIn(head.slice(name.length), inner) };
}

/** Wraps a value in the lists (`[]`) and maps (`{}`) a path segment's suffix names. */
function wrapIn(suffix: string, value: unknown): unknown {
  if (suffix === "") {
    return value;
  }
  const wrapped = wrapIn(suffix.slice(2), value);
  return suffix.startsWith("[]") ? [wrapped] : { key: wrapped };
}
