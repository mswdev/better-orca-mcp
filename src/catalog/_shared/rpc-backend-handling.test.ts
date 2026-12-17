import type { McpServer } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../../backend/_shared/answer-turns.js";
import { ORCHESTRATION_SENDER_LABEL } from "../../backend/cli/routed/command-pinning.js";
import { loadEnv } from "../../config/env.js";
import { declaredParameterNames } from "../../policy/engine/rpc-check.js";
import type { PolicyGate } from "../../policy/gate.js";
import { registerTools, type ToolDependencies } from "../../tools/registry.js";
import {
  BACKEND_OWNED_FLAG_NAMES,
  BACKEND_REFUSED_COMMANDS,
  COMMAND_OWNED_FLAG_NAMES,
  describeBackendHandling,
  TARGET_SELECTION_FLAG_NAMES,
} from "../backend-handling.js";
import { getClassificationLookup } from "../classification-lookup.js";
import { getCliCatalog } from "../cli-catalog.js";
import { isBackendPinnedFileFlag } from "../local-path-flags.js";
import {
  RPC_ANSWER_SECRET_PATHS,
  RPC_BACKEND_SET_PARAMETERS,
  RPC_CLI_RULE_TWINS,
  RPC_IDENTITY_NAME_EXCEPTIONS,
  RPC_IDENTITY_NAME_PATTERN,
  RPC_PAIRING_MATERIAL_METHODS,
  RPC_PAIRING_NAME_EXCEPTIONS,
  RPC_PAIRING_NAME_PATTERN,
  RPC_PAIRING_PERMISSIONS,
  RPC_REFUSED_METHODS,
  RPC_REFUSED_PARAMETERS,
  RPC_REFUSED_VALUES,
  RPC_SELECTOR_VALUE_RULES,
  RPC_SENDER_LABEL,
  RPC_SUBSCRIPTION_ENDING_METHODS,
  RPC_SUBSCRIPTION_NAME_EXCEPTIONS,
  RPC_SUBSCRIPTION_NAME_PATTERN,
  RPC_TOOL_ONLY_METHODS,
} from "./rpc-backend-handling.js";
import { getRpcCatalog } from "./rpc-catalog.js";
import { valuesAtPath } from "./rpc-parameter-walk.js";
import { RPC_PARAMETER_REACH } from "./rpc-parameters/parameter-reach.js";
import type { RpcParameterReach } from "./rpc-parameters/reach-row.js";
import { RPC_VALUE_SHAPE_RULES } from "./rpc-value-shapes.js";

const rpc = getRpcCatalog();
const cli = getCliCatalog();
const lookup = getClassificationLookup();

/** A method and parameter as one key. */
function keyOf(row: { readonly method: string; readonly parameter: string }): string {
  return `${row.method} ${row.parameter}`;
}

/** A sample object holding a value at a reach-table path, for checking that the path exists. */
function sampleAt(path: string): unknown {
  return path
    .split(".")
    .reverse()
    .reduce<unknown>((inner, key) => {
      const name = key.replace("[]", "");
      return { [name]: key.endsWith("[]") ? [inner] : inner };
    }, "value");
}

/** Every key a method's schema declares at a path, by walking its JSON Schema properties. */
function schemaDeclares(method: string, path: string): boolean {
  let schemas: unknown[] = [rpc.findMethod(method)?.params];
  schemas = schemas.flatMap((params) =>
    typeof params === "object" && params !== null && "jsonSchema" in params
      ? [params.jsonSchema]
      : [],
  );
  for (const segment of path.split(".")) {
    schemas = schemas.flatMap((schema) => propertyOf(schema, segment));
  }
  return schemas.length > 0;
}

/** The schemas of one property, looking through unions. */
function propertyOf(schema: unknown, name: string): unknown[] {
  if (typeof schema !== "object" || schema === null) {
    return [];
  }
  const record = schema as Record<string, unknown>;
  const alternatives = [record.anyOf, record.oneOf].flatMap((list) =>
    Array.isArray(list) ? list : [],
  );
  const properties = record.properties as Record<string, unknown> | undefined;
  const own = properties !== undefined && Object.hasOwn(properties, name) ? [properties[name]] : [];
  return [...own, ...alternatives.flatMap((alternative) => propertyOf(alternative, name))];
}

describe("RPC_SENDER_LABEL", () => {
  it("equals the CLI backend's sender label", () => {
    expect(RPC_SENDER_LABEL).toBe(ORCHESTRATION_SENDER_LABEL);
  });
});

