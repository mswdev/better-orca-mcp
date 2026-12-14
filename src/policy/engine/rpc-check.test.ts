import { describe, expect, it } from "vitest";
import { RPC_REFUSED_METHODS } from "../../catalog/_shared/rpc-backend-handling.js";
import { getRpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import { PENDING_RPC_METHODS } from "../../catalog/_shared/rpc-pending.js";
import type { RpcParams } from "../../catalog/catalog-entry.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import type { TransportMode } from "../tier.js";
import { joinRefusalSentences } from "./argument-check.js";
import {
  checkRpcCall,
  declaredParameterNames,
  findCallSecrets,
  findRpcRefusals,
  MIN_CALL_SECRET_LENGTH,
  maskCallSecrets,
} from "./rpc-check.js";

/** A value the refusal sentences must never repeat. */
const SENTINEL = "runtime:sentinel-value-7f3a";

/** Checks one call of a method with parameters. */
function check(method: string, params?: Record<string, unknown>, mode: TransportMode = "stdio") {
  return checkRpcCall(
    {
      mode,
      target: createLocalTarget(),
      operation: parseOperationAddress(`rpc:${method}`),
      ...(params === undefined ? {} : { args: { kind: "rpc", params } as const }),
    },
    joinRefusalSentences,
  );
}

/** The refusal sentences for one call. */
function refusals(method: string, params: Record<string, unknown>): string[] {
  return findRpcRefusals(method, getRpcCatalog().findMethod(method), { kind: "rpc", params });
}

describe("checkRpcCall", () => {
  it("refuses a method the catalog lacks over HTTP, and leaves it to the matrix over stdio", () => {
    expect(check("no.such.method", {}, "http").refusal?.reason).toBe("uncatalogued_over_http");
    expect(check("no.such.method", {}, "stdio")).toEqual({ opensLocalPath: false });
  });

  it("still applies the identity backstop to a method the catalog lacks", () => {
    expect(check("no.such.method", { callerSessionId: SENTINEL }).refusal?.reason).toBe(
      "arguments_refused",
    );
  });

  it("refuses a streaming method", () => {
    expect(check("terminal.subscribe", {}).refusal?.reason).toBe("streaming_method");
  });

  it("refuses a method refused outright, even without arguments", () => {
    const result = check("plugins.panelAction");

    expect(result.refusal).toEqual({
      reason: "arguments_refused",
      detail: expect.stringContaining("plugins.panelAction is refused through this server"),
    });
  });

  it("accepts a call without arguments, and one with declared parameters", () => {
    expect(check("git.diff")).toEqual({ opensLocalPath: false });
    expect(check("git.diff", { worktree: "id:w", filePath: "a.txt" })).toEqual({
      opensLocalPath: false,
    });
  });

  it("never repeats a refused value in the detail", () => {
    const detail = check("worktree.rm", { worktree: "id:w", hostId: SENTINEL }).refusal?.detail;

    expect(detail).toContain("`hostId` is refused");
    expect(detail).not.toContain(SENTINEL);
  });
});

describe("findRpcRefusals: shape and names", () => {
  it("refuses parameters that are not one JSON object", () => {
    const method = getRpcCatalog().findMethod("git.diff");

    // A script's parameters are checked at run time, so a list can reach the gate.
    const params = ["a"] as unknown as Record<string, unknown>;

    expect(findRpcRefusals("git.diff", method, { kind: "rpc", params })).toEqual([
      "The parameters must be one JSON object.",
    ]);
  });

  it("refuses parameters nested too deep to check", () => {
    let params: unknown = "leaf";
    for (let level = 0; level < 70; level += 1) {
      params = { worktree: params };
    }

    expect(refusals("git.diff", params as Record<string, unknown>)[0]).toMatch(/nest deeper/);
  });

  it("refuses an undeclared top-level parameter, prototype names included", () => {
    const params = JSON.parse('{"__proto__": 1, "constructor": 2, "worktree": "id:w"}') as Record<
      string,
      unknown
    >;

    expect(refusals("git.diff", params)).toEqual([
      "`__proto__` is not a parameter of git.diff.",
      "`constructor` is not a parameter of git.diff.",
    ]);
  });

  it("takes no parameters for a method that declares none", () => {
    expect(refusals("folderWorkspace.list", {})).toEqual([]);
    expect(refusals("folderWorkspace.list", { any: 1 })).toEqual([
      "`any` is not a parameter of folderWorkspace.list.",
    ]);
  });

  it("accepts a name any alternative of a union declares", () => {
    expect(refusals("bots.composio.removeKey", { alsoEvents: true })).toEqual([]);
    expect(refusals("settings.mutateAgentLaunch", { type: "default" })).toEqual([]);
    expect(refusals("bots.composio.removeKey", { other: true })).toHaveLength(1);
  });
});

describe("declaredParameterNames", () => {
  it("cannot list exactly the methods refused for it", () => {
    const unlisted = getRpcCatalog()
      .methods.filter((method) => declaredParameterNames(method.params) === undefined)
      .map((method) => method.name);
    const refusedForIt = Object.entries(RPC_REFUSED_METHODS)
      .filter(([, reason]) => reason.includes("cannot be listed"))
      .map(([name]) => name);

    expect(unlisted).toEqual(refusedForIt);
  });

  it("cannot list an unconverted schema or a non-object alternative", () => {
    expect(declaredParameterNames({ kind: "unconverted", reason: "x" })).toBeUndefined();
    const params: RpcParams = { kind: "schema", jsonSchema: { anyOf: [1] }, fallbacks: [] };

    expect(declaredParameterNames(params)).toBeUndefined();
  });
});

describe("findRpcRefusals: who the caller is", () => {
  it("refuses a caller row at the top level and nested", () => {
    expect(refusals("orchestration.ask", { from: SENTINEL })[0]).toMatch(/`from` is refused/);
    const nested = { target: { create: { callerTerminalHandle: SENTINEL } } };

    expect(refusals("agent.launch", nested)[0]).toMatch(/callerTerminalHandle` is refused/);
  });

  it("refuses a caller-only secret", () => {
    expect(refusals("google.bot.set", { botToken: SENTINEL }).join(" ")).toMatch(
      /`botToken` is refused/,
    );
  });

  it("refuses the sender the server sets itself", () => {
    expect(refusals("orchestration.send", { subject: "s", from: "term_x" })).toContain(
      "`from` is refused: is set by this server.",
    );
  });

  it("refuses the parent context Orca's CLI fills, and the remote worker switch", () => {
    expect(refusals("worktree.create", { repo: "r", crossStoreParent: {} })).toHaveLength(1);
    expect(refusals("orchestration.workerList", { includeRemote: false })).toHaveLength(1);
  });

  it("refuses an identity name at any depth of an unclassified method, but not an exception", () => {
    expect(PENDING_RPC_METHODS).toContain("automation.create");
    const claimed = refusals("automation.create", { bot: { chat: { callerSessionId: SENTINEL } } });

    expect(claimed.join(" ")).toMatch(/`callerSessionId` is refused/);
    expect(refusals("mcpServers.signIn.start", { callerLoopbackPort: 1 }).join(" ")).not.toMatch(
      /callerLoopbackPort/,
    );
  });
});

describe("findRpcRefusals: where the call acts", () => {
  it("refuses every value of a selector that names a paired server", () => {
    expect(refusals("orchestration.send", { subject: "s", on: "any" })).toEqual([
      expect.stringMatching(/^`on` is refused: it names a paired server/),
    ]);
  });

  it("refuses a runtime host id in any spelling Orca reads, and allows local and SSH hosts", () => {
    expect(refusals("worktree.rm", { worktree: "w", hostId: " RUNTIME:env" })).toHaveLength(1);
    expect(refusals("worktree.rm", { worktree: "w", hostId: "ssh:box" })).toEqual([]);
    expect(refusals("worktree.rm", { worktree: "w", hostId: "local" })).toEqual([]);
  });

  it("refuses a runtime host id inside a list where the path expects an object", () => {
    const params = { target: [{ create: { connectionId: "runtime:env" } }] };

    expect(refusals("agent.launch", params).join(" ")).toMatch(/connectionId` is refused/);
  });

  it("allows a selector that names something the target manages", () => {
    expect(refusals("browser.exec", { command: "snapshot", wslDistro: "Ubuntu" })).toEqual([]);
  });

  it("refuses a runtime host under a host-like key on a method with no other-machine row", () => {
    expect(refusals("worktree.create", { repo: "r", repoHostId: "runtime:env" })).toEqual([
      "`repoHostId` is refused: a `runtime:` host names another Orca runtime.",
    ]);
  });

  it("applies the host-key backstop beside a method's selector rules, without saying it twice", () => {
    const launch = { target: { create: { repoHostId: "runtime:env" } } };
    const removal = { worktree: "w", hostId: "runtime:env" };

    expect(refusals("agent.launch", launch)).toEqual([
      "`repoHostId` is refused: a `runtime:` host names another Orca runtime.",
    ]);
    expect(refusals("worktree.rm", removal)).toHaveLength(1);
  });
});

describe("findRpcRefusals: refused values", () => {
  it("refuses the browser's debugging address in any spelling", () => {
    expect(refusals("browser.get", { what: "CDP_URL" })).toHaveLength(1);
    expect(refusals("browser.get", { what: "url" })).toEqual([]);
  });

  it("refuses the debugging address anywhere in an exec command line, however it is quoted", () => {
    expect(refusals("browser.exec", { command: 'batch "get cdp-url"' })).toHaveLength(1);
    expect(refusals("browser.exec", { command: 'get "cdp"-url' })).toHaveLength(1);
    expect(refusals("browser.exec", { command: "get c\\dp-u\\rl" })).toHaveLength(1);
    expect(refusals("browser.exec", { command: "get url" })).toEqual([]);
  });

  it("refuses a caller-relative parent of an agent launch", () => {
    const params = { target: { create: { parentWorkspace: "current" } } };

    expect(refusals("agent.launch", params).join(" ")).toMatch(/parentWorkspace` is refused/);
  });

  it("refuses a caller-relative parent and allows a named one", () => {
    expect(refusals("worktree.create", { repo: "r", parentWorktree: "Active" })).toHaveLength(1);
    expect(refusals("worktree.set", { worktree: "w", parentWorktree: " " })).toHaveLength(1);
    expect(refusals("worktree.create", { repo: "r", parentWorktree: "id:parent" })).toEqual([]);
  });
});

describe("maskCallSecrets", () => {
  it("replaces secret rows and credential-named keys where they sit, and keeps equal values elsewhere", () => {
    const params = { user: "same-text", pass: "same-text", extra: { apiToken: "same-text" } };

    const masked = maskCallSecrets("browser.setCredentials", params, "M");

    expect(masked).toEqual({ user: "same-text", pass: "M", extra: { apiToken: "M" } });
  });
});

describe("findCallSecrets", () => {
  it("collects secret rows and credential-named keys, longest first, skipping short values", () => {
    const short = "x".repeat(MIN_CALL_SECRET_LENGTH - 1);
    const params = {
      user: "u",
      pass: "secret-pass",
      extra: { apiToken: ["token-value-long"], authKey: short },
    };

    expect(findCallSecrets("browser.setCredentials", { kind: "rpc", params })).toEqual([
      "token-value-long",
      "secret-pass",
    ]);
  });

  it("finds none for a CLI call or a call without parameters", () => {
    expect(findCallSecrets("git.diff", { kind: "cli", positionals: [], flags: {} })).toEqual([]);
    expect(findCallSecrets("git.diff", { kind: "rpc" })).toEqual([]);
  });
});
