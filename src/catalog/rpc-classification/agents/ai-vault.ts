import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca's history of agent sessions on the host: list, search, hand off, resume and delete (`aiVault`). */
export const RPC_AI_VAULT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:aiVault.deleteSession", "destructive", {
    reason:
      "Permanently deletes an agent session's transcript, checked against the host's own agent folders.",
    source: rpcSource("history/ai-vault.ts:203"),
  }),
  entry("rpc:aiVault.listSessions", "read", {
    reason:
      "Lists agent sessions found on the host; it can start Orca's chat host, and executionHostId only relabels rows.",
    source: rpcSource("history/ai-vault.ts:108"),
  }),
  entry("rpc:aiVault.prepareSessionHandoff", "write", {
    reason:
      "Opens a caller-named path, not limited to agent folders, as an agent's session database and saves that session's messages as a snapshot in Orca's data; only the snapshot path comes back. It can boot a stopped WSL distro.",
    source: rpcSource(
      "history/ai-vault.ts:189",
      "src/main/ai-vault/session-handoff-snapshot.ts:57",
    ),
  }),
  entry("rpc:aiVault.prepareSessionHandoffPrompt", "write", {
    reason:
      "Saves a snapshot of a caller-named session database, as prepareSessionHandoff does, and returns hand-off prompts; launching is separate.",
    source: rpcSource("history/ai-vault.ts:196"),
  }),
  entry("rpc:aiVault.prepareSessionResume", "write", {
    reason:
      "Prepares to resume or fork an agent session, checking its transcript and account home against the host's own, setting up Orca's hooks there and copying a chat to fork; launching is separate.",
    source: rpcSource("history/ai-vault.ts:153"),
  }),
  entry("rpc:aiVault.resolveSessionTitles", "write", {
    reason:
      "Reads titles from caller-named `.jsonl` transcript paths, not limited to agent folders; only the titles come back.",
    source: rpcSource(
      "history/ai-vault.ts:100",
      "src/main/ai-vault/session-titles/session-title-resolver.ts:17",
    ),
  }),
  entry("rpc:aiVault.searchSessions", "write", {
    reason:
      "Searches the host's agent session index; with `freshness: \"wait-until-current\"` it first runs a full reindex of the host's agent sessions, which rewrites the index.",
    source: rpcSource(
      "history/ai-vault.ts:48",
      "src/main/ai-vault-search/session-search-service-registry.ts:75",
      "src/main/ai-vault-search/session-search-service.ts:32",
    ),
  }),
  entry("rpc:aiVault.searchStatus", "read", {
    reason: "Reports the session search index's status.",
    source: rpcSource("history/ai-vault.ts:70"),
  }),
  entry("rpc:aiVault.setSearchEnabled", "admin", {
    reason: "Turns the host's session search on or off; paired clients only.",
    source: rpcSource("history/ai-vault.ts:79"),
  }),
];
