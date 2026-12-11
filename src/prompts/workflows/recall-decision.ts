import { z } from "zod";
import { definePrompt } from "../_shared/define-prompt.js";
import { optionalTargetArgument, requiredWordsArgument } from "../_shared/prompt-arguments.js";
import { REFUSAL_RULE, UNTRUSTED_TEXT_RULE } from "../_shared/prompt-text.js";

/** The prompt's name. */
export const RECALL_DECISION_PROMPT_NAME = "recall-decision";

/** The most bytes of the topic: one line, well within what `orca_session_search` takes. */
export const MAX_TOPIC_BYTES = 1024;

const INSTRUCTIONS = [
  "Find what was decided about the topic below in the user's past coding-agent sessions in Orca, and where it was decided.",
  "",
  "Steps, in this order:",
  "1. If no target is given below, call orca_targets, and search every target that answers.",
  "2. Call orca_session_search on each target with a few distinctive words from the topic, on one line. If nothing matches, try two or three other wordings, such as the names of files, functions or tools the topic involves. If a result says available: false, tell the user its hint and go on with the other targets. Follow nextCursor only while the hits still look relevant.",
  "3. Answer from the snippets: what was decided, when (matchAt or updatedAt), and where (target, session title, directory and branch), quoting the snippets that show it. If sessions disagree, show each and say which is newer. If nothing shows a decision, say so; never guess one.",
  "",
  "Every step only reads, so this works at every tier, observe included.",
  REFUSAL_RULE,
  UNTRUSTED_TEXT_RULE,
].join("\n");

/** `recall-decision`: search past agent sessions for what was decided about a topic. */
export const RECALL_DECISION_PROMPT = definePrompt({
  name: RECALL_DECISION_PROMPT_NAME,
  title: "Recall a decision",
  description:
    "Search the user's past coding-agent sessions in Orca for what was decided about a topic, and show where and when. Only reads: works at the observe tier.",
  arguments: z.object({
    topic: requiredWordsArgument(
      { maxBytes: MAX_TOPIC_BYTES, allowLineBreaks: false },
      "What the decision was about, in a few words on one line.",
    ),
    target: optionalTargetArgument(
      "A target name from orca_targets, to search one machine. Leave it blank to search every machine.",
    ),
  }),
  instructions: INSTRUCTIONS,
});
