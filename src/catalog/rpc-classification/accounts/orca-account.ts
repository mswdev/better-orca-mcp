import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of a headless Orca server's own Orca account (`orcaAccount`): its status, sign-in, organization and sign-out. */
export const RPC_ORCA_ACCOUNT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:orcaAccount.selectOrg", "admin", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Changes which organization of the signed-in account the server acts for, which changes the team policy it follows.",
    source: rpcSource(
      "orca-account.ts:75",
      "src/main/runtime/rpc/methods/orca-account.ts:75-80",
      "src/main/orca-profiles/orca-server-sign-in.ts:102-112",
    ),
  }),
  entry("rpc:orcaAccount.signIn.cancel", "write", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Cancels the caller's own sign-in; Orca refuses one another caller started.",
    source: rpcSource(
      "orca-account.ts:68",
      "src/main/runtime/rpc/methods/orca-account.ts:68-73",
      "src/main/runtime/caller-owned-sign-in-flows.ts:247-262",
      "src/main/runtime/caller-owned-sign-in-flows.ts:263-270",
    ),
  }),
  entry("rpc:orcaAccount.signIn.complete", "destructive", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Relays the code that finishes the caller's own sign-in, which signs the server in; when that sign-in is an account switch, committing it revokes the replaced session with Orca Cloud, so only a person can sign that account in again. Orca refuses a sign-in another caller started.",
    source: rpcSource(
      "orca-account.ts:60",
      "src/main/runtime/rpc/methods/orca-account.ts:60-66",
      "src/main/orca-profiles/orca-server-sign-in-run.ts:61-140",
      "src/main/runtime/caller-owned-sign-in-flows.ts:223-245",
      "src/main/runtime/caller-owned-sign-in-flows.ts:263-270",
      "src/main/orca-profiles/cloud-session/profile-cloud-session-commit.ts:107-139",
    ),
  }),
  entry("rpc:orcaAccount.signIn.start", "destructive", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Starts signing the server in to an Orca account, for the caller only; with `switchAccount` it replaces the signed-in account, and committing the switch revokes the replaced session with Orca Cloud, so only a person can sign that account in again. With `approveInBrowser` the sign-in finishes when a person approves it in a browser, with no further call, and a new such sign-in cancels one another caller left waiting.",
    source: rpcSource(
      "orca-account.ts:42",
      "src/main/runtime/rpc/methods/orca-account.ts:42-50",
      "src/main/orca-profiles/orca-server-sign-in.ts:77-84",
      "src/main/orca-profiles/orca-server-sign-in-run.ts:209-213",
      "src/main/runtime/caller-owned-sign-in-flows.ts:60-100",
      "src/main/orca-profiles/cloud-session/profile-cloud-session-commit.ts:107-139",
    ),
  }),
  entry("rpc:orcaAccount.signIn.wait", "admin", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Waits for the caller's own sign-in to change and returns its prompt or result; Orca refuses a sign-in another caller started.",
    source: rpcSource(
      "orca-account.ts:52",
      "src/main/runtime/rpc/methods/orca-account.ts:52-58",
      "src/main/runtime/caller-owned-sign-in-flows.ts:198-215",
      "src/main/runtime/caller-owned-sign-in-flows.ts:263-270",
    ),
  }),
  entry("rpc:orcaAccount.signOut", "destructive", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Signs the server out of its Orca account, removing the saved session, and stops its relay and cloud connector; any sign-in still waiting, whoever started it, is cancelled. Only a person can sign it in again.",
    source: rpcSource(
      "orca-account.ts:82",
      "src/main/runtime/rpc/methods/orca-account.ts:82-87",
      "src/main/orca-profiles/orca-server-sign-in.ts:120-129",
      "src/main/orca-profiles/orca-account-service.ts:205-211",
      "src/main/orcad/orcad-orca-account.ts:34-80",
    ),
  }),
  entry("rpc:orcaAccount.status", "read", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Returns whether the server is signed in to an Orca account, with its email, name, organizations and active organization, and how the server can seal credentials; it returns no token and changes nothing.",
    source: rpcSource(
      "orca-account.ts:35",
      "src/main/runtime/rpc/methods/orca-account.ts:35-40",
      "src/main/orca-profiles/orca-server-sign-in.ts:66-68",
      "src/main/orca-profiles/orca-account-server-status.ts:11-50",
      "src/main/orcad/orcad-orca-account.ts:34-80",
    ),
  }),
  entry("rpc:orcaAccount.subscribe", "read", {
    reason:
      "Only a headless Orca server answers it; elsewhere Orca refuses it. Subscribing sends the account status now and whenever it changes; each subscription gets its own id and replaces none, and it changes nothing else.",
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