describe("RPC_SELECTOR_VALUE_RULES", () => {
  it("has a rule for every selector the reach table marks as reaching another machine (tripwire)", () => {
    const rowKeys = RPC_PARAMETER_REACH.filter((row) => row.selector === "other-machine").map(
      keyOf,
    );

    expect(RPC_SELECTOR_VALUE_RULES.map(keyOf).sort()).toEqual([...rowKeys].sort());
  });

  it("names each selector at a path the walker reaches", () => {
    for (const rule of RPC_SELECTOR_VALUE_RULES) {
      expect(valuesAtPath(sampleAt(rule.parameter), rule.parameter), keyOf(rule)).toEqual([
        "value",
      ]);
    }
  });
});

describe("the rules' methods and parameters", () => {
  it("name methods the pinned catalog has", () => {
    const methods = [
      ...RPC_BACKEND_SET_PARAMETERS,
      ...RPC_REFUSED_VALUES,
      ...RPC_REFUSED_PARAMETERS,
      ...RPC_ANSWER_SECRET_PATHS,
      ...RPC_VALUE_SHAPE_RULES,
      ...Object.keys(RPC_REFUSED_METHODS).map((method) => ({ method })),
    ].map((row) => row.method);

    expect(methods.filter((method) => rpc.findMethod(method) === undefined)).toEqual([]);
  });

  it("name parameters the method declares", () => {
    const rows = [
      ...RPC_BACKEND_SET_PARAMETERS,
      ...RPC_REFUSED_VALUES,
      ...RPC_REFUSED_PARAMETERS,
      ...RPC_VALUE_SHAPE_RULES,
    ];

    expect(rows.filter((row) => !schemaDeclares(row.method, row.parameter)).map(keyOf)).toEqual([]);
  });

  it("leave nothing the backend sets unless the caller gave it, other than the parameter itself", () => {
    for (const row of RPC_BACKEND_SET_PARAMETERS) {
      expect(
        row.unlessGiven.every((name) => schemaDeclares(row.method, name)),
        keyOf(row),
      ).toBe(true);
    }
  });
});

/** True when a caller row's parameter is required along its whole path in every alternative. */
function isRequiredCaller(row: RpcParameterReach): boolean {
  const params = rpc.findMethod(row.method)?.params;
  if (params?.kind !== "schema") {
    return false;
  }
  return isRequiredAt(params.jsonSchema, row.parameter.split("."));
}

/** Whether a path is required in a schema, in every alternative of a union. */
function isRequiredAt(schema: Record<string, unknown>, path: readonly string[]): boolean {
  const alternatives = (schema.anyOf ?? schema.oneOf) as Record<string, unknown>[] | undefined;
  if (alternatives !== undefined) {
    return alternatives.every((alternative) => isRequiredAt(alternative, path));
  }
  const [head, ...rest] = path;
  const required = (schema.required as string[] | undefined) ?? [];
  const properties = schema.properties as Record<string, Record<string, unknown>> | undefined;
  if (head === undefined || properties?.[head] === undefined || !required.includes(head)) {
    return head === undefined;
  }
  return isRequiredAt(properties[head], rest);
}

describe("RPC_REFUSED_METHODS", () => {
  it("refuses a worker's approval answer whole, pointing at orca_agent_respond", () => {
    const reason = RPC_REFUSED_METHODS["orchestration.approvalAnswer"];

    expect(reason).toContain("only through orca_agent_respond");
    expect(reason).toContain("`cli:orchestration deny`");
  });

  it("refuses exactly the methods that cannot work without a caller identity the server does not set", () => {
    const setByServer = new Set(RPC_BACKEND_SET_PARAMETERS.map(keyOf));
    const refusedByName = new Set(RPC_REFUSED_PARAMETERS.map(keyOf));
    const needsCaller = RPC_PARAMETER_REACH.filter(
      (row) => (row.kind === "caller" || row.callerOnly === true) && isRequiredCaller(row),
    )
      .filter((row) => !setByServer.has(keyOf(row)) && !refusedByName.has(keyOf(row)))
      .map((row) => row.method);
    const refusedForIt = Object.entries(RPC_REFUSED_METHODS)
      .filter(([, reason]) => /terminal handle|caller identity/.test(reason))
      .map(([method]) => method);

    expect([...new Set(needsCaller)].sort()).toEqual(refusedForIt.sort());
  });

  it("refuses exactly the methods whose top-level parameters cannot be listed", () => {
    const unlisted = rpc.methods.filter(
      (method) => declaredParameterNames(method.params) === undefined,
    );
    const refusedForIt = Object.entries(RPC_REFUSED_METHODS).filter(([, reason]) =>
      reason.includes("cannot be listed"),
    );

    expect(unlisted.map((method) => method.name)).toEqual(refusedForIt.map(([method]) => method));
  });
});

