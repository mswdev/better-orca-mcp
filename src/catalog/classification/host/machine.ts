import {
  type ArgumentRule,
  type ClassificationEntry,
  entry,
  self,
} from "../../classification-row.js";

/** `diagnostics memory` takes no flags of its own; any flag a later Orca adds is not trusted. */
const DIAGNOSTICS_MEMORY_RULE: ArgumentRule = {
  plainFlags: [],
  otherFlags: [],
  otherwise: "write",
};

/** Which `skills get` calls only read a bundled guide: which topic and which part. */
const SKILLS_GET_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "reference",
      reason:
        "Prints one bundled reference of the guide (src/cli/skills/skill-guide-get.ts:42,152-163).",
    },
    {
      name: "references",
      reason:
        "Lists the bundled reference names of the guide (src/cli/skills/skill-guide-get.ts:41,144-150).",
    },
    {
      name: "topic",
      reason:
        "The bundled guide to print, from the CLI's own table (src/cli/skills/skill-guide-get.ts:141-142).",
    },
  ],
  otherFlags: [
    {
      name: "full",
      reason:
        "Prints the guide with every bundled reference (src/cli/skills/skill-guide-get.ts:40,166-169); the backend reserves --full and refuses it from callers.",
    },
  ],
  otherwise: "write",
};

/** `skills list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const SKILLS_LIST_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** `speech openai-key status` takes no flags of its own; any flag a later Orca adds is not trusted. */
const SPEECH_KEY_STATUS_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Classification of `orca open`, `agent-context`, `profile`, `skills`, `speech` and `diagnostics`, one row per command path and alias. */
export const MACHINE_ROWS: readonly ClassificationEntry[] = [
  self("cli:agent-context", {
    reason: "Prints the command schema of this machine's CLI.",
    source: "src/cli/dispatch/remote-selection-scope.ts:18; src/cli/specs/introspection.ts:6",
  }),
  entry("cli:diagnostics memory", "read", {
    reason:
      "Returns a memory snapshot of the runtime and its terminals; writes nothing, and measures with fixed read-only system tools (ps or PowerShell, and on macOS top and memory_pressure) that no caller value reaches (diagnostics.memory).",
    source:
      "src/cli/specs/diagnostics.ts:6; src/cli/diagnostics/diagnostics.ts; src/main/runtime/rpc/methods/host-management/diagnostics.ts:6; src/main/memory/collector.ts:49-59; src/main/memory/host-process-index.ts:18,45; src/main/memory/darwin-process-footprint.ts:6,71; src/main/memory/host-memory.ts:83",
    argumentRule: DIAGNOSTICS_MEMORY_RULE,
  }),
  entry("cli:open", "exec", {
    reason:
      "On the local target it launches or wakes the Orca desktop app (desktop.openWindowInBackground); on a paired target it only reports status.",
    source: "src/cli/specs/core.ts:14; src/cli/runtime/client.ts:307",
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
  entry("cli:skills get", "read", {
    reason:
      "Prints a skill guide bundled with the CLI, reading the target's sharing settings to choose its sections (settings.get).",
    source:
      "src/cli/specs/skills.ts:57; src/cli/skills/skill-guide-get.ts:137; src/cli/skills/skill-guide-host-gate.ts:23",
    argumentRule: SKILLS_GET_RULE,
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
  entry("cli:skills list", "read", {
    reason:
      "Lists the skill guides bundled with the CLI; it takes no path and does not refuse a remote runtime.",
    source: "src/cli/specs/skills.ts:46; src/cli/skills/skills.ts:8",
    argumentRule: SKILLS_LIST_RULE,
  }),
  self("cli:skills share", {
    reason: "Publishes skills installed on this machine behind a link.",
    source:
      "src/cli/specs/skills.ts:26; src/cli/skills/skill-sharing.ts:40 (rejectForwardedSkillFilesystem)",
  }),
  entry("cli:skills show", "read", {
    reason:
      "Alias of skills get: prints a skill guide bundled with the CLI, reading the target's sharing settings to choose its sections (settings.get).",
    source:
      "alias of `skills get` in src/cli/specs/skills.ts:57; src/cli/skills/skill-guide-get.ts:137; src/cli/skills/skill-guide-host-gate.ts:23",
    argumentRule: SKILLS_GET_RULE,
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
    argumentRule: SPEECH_KEY_STATUS_RULE,
  }),
];
