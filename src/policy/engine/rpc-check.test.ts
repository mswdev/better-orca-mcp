import { describe, expect, it } from "vitest";
import {
  RPC_REFUSED_METHODS,
  RPC_UNCLASSIFIED_NAME_EXCEPTIONS,
  RPC_UNCLASSIFIED_NAME_PATTERNS,
  RPC_UNCLASSIFIED_REFUSED_NAMES,
} from "../../catalog/_shared/rpc-backend-handling.js";
import { getRpcCatalog } from "../../catalog/_shared/rpc-catalog.js";
import { PENDING_RPC_METHODS } from "../../catalog/_shared/rpc-pending.js";
import type { RpcParams } from "../../catalog/catalog-entry.js";
import { parseOperationAddress } from "../../catalog/operation.js";
import { createLocalTarget } from "../../fleet/target.js";
import type { TransportMode } from "../tier.js";
import { joinRefusalSentences } from "./argument-check.js";
import {
  checkRpcCall,
  checkRpcStream,
  declaredParameterNames,
  findCallSecrets,
  findRpcRefusals,
  findToolOnlyRefusal,
  findUnclassifiedNames,
  MIN_CALL_SECRET_LENGTH,
  maskCallSecrets,
  removeAnswerSecrets,
} from "./rpc-check.js";
import { MAX_RPC_PARAMS_DEPTH } from "./rpc-parameter-walk.js";

/** A value the refusal sentences must never repeat. */
const SENTINEL = "runtime:sentinel-value-7f3a";

