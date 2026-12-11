import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the runtime's settings (`settings`). */
export const RPC_SETTINGS_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:settings.get", "admin", {
    reason:
      "Reads the runtime's client settings, which include the agent default environment and can hold credentials; classed with the settings it exposes.",
    source: rpcSource(
      "client-state/client-ui.ts:108",
      "src/main/runtime/client/settings/runtime-client-settings.ts:93",
    ),
  }),
  entry("rpc:settings.getAgentLaunch", "admin", {
    reason:
      "Reads the agent launch settings, including the agent default environment, which can hold credentials.",
    source: rpcSource(
      "client-state/client-ui.ts:92",
      "src/main/runtime/client/settings/runtime-client-settings.ts:93",
    ),
  }),
  entry("rpc:settings.getTerminalQuickCommands", "read", {
    reason: "Reads the terminal quick commands.",
    source: rpcSource("client-state/client-ui.ts:158"),
  }),
  entry("rpc:settings.mutateAgentLaunch", "admin", {
    reason: "Changes the agent launch settings.",
    source: rpcSource("client-state/client-ui.ts:99"),
  }),
  entry("rpc:settings.mutateNativeChatSessionOptions", "admin", {
    reason: "Changes the saved chat session options.",
    source: rpcSource("client-state/client-ui.ts:199"),
  }),
  entry("rpc:settings.update", "admin", {
    reason:
      "Changes the runtime's settings, including agent default arguments and environment, chat permission mode and account switching.",
    source: rpcSource("client-state/client-ui.ts:118"),
  }),
  entry("rpc:settings.updatePRBotAuthorOverride", "admin", {
    reason: "Marks a pull request author as a bot or not.",
    source: rpcSource("client-state/client-ui.ts:190"),
  }),
  entry("rpc:settings.updateTerminalQuickCommands", "admin", {
    reason: "Changes the terminal quick commands, which run in terminals when chosen.",
    source: rpcSource("client-state/client-ui.ts:171"),
  }),
];
