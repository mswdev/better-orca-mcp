/**
 * Container integration tests for the served prompts, through the real entry point and a real MCP
 * client over stdio and over HTTP, at the observe tier: prompts are offered at every tier, and a
 * prompt makes no backend call, so the server's audit log stays empty. They run only inside the
 * harness runner container.
 */
import { INVALID_PARAMS, ProtocolError } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertInsideRunner } from "../test-support/orca-cli.js";
import { auditText } from "../test-support/server/server-process.js";
import {
  startToolServer,
  type ToolServer,
  TRANSPORTS,
} from "../test-support/server/tool-server.js";
import { USER_WORDS_HEADING } from "./_shared/user-words.js";

/** Each prompt's arguments: name and whether it is required, in order. */
const PROMPT_ARGUMENTS = {
  "status-roundup": [["target", false]],
  "unblock-agents": [["target", false]],
  "kick-off-work": [
    ["task", true],
    ["repository", false],
    ["target", false],
  ],
  "recall-decision": [
    ["topic", true],
    ["target", false],
  ],
} as const;

/** Arguments that every prompt accepts: each required one is given. */
const VALID_ARGUMENTS: Readonly<Record<string, Record<string, string>>> = {
  "status-roundup": { target: "harness" },
  "unblock-agents": {},
  "kick-off-work": { task: "Add a health check endpoint", repository: "" },
  "recall-decision": { topic: "audit log rotation" },
};

beforeAll(() => assertInsideRunner());

describe.each(TRANSPORTS)("prompts over %s from the real entry point", (transport) => {
  let server: ToolServer;

  beforeAll(async () => {
    server = await startToolServer(transport, "observe");
  });

  afterAll(async () => {
    await server.close();
  });

  it("lists the four prompts with a title, a description and their arguments", async () => {
    const { prompts } = await server.client.listPrompts();

    expect(prompts.map((prompt) => prompt.name)).toEqual(Object.keys(PROMPT_ARGUMENTS));
    for (const prompt of prompts) {
      const expected = PROMPT_ARGUMENTS[prompt.name as keyof typeof PROMPT_ARGUMENTS];
      expect(prompt.title).toBeTruthy();
      expect(prompt.description).toMatch(/tier/);
      expect(prompt.arguments?.map((argument) => [argument.name, argument.required])).toEqual(
        expected,
      );
      expect(prompt.arguments?.every((argument) => (argument.description ?? "") !== "")).toBe(true);
    }
  });

  it.each(Object.keys(VALID_ARGUMENTS))("gets %s as one user message", async (name) => {
    const result = await server.client.getPrompt({ name, arguments: VALID_ARGUMENTS[name] });

    expect(result.messages).toHaveLength(1);
    const [message] = result.messages;
    expect(message?.role).toBe("user");
    expect(message?.content.type === "text" && message.content.text).toContain(USER_WORDS_HEADING);
  });

  it("refuses an invalid argument with invalid params, without repeating its value", async () => {
    const value = "Not A Target";

    const refusal = await server.client
      .getPrompt({ name: "status-roundup", arguments: { target: value } })
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ProtocolError);
    expect(refusal instanceof ProtocolError && refusal.code).toBe(INVALID_PARAMS);
    expect(refusal instanceof ProtocolError && refusal.message.includes(value)).toBe(false);
  });

  it("refuses a missing required argument", async () => {
    const refusal = await server.client
      .getPrompt({ name: "recall-decision", arguments: {} })
      .catch((error: unknown) => error);

    expect(refusal instanceof ProtocolError && refusal.code).toBe(INVALID_PARAMS);
  });

  it("made no backend call: the audit log is empty", () => {
    expect(auditText(server.dataPath)).toBe("");
  });
});
