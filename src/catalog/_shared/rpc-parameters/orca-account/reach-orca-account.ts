import { type RpcParameterReach, valueReach } from "../reach-row.js";

/** What the parameters of the runtime's Orca account methods reach, by method, then by parameter. */
export const RPC_ORCA_ACCOUNT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  valueReach("orcaAccount.signIn.complete", "code", {
    kind: "secret",
    detail:
      "the one-time code of a sign-in this caller's owner key started; the host exchanges it with Orca Cloud together with the verifier only it holds",
    source: "src/main/orca-profiles/orca-server-sign-in-run.ts:105-130",
  }),
  valueReach("orcaAccount.signIn.start", "switchAccount", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "replaces the signed-in account; committing the switch revokes the replaced session with Orca Cloud",
    source: "src/main/orca-profiles/cloud-session/profile-cloud-session-commit.ts:116-139",
  }),
];