describe("RPC_PAIRING_MATERIAL_METHODS", () => {
  it("refuses each in every call, saying it returns pairing material", () => {
    for (const method of Object.keys(RPC_PAIRING_MATERIAL_METHODS)) {
      expect(RPC_REFUSED_METHODS[method]).toBe(
        "returns pairing material; pair with the operator command",
      );
    }
  });

  it("lists, or excepts with a reason, every method named or permitted like pairing (tripwire)", () => {
    const matched = rpc.methods
      .filter(
        (method) =>
          RPC_PAIRING_NAME_PATTERN.test(method.name) ||
          RPC_PAIRING_PERMISSIONS.includes(method.permission),
      )
      .map((method) => method.name);

    const unreviewed = matched.filter(
      (name) =>
        !Object.hasOwn(RPC_PAIRING_MATERIAL_METHODS, name) &&
        !Object.hasOwn(RPC_PAIRING_NAME_EXCEPTIONS, name),
    );

    expect(unreviewed).toEqual([]);
  });

  it("names only methods the catalog has, and never one both ways", () => {
    const listed = [
      ...Object.keys(RPC_PAIRING_MATERIAL_METHODS),
      ...Object.keys(RPC_PAIRING_NAME_EXCEPTIONS),
    ];

    expect(listed.filter((name) => rpc.findMethod(name) === undefined)).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
    expect(Object.values(RPC_PAIRING_NAME_EXCEPTIONS).every((why) => why.includes("src/"))).toBe(
      true,
    );
  });
});

describe("RPC_SUBSCRIPTION_ENDING_METHODS", () => {
  const catalog = getRpcCatalog();

  it("lists, or excepts with a reason, every method whose name ends a subscription (tripwire)", () => {
    const named = catalog.methods
      .map((method) => method.name)
      .filter((name) => RPC_SUBSCRIPTION_NAME_PATTERN.test(name));

    const unlisted = named.filter(
      (name) =>
        !Object.hasOwn(RPC_SUBSCRIPTION_ENDING_METHODS, name) &&
        !Object.hasOwn(RPC_SUBSCRIPTION_NAME_EXCEPTIONS, name),
    );

    expect(unlisted).toEqual([]);
    expect(Object.values(RPC_SUBSCRIPTION_NAME_EXCEPTIONS).every((why) => why.length > 0)).toBe(
      true,
    );
  });

  it("lists catalogued methods that answer once, each with its handler's source", () => {
    const entries = Object.entries(RPC_SUBSCRIPTION_ENDING_METHODS);

    const wrong = entries.filter(
      ([name, source]) =>
        catalog.findMethod(name)?.streaming !== false || !/^src\/main\/.+\.ts:\d+$/.test(source),
    );

    expect(wrong).toEqual([]);
    expect(
      entries.filter(([name]) => Object.hasOwn(RPC_SUBSCRIPTION_NAME_EXCEPTIONS, name)),
    ).toEqual([]);
  });
});

describe("RPC_IDENTITY_NAME_PATTERN", () => {
  it("matches, in classified methods, only parameters naming the caller, and the launch token", () => {
    const callerLeaves = new Set(
      RPC_PARAMETER_REACH.filter((row) => row.kind === "caller" || row.callerOnly === true).map(
        (row) => row.parameter.split(".").at(-1),
      ),
    );
    const classifiedLeaves = RPC_PARAMETER_REACH.map(
      (row) => row.parameter.split(".").at(-1) ?? "",
    );
    const matched = classifiedLeaves.filter((leaf) => RPC_IDENTITY_NAME_PATTERN.test(leaf));

    // launchToken is a secret row refused on purpose: the twin of ORCA_AGENT_LAUNCH_TOKEN.
    expect([...new Set(matched.filter((leaf) => !callerLeaves.has(leaf)))]).toEqual([
      "launchToken",
    ]);
  });

  it("has exceptions the pattern would otherwise match", () => {
    for (const name of Object.keys(RPC_IDENTITY_NAME_EXCEPTIONS)) {
      expect(RPC_IDENTITY_NAME_PATTERN.test(name), name).toBe(true);
    }
  });
});

/** The CLI rule each piece of the backend's handling of one command is, as the twins name them. */
function cliRulesOf(command: string): string[] {
  const flags = cli.findCommand(command)?.flags ?? [];
  const handling = describeBackendHandling(
    command,
    lookup.lookup({ surface: "cli", name: command }),
    flags.some((flag) => isBackendPinnedFileFlag(flag.name)),
  );
  return [
    ...(handling.alwaysRefused ? [`command ${command}`] : []),
    ...(handling.refusedOnPairedTargets ? ["class self refused on a paired target"] : []),
    ...handling.refusedArguments.map((sentence) => ruleOfRefusal(command, sentence)),
    ...handling.addedFlags.map((flag) => ruleOfAddedFlag(command, flag)),
  ];
}

