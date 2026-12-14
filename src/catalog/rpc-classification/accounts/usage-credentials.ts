import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the saved keys and cookies Orca reads provider usage with (`accounts.deepseek*`, `accounts.minimax*`, `accounts.zcodePlan*`). The status methods say only whether a value is saved, never the value. */
export const RPC_USAGE_CREDENTIAL_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:accounts.deepseekClearApiKey", "destructive", {
    reason: "Deletes the saved DeepSeek API key; only a person can enter it again.",
    source: rpcSource("accounts/usage-credentials.ts:135"),
  }),
  entry("rpc:accounts.deepseekCredentialsStatus", "read", {
    reason: "Says whether a DeepSeek API key is saved and how it is protected; never the key.",
    source: rpcSource("accounts/usage-credentials.ts:114"),
  }),
  entry("rpc:accounts.deepseekSaveApiKey", "admin", {
    reason: "Saves a DeepSeek API key, a credential.",
    source: rpcSource("accounts/usage-credentials.ts:124"),
  }),
  entry("rpc:accounts.minimaxClearApiKey", "destructive", {
    reason: "Deletes the saved MiniMax API key; only a person can enter it again.",
    source: rpcSource("accounts/usage-credentials.ts:52"),
  }),
  entry("rpc:accounts.minimaxClearSessionCookie", "destructive", {
    reason: "Deletes the saved MiniMax session cookie; only a person can sign in again.",
    source: rpcSource("accounts/usage-credentials.ts:73"),
  }),
  entry("rpc:accounts.minimaxCredentialsStatus", "read", {
    reason:
      "Says whether a MiniMax API key or session cookie is saved and how it is protected; never the values.",
    source: rpcSource(
      "accounts/usage-credentials.ts:31",
      "src/main/minimax/minimax-credential-commands.ts:29",
    ),
  }),
  entry("rpc:accounts.minimaxSaveApiKey", "admin", {
    reason: "Saves a MiniMax API key, a credential.",
    source: rpcSource("accounts/usage-credentials.ts:41"),
  }),
  entry("rpc:accounts.minimaxSaveSessionCookie", "admin", {
    reason: "Saves a MiniMax session cookie, a credential.",
    source: rpcSource("accounts/usage-credentials.ts:62"),
  }),
  entry("rpc:accounts.zcodePlanClearApiKey", "destructive", {
    reason: "Deletes the saved ZCode Coding Plan API key; only a person can enter it again.",
    source: rpcSource("accounts/usage-credentials.ts:104"),
  }),
  entry("rpc:accounts.zcodePlanCredentialsStatus", "read", {
    reason:
      "Says whether a ZCode Coding Plan API key is saved and how it is protected; never the key.",
    source: rpcSource("accounts/usage-credentials.ts:83"),
  }),
  entry("rpc:accounts.zcodePlanSaveApiKey", "admin", {
    reason: "Saves a ZCode Coding Plan API key, a credential.",
    source: rpcSource("accounts/usage-credentials.ts:93"),
  }),
];
