import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the managed Antigravity accounts and the Antigravity chat sign-in (`accounts.antigravity*`). Every method but the list needs Orca's `accounts-admin` permission, so none of those is read. */
export const RPC_ANTIGRAVITY_ACCOUNT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:accounts.antigravityAddCurrent", "admin", {
    reason:
      "Saves the Antigravity account signed in on the host as a managed account, copying its login.",
    source: rpcSource("accounts/antigravity-accounts.ts:171"),
  }),
  entry("rpc:accounts.antigravityChatApiKeyClear", "destructive", {
    reason: "Deletes the saved Antigravity chat API key; only a person can enter it again.",
    source: rpcSource("accounts/antigravity-accounts.ts:316"),
  }),
  entry("rpc:accounts.antigravityChatApiKeySave", "admin", {
    reason: "Saves an Antigravity chat API key, a credential.",
    source: rpcSource("accounts/antigravity-accounts.ts:309"),
  }),
  entry("rpc:accounts.antigravityChatApiKeyStatus", "admin", {
    reason: "Says whether an Antigravity chat API key is saved; needs accounts-admin.",
    source: rpcSource("accounts/antigravity-accounts.ts:294"),
  }),
  entry("rpc:accounts.antigravityChatAuthApply", "admin", {
    reason:
      "Changes how Antigravity chats sign in (Google sign-in, API key or a Google Cloud project) and stops the live chats.",
    source: rpcSource("accounts/antigravity-accounts.ts:287"),
  }),
  entry("rpc:accounts.antigravityChatAuthDetect", "admin", {
    reason: "Detects which Antigravity chat sign-in the host has; needs accounts-admin.",
    source: rpcSource("accounts/antigravity-accounts.ts:300"),
  }),
  entry("rpc:accounts.antigravityChatAuthGet", "admin", {
    reason: "Reads the Antigravity chat sign-in settings; needs accounts-admin.",
    source: rpcSource("accounts/antigravity-accounts.ts:281"),
  }),
  entry("rpc:accounts.antigravityChatSignInCancel", "write", {
    reason:
      "Cancels an Antigravity chat sign-in. Its answer can hold the Google page address, only for the client that started the sign-in, and this call ends that sign-in, so the address no longer completes one.",
    source: rpcSource("accounts/antigravity-accounts.ts:267"),
  }),
  entry("rpc:accounts.antigravityChatSignInComplete", "admin", {
    reason:
      "Finishes an Antigravity chat sign-in with the callback address, which carries the authorization code.",
    source: rpcSource("accounts/antigravity-accounts.ts:274"),
  }),
  entry("rpc:accounts.antigravityChatSignInStart", "admin", {
    reason:
      "Starts an Antigravity chat sign-in; for a change of account it first saves the signed-in account.",
    source: rpcSource("accounts/antigravity-accounts.ts:205"),
  }),
  entry("rpc:accounts.antigravityChatSignInSubscribe", "admin", {
    reason:
      "Streams the caller's Antigravity chat sign-in state; subscribing also starts a background read of the host's sign-in. Needs accounts-admin.",
    source: rpcSource("accounts/antigravity-accounts.ts:245"),
  }),
  entry("rpc:accounts.antigravityList", "write", {
    reason:
      "Lists the managed Antigravity accounts and which is selected; for a WSL target Orca runs its own commands in that distro to read them, which can start it.",
    source: rpcSource(
      "accounts/antigravity-accounts.ts:158",
      "src/main/antigravity/native-account-host.ts:91",
      "src/main/antigravity/native-wsl-credentials.ts:91",
    ),
  }),
  entry("rpc:accounts.antigravityLoginSubscribe", "admin", {
    reason:
      "Streams changes to the host's Antigravity login; subscribing only follows them. Needs accounts-admin.",
    source: rpcSource("accounts/antigravity-login-methods.ts:41"),
  }),
  entry("rpc:accounts.antigravityLoginUnsubscribe", "write", {
    reason: "Ends one of the calling connection's own Antigravity login streams.",
    source: rpcSource("accounts/antigravity-login-methods.ts:66"),
  }),
  entry("rpc:accounts.antigravityMoveUnheldTerminals", "admin", {
    reason:
      "Moves the host's terminals still running Antigravity under the old account to the new one, which can restart them, as the switch's running-sessions choice says.",
    source: rpcSource(
      "accounts/antigravity-accounts.ts:184",
      "src/main/runtime/session-lifecycle/projection/antigravity-running-pane-account-move.ts:74",
    ),
  }),
  entry("rpc:accounts.antigravityReadCurrent", "admin", {
    reason:
      "Reads the Antigravity account signed in on the host and syncs the managed copy; needs accounts-admin.",
    source: rpcSource("accounts/antigravity-accounts.ts:165"),
  }),
  entry("rpc:accounts.antigravityRemove", "destructive", {
    reason:
      "Removes a managed Antigravity account and its saved login; only a person can sign in again.",
    source: rpcSource("accounts/antigravity-accounts.ts:190"),
  }),
  entry("rpc:accounts.antigravityRename", "admin", {
    reason: "Renames a managed Antigravity account.",
    source: rpcSource("accounts/antigravity-account-rename.ts:11"),
  }),
  entry("rpc:accounts.antigravityReorder", "admin", {
    reason: "Reorders the managed Antigravity accounts.",
    source: rpcSource("accounts/antigravity-account-reorder.ts:7"),
  }),
  entry("rpc:accounts.antigravitySelect", "admin", {
    reason:
      "Switches the host's Antigravity account, which can move or restart the sessions running under the old one.",
    source: rpcSource("accounts/antigravity-accounts.ts:177"),
  }),
];
