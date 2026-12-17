import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport, McpServer } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { AnswerTurns } from "../backend/_shared/answer-turns.js";
import { loadEnv } from "../config/env.js";
import {
  PROMPT_REGISTRATIONS,
  type PromptDependencies,
  type PromptRegistration,
  registerPrompts,
} from "./registry.js";

/** Prompt dependencies made of fakes that fail if anything calls them. */
function createFakePromptDependencies(): PromptDependencies {
  const unused = async () => {
    throw new Error("registration must not call this");
  };
  return {
    gate: {
      turns: new AnswerTurns(),
      authorize: unused,
      execute: unused,
      openServerSubscription: unused,
      authorizeStreamRead: unused,
      recordStreamRead: unused,
      readPage: unused,
    },
    targets: { list: unused, get: unused },
    auth: { scheme: "stdio", clientId: "stdio", tier: "full" },
    mode: "stdio",
    env: loadEnv({ variables: {} }),
    logger: pino({ level: "silent" }),
  };
}

describe("registerPrompts", () => {
  it("calls every registration in order with the server and the dependencies", () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });
    const dependencies = createFakePromptDependencies();
    const calls: string[] = [];
    const first: PromptRegistration = (target, received) => {
      expect([target, received]).toEqual([server, dependencies]);
      calls.push("first");
    };

    registerPrompts(server, dependencies, [first, () => calls.push("second")]);

    expect(calls).toEqual(["first", "second"]);
  });

  it("registers the product prompts by default", async () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });
    const client = new Client({ name: "test-client", version: "0.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();

    registerPrompts(server, createFakePromptDependencies());
    await server.connect(serverSide);
    await client.connect(clientSide);
    const { prompts } = await client.listPrompts();
    await client.close();

    expect(PROMPT_REGISTRATIONS).toHaveLength(prompts.length);
    expect(prompts.map((prompt) => prompt.name)).toEqual([
      "status-roundup",
      "unblock-agents",
      "kick-off-work",
      "recall-decision",
    ]);
  });
});
