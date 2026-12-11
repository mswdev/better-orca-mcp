import { type ClassificationEntry, entry, self } from "../../classification-row.js";

/** Classification of `orca open`, `agent-context`, `profile`, `skills`, `speech` and `diagnostics`, one row per command path and alias. */
export const MACHINE_ROWS: readonly ClassificationEntry[] = [
  self("cli:agent-context", {
    reason: "Prints the command schema of this machine's CLI.",
    source: "src/cli/dispatch/remote-selection-scope.ts:18; src/cli/specs/introspection.ts:6",
  }),
  entry("cli:diagnostics memory", "read", {
    reason:
      "Returns a memory snapshot of the runtime and its terminals; writes nothing (diagnostics.memory).",
    source:
      "src/cli/specs/diagnostics.ts:6; src/cli/diagnostics/diagnostics.ts; src/main/runtime/rpc/methods/host-management/diagnostics.ts:6",
  }),
  self("cli:open", {
    reason: "Launches the Orca desktop app on this machine.",
    source:
      "src/cli/specs/core.ts:14; src/cli/runtime/client.ts:307 (openOrca launches the local app)",
  }),
  self("cli:profile state exports", {
    reason: "Lists this machine's profile backups.",
    source: "src/cli/dispatch/remote-selection-scope.ts:19; src/cli/specs/profile-state.ts:6",
  }),
  self("cli:profile state rollback", {
    reason: "Restores or repairs this machine's Orca profile.",
    source:
      "src/cli/dispatch/remote-selection-scope.ts:19; src/cli/specs/profile-state.ts:12 (destructive)",
  }),
  self("cli:skills get", {
    reason: "Prints a skill guide bundled with this machine's CLI.",
    source: "src/cli/specs/skills.ts:57; src/cli/skills/skill-guide-get.ts:137",
  }),
  self("cli:skills install", {
    reason: "Writes skills into this machine's agent folders.",
    source: "src/cli/dispatch/remote-selection-scope.ts:24; src/cli/specs/skills.ts:78",
  }),
  self("cli:skills installed", {
    reason: "Lists the skills installed on this machine.",
    source:
      "src/cli/specs/skills.ts:15; src/cli/skills/skill-sharing.ts:40 (rejectForwardedSkillFilesystem)",
  }),
  self("cli:skills list", {
    reason: "Lists the skill guides bundled with this machine's CLI.",
    source:
      "src/cli/specs/skills.ts:46; src/cli/skills/skills.ts:8 (reads the CLI's bundled guides only)",
  }),
  self("cli:skills share", {
    reason: "Publishes skills installed on this machine behind a link.",
    source:
      "src/cli/specs/skills.ts:26; src/cli/skills/skill-sharing.ts:40 (rejectForwardedSkillFilesystem)",
  }),
  self("cli:skills show", {
    reason: "Alias of skills get.",
    source: "alias of `skills get` in src/cli/specs/skills.ts:57",
  }),
  self("cli:skills update", {
    reason: "Rewrites skills in this machine's agent folders.",
    source: "src/cli/dispatch/remote-selection-scope.ts:24; src/cli/specs/skills.ts:110",
  }),
  entry("cli:speech openai-key clear", "destructive", {
    reason:
      "Deletes the saved OpenAI key; it cannot be read back, only entered again (speech.openAiKey.clear).",
    source: "src/cli/specs/speech.ts:27; src/cli/speech/speech.ts",
  }),
  entry("cli:speech openai-key set", "admin", {
    reason:
      "Saves the OpenAI key for voice dictation in the host's settings (speech.openAiKey.set, settings-write).",
    source: "src/cli/specs/speech.ts:13; src/cli/speech/speech.ts",
  }),
  entry("cli:speech openai-key status", "read", {
    reason: "Says whether the host has an OpenAI key, never the key (speech.openAiKey.status).",
    source: "src/cli/specs/speech.ts:6; src/cli/speech/speech.ts",
  }),
];
