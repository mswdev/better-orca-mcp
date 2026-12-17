import {
  McpServer,
  type StandardSchemaWithJSON,
  type ToolAnnotations,
} from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { AnswerTurns } from "../backend/_shared/answer-turns.js";
import { loadEnv } from "../config/env.js";
import type { TargetRegistry } from "../fleet/target-registry.js";
import { UNTRUSTED_CONTENT_NOTE } from "../policy/access/untrusted-text.js";
import type { PolicyGate } from "../policy/gate.js";
import { isCredentialKey } from "../redaction.js";
import {
  registerTools,
  TOOL_REGISTRATIONS,
  type ToolDependencies,
  type ToolRegistration,
} from "./registry.js";

/** The annotations every tool must state explicitly, so clients never fall back to defaults. */
const REQUIRED_ANNOTATIONS = [
  "readOnlyHint",
  "destructiveHint",
  "idempotentHint",
  "openWorldHint",
] as const satisfies readonly (keyof ToolAnnotations)[];

/** The parts of a tool's registration the audit reads. */
interface ToolConfig {
  readonly description?: string;
  readonly inputSchema?: unknown;
  readonly outputSchema?: unknown;
  readonly annotations?: ToolAnnotations;
}

/** One tool as a registration declared it. */
interface RecordedTool {
  readonly name: string;
  readonly config: ToolConfig;
}

/** A gate that fails if anything reaches it: registering a tool must not call Orca. */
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

/** A target registry with no targets. */
const EMPTY_TARGETS: TargetRegistry = { list: async () => [], get: async () => undefined };

/** Tool dependencies made of fakes. */
function createFakeToolDependencies(): ToolDependencies {
  return {
    gate: UNUSED_GATE,
    targets: EMPTY_TARGETS,
    auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
    mode: "stdio",
    era: "legacy",
    env: loadEnv({ variables: {} }),
    logger: pino({ level: "silent" }),
  };
}

/**
 * Registers tools on a real server while recording the config each one passes to
 * `registerTool`. The config is read at registration because `tools/list` fills in a default
 * input schema, which would hide a tool that declares none.
 */
function recordToolConfigs(registrations?: readonly ToolRegistration[]): RecordedTool[] {
  const server = new McpServer({ name: "registry-audit", version: "0.0.0" });
  const recorded: RecordedTool[] = [];
  const registerTool = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  const recordingRegisterTool = (name: string, config: ToolConfig, callback: unknown) => {
    recorded.push({ name, config });
    return registerTool(name, config, callback);
  };
  server.registerTool = recordingRegisterTool as McpServer["registerTool"];
  registerTools(server, createFakeToolDependencies(), registrations);
  return recorded;
}

/** Every way the recorded tools break the tool contract, one line per problem. */
function findToolContractProblems(tools: readonly RecordedTool[]): string[] {
  return tools.flatMap(({ name, config }) => [
    ...REQUIRED_ANNOTATIONS.filter((hint) => typeof config.annotations?.[hint] !== "boolean").map(
      (hint) => `${name}: annotation ${hint} is not set`,
    ),
    ...(config.inputSchema === undefined ? [`${name}: no inputSchema`] : []),
    ...(config.outputSchema === undefined ? [`${name}: no outputSchema`] : []),
  ]);
}

/** The JSON Schema draft the MCP SDK converts an input schema to for `tools/list`. */
const JSON_SCHEMA_TARGET = "draft-2020-12";

/** One property of a tool's input, as the names of the properties that lead to it. */
type PropertyPath = readonly string[];

/** A recorded input schema as `tools/list` sends it. */
function inputJsonSchema(config: ToolConfig): unknown {
  const schema = config.inputSchema as StandardSchemaWithJSON;
  return schema["~standard"].jsonSchema.input({ target: JSON_SCHEMA_TARGET });
}

/** Whether a JSON value is an object that is not an array. */
function isJsonObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Every property a JSON Schema declares, at any depth: inside nested objects, array items,
 * unions and definitions alike, since every other keyword is walked as well.
 */
function propertyPaths(node: unknown, path: PropertyPath = []): PropertyPath[] {
  if (Array.isArray(node)) {
    return node.flatMap((child) => propertyPaths(child, path));
  }
  if (!isJsonObject(node)) {
    return [];
  }
  return Object.entries(node).flatMap(([keyword, child]) =>
    keyword === "properties" && isJsonObject(child)
      ? namedProperties(child, path)
      : propertyPaths(child, path),
  );
}

/** The properties of one `properties` keyword, and those below each. */
function namedProperties(
  properties: Readonly<Record<string, unknown>>,
  path: PropertyPath,
): PropertyPath[] {
  return Object.entries(properties).flatMap(([name, child]) => [
    [...path, name],
    ...propertyPaths(child, [...path, name]),
  ]);
}

/**
 * Every input key of the recorded tools that the strict redactor reads as a credential, one line
 * each. An argument error names the argument's path before its reason (`describeIssues` in
 * `src/tools/_shared/define-tool.ts`) and is redacted at the strict level, which removes what
 * follows a credential key, so the client would lose the reason.
 */
