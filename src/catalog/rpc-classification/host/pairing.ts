import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of pairing (`pairing`): minting pairing offers, the paired-device registry and each paired device's own credentials and endpoints. Every row is `admin` or stricter: they mint, return or replace pairing material. */
export const RPC_PAIRING_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:pairing.createOffer", "admin", {
    reason:
      "Mints a pairing offer, a code and link a new phone or runtime pairs with, for this runtime's pairings (Orca gives the pairing administration this needs only to the owner's local command line). Before advertising a network address it widens the runtime's listener to the network, a change Orca does not undo; `relay` lets a phone offer use the relay; `rotate` revokes that creator's unused offers of the same kind, which no device has signed in with, so no device loses access; `grantDesktopControl` grants the new device desktop control; `address` is written into the link for the device to dial. `callerTerminalHandle` can name any terminal: Orca records the new device as created by the paired device that opened it.",
    source: rpcSource(
      "pairing/pairing.ts:49",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:60-64",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts:24-60",
      "src/main/runtime/rpc/server/pairing/pairing-offer-requests.ts:100-250",
      "src/main/runtime/rpc/server/pairing/mobile-pairing-offer-mint.ts:105-200",
      "src/main/runtime/rpc/server/pairing/device-registry.ts:120-131",
      "src/main/runtime/rpc/server/pairing/paired-terminal-creators.ts:36-43",
      "src/shared/remote-runtime/pairing/pairing-create-offer-contract.ts:7-27",
      "src/main/runtime/rpc/server/pairing/device-registry.ts:121-133",
    ),
  }),
  entry("rpc:pairing.delegatedMobileDevice.createOffer", "admin", {
    reason:
      "Mints a pairing offer to this host for a phone that a paired desktop relays here, chained to that phone's row and expiring after a set time; only such a phone can call it. It never widens the listener: it advertises a direct address only when the listener already answers off this host. `connectionMode` picks whether the offer may use the relay; minting can replace this phone's own unused offer.",
    source: rpcSource(
      "pairing/pairing.ts:200",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts:35-43",
      "src/shared/remote-runtime/pairing/delegated-phone-server-offer-contract.ts:12-21",
      "src/main/runtime/rpc/server/pairing/delegated-phone-server-offers.ts:26-80",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts:150-185",
    ),
  }),
  entry("rpc:pairing.delegatedMobileDevice.sync", "destructive", {
    reason:
      "A paired desktop sets the phones and clients it relays here: Orca creates a device row for each new `phones` entry, with a credential the desktop hands to that phone, and revokes the delegated devices of that desktop installation that the list leaves out, which then must pair again. `clientInstanceId` can name any desktop installation: Orca takes it over the one the connection declared and revokes that installation's phones under any paired row. Only a paired runtime device can call it.",
    source: rpcSource(
      "pairing/pairing.ts:187",
      "src/main/runtime/rpc/server/pairing/device-registry.ts:133-150",
      "src/main/runtime/rpc/server/pairing/delegated-mobile-devices.ts:40-150",
      "src/shared/remote-runtime/pairing/delegated-mobile-device-contract.ts:18-45",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-devices.ts:242-268",
    ),
  }),
  entry("rpc:pairing.exchangeTicket", "admin", {
    reason:
      "The calling paired device registers `deviceToken`, a token it generated, as the replacement for its pairing token; the old token is retired when the device first signs in with the new one. Only a paired device's own connection can call it.",
    source: rpcSource(
      "pairing/pairing.ts:149",
      "src/main/runtime/rpc/server/runtime-rpc-pairing-ticket-exchange.ts",
      "src/main/runtime/rpc/server/pairing/device-registry.ts:273",
      "src/shared/remote-runtime/pairing/ticket-exchange-contract.ts:1-22",
    ),
  }),
  entry("rpc:pairing.getDirectEndpoints", "admin", {
    reason:
      "Returns the network addresses this runtime's listener answers on, so a phone can reach it directly. Orca answers only a paired phone's own encrypted connection.",
    source: rpcSource(
      "pairing/pairing.ts:103",
      "src/main/runtime/rpc/server/runtime-rpc-device-dispatch.ts:99-102",
      "src/shared/remote-runtime/pairing/pairing-direct-endpoints-contract.ts:6-19",
    ),
  }),
  entry("rpc:pairing.getEndpoints", "admin", {
    reason:
      "Returns the relay endpoint of the calling phone's pairing, bringing up this runtime's relay connection for the request if it is idle; with `installReqId` it returns the state of the phone's credential install, and with `resumeConfirmReqId` it confirms the phone's resumed relay credential with the relay, which can renew it. Only a phone or relayed client paired here can call it.",
    source: rpcSource(
      "pairing/pairing.ts:91",
      "src/main/runtime/mobile-cloud-relay/desktop-relay-service.ts:149-190",
      "src/shared/remote-runtime/relay/mobile-relay-credential-contract.ts:30-78",
    ),
  }),
  entry("rpc:pairing.listDevices", "admin", {
    reason:
      "Lists the devices paired with this runtime: id, name, scope and when each was paired and last seen. Orca gives the pairing administration this needs only to the owner's local command line.",
    source: rpcSource(
      "pairing/pairing.ts:67",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:60-64",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts:24-33",
      "src/shared/remote-runtime/pairing/pairing-device-admin-contract.ts:5-24",
    ),
  }),
  entry("rpc:pairing.provisionRelay", "admin", {
    reason:
      "Saves a binding of the calling phone's device row to this runtime's relay and installs a relay credential for the phone from `newResumeTokenHash`, checked against `expectedCurrentHash`. Only a phone or relayed client paired here, not one set to local-only, can call it.",
    source: rpcSource(
      "pairing/pairing.ts:115",
      "src/main/runtime/mobile-cloud-relay/desktop-relay-service.ts:192-224",
      "src/shared/remote-runtime/relay/mobile-relay-credential-contract.ts:20-28",
    ),
  }),
  entry("rpc:pairing.registerDeviceKey", "admin", {
    reason:
      "The calling paired device adds a device row forked from its own pairing and keyed by `devicePublicKeyB64`, proved by a signature over this encrypted connection, so a client holding that key can sign in as that device; `ephemeral` marks the row short-lived. Only a paired device's own encrypted connection can call it.",
    source: rpcSource(
      "pairing/pairing.ts:127",
      "src/main/runtime/rpc/server/runtime-rpc-device-key-registration.ts:13-46",
      "src/main/runtime/rpc/server/runtime-rpc-device-dispatch.ts:87-97",
      "src/shared/remote-runtime/pairing/device-key-registration-contract.ts:5-14",
    ),
  }),
  entry("rpc:pairing.revokeDevice", "destructive", {
    reason:
      "Revokes a paired device by `deviceId`, ending its access to this runtime; only pairing it again restores it. Orca gives the pairing administration this needs only to the owner's local command line.",
    source: rpcSource(
      "pairing/pairing.ts:79",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:60-64",
      "src/main/runtime/rpc/server/runtime-rpc-mobile-pairing.ts:24-33",
      "src/shared/remote-runtime/pairing/pairing-device-admin-contract.ts:5-24",
    ),
  }),
];