/** The rule one refusal sentence states. */
function ruleOfRefusal(command: string, sentence: string): string {
  if (sentence.startsWith("--file")) {
    return "file flags on a paired target";
  }
  if (sentence.startsWith("on a paired target, the flags that open a path")) {
    return "local path flags on a paired target";
  }
  const flag = sentence.split(/[ ,]/)[0];
  return sentence.includes("cdp-url") ? `${command} ${flag} cdp-url` : `${command} ${flag}`;
}

/** The rule one added flag states. */
function ruleOfAddedFlag(command: string, added: string): string {
  const flag = added.split(/[ ,]/)[0] ?? added;
  return flag === "--full" ? "flag --full" : `${command} ${flag}`;
}

describe("RPC_CLI_RULE_TWINS", () => {
  it("has a twin or a reviewed reason for every CLI backend rule (parity)", () => {
    const commands = [...cli.commands.map((command) => command.name), ...BACKEND_REFUSED_COMMANDS];
    const rules = new Set([
      ...commands.flatMap(cliRulesOf),
      ...TARGET_SELECTION_FLAG_NAMES.map((flag) => `flag --${flag}`),
      ...BACKEND_OWNED_FLAG_NAMES.map((flag) => `flag --${flag}`),
      ...Object.entries(COMMAND_OWNED_FLAG_NAMES).flatMap(([command, owned]) =>
        owned.map((flag) => `${command} --${flag}`),
      ),
    ]);
    const twins = new Set(RPC_CLI_RULE_TWINS.map((twin) => twin.cliRule));

    expect([...rules].filter((rule) => !twins.has(rule))).toEqual([]);
    expect([...twins].filter((twin) => !rules.has(twin))).toEqual([]);
  });

  it("names each rule once, with a reason", () => {
    const names = RPC_CLI_RULE_TWINS.map((twin) => twin.cliRule);

    expect(new Set(names).size).toBe(names.length);
    expect(RPC_CLI_RULE_TWINS.every((twin) => twin.reason.length > 0)).toBe(true);
  });
});

/** A gate that fails if anything reaches it: registering a tool calls no Orca. */
const UNUSED_GATE: PolicyGate = {
  turns: new AnswerTurns(),
  authorize: async () => {
    throw new Error("registration must not authorize");
  },
  execute: async () => {
    throw new Error("registration must not execute");
  },
  openServerSubscription: async () => {
    throw new Error("registration must not subscribe");
  },
  authorizeStreamRead: async () => {
    throw new Error("registration must not authorize a read");
  },
  recordStreamRead: async () => {
    throw new Error("registration must not record a read");
  },
  readPage: async () => {
    throw new Error("registration must not read a page");
  },
};

/** The name of every tool the server registers, with every optional tool turned on. */
function registeredToolNames(): string[] {
  const names: string[] = [];
  const recorder = { registerTool: (name: string) => void names.push(name) };
  const dependencies: ToolDependencies = {
    gate: UNUSED_GATE,
    targets: { list: async () => [], get: async () => undefined },
    auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
    mode: "stdio",
    era: "legacy",
    env: loadEnv({ variables: { ORCA_MCP_EXECUTE: "true" } }),
    logger: pino({ level: "silent" }),
  };
  registerTools(recorder as unknown as McpServer, dependencies);
  return names;
}

describe("RPC_TOOL_ONLY_METHODS", () => {
  it("names, for each catalogued method, a tool the server registers, with a reason", () => {
    const tools = new Set(registeredToolNames());

    const rows = Object.entries(RPC_TOOL_ONLY_METHODS);

    expect(rows.length).toBeGreaterThan(0);
    for (const [method, only] of rows) {
      expect(rpc.findMethod(method), method).toBeDefined();
      expect(tools.has(only.tool), `${method} names ${only.tool}`).toBe(true);
      expect(only.reason.length, method).toBeGreaterThan(0);
    }
  });

  it("keeps a chat's approval to orca_agent_respond, and leaves its question to every tool", () => {
    expect(RPC_TOOL_ONLY_METHODS["agentSession.respondToApproval"]?.tool).toBe(
      "orca_agent_respond",
    );
    expect(Object.hasOwn(RPC_TOOL_ONLY_METHODS, "agentSession.respondToQuestion")).toBe(false);
  });
});