function findCredentialKeyProblems(tools: readonly RecordedTool[]): string[] {
  return tools.flatMap(({ name, config }) =>
    propertyPaths(inputJsonSchema(config))
      .filter((path) => isCredentialKey(path[path.length - 1] ?? "", "strict"))
      .map(
        (path) =>
          `${name}: input key ${path.join(".")} is a credential key, so the strict redactor ` +
          "would remove the reason from every argument error that names it",
      ),
  );
}

/** A recorded output schema as `tools/list` sends it. */
function outputJsonSchema(config: ToolConfig): unknown {
  const schema = config.outputSchema as StandardSchemaWithJSON;
  return schema["~standard"].jsonSchema.output({ target: JSON_SCHEMA_TARGET });
}

/** The key every piece of text from a target sits under in a tool's output. */
const UNTRUSTED_KEY = "untrusted";

/**
 * Every recorded tool that declares a key named `untrusted` in its output, at any depth, but
 * whose description does not end with {@link UNTRUSTED_CONTENT_NOTE}, one line each. Step 1 of
 * `defineTool`'s note requires that sentence of a tool that returns a target's text. An output
 * declared as an open object (`orca_events_since`'s events) shows only the keys it names.
 */
function findUntrustedNoteProblems(tools: readonly RecordedTool[]): string[] {
  return tools
    .filter(({ config }) =>
      propertyPaths(outputJsonSchema(config)).some((path) => path.at(-1) === UNTRUSTED_KEY),
    )
    .filter(({ config }) => !(config.description ?? "").endsWith(UNTRUSTED_CONTENT_NOTE))
    .map(({ name }) => `${name}: returns \`untrusted\` text but its description lacks the note`);
}

const COMPLETE_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** The annotations of a tool that sends, types or starts something: its worst case. */
const ACTING_ANNOTATIONS: ToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

/** The tools that only read. */
const READ_ONLY_TOOL_NAMES = [
  "orca_targets",
  "orca_worktree_list",
  "orca_fleet_status",
  "orca_agent_list",
  "orca_agent_read",
  "orca_events_since",
  "orca_session_search",
  "orca_agent_wait",
  "orca_search",
  "orca_describe",
];

/** The tools that act. */
const ACTING_TOOL_NAMES = ["orca_agent_send", "orca_agent_respond", "orca_work_start"];

/** Every product tool, in registration order. */
const PRODUCT_TOOL_NAMES = [
  "orca_targets",
  "orca_worktree_list",
  "orca_fleet_status",
  "orca_agent_list",
  "orca_agent_read",
  "orca_events_since",
  "orca_session_search",
  "orca_agent_send",
  "orca_agent_wait",
  "orca_agent_respond",
  "orca_work_start",
  "orca_search",
  "orca_describe",
  "orca_run_read",
  "orca_run_write",
  "orca_run_page",
  "orca_execute",
];

/** A test-only tool that registers with the config given. */
function testTool(config: ToolConfig): ToolRegistration {
  return (server) => {
    const register = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
    register("test_tool", config, async () => ({ content: [], structuredContent: {} }));
  };
}

const COMPLETE_CONFIG: ToolConfig = {
  inputSchema: z.object({}),
  outputSchema: z.object({ ok: z.boolean() }),
  annotations: COMPLETE_ANNOTATIONS,
};

describe("the tool contract audit", () => {
  it("passes every product tool", () => {
    const tools = recordToolConfigs(TOOL_REGISTRATIONS);

    expect(findToolContractProblems(tools)).toEqual([]);
  });

  it("passes a tool that declares all four annotations and both schemas", () => {
    const tools = recordToolConfigs([testTool(COMPLETE_CONFIG)]);

    expect(tools.map((tool) => tool.name)).toEqual(["test_tool"]);
    expect(findToolContractProblems(tools)).toEqual([]);
  });

  it.each(REQUIRED_ANNOTATIONS)("fails a tool that leaves %s unset", (hint) => {
    const annotations = { ...COMPLETE_ANNOTATIONS, [hint]: undefined };

    const tools = recordToolConfigs([testTool({ ...COMPLETE_CONFIG, annotations })]);

    expect(findToolContractProblems(tools)).toEqual([`test_tool: annotation ${hint} is not set`]);
  });

  it("fails a tool with no annotations at all", () => {
    const tools = recordToolConfigs([testTool({ ...COMPLETE_CONFIG, annotations: undefined })]);

    expect(findToolContractProblems(tools)).toHaveLength(REQUIRED_ANNOTATIONS.length);
  });

  it("fails a tool with no input schema", () => {
    const tools = recordToolConfigs([testTool({ ...COMPLETE_CONFIG, inputSchema: undefined })]);

    expect(findToolContractProblems(tools)).toEqual(["test_tool: no inputSchema"]);
  });

  it("fails a tool with no output schema", () => {
    const tools = recordToolConfigs([testTool({ ...COMPLETE_CONFIG, outputSchema: undefined })]);

    expect(findToolContractProblems(tools)).toEqual(["test_tool: no outputSchema"]);
  });
});

