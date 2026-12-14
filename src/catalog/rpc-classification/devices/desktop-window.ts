import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the desktop window (`desktop`): showing Orca's own window on the host's desktop. */
export const RPC_DESKTOP_WINDOW_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:desktop.openWindowInBackground", "write", {
    reason:
      "Shows Orca's window on this host's desktop without taking the foreground, as `orca open` does; a host with no desktop, such as a headless server, answers that it opened nothing. Orca puts it behind its desktop-control permission, the grant that drives the desktop, so it is not read here.",
    source: rpcSource(
      "host-management/desktop-window.ts:4-13",
      "src/main/window/activation/background-window-open.ts:1-15",
    ),
  }),
];
