import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of computer use (`computer`): driving app windows on the runtime's own desktop through Orca's computer-use helper. Every method but `capabilities` and `permissionsStatus` needs Orca's `desktop-control` permission, so none of those is read; a click or typed text can do whatever the app does, as the operator would. */
export const RPC_COMPUTER_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:computer.capabilities", "read", {
    reason:
      "Shows the computer-use provider's capabilities; it may start Orca's own computer-use helper process, which acts on nothing.",
    source: rpcSource(
      "computer/computer.ts:34",
      "src/main/computer/sidecar-transport/sidecar-client.ts:70",
    ),
  }),
  entry("rpc:computer.click", "exec", {
    reason: "Clicks in an app on the host's desktop; what the click does is up to the app.",
    source: rpcSource(
      "computer/computer.ts:102",
      "src/shared/rpc-contract/computer/computer-schemas-params.ts:20",
    ),
  }),
  entry("rpc:computer.drag", "exec", {
    reason: "Drags between points or elements in an app on the host's desktop.",
    source: rpcSource(
      "computer/computer.ts:129",
      "src/shared/rpc-contract/computer/computer-schemas-params.ts:20",
    ),
  }),
  entry("rpc:computer.getAppState", "exec", {
    reason:
      "Captures an app window's accessibility tree and a screenshot, which show whatever that app has on screen, and replaces the element list and tree-diff baseline that later actions on that app use; `restoreWindow` restores a minimised window, which drives the desktop.",
    source: rpcSource(
      "computer/computer.ts:93",
      "src/shared/rpc-contract/computer/computer-schemas-params.ts:35",
      "src/main/computer/computer-snapshot-tree-diff.ts:153",
    ),
  }),
  entry("rpc:computer.hotkey", "destructive", {
    reason:
      "Presses a key combination in an app; with `allowSystemShortcut` the host stops refusing system shortcuts, so it can empty the Trash, log out or quit the app.",
    source: rpcSource(
      "computer/computer.ts:156",
      "src/main/computer/action-contracts/computer-blocked-key-combos.ts:166",
      "src/main/computer/action-contracts/computer-blocked-key-combos.ts:43",
    ),
  }),
  entry("rpc:computer.launchApp", "exec", {
    reason: "Starts or brings forward any installed app on the host.",
    source: rpcSource(
      "computer/computer.ts:75",
      "src/main/computer/sidecar-transport/sidecar-client.ts:74",
    ),
  }),
  entry("rpc:computer.listApps", "exec", {
    reason:
      "Lists the host's running apps; a read, but Orca puts it behind its desktop-control permission, the grant that drives the desktop, so it is not read here.",
    source: rpcSource(
      "computer/computer.ts:43",
      "src/main/computer/sidecar-transport/sidecar-client.ts:66",
    ),
  }),
  entry("rpc:computer.listWindows", "exec", {
    reason:
      "Lists an app's windows and their titles; a read, but Orca puts it behind its desktop-control permission, the grant that drives the desktop, so it is not read here.",
    source: rpcSource(
      "computer/computer.ts:84",
      "src/main/computer/sidecar-transport/sidecar-client.ts:80",
    ),
  }),
  entry("rpc:computer.pasteText", "exec", {
    reason: "Pastes caller text into an app, which in a terminal app can run it as a command.",
    source: rpcSource(
      "computer/computer.ts:165",
      "src/main/computer/action-contracts/computer-sidecar-paste-validation.ts:3",
    ),
  }),
  entry("rpc:computer.performSecondaryAction", "exec", {
    reason: "Performs an accessibility action on an element of an app, such as opening its menu.",
    source: rpcSource(
      "computer/computer.ts:111",
      "src/shared/rpc-contract/computer/computer-schemas-params.ts:20",
    ),
  }),
  entry("rpc:computer.permissions", "admin", {
    reason: "Opens the host's computer-use permission setup, an operating system privacy setting.",
    source: rpcSource(
      "computer/computer.ts:52",
      "src/main/computer/macos-permissions/macos-computer-use-permissions.ts",
    ),
  }),
  entry("rpc:computer.permissionsStatus", "read", {
    reason:
      "Reports whether the host has granted computer use its operating system permissions; on macOS it may start Orca's bundled helper to check, which changes nothing.",
    source: rpcSource(
      "computer/computer.ts:64",
      "src/main/computer/macos-permissions/macos-computer-use-permission-status-gate.ts:168",
    ),
  }),
  entry("rpc:computer.pressKey", "destructive", {
    reason:
      "Presses a key in an app; with `allowSystemShortcut` the host stops refusing system shortcuts, so it can empty the Trash, log out or quit the app.",
    source: rpcSource(
      "computer/computer.ts:147",
      "src/main/computer/action-contracts/computer-blocked-key-combos.ts:166",
      "src/main/computer/action-contracts/computer-blocked-key-combos.ts:43",
    ),
  }),
  entry("rpc:computer.scroll", "exec", {
    reason: "Scrolls in an app on the host's desktop.",
    source: rpcSource(
      "computer/computer.ts:120",
      "src/shared/rpc-contract/computer/computer-schemas-params.ts:20",
    ),
  }),
  entry("rpc:computer.setValue", "exec", {
    reason: "Sets the value of an app element, such as a text field or a checkbox.",
    source: rpcSource(
      "computer/computer.ts:174",
      "src/shared/rpc-contract/computer/computer-schemas-params.ts:20",
    ),
  }),
  entry("rpc:computer.typeText", "exec", {
    reason: "Types caller text into an app, which in a terminal app can run it as a command.",
    source: rpcSource(
      "computer/computer.ts:138",
      "src/shared/rpc-contract/computer/computer-schemas-params.ts:20",
    ),
  }),
];