describe("registerTools", () => {
  it("calls every registration in order with the server and the dependencies", () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });
    const dependencies = createFakeToolDependencies();
    const calls: string[] = [];
    const first: ToolRegistration = (target, received) => {
      expect([target, received]).toEqual([server, dependencies]);
      calls.push("first");
    };

    registerTools(server, dependencies, [first, () => calls.push("second")]);

    expect(calls).toEqual(["first", "second"]);
  });

  it("registers the product tools by default", () => {
    const tools = recordToolConfigs();

    expect(tools.map((tool) => tool.name)).toEqual(PRODUCT_TOOL_NAMES);
  });

  it.each(READ_ONLY_TOOL_NAMES)(
    "declares %s read-only, non-destructive, idempotent and closed-world",
    (name) => {
      const tool = recordToolConfigs(TOOL_REGISTRATIONS).find((each) => each.name === name);

      expect(tool?.config.annotations).toEqual(COMPLETE_ANNOTATIONS);
    },
  );

  it.each(ACTING_TOOL_NAMES)(
    "declares %s at its worst case: not read-only, destructive, not idempotent, closed-world",
    (name) => {
      const tool = recordToolConfigs(TOOL_REGISTRATIONS).find((each) => each.name === name);

      expect(tool?.config.annotations).toEqual(ACTING_ANNOTATIONS);
    },
  );

  it("declares orca_run_read read-only, non-destructive, idempotent and open-world", () => {
    const tool = recordToolConfigs(TOOL_REGISTRATIONS).find(
      (each) => each.name === "orca_run_read",
    );

    expect(tool?.config.annotations).toEqual({ ...COMPLETE_ANNOTATIONS, openWorldHint: true });
  });

  it("declares orca_run_page read-only, non-destructive, not idempotent and closed-world", () => {
    const tool = recordToolConfigs(TOOL_REGISTRATIONS).find(
      (each) => each.name === "orca_run_page",
    );

    expect(tool?.config.annotations).toEqual({ ...COMPLETE_ANNOTATIONS, idempotentHint: false });
  });

  it.each(["orca_run_write", "orca_execute"])(
    "declares %s at its worst case, open-world: it runs any command the tier allows",
    (name) => {
      const tool = recordToolConfigs(TOOL_REGISTRATIONS).find((each) => each.name === name);

      expect(tool?.config.annotations).toEqual({ ...ACTING_ANNOTATIONS, openWorldHint: true });
    },
  );
});

describe("the input keys of every tool", () => {
  it("hold no credential key, which would hide an argument error's reason", () => {
    const tools = recordToolConfigs(TOOL_REGISTRATIONS);

    expect(findCredentialKeyProblems(tools)).toEqual([]);
  });

  it("fail a tool with a credential key in a nested object, in an array's items or in a union", () => {
    const inputSchema = z.object({
      outer: z.object({ apiToken: z.string() }),
      list: z.array(z.object({ password: z.string() })),
      choice: z.union([z.object({ clientSecret: z.string() }), z.string()]),
      pageToken: z.string().optional(),
    });

    const tools = recordToolConfigs([testTool({ ...COMPLETE_CONFIG, inputSchema })]);

    expect(findCredentialKeyProblems(tools)).toEqual([
      expect.stringMatching(/^test_tool: input key outer\.apiToken is a credential key, so /),
      expect.stringMatching(/^test_tool: input key list\.password is a credential key, so /),
      expect.stringMatching(/^test_tool: input key choice\.clientSecret is a credential key, so /),
    ]);
  });
});

describe("the description of every tool that returns a target's text", () => {
  it("ends with the untrusted-content note", () => {
    const tools = recordToolConfigs(TOOL_REGISTRATIONS);

    expect(findUntrustedNoteProblems(tools)).toEqual([]);
  });

  it("fails a tool with an `untrusted` key in an array's items and no note", () => {
    const outputSchema = z.object({
      items: z.array(z.object({ untrusted: z.object({ title: z.string() }) })),
    });

    const tools = recordToolConfigs([
      testTool({ ...COMPLETE_CONFIG, outputSchema, description: "Lists items." }),
    ]);

    expect(findUntrustedNoteProblems(tools)).toEqual([
      "test_tool: returns `untrusted` text but its description lacks the note",
    ]);
  });

  it("passes a tool with an `untrusted` key whose description ends with the note", () => {
    const outputSchema = z.object({ error: z.object({ untrusted: z.object({}) }).optional() });
    const description = `Lists items. ${UNTRUSTED_CONTENT_NOTE}`;

    const tools = recordToolConfigs([testTool({ ...COMPLETE_CONFIG, outputSchema, description })]);

    expect(findUntrustedNoteProblems(tools)).toEqual([]);
  });

  it("passes a tool with no `untrusted` key and no note", () => {
    const tools = recordToolConfigs([testTool({ ...COMPLETE_CONFIG, description: "Counts." })]);

    expect(findUntrustedNoteProblems(tools)).toEqual([]);
  });
});
