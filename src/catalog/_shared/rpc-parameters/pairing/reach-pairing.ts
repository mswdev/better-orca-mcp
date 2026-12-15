import { callerReach, type RpcParameterReach, selectorReach, valueReach } from "../reach-row.js";

/** What the parameters of the runtime's pairing methods reach, by method, then by parameter. */
export const RPC_PAIRING_PARAMETER_REACH: readonly RpcParameterReach[] = [
  callerReach("pairing.createOffer", "callerTerminalHandle", {
    detail:
      "can name any terminal: Orca records the new device as created by the paired device that opened it, and rotation then revokes that device's unused offers",
    source: "src/main/runtime/rpc/server/pairing/paired-terminal-creators.ts:36-43",
  }),
  callerReach("pairing.delegatedMobileDevice.sync", "clientInstanceId", {
    detail:
      "can name any desktop installation: Orca takes it over the one the connection declared and revokes that installation's delegated phones the list leaves out, under any paired row",
    source:
      "src/main/runtime/rpc/server/runtime-rpc-mobile-devices.ts:242-268; src/main/runtime/rpc/server/pairing/delegated-mobile-devices.ts:123-141",
  }),
  valueReach("pairing.exchangeTicket", "deviceToken", {
    kind: "secret",
    detail:
      "a token the client generated to replace its pairing token; Orca saves only its hash, and only for an unexchanged pairing ticket inside its window",
    source: "src/main/runtime/rpc/server/pairing/pairing-ticket-exchange.ts:44-87",
  }),
  selectorReach("pairing.revokeDevice", "deviceId", {
    selector: "record",
    detail: "a device paired with this runtime, which loses its access",
    source: "src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts:28",
  }),
];
