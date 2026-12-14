import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the methods that sign this host in to an Orca account on behalf of a client (`orcaAccount`): its status, sign-in, organization and sign-out. */
export const RPC_ORCA_ACCOUNT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:orcaAccount.selectOrg", "admin", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Changes which organization of the signed-in account this host acts for, which changes the team policy it follows.",
    source: rpcSource(
      "orca-account.ts:75",
      "src/main/runtime/rpc/methods/orca-account.ts:75-80",
      "src/main/orca-profiles/orca-server-sign-in.ts:102-112",
    ),
  }),
  entry("rpc:orcaAccount.signIn.cancel", "admin", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Cancels a sign-in and answers its state. Orca waits at most ten seconds for the sign-in to end; when it has not ended by then, the answer still holds the sign-in's prompt, which can be the approval page's address and the code shown on it, so the method is `admin` like the wait. The gate also removes both from the answer. Orca refuses a sign-in started under another owner key; every local command-line caller shares one key and each paired device has its own, so any local caller reaches a sign-in another local caller started.",
    source: rpcSource(
      "orca-account.ts:68",
      "src/main/runtime/rpc/methods/orca-account.ts:68-73",
      "src/main/runtime/caller-owned-sign-in-flows.ts:19,247-262",
      "src/main/runtime/caller-owned-sign-in-flows.ts:263-270",
      "src/main/runtime/rpc/callers/rpc-caller-identity.ts:48-57",
      "src/main/orca-profiles/orca-server-sign-in.ts:98-100",
      "src/shared/orca-account-server-sign-in.ts:52-59,73,81-89",
    ),
  }),
  entry("rpc:orcaAccount.signIn.complete", "destructive", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Relays the code that finishes a sign-in, which signs this host in; when that sign-in is an account switch, committing it revokes the replaced session with Orca Cloud, so only a person can sign that account in again. Orca refuses a sign-in started under another owner key; every local command-line caller shares one key and each paired device has its own, so any local caller reaches a sign-in another local caller started.",
    source: rpcSource(
      "orca-account.ts:60",
      "src/main/runtime/rpc/methods/orca-account.ts:60-66",
      "src/main/orca-profiles/orca-server-sign-in-run.ts:61-140",
      "src/main/runtime/caller-owned-sign-in-flows.ts:223-245",
      "src/main/runtime/caller-owned-sign-in-flows.ts:263-270",
      "src/main/orca-profiles/cloud-session/profile-cloud-session-commit.ts:107-139",
      "src/main/runtime/rpc/callers/rpc-caller-identity.ts:48-57",
    ),
  }),
  entry("rpc:orcaAccount.signIn.start", "destructive", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Starts signing this host in to an Orca account, under the caller's owner key; with `switchAccount` it replaces the signed-in account, and committing the switch revokes the replaced session with Orca Cloud, so only a person can sign that account in again. With `approveInBrowser` the sign-in finishes when a person approves it in a browser, with no further call, and a new such sign-in cancels one left waiting under another owner key.",
    source: rpcSource(
      "orca-account.ts:42",
      "src/main/runtime/rpc/methods/orca-account.ts:42-50",
      "src/main/orca-profiles/orca-server-sign-in.ts:77-84",
      "src/main/orca-profiles/orca-server-sign-in-run.ts:209-213",
      "src/main/runtime/caller-owned-sign-in-flows.ts:60-100",
      "src/main/orca-profiles/cloud-session/profile-cloud-session-commit.ts:107-139",
      "src/main/startup/agent-accounts/main-process-account-services.ts:62-68",
      "src/main/runtime/rpc/callers/rpc-caller-identity.ts:48-57",
    ),
  }),
  entry("rpc:orcaAccount.signIn.wait", "admin", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Waits for a sign-in to change and returns its prompt or result. Orca refuses a sign-in started under another owner key; every local command-line caller shares one key and each paired device has its own, so any local caller reaches a sign-in another local caller started.",
    source: rpcSource(
      "orca-account.ts:52",
      "src/main/runtime/rpc/methods/orca-account.ts:52-58",
      "src/main/runtime/caller-owned-sign-in-flows.ts:198-215",
      "src/main/runtime/caller-owned-sign-in-flows.ts:263-270",
      "src/main/runtime/rpc/callers/rpc-caller-identity.ts:48-57",
    ),
  }),
  entry("rpc:orcaAccount.signOut", "destructive", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Signs this host out of its Orca account, removing the saved session, and cancels any sign-in still waiting, whoever started it, and stops this host's relay and cloud connector. Only a person can sign it in again.",
    source: rpcSource(
      "orca-account.ts:82",
      "src/main/runtime/rpc/methods/orca-account.ts:82-87",
      "src/main/orca-profiles/orca-server-sign-in.ts:120-129",
      "src/main/orca-profiles/orca-account-service.ts:205-211",
      "src/main/orcad/orcad-orca-account.ts:34-80",
      "src/main/startup/agent-accounts/main-process-account-services.ts:62-68",
      "src/main/startup/desktop-orca-account-service.ts:21-41",
    ),
  }),
  entry("rpc:orcaAccount.status", "read", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Returns whether this host is signed in to an Orca account, with its email, name, organizations and active organization, and how it can seal credentials; it returns no token and changes nothing.",
    source: rpcSource(
      "orca-account.ts:35",
      "src/main/runtime/rpc/methods/orca-account.ts:35-40",
      "src/main/orca-profiles/orca-server-sign-in.ts:66-68",
      "src/main/orca-profiles/orca-account-server-status.ts:11-50",
      "src/main/orcad/orcad-orca-account.ts:34-80",
      "src/main/startup/agent-accounts/main-process-account-services.ts:62-68",
    ),
  }),
  entry("rpc:orcaAccount.subscribe", "read", {
    reason:
      "Answered by a headless Orca server and by the desktop app, which a paired client may sign in too. Subscribing sends the account status now and whenever it changes; each subscription gets its own id and replaces none, and it changes nothing else.",
    source: rpcSource("orca-account.ts:89", "src/main/runtime/rpc/methods/orca-account.ts:89-110"),
  }),
  entry("rpc:orcaAccount.unsubscribe", "write", {
    reason:
      "Ends a subscription by id through the runtime's subscription registry, which checks no owner: any registered subscription of any kind can be ended, whoever opened it.",
    source: rpcSource(
      "orca-account.ts:112",
      "src/main/runtime/rpc/methods/orca-account.ts:112-120",
      "src/main/runtime/construction/runtime-service-command-surface.ts:27",
    ),
  }),
];
