import { McpServer, type ToolAnnotations } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import * as z from "zod";
import { loadEnv } from "../config/env.js";
import type { TargetRegistry } from "../fleet/target-registry.js";
import type { PolicyGate } from "../policy/gate.js";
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

  it.each(["orca_run_write", "orca_execute"])(
    "declares %s at its worst case, open-world: it runs any command the tier allows",
    (name) => {
      const tool = recordToolConfigs(TOOL_REGISTRATIONS).find((each) => each.name === name);

      expect(tool?.config.annotations).toEqual({ ...ACTING_ANNOTATIONS, openWorldHint: true });
    },
  );
});
