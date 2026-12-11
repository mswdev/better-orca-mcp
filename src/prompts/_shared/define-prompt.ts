import type { GetPromptResult } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { PromptRegistration } from "./prompt-context.js";
import { renderUserWords } from "./user-words.js";

/**
 * How a prompt of this server is defined. A prompt is an instruction to the client's model: which
 * tools to call, in which order, at which tier, and what to report. Its text is fixed, followed by
 * the block of the user's own words (see `user-words.ts`). It makes no backend call, reads no
 * state and holds nothing from Orca, so a prompt gives the same text to every caller.
 */

/** The arguments of a prompt: each a string schema, optional or not. */
export type PromptArguments = z.ZodObject<Record<string, z.ZodString | z.ZodOptional<z.ZodString>>>;

/** A prompt's definition. */
export interface PromptDefinition {
  /** The prompt's name, as `prompts/list` gives it. */
  readonly name: string;
  /** A short title for people. */
  readonly title: string;
  /** What the prompt does and the tier it needs, for people choosing a prompt. */
  readonly description: string;
  /** The arguments, validated by the SDK before the prompt is rendered. */
  readonly arguments: PromptArguments;
  /** The fixed instructions: steps naming the tools in order, the tiers, what to report. */
  readonly instructions: string;
}

/**
 * Renders a prompt's text: the fixed instructions, then every argument as the user's own words.
 *
 * @param definition - The prompt.
 * @param values - The validated arguments.
 * @returns The text of the prompt's one message.
 */
export function renderPrompt(
  definition: PromptDefinition,
  values: Readonly<Record<string, string | undefined>>,
): string {
  const words = Object.keys(definition.arguments.shape).map((name) => ({
    name,
    value: values[name],
  }));
  return `${definition.instructions}\n\n${renderUserWords(words)}`;
}

/**
 * Builds the result of `prompts/get`: one user message holding the rendered text.
 *
 * @param text - The rendered text.
 * @returns The prompt result.
 */
function promptResult(text: string): GetPromptResult {
  return { messages: [{ role: "user", content: { type: "text", text } }] };
}

/**
 * Builds a prompt's registration.
 *
 * @param definition - The prompt.
 * @returns A registration that adds the prompt to a server.
 */
export function definePrompt(definition: PromptDefinition): PromptRegistration {
  return (server) => {
    const config = {
      title: definition.title,
      description: definition.description,
      argsSchema: definition.arguments,
    };
    server.registerPrompt(definition.name, config, (values) =>
      promptResult(renderPrompt(definition, values)),
    );
  };
}
