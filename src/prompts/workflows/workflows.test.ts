import type { Prompt } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_SESSION_SEARCH_QUERY_LENGTH } from "../../policy/access/operations/session-search.js";
import { FakePolicyGate, FakeTargetRegistry } from "../../test-support/gate/gate-fakes.js";
import {
  connectResourceClient,
  type ResourceClient,
} from "../../test-support/gate/resource-client.js";
import { TOOL_REGISTRATIONS } from "../../tools/registry.js";
import { MAX_PROMPT_BYTES, MAX_REPOSITORY_LENGTH } from "../../tools/work-start/orca-work-start.js";
import { USER_WORDS_HEADING } from "../_shared/user-words.js";
import { PROMPT_REGISTRATIONS } from "../registry.js";
import { MAX_REPOSITORY_BYTES, MAX_TASK_BYTES } from "./kick-off-work.js";
import { MAX_TOPIC_BYTES } from "./recall-decision.js";

/**
 * The tools each prompt's job needs, in the order the prompt first names them. A prompt that
 * names a tool not listed here, leaves one out or names them in another order fails below.
 */
const PROMPT_TOOLS: Readonly<Record<string, readonly string[]>> = {
  "status-roundup": ["orca_fleet_status", "orca_agent_list", "orca_agent_read"],
  "unblock-agents": ["orca_agent_list", "orca_agent_read", "orca_agent_respond", "orca_agent_wait"],
  "kick-off-work": ["orca_targets", "orca_worktree_list", "orca_work_start", "orca_agent_read"],
  "recall-decision": ["orca_targets", "orca_session_search"],
};

/** The tier words each prompt's description must hold. */
const PROMPT_TIERS: Readonly<Record<string, string>> = {
  "status-roundup": "observe tier",
  "unblock-agents": "full-confirm or full",
  "kick-off-work": "full-confirm or full",
  "recall-decision": "observe tier",
};

/** Two valid values per argument name, so renderings can be told apart. */
const VALUES: Readonly<Record<string, readonly [string, string]>> = {
  target: ["harness", "lab-2"],
  task: ["Add a health check", 'Fix the "retry" loop\nand add a test'],
  repository: ["web-app", "tooling"],
  topic: ["log format", 'cache "size" limit'],
};

/** A tool name, as the prompts write them. */
const TOOL_NAME = /\borca_[a-z_]+/g;

/** The distinct tool names in a text, in order of first mention. */
function toolsNamedIn(text: string): string[] {
  return [...new Set(text.match(TOOL_NAME) ?? [])];
}

/** The argument sets a prompt is rendered with: required only, blank optionals, each value set. */
function argumentSets(prompt: Prompt): Record<string, string>[] {
  const declared = prompt.arguments ?? [];
  const required = declared.filter((argument) => argument.required);
  const valueSet = (index: 0 | 1) =>
    Object.fromEntries(
      declared.map((argument) => [argument.name, VALUES[argument.name]?.[index] ?? ""]),
    );
  const blank = Object.fromEntries(declared.map((argument) => [argument.name, ""]));
  return [
    valueSet(0),
    Object.fromEntries(
      required.map((argument) => [argument.name, VALUES[argument.name]?.[0] ?? ""]),
    ),
    {
      ...blank,
      ...Object.fromEntries(
        required.map((argument) => [argument.name, VALUES[argument.name]?.[1] ?? ""]),
      ),
    },
    valueSet(1),
  ];
}

describe("the product prompts, through a real client", () => {
  const gate = new FakePolicyGate(() => {
    throw new Error("a prompt must not reach the gate");
  });
  let connection: ResourceClient;
  let registeredTools: string[];
  let prompts: Prompt[];

  beforeAll(async () => {
    connection = await connectResourceClient({
      resources: [],
      tools: TOOL_REGISTRATIONS,
      prompts: PROMPT_REGISTRATIONS,
      gate,
      targets: new FakeTargetRegistry([], new Error("a prompt must not list targets")),
    });
    registeredTools = (await connection.client.listTools()).tools.map((tool) => tool.name);
    prompts = (await connection.client.listPrompts()).prompts;
  });

  afterAll(async () => {
    await connection.close();
  });

  /** The text of a prompt rendered with some arguments. */
  async function render(name: string, values: Record<string, string>): Promise<string> {
    const result = await connection.client.getPrompt({ name, arguments: values });
    const [message] = result.messages;
    if (result.messages.length !== 1 || message?.content.type !== "text") {
      throw new Error("expected one text message");
    }
    return message.content.text;
  }

  it("lists one row of the table per prompt", () => {
    expect(prompts.map((prompt) => prompt.name)).toEqual(Object.keys(PROMPT_TOOLS));
  });

  it.each(Object.keys(PROMPT_TOOLS))(
    "%s names only registered tools, the ones its job needs, in order",
    async (name) => {
      const prompt = prompts.find((candidate) => candidate.name === name) as Prompt;

      for (const values of argumentSets(prompt)) {
        const named = toolsNamedIn(await render(name, values));

        expect(named.filter((tool) => !registeredTools.includes(tool))).toEqual([]);
        expect(named).toEqual(PROMPT_TOOLS[name]);
      }
    },
  );

  it.each(Object.keys(PROMPT_TOOLS))(
    "%s changes only inside the user's own words",
    async (name) => {
      const prompt = prompts.find((candidate) => candidate.name === name) as Prompt;

      const texts = await Promise.all(argumentSets(prompt).map((values) => render(name, values)));
      const instructions = texts.map((text) => text.split(USER_WORDS_HEADING)[0]);

      // The two full value sets differ; a blank optional argument renders as one left out.
      expect(texts[0]).not.toBe(texts.at(-1));
      expect(new Set(instructions).size).toBe(1);
      expect(texts.every((text) => text.split(USER_WORDS_HEADING).length === 2)).toBe(true);
    },
  );

  it.each(Object.entries(PROMPT_TIERS))("%s states the tier it needs", (name, tier) => {
    const prompt = prompts.find((candidate) => candidate.name === name);

    expect(prompt?.description).toContain(tier);
  });

  it("unblock-agents says how a chat is answered, at which tier, and what person_required means", async () => {
    const text = await render("unblock-agents", {});

    expect(text).toContain("prompt set to that prompt's reference");
    expect(text).toMatch(/option set to the id of the option the user chose.+or answers/);
    expect(text).toContain("A chat's question can be answered at the message tier or higher");
    expect(text).toContain(
      "a chat's approval and a terminal agent need the full-confirm or full tier",
    );
    expect(text).toMatch(/person_required: .+allow it in Orca on that machine/);
    expect(text).toContain("An agent waiting on a sign-in: these tools cannot answer it.");
    expect(text).not.toMatch(/A chat[^.]*cannot answer/);
  });

  it("reached neither the gate nor the targets", () => {
    expect([gate.calls, gate.authorizations]).toEqual([[], []]);
  });
});

describe("the prompts' argument bounds", () => {
  it("keep each argument within what the tool it is passed to takes", () => {
    expect(MAX_TASK_BYTES).toBe(MAX_PROMPT_BYTES);
    expect(MAX_REPOSITORY_BYTES).toBeLessThanOrEqual(MAX_REPOSITORY_LENGTH);
    expect(MAX_TOPIC_BYTES).toBeLessThanOrEqual(MAX_SESSION_SEARCH_QUERY_LENGTH);
  });
});
