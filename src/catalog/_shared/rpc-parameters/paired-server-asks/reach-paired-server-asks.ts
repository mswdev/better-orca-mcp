import { type RpcParameterReach, selectorReach } from "../reach-row.js";

/** What the parameters of the runtime's paired-server ask methods reach. */
export const RPC_PAIRED_SERVER_ASK_PARAMETER_REACH: readonly RpcParameterReach[] = [
  selectorReach("pairedServerAsks.setServerAccess", "environmentId", {
    selector: "other-machine",
    detail: "a paired server whose agents' access changes, and which the call then reaches",
    source:
      "src/main/runtime/orchestration/federation/paired-server-asks/paired-server-ask-decisions.ts:70-94",
  }),
];
