import { callerReach, type RpcParameterReach } from "../reach-row.js";

/** Where a paired device's account claim is saved on its row and its connection. */
const ACCOUNT_CLAIM = "src/main/runtime/rpc/server/runtime-rpc-mobile-devices.ts:220-238";
/** Where a desktop connection's installation tag is recorded and read. */
const INSTALLATION_TAG = "src/main/runtime/rpc/server/pairing/declared-desktop-clients.ts:31-115";

/** What the parameters of the host's own methods reach, by method, then by parameter. */
export const RPC_HOST_CAPABILITY_PARAMETER_REACH: readonly RpcParameterReach[] = [
  callerReach("host.declareAccount", "account", {
    detail:
      "can name any Orca account: Orca saves the unchecked claim on the device's paired row, and one matching the host's account makes the device's messages in a shared bot's chat count as the owner's",
    source: `${ACCOUNT_CLAIM}; src/main/bots/bot-typed-in-orca.ts:93-108`,
  }),
  callerReach("host.declareAccount", "clientInstanceId", {
    detail:
      "can name any desktop installation on the device's row: Orca names the phones that installation relays from this claim",
    source: `${ACCOUNT_CLAIM}; src/main/runtime/rpc/server/pairing/declared-desktop-clients.ts:51-64`,
  }),
  callerReach("host.declareClient", "clientInstanceId", {
    detail:
      "can name any desktop installation: the connection is then tagged as it, ending its reconnect grace and acting for it in a phone sync that names none",
    source: `${INSTALLATION_TAG}; src/main/runtime/rpc/server/runtime-rpc-mobile-devices.ts:247-252`,
  }),
  callerReach("host.peerDesktops", "clientInstanceId", {
    detail: "can name any desktop installation, which only leaves that one out of the list",
    source: INSTALLATION_TAG,
  }),
];
