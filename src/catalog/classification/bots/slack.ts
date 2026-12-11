import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** Which `slack find` calls only read: a name or a search, a page size and a workspace. */
const SLACK_FIND_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "limit",
      reason: "How many search results to return (src/cli/slack/slack-action-args.ts:197-200).",
    },
    {
      name: "query",
      reason: "A channel or person to find by name or link (src/cli/slack/slack.ts:49-57).",
    },
    {
      name: "search",
      reason:
        "Words to search messages for instead (src/cli/slack/slack.ts:50-60; src/cli/slack/slack-action-args.ts:194-201).",
    },
    {
      name: "workspace",
      reason:
        "Which Slack workspace is searched (src/cli/slack/slack.ts:58-60; src/main/runtime/rpc/methods/connector-act.ts:36-43).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** `slack read` reads messages unless a flag saves a file to the CLI's machine. */
const SLACK_READ_RULE: ArgumentRule = {
  plainFlags: [
    { name: "ref", reason: "The channel, thread or message to read (slack.ts:41, refOf)." },
    { name: "limit", reason: "How many messages to read (slack-action-args.ts:128)." },
    { name: "before", reason: "Reads messages before this point (slack-action-args.ts:129)." },
  ],
  otherFlags: [
    {
      name: "download",
      reason:
        "Streams a file to the machine running the CLI, under its own name when --out is absent (slack-action-args.ts:130; slack.ts:149).",
    },
    {
      name: "out",
      reason: "Names the path the download is saved to on the CLI's machine (slack.ts:149).",
    },
  ],
  otherwise: "exec",
};

/** Classification of `orca slack`, one row per command path and alias. */
export const SLACK_ROWS: readonly ClassificationEntry[] = [
  entry("cli:slack attach", "exec", {
    reason:
      "Uploads a caller-named file from the machine running the CLI to Slack; the backend refuses --file on paired targets (localFile).",
    source: "src/cli/specs/slack.ts:79; src/cli/slack/slack.ts; src/cli/slack/slack.ts:107",
  }),
  entry("cli:slack canvas", "write", {
    reason: "Makes a canvas in a channel (connector.act).",
    source: "src/cli/specs/slack.ts:117; src/cli/slack/slack.ts",
  }),
  entry("cli:slack check", "write", {
    reason: "Says whether the bot is in a channel; --join joins it (connector.act).",
    source: "src/cli/specs/slack.ts:37; src/cli/slack/slack.ts",
  }),
  entry("cli:slack delete", "destructive", {
    reason: "Deletes one of the bot's messages; Orca marks it destructive (connector.act).",
    source: "src/cli/specs/slack.ts:170; src/cli/slack/slack.ts",
  }),
  entry("cli:slack edit", "write", {
    reason: "Replaces the text of one of the bot's messages (connector.act).",
    source: "src/cli/specs/slack.ts:155; src/cli/slack/slack.ts",
  }),
  entry("cli:slack find", "read", {
    reason: "Lists channels or people, or searches Slack (connector.act).",
    source: "src/cli/specs/slack.ts:22; src/cli/slack/slack.ts",
    argumentRule: SLACK_FIND_RULE,
  }),
  entry("cli:slack list", "write", {
    reason: "Makes a Slack list and shares it with a channel (connector.act).",
    source: "src/cli/specs/slack.ts:130; src/cli/slack/slack.ts",
  }),
  entry("cli:slack pin", "write", {
    reason: "Pins or unpins a message (connector.act).",
    source: "src/cli/specs/slack.ts:105; src/cli/slack/slack.ts",
  }),
  entry("cli:slack post", "write", {
    reason: "Posts a message as the bot; it can be deleted (connector.act).",
    source: "src/cli/specs/slack.ts:59; src/cli/slack/slack.ts",
  }),
  entry("cli:slack react", "write", {
    reason: "Adds or removes a reaction as the bot (connector.act).",
    source: "src/cli/specs/slack.ts:93; src/cli/slack/slack.ts",
  }),
  entry("cli:slack read", "read", {
    reason:
      "Reads a bot's Slack messages (connector.act read); --download and --out save a file on the CLI's machine instead.",
    source:
      "src/cli/specs/slack.ts:45; src/cli/slack/slack.ts:134; src/cli/slack/slack-action-args.ts:127; src/cli/slack/slack.ts:149",
    argumentRule: SLACK_READ_RULE,
  }),
  entry("cli:slack rm", "destructive", {
    reason: "Alias of slack delete.",
    source: "src/cli/specs/slack.ts:170; src/cli/slack/slack.ts (alias of slack delete)",
  }),
  entry("cli:slack scheduled", "destructive", {
    reason:
      "Lists the bot's scheduled posts; --cancel deletes one, which cannot be restored (connector.act).",
    source: "src/cli/specs/slack.ts:143; src/cli/slack/slack.ts",
  }),
];
