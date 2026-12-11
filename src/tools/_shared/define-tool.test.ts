import { pino } from "pino";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { OrcaBackendError } from "../../backend/errors.js";
import { parseTargetName } from "../../fleet/target.js";
import type { GatedCaller } from "../../policy/access/gated-call.js";
import { CursorError } from "../../policy/access/item-pages.js";
import { TargetListingError, UnknownTargetError } from "../../policy/access/target-resolution.js";
import type { ProtocolEra } from "../../server.js";
import {
  FakePolicyGate,
  FakeTargetRegistry,
  succeeded,
} from "../../test-support/gate/gate-fakes.js";
import {
  connectToolClient,
  errorOf,
  type ToolClient,
} from "../../test-support/gate/tool-client.js";
import {
  defineTool,
  INTERNAL_ERROR_MESSAGE,
  TOOL_FAILURE_LOG_MESSAGE,
  type ToolCall,
} from "./define-tool.js";
import { ToolError } from "./tool-error.js";

const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const InputSchema = z.strictObject({ word: z.string().max(8).default("hi") });
const OutputSchema = z.object({ echo: z.string() });

/** A test tool that runs the handler given. */
function echoTool(handle: (call: ToolCall<{ word: string }>) => Promise<{ echo: string }>) {
  return defineTool({
    name: "test_echo",
    title: "Echo",
    description: "Echoes a word.",
    input: InputSchema,
    output: OutputSchema,
    annotations: ANNOTATIONS,
    handle,
  });
}

const echoWord = async (call: ToolCall<{ word: string }>) => ({ echo: call.input.word });
const opened: ToolClient[] = [];

afterEach(async () => {
  for (const connection of opened.splice(0)) {
    await connection.close();
  }
});

/** Connects a client to a server offering only the given tool. */
async function connect(
  tool: ReturnType<typeof echoTool>,
  extra: {
    era?: ProtocolEra;
    variables?: Record<string, string>;
    lines?: Record<string, unknown>[];
  } = {},
) {
  const lines = extra.lines;
  const logger =
    lines === undefined
      ? undefined
      : pino({ level: "info" }, { write: (line: string) => lines.push(JSON.parse(line)) });
  const connection = await connectToolClient({
    tools: [tool],
    gate: new FakePolicyGate((call) => succeeded(call, {})),
    targets: new FakeTargetRegistry([]),
    ...(extra.era === undefined ? {} : { era: extra.era }),
    ...(extra.variables === undefined ? {} : { variables: extra.variables }),
    ...(logger === undefined ? {} : { logger }),
  });
  opened.push(connection);
  return connection.client;
}

describe.each(["modern", "legacy"] as const)("defineTool, %s era", (era) => {
  it("lists the tool with its title, description, annotations and both schemas", async () => {
    const client = await connect(echoTool(echoWord), { era });

    const { tools } = await client.listTools();

    expect(tools).toEqual([
      expect.objectContaining({
        name: "test_echo",
        title: "Echo",
        description: "Echoes a word.",
        annotations: ANNOTATIONS,
        inputSchema: expect.objectContaining({
          type: "object",
          properties: { word: expect.objectContaining({ type: "string" }) },
        }),
        outputSchema: expect.objectContaining({ type: "object", required: ["echo"] }),
      }),
    ]);
  });

  it("answers with structured content and the same output as compact JSON text", async () => {
    const client = await connect(echoTool(echoWord), { era });

    const result = await client.callTool({ name: "test_echo", arguments: { word: "hello" } });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ echo: "hello" });
    expect(result.content).toEqual([{ type: "text", text: '{"echo":"hello"}' }]);
  });

  it("refuses bad arguments with its own invalid_arguments error, naming the argument", async () => {
    const client = await connect(echoTool(echoWord), { era });

    const result = await client.callTool({
      name: "test_echo",
      arguments: { word: "far-too-long" },
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(errorOf(result)).toEqual({
      code: "invalid_arguments",
      message: expect.stringMatching(/^Invalid arguments\. word: /),
      retryable: false,
    });
  });

  it("refuses an argument the tool does not take", async () => {
    const client = await connect(echoTool(echoWord), { era });

    const result = await client.callTool({
      name: "test_echo",
      arguments: { environment: "other" },
    });

    expect(errorOf(result)).toMatchObject({ code: "invalid_arguments" });
  });

  it("reports a ToolError in the one error shape", async () => {
    const tool = echoTool(async () => {
      throw new ToolError({
        code: "policy_denied",
        message: "Not at this tier.",
        target: "alpha",
        reason: "tier",
      });
    });
    const client = await connect(tool, { era });

    const result = await client.callTool({ name: "test_echo", arguments: {} });

    expect(result.isError).toBe(true);
    expect(errorOf(result)).toEqual({
      code: "policy_denied",
      message: "Not at this tier.",
      target: "alpha",
      reason: "tier",
    });
  });
});

