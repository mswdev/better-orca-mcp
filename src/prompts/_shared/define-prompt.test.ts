import { INVALID_PARAMS, ProtocolError } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  type ResourceClient,
} from "../../test-support/gate/resource-client.js";
import { definePrompt, type PromptDefinition, renderPrompt } from "./define-prompt.js";
import { optionalTargetArgument, requiredWordsArgument } from "./prompt-arguments.js";
import { USER_WORDS_HEADING } from "./user-words.js";

const DEFINITION: PromptDefinition = {
  name: "sample",
  title: "Sample",
  description: "A sample prompt.",
  arguments: z.object({
    topic: requiredWordsArgument({ maxBytes: 64, allowLineBreaks: false }, "The topic."),
    target: optionalTargetArgument("The target."),
  }),
  instructions: "Call orca_targets.",
};

/**
 * The protocol error a request ended with.
 *
 * @throws Error when it did not end with one.
 */
async function protocolErrorOf(request: Promise<unknown>): Promise<ProtocolError> {
  const outcome = await request.catch((error: unknown) => error);
  if (!(outcome instanceof ProtocolError)) throw new Error("expected a protocol error");
  return outcome;
}

describe("renderPrompt", () => {
  it("gives the instructions, then every argument in schema order as the user's own words", () => {
    const text = renderPrompt(DEFINITION, { topic: "cache size" });

    expect(text).toBe(
      [
        "Call orca_targets.",
        "",
        USER_WORDS_HEADING,
        '- topic: "cache size"',
        "- target: not given",
      ].join("\n"),
    );
  });
});

describe("definePrompt, through a real client", () => {
  let connection: ResourceClient;

  beforeEach(async () => {
    connection = await connectResourceClient({
      resources: [],
      prompts: [definePrompt(DEFINITION)],
      gate: new FakePolicyGate(() => {
        throw new Error("a prompt must not reach the gate");
      }),
      targets: new FakeTargetRegistry([], new Error("a prompt must not list targets")),
    });
  });

  afterEach(async () => {
    await connection.close();
  });

  it("lists the prompt with its title, description and arguments", async () => {
    const { prompts } = await connection.client.listPrompts();

    expect(prompts).toEqual([
      {
        name: "sample",
        title: "Sample",
        description: "A sample prompt.",
        arguments: [
          { name: "topic", description: "The topic.", required: true },
          { name: "target", description: "The target.", required: false },
        ],
      },
    ]);
  });

  it("gives one user message holding the rendered text", async () => {
    const result = await connection.client.getPrompt({
      name: "sample",
      arguments: { topic: "cache size", target: "harness" },
    });

    expect(result.messages).toEqual([
      {
        role: "user",
        content: {
          type: "text",
          text: renderPrompt(DEFINITION, { topic: "cache size", target: "harness" }),
        },
      },
    ]);
  });

  it("refuses an invalid argument with invalid params, without repeating its value", async () => {
    const value = "Not A Target";

    const refusal = await protocolErrorOf(
      connection.client.getPrompt({
        name: "sample",
        arguments: { topic: "cache size", target: value },
      }),
    );

    expect(refusal.code).toBe(INVALID_PARAMS);
    expect(refusal.message).not.toContain(value);
  });
});