/** Checks one call of a method with parameters. */
function check(method: string, params?: Record<string, unknown>, mode: TransportMode = "stdio") {
  return checkRpcCall(
    {
      mode,
      target: createLocalTarget(),
      operation: parseOperationAddress(`rpc:${method}`),
      tool: "orca_run_write",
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

  it("refuses a method refused outright, even without arguments, and says it is refused whole", () => {
    const result = check("plugins.panelAction");

    expect(result.refusal).toEqual({
      reason: "arguments_refused",
      detail: expect.stringContaining("plugins.panelAction is refused through this server"),
      refusedWhole: true,
    });
  });

  it("never says a refusal of a method's parameters is a refusal of the whole method", () => {
    const result = check("git.diff", { path: "a.txt" });

    expect(result.refusal?.reason).toBe("arguments_refused");
    expect(result.refusal).not.toHaveProperty("refusedWhole");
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

  it("refuses an identity name at any depth of a method with no reach rows, but not an exception", () => {
    const claimed = refusals("no.such.method", { bot: { chat: { callerSessionId: SENTINEL } } });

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

describe("findRpcRefusals: values of the wrong shape", () => {
  it("refuses a pull-request file path that steps up, naming the parameter and never the value", () => {
    const params = { repo: "id:r", path: "../../../../user/emails", status: "added" };

    const sentences = refusals("github.prFileContents", params);

    expect(sentences).toEqual([expect.stringMatching(/^`path` is refused for this value: /)]);
    expect(sentences.join(" ")).not.toContain("user/emails");
  });

  it("refuses a work-item repository outside Orca's pattern, and passes a real one", () => {
    const preview = { repo: "id:r", host: "github.com", preview: true, type: "pr", number: 1 };

    expect(
      refusals("github.workItemByOwnerRepo", { ...preview, owner: "x", ownerRepo: "../../user?" }),
    ).toEqual([expect.stringMatching(/^`ownerRepo` is refused for this value: /)]);
    expect(
      refusals("github.workItemByOwnerRepo", { ...preview, owner: "stablyai", ownerRepo: "orca" }),
    ).toEqual([]);
  });
});

describe("the two methods whose parameter names the pinned catalog cannot list", () => {
  it.each(["plugins.panelAction", "ui.recordFeatureInteraction"])(
    "refuses %s whole, before any parameter is read",
    (method) => {
      const hostile = { callerSessionId: SENTINEL, executionHostId: SENTINEL };

      expect(
        declaredParameterNames(getRpcCatalog().findMethod(method)?.params ?? { kind: "none" }),
      ).toBe(undefined);
      expect(refusals(method, hostile)).toEqual([
        expect.stringMatching(/is refused through this server: its parameters cannot be listed/),
      ]);
    },
  );

  it("still applies the path, value, caller-key and host-key rules to such a method if one were not refused whole", () => {
    const entry = getRpcCatalog().findMethod("worktree.create");
    const unlisted = entry && {
      ...entry,
      params: { kind: "unconverted" as const, reason: "test" },
    };
    const params = {
      crossStoreParent: "p",
      parentWorktree: "current",
      callerSessionId: SENTINEL,
      layout: [{ hostId: SENTINEL }],
      notDeclared: 1,
    };

    const sentences = findRpcRefusals("worktree.create", unlisted, { kind: "rpc", params });

    expect(sentences).toEqual([
      expect.stringMatching(/^`crossStoreParent` is refused: /),
      expect.stringMatching(/^`callerSessionId` is refused: /),
      expect.stringMatching(/^`hostId` is refused: a `runtime:` host/),
      expect.stringMatching(/^`parentWorktree` is refused for this value: /),
    ]);
  });
});

describe("findUnclassifiedNames", () => {
  it("refuses, at any depth, a name for another machine or a caller, once each", () => {
    const params = {
      remoteBots: [{ environmentId: SENTINEL }, { environmentId: SENTINEL }],
      layout: { nested: { address: SENTINEL, terminalHandle: SENTINEL } },
      name: "kept",
    };

    const sentences = findUnclassifiedNames("bots.groups.create", { kind: "rpc", params });

    expect(sentences).toEqual([
      "`environmentId` is refused while bots.groups.create has no class: its name points at another machine or claims a caller.",
      "`address` is refused while bots.groups.create has no class: its name points at another machine or claims a caller.",
      "`terminalHandle` is refused while bots.groups.create has no class: its name points at another machine or claims a caller.",
    ]);
    expect(sentences.join(" ")).not.toContain(SENTINEL);
  });

  it("leaves to the other checks a key the identity backstop refuses, and bad shapes", () => {
    expect(findUnclassifiedNames("x.y", { kind: "rpc", params: { callerPaneKey: "p" } })).toEqual(
      [],
    );
    expect(findUnclassifiedNames("x.y", { kind: "rpc", params: notAnObject() })).toEqual([]);
    expect(findUnclassifiedNames("x.y", { kind: "rpc" })).toEqual([]);
    expect(findUnclassifiedNames("x.y", undefined)).toEqual([]);
    expect(
      findUnclassifiedNames("plugins.panelAction", { kind: "rpc", params: { host: "h" } }),
    ).toEqual([]);
    expect(findUnclassifiedNames("x.y", { kind: "rpc", params: deeperThanChecked() })).toEqual([]);
  });

  it("applies to a method without a class only, as the request or the checked-in table says", () => {
    const params = { selector: { targetId: "t" } };
    const request = {
      mode: "stdio" as const,
      target: createLocalTarget(),
      operation: parseOperationAddress("rpc:automation.list"),
      tool: "orca_run_write",
      args: { kind: "rpc" as const, params },
    };
    const accepted = { opensLocalPath: false };

    expect(
      checkRpcCall({ ...request, isClassified: false }, joinRefusalSentences).refusal?.reason,
    ).toBe("arguments_refused");
    expect(checkRpcCall({ ...request, isClassified: true }, joinRefusalSentences)).toEqual(
      accepted,
    );
    expect(check("no.such.method", { nested: { host: "h" } }).refusal?.detail).toContain(
      "has no class",
    );
    expect(
      check("git.diff", { worktree: "w", nested: { host: "h" } }).refusal?.detail,
    ).not.toContain("has no class");
  });
});

describe("every method's parameters, walked through its schema as if it had no class", () => {
  it("refuses each name the shared patterns flag, unless a reviewed exception keeps it", () => {
    const flagged = getRpcCatalog().methods.flatMap((method) =>
      schemaPathsOf(method.name)
        .filter((path) => isFlaggedLeaf(method.name, leafOf(path)))
        .map((path) => ({ method: method.name, path })),
    );

    const missed = flagged.filter(({ method, path }) => !isRefusedAt(method, path));

    expect(flagged.length).toBeGreaterThan(Object.keys(RPC_UNCLASSIFIED_REFUSED_NAMES).length);
    expect(missed.map(({ method, path }) => `${method} ${path}`)).toEqual([]);
  });

  it("lists explicit names and exceptions only for pending methods the catalog has", () => {
    const named = [
      ...Object.keys(RPC_UNCLASSIFIED_REFUSED_NAMES),
      ...Object.keys(RPC_UNCLASSIFIED_NAME_EXCEPTIONS).map((key) => key.split(" ")[0] ?? key),
    ];

    expect(named.filter((method) => !PENDING_RPC_METHODS.includes(method))).toEqual([]);
  });
});

/**
 * Whether a call with one value at a path, to a method treated as having no class, is refused for
 * it: the name is refused, or the whole method is (it streams, or it is refused outright).
 */
function isRefusedAt(method: string, path: string): boolean {
  const refusal = checkRpcCall(
    {
      mode: "stdio",
      target: createLocalTarget(),
      operation: parseOperationAddress(`rpc:${method}`),
      tool: "orca_run_write",
      args: { kind: "rpc", params: paramsAt(path) },
      isClassified: false,
    },
    joinRefusalSentences,
  ).refusal;
  if (refusal === undefined) {
    return false;
  }
  const isWholeMethod =
    refusal.reason !== "arguments_refused" || Object.hasOwn(RPC_REFUSED_METHODS, method);
  return isWholeMethod || (refusal.detail ?? "").includes(`\`${leafOf(path)}\` is refused`);
}

/** Whether a leaf name is refused on an unclassified method: by pattern or listed, not excepted. */
function isFlaggedLeaf(method: string, leaf: string): boolean {
  const listed = RPC_UNCLASSIFIED_REFUSED_NAMES[method]?.names.includes(leaf) === true;
  const matched = RPC_UNCLASSIFIED_NAME_PATTERNS.some((pattern) => pattern.test(leaf));
  return (
    listed || (matched && !Object.hasOwn(RPC_UNCLASSIFIED_NAME_EXCEPTIONS, `${method} ${leaf}`))
  );
}

/** Every property path a method's schema declares, with `[]` for list items and `{}` for maps. */
function schemaPathsOf(method: string): string[] {
  const params = getRpcCatalog().findMethod(method)?.params;
  return params?.kind === "schema" ? [...new Set(pathsUnder(params.jsonSchema, ""))] : [];
}

/** The property paths under one schema. */
function pathsUnder(schema: unknown, prefix: string): string[] {
  if (typeof schema !== "object" || schema === null) {
    return [];
  }
  const record = schema as Record<string, unknown>;
  const named = Object.entries((record.properties ?? {}) as Record<string, unknown>).flatMap(
    ([name, child]) => {
      const path = prefix === "" ? name : `${prefix}.${name}`;
      return [path, ...pathsUnder(child, path)];
    },
  );
  const branches = [record.anyOf, record.oneOf, record.allOf]
    .flatMap((list) => (Array.isArray(list) ? list : []))
    .flatMap((branch) => pathsUnder(branch, prefix));
  const items = record.items === undefined ? [] : pathsUnder(record.items, `${prefix}[]`);
  const map = record.additionalProperties;
  const values = typeof map === "object" && map !== null ? pathsUnder(map, `${prefix}{}`) : [];
  return [...named, ...branches, ...items, ...values];
}

/** A path's last name, without `[]` or `{}`. */
function leafOf(path: string): string {
  return (path.split(".").at(-1) ?? path).replaceAll("[]", "").replaceAll("{}", "");
}

/** Parameters with one string at a path: lists of one item, and maps of one key. */
function paramsAt(path: string): Record<string, unknown> {
  const [head = "", ...rest] = path.split(".");
  const name = head.replaceAll("[]", "").replaceAll("{}", "");
  const inner = rest.length === 0 ? "x" : paramsAt(rest.join("."));
  return { [name]: wrapIn(head.slice(name.length), inner) };
}

/** Wraps a value in the lists (`[]`) and maps (`{}`) a path segment's suffix names, innermost last. */
function wrapIn(suffix: string, value: unknown): unknown {
  if (suffix === "") {
    return value;
  }
  const outer = suffix.slice(0, 2);
  const wrapped = wrapIn(suffix.slice(2), value);
  return outer === "[]" ? [wrapped] : { key: wrapped };
}

/** A list where one object of parameters belongs, past the type that refuses it. */
function notAnObject(): Record<string, unknown> {
  return [] as unknown as Record<string, unknown>;
}

/** Parameters one level deeper than the gate checks. */
function deeperThanChecked(): Record<string, unknown> {
  let value: unknown = "x";
  for (let level = 0; level <= MAX_RPC_PARAMS_DEPTH; level += 1) {
    value = { a: value };
  }
  return value as Record<string, unknown>;
}

describe("maskCallSecrets", () => {
  it("replaces secret rows and credential-named keys where they sit, and keeps equal values elsewhere", () => {
    const params = { user: "same-text", pass: "same-text", extra: { apiToken: "same-text" } };

    const masked = maskCallSecrets("browser.setCredentials", params, "M");

    expect(masked).toEqual({ user: "same-text", pass: "M", extra: { apiToken: "M" } });
  });
});

describe("removeAnswerSecrets", () => {
  it("leaves an answer without the listed places as it is", () => {
    const refusal = { ok: false, refusal: "not_a_bot_session", message: "no" };

    expect(removeAnswerSecrets("connector.act", refusal)).toEqual(refusal);
    expect(removeAnswerSecrets("connector.act", "text")).toBe("text");
  });

  it("replaces a listed place in every item of a list it meets", () => {
    const answer = { result: { download: [{ ticket: "t1" }, { ticket: "t2", name: "n" }] } };

    const removed = removeAnswerSecrets("connector.act", answer);

    expect(removed).toEqual({
      result: { download: [{ ticket: "[redacted]" }, { ticket: "[redacted]", name: "n" }] },
    });
  });

  it.each(["terminal.create", "terminal.recoverPane"])(
    "replaces the launch token %s answers and keeps the terminal's handle",
    (method) => {
      const answer = { terminal: { handle: "term_example", launchToken: "fake-launch-token" } };

      const removed = removeAnswerSecrets(method, answer);

      expect(removed).toEqual({ terminal: { handle: "term_example", launchToken: "[redacted]" } });
    },
  );

  it("replaces a host sign-in's address and device code that its cancel answers", () => {
    const answer = {
      flowId: "flow-1",
      phase: "waiting",
      prompt: {
        url: "https://sign-in.example.com/device",
        userCode: "FAKE-CODE",
        needsCode: false,
      },
    };

    const removed = removeAnswerSecrets("accounts.hostSignInCancel", answer);

    expect(removed).toEqual({
      flowId: "flow-1",
      phase: "waiting",
      prompt: { url: "[redacted]", userCode: "[redacted]", needsCode: false },
    });
  });

  it("replaces an Orca account approval page and its code that its cancel answers", () => {
    const answer = {
      flowId: "flow-1",
      prompt: {
        kind: "approve-in-browser",
        verificationUrl: "https://orca.example.com/approve",
        userCode: "FAKE-CODE",
      },
    };

    const removed = removeAnswerSecrets("orcaAccount.signIn.cancel", answer);

    expect(removed).toEqual({
      flowId: "flow-1",
      prompt: { kind: "approve-in-browser", verificationUrl: "[redacted]", userCode: "[redacted]" },
    });
  });

  it("replaces the state and nonce of an Orca account authorize request that its cancel answers", () => {
    const prompt = {
      authorizeEndpoint: "https://orca.example.com/authorize",
      authorizeOrigin: "https://orca.example.com",
      clientId: "client",
      scope: "openid",
      codeChallenge: "challenge",
      codeChallengeMethod: "S256",
      state: "fake-state-value",
      nonce: "fake-nonce-value",
      localProfileId: "profile",
      machineLabel: "machine",
      machinePlatform: "linux",
      hostedCodePageUrl: "https://orca.example.com/code",
    };

    const removed = removeAnswerSecrets("orcaAccount.signIn.cancel", { flowId: "flow-1", prompt });

    expect(removed).toEqual({
      flowId: "flow-1",
      prompt: { ...prompt, state: "[redacted]", nonce: "[redacted]" },
    });
  });
});

describe("findCallSecrets", () => {
  const setCredentials = parseOperationAddress("rpc:browser.setCredentials");
  const cliSetCredentials = parseOperationAddress("cli:set credentials");

  it("collects secret rows and credential-named keys, longest first, skipping short values", () => {
    const short = "x".repeat(MIN_CALL_SECRET_LENGTH - 1);
    const params = {
      user: "u",
      pass: "secret-pass",
      extra: { apiToken: ["token-value-long"], authKey: short },
    };

    expect(findCallSecrets(setCredentials, { kind: "rpc", params })).toEqual([
      "token-value-long",
      "secret-pass",
    ]);
  });

  it("collects a CLI call's secret flag values, longest first, each once, skipping short values", () => {
    const short = "x".repeat(MIN_CALL_SECRET_LENGTH - 1);
    const flags = { user: "FAKE-user-value", pass: ["FAKE-pass", short, "FAKE-pass-longer"] };

    const secrets = findCallSecrets(cliSetCredentials, { kind: "cli", positionals: [], flags });

    expect(secrets).toEqual(["FAKE-pass-longer", "FAKE-pass"]);
  });

  it("takes only the answer of an account sign-in answer, not its key", () => {
    const operation = parseOperationAddress("cli:account add");
    const flags = { agent: "opencode", answer: ["api-key=FAKE-answer-value"] };

    const secrets = findCallSecrets(operation, { kind: "cli", positionals: [], flags });

    expect(secrets).toEqual(["FAKE-answer-value"]);
  });

  it("finds none for a CLI command without secret flags, or a call without parameters", () => {
    const gitDiff = parseOperationAddress("rpc:git.diff");
    const worktreeList = parseOperationAddress("cli:worktree list");
    const flags = { pass: "FAKE-pass-value" };

    expect(findCallSecrets(worktreeList, { kind: "cli", positionals: [], flags })).toEqual([]);
    expect(findCallSecrets(gitDiff, { kind: "rpc" })).toEqual([]);
    expect(findCallSecrets(gitDiff, undefined)).toEqual([]);
  });
});

describe("findToolOnlyRefusal", () => {
  const approval = parseOperationAddress("rpc:agentSession.respondToApproval");

  it.each(["orca_run_write", "orca_execute", "orca_run_read", "orca_agent_send"])(
    "refuses the approval method to %s, naming the tool to use",
    (tool) => {
      const refusal = findToolOnlyRefusal({ tool, operation: approval });

      expect(refusal).toEqual({
        reason: "tool_only_method",
        detail: expect.stringMatching(
          /^Only orca_agent_respond may call agentSession\.respondToApproval: .+\. Call orca_agent_respond instead\.$/,
        ),
      });
    },
  );

  it("lets the one tool call it, and leaves every other method alone", () => {
    const question = parseOperationAddress("rpc:agentSession.respondToQuestion");
    const inherited = { surface: "rpc", name: "constructor" } as const;

    expect(
      findToolOnlyRefusal({ tool: "orca_agent_respond", operation: approval }),
    ).toBeUndefined();
    expect(findToolOnlyRefusal({ tool: "orca_run_write", operation: question })).toBeUndefined();
    expect(findToolOnlyRefusal({ tool: "orca_run_write", operation: inherited })).toBeUndefined();
  });

  it("is applied by checkRpcCall, with or without parameters, before any parameter check", () => {
    const request = { mode: "http" as const, target: createLocalTarget(), operation: approval };

    const bare = checkRpcCall({ ...request, tool: "orca_execute" }, joinRefusalSentences);
    const odd = checkRpcCall(
      { ...request, tool: "orca_run_write", args: { kind: "rpc", params: { notAParameter: 1 } } },
      joinRefusalSentences,
    );
    const allowed = checkRpcCall({ ...request, tool: "orca_agent_respond" }, joinRefusalSentences);

    expect(bare.refusal?.reason).toBe("tool_only_method");
    expect(odd.refusal?.reason).toBe("tool_only_method");
    expect(allowed).toEqual({ opensLocalPath: false });
  });
});

describe("checkRpcStream", () => {
  /** Checks one stream as the server's own. */
  function checkStream(
    method: string,
    mode: TransportMode = "http",
    params?: Record<string, unknown>,
  ) {
    return checkRpcStream(
      {
        mode,
        target: createLocalTarget(),
        tool: "orca_events_since",
        operation: parseOperationAddress(`rpc:${method}`),
        args: { kind: "rpc", params },
      },
      joinRefusalSentences,
    );
  }

  it("accepts a catalogued streaming method that a call would refuse", () => {
    expect(checkStream("session.tabs.subscribeAll")).toEqual({ opensLocalPath: false });
    expect(check("session.tabs.subscribeAll").refusal?.reason).toBe("streaming_method");
  });

  it("still refuses a method that ends a subscription", () => {
    expect(checkStream("notifications.unsubscribe").refusal?.reason).toBe("subscription_method");
  });

  it("still refuses an uncatalogued method over HTTP", () => {
    expect(checkStream("no.such").refusal?.reason).toBe("uncatalogued_over_http");
  });

  it("applies the parameter rules to the stream's parameters", () => {
    const refusal = checkStream("session.tabs.subscribeAll", "stdio", { hostId: SENTINEL });

    expect(refusal.refusal?.reason).toBe("arguments_refused");
    expect(refusal.refusal?.detail).not.toContain(SENTINEL);
  });

  it("refuses a method one tool alone may call to any other tool, so a stream is no way round it", () => {
    const request = {
      mode: "http" as const,
      target: createLocalTarget(),
      operation: parseOperationAddress("rpc:agentSession.respondToApproval"),
    };

    const other = checkRpcStream({ ...request, tool: "orca_events_since" }, joinRefusalSentences);
    const own = checkRpcStream({ ...request, tool: "orca_agent_respond" }, joinRefusalSentences);

    expect(other.refusal?.reason).toBe("tool_only_method");
    expect(own).toEqual({ opensLocalPath: false });
  });
});
