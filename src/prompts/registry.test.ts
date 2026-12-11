import { McpServer } from "@modelcontextprotocol/server";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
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
    gate: { authorize: unused, execute: unused },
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

  it("registers the product prompts by default", () => {
    const server = new McpServer({ name: "test", version: "0.0.0" });

    registerPrompts(server, createFakePromptDependencies());

    expect(PROMPT_REGISTRATIONS).toEqual([]);
  });
});