describe("defineTool", () => {
  it("hands the handler a gated caller for this tool, with the request's abort signal", async () => {
    const seen: GatedCaller[] = [];
    const client = await connect(
      echoTool(async (call) => {
        seen.push(call.caller);
        return { echo: "ok" };
      }),
    );

    await client.callTool({ name: "test_echo", arguments: {} });

    expect(seen[0]).toMatchObject({
      tool: "test_echo",
      mode: "stdio",
      auth: { scheme: "stdio", tier: "full" },
    });
    expect(seen[0]?.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    [
      new UnknownTargetError([parseTargetName("alpha")]),
      {
        code: "unknown_target",
        message: "Unknown target. Targets available to this client: alpha.",
      },
    ],
    [
      new TargetListingError("backend_unavailable", "No CLI."),
      {
        code: "backend_unavailable",
        message: "The targets could not be listed. No CLI.",
        retryable: true,
      },
    ],
    [
      new TargetListingError("internal", "Failed."),
      { code: "internal", message: "The targets could not be listed. Failed.", retryable: false },
    ],
    [
      new CursorError("Bad cursor."),
      { code: "invalid_arguments", message: "Bad cursor.", retryable: false },
    ],
  ])("reports the plumbing's typed error %s", async (error, expected) => {
    const client = await connect(
      echoTool(async () => {
        throw error;
      }),
    );

    const result = await client.callTool({ name: "test_echo", arguments: {} });

    expect(errorOf(result)).toEqual(expected);
  });

  it("reports an unexpected error as internal, with a correlation id that the log line also carries", async () => {
    const lines: Record<string, unknown>[] = [];
    const client = await connect(
      echoTool(async () => {
        throw new OrcaBackendError({ code: "internal", message: "detail with /path/to/secret" });
      }),
      { lines },
    );

    const result = await client.callTool({ name: "test_echo", arguments: {} });

    const error = errorOf(result);
    expect(error).toEqual({
      code: "internal",
      message: INTERNAL_ERROR_MESSAGE,
      correlationId: expect.any(String),
    });
    expect(JSON.stringify(result)).not.toContain("/path/to/secret");
    const logged = lines.find((line) => line.msg === TOOL_FAILURE_LOG_MESSAGE);
    expect(logged).toMatchObject({ correlationId: error.correlationId, tool: "test_echo" });
  });

  it("reports an output that does not match the output schema as internal", async () => {
    const lines: Record<string, unknown>[] = [];
    const tool = echoTool(async () => ({ echo: 5 }) as unknown as { echo: string });
    const client = await connect(tool, { lines });

    const result = await client.callTool({ name: "test_echo", arguments: {} });

    expect(errorOf(result)).toMatchObject({ code: "internal" });
    expect(lines.find((line) => line.msg === TOOL_FAILURE_LOG_MESSAGE)).toMatchObject({
      err: expect.objectContaining({
        message: "The output of test_echo does not match its output schema.",
      }),
    });
  });

  it("never sends a result larger than the output limit", async () => {
    const lines: Record<string, unknown>[] = [];
    const limit = 1024;
    const client = await connect(
      echoTool(async () => ({ echo: "x".repeat(limit) })),
      {
        lines,
        variables: { ORCA_MCP_OUTPUT_LIMIT_BYTES: String(limit) },
      },
    );

    const result = await client.callTool({ name: "test_echo", arguments: {} });

    expect(errorOf(result)).toMatchObject({ code: "internal" });
    expect(lines.find((line) => line.msg === TOOL_FAILURE_LOG_MESSAGE)).toMatchObject({
      err: expect.objectContaining({
        message: "The result of test_echo is larger than the output limit.",
      }),
    });
  });

  it("registers without calling anything", () => {
    const gate = new FakePolicyGate(() => {
      throw new Error("must not be called");
    });
    const registered: string[] = [];
    const server = { registerTool: (name: string) => registered.push(name) };

    echoTool(echoWord)(server as never, { gate } as never);

    expect(registered).toEqual(["test_echo"]);
    expect(gate.calls).toEqual([]);
  });
});
