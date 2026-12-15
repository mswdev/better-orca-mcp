import { type RpcParameterReach, valueReach } from "../reach-row.js";

/** What the parameters of a headless Orca server's lifecycle methods reach, by method, then by parameter. */
export const RPC_ORCAD_PARAMETER_REACH: readonly RpcParameterReach[] = [
  valueReach("orcad.terminalCensus", "releaseFinishedAutomationTerminals", {
    kind: "switch",
    raisesTo: "destructive",
    detail:
      "closes, with no grace and none kept, the terminal of every automation run no client used that has completed or whose shell is back at its prompt, ending its process",
    source:
      "src/main/runtime/integrations/automations/runtime-automation-controller.ts:63-65; src/main/automations/terminal-retention/run-terminal-retention.ts:52-149",
  }),
];
