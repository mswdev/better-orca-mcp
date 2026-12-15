import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the managed Claude, Codex and data-provider accounts, host sign-ins and the accounts stream (`accounts`). A method with Orca's `accounts-admin` permission is never read; removing a saved login and spending a rate-limit reset are destructive. */
export const RPC_ACCOUNT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:accounts.addClaudeFromConfigDir", "admin", {
    reason:
      "Refuses every call at this pin: importing a Claude login was removed. It keeps the accounts-admin permission.",
    source: rpcSource("accounts/accounts.ts:238"),
  }),
  entry("rpc:accounts.addCodexFromHome", "admin", {
    reason:
      "Adds a Codex account by copying the login in a Codex home folder on the host into Orca's managed accounts; refused from a client other than the host runtime's own.",
    source: rpcSource("accounts/accounts.ts:248"),
  }),
  entry("rpc:accounts.addDataFromHome", "admin", {
    reason:
      "Adds a provider account by copying the login in a data folder on the host into Orca's managed accounts; refused from a client other than the host runtime's own.",
    source: rpcSource("accounts/accounts.ts:150"),
  }),
  entry("rpc:accounts.beginClaudeSignIn", "admin", {
    reason:
      "Starts a Claude sign-in for a managed account on the host; refused from any client but the host runtime's own.",
    source: rpcSource("accounts/accounts.ts:110"),
  }),
  entry("rpc:accounts.cancelClaudeSignIn", "write", {
    reason: "Cancels a Claude sign-in; refused from any client but the host runtime's own.",
    source: rpcSource("accounts/accounts.ts:132"),
  }),
  entry("rpc:accounts.consumeCodexResetCredit", "destructive", {
    reason:
      "Spends one of the Codex account's rate-limit reset credits at OpenAI; a spent credit cannot be given back.",
    source: rpcSource("accounts/accounts.ts:217"),
  }),
  entry("rpc:accounts.finishClaudeSignIn", "admin", {
    reason:
      "Finishes a Claude sign-in for a managed account; refused from any client but the host runtime's own.",
    source: rpcSource("accounts/accounts.ts:121"),
  }),
  entry("rpc:accounts.hostSignInCancel", "admin", {
    reason:
      "Cancels one of the caller's host sign-ins and answers its state. Orca waits at most ten seconds for the login to end; when it has not ended by then, the answer still holds the sign-in's prompt, its address and Codex's one-time device code, so the method is `admin` like the wait. The gate also removes both from the answer.",
    source: rpcSource(
      "accounts/accounts.ts:284",
      "src/main/runtime/caller-owned-sign-in-flows.ts:19,247-260",
      "src/main/runtime/caller-owned-sign-in-contract.ts:67-72",
      "src/shared/agent-accounts/host-account-sign-in-types.ts:15-46",
    ),
  }),
  entry("rpc:accounts.hostSignInStart", "admin", {
    reason: "Starts signing a provider account in on the host for the caller.",
    source: rpcSource("accounts/accounts.ts:263"),
  }),
  entry("rpc:accounts.hostSignInSubmitCode", "admin", {
    reason: "Submits a host sign-in's code, which completes the sign-in.",
    source: rpcSource("accounts/accounts.ts:277"),
  }),
  entry("rpc:accounts.hostSignInWait", "admin", {
    reason: "Waits for one of the caller's host sign-ins to change; needs accounts-admin.",
    source: rpcSource("accounts/accounts.ts:270"),
  }),
  entry("rpc:accounts.list", "write", {
    reason:
      "Lists the managed accounts and their usage; the refresh switches ask each provider for fresh usage with the saved sign-ins, as Orca's own polling does. `refreshUsage` forces the full usage fetch, which saves a refreshed Gemini access token back into the Gemini CLI's credential file when the old one has expired.",
    source: rpcSource(
      "accounts/accounts.ts:175-191",
      "src/main/runtime/agent-session/environment/runtime-account-controller.ts:181-188",
      "src/main/rate-limits/service/service-account-refresh.ts:30-43",
      "src/main/rate-limits/service/service-full-cycle-fetchers.ts:226-233",
      "src/main/rate-limits/providers/gemini/gemini-usage-fetcher.ts:182-204",
    ),
  }),
  entry("rpc:accounts.listData", "read", {
    reason: "Lists the managed data-provider accounts.",
    source: rpcSource("accounts/accounts.ts:144"),
  }),
  entry("rpc:accounts.removeClaude", "destructive", {
    reason:
      "Removes a managed Claude account and its saved login; only a person can sign in again.",
    source: rpcSource("accounts/accounts.ts:225"),
  }),
  entry("rpc:accounts.removeCodex", "destructive", {
    reason: "Removes a managed Codex account and its saved login; only a person can sign in again.",
    source: rpcSource("accounts/accounts.ts:231"),
  }),
  entry("rpc:accounts.removeData", "destructive", {
    reason:
      "Removes a managed data-provider account and its saved login; only a person can sign in again.",
    source: rpcSource("accounts/accounts.ts:168"),
  }),
  entry("rpc:accounts.renameClaude", "admin", {
    reason: "Renames a managed Claude account.",
    source: rpcSource("accounts/account-rename-methods.ts:7"),
  }),
  entry("rpc:accounts.renameCodex", "admin", {
    reason: "Renames a managed Codex account.",
    source: rpcSource("accounts/account-rename-methods.ts:15"),
  }),
  entry("rpc:accounts.selectClaude", "admin", {
    reason:
      "Switches the Claude account agents use on the host, which can move or restart the sessions running under the old one.",
    source: rpcSource("accounts/accounts.ts:196"),
  }),
  entry("rpc:accounts.selectCodex", "admin", {
    reason: "Switches the Codex account agents use on the host.",
    source: rpcSource("accounts/accounts.ts:203"),
  }),
  entry("rpc:accounts.selectCodexForTarget", "admin", {
    reason: "Switches the Codex account agents use on the host or in its WSL distributions.",
    source: rpcSource("accounts/accounts.ts:210"),
  }),
  entry("rpc:accounts.selectData", "admin", {
    reason: "Switches a data provider's account.",
    source: rpcSource("accounts/accounts.ts:161"),
  }),
  entry("rpc:accounts.setHostLaunchEnv", "admin", {
    reason:
      "Sets the account folders (CLAUDE_CONFIG_DIR, CODEX_HOME) the host gives every later Claude and terminal launch for a WSL distro; an agent's config folder decides what it runs. Refused only from the phone app.",
    source: rpcSource(
      "accounts/accounts.ts:97",
      "src/shared/agent-launch/startup/host-account-launch-env.ts:7",
    ),
  }),
  entry("rpc:accounts.subscribe", "read", {
    reason:
      "Streams the accounts list and usage to the caller; subscribing from a paired client keeps Orca's own usage polls running while it watches, and changes nothing else.",
    source: rpcSource(
      "accounts/account-subscription-method.ts:16",
      "src/main/runtime/rpc/methods/accounts/account-subscription-method.ts:86-88",
    ),
  }),
  entry("rpc:accounts.unsubscribe", "write", {
    reason:
      "Ends any subscription the runtime holds by its id, a terminal's or a chat's included, not only the caller's own: Orca does not check that the id belongs to the calling connection.",
    source: rpcSource(
      "accounts/accounts.ts:292",
      "src/main/runtime/construction/runtime-service-command-surface.ts:143",
      "src/main/runtime/client/runtime-subscription-registry.ts:109",
    ),
  }),
  entry("rpc:accounts.useClaudeResetGrant", "destructive", {
    reason:
      "Spends a rate-limit reset grant of the selected Claude account at Anthropic; a spent grant cannot be given back.",
    source: rpcSource(
      "accounts/claude-reset-grant-method.ts:5",
      "src/main/rate-limits/service/service-target-usage-read.ts:44",
    ),
  }),
];
