import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The methods' handlers, with the check every one of them makes first. */
const BRIDGE_METHODS = "browser/desktop-browser-bridge.ts";

/** The bridge's registry: attachments, forwarded commands, uploads and downloads. */
const REGISTRY = "src/main/runtime/desktop-browser-bridge/desktop-browser-bridge-registry.ts";

/** Who may call: a paired desktop, on a managed SSH host that serves the bridge. */
const BRIDGE_CALLER =
  "Orca answers only a paired desktop on its authenticated socket, declaring the bridge capability, on a managed SSH host that serves the bridge.";

/** Classification of the desktop browser bridge (`desktopBrowserBridge`): a paired desktop lending its browser to the agents of a managed SSH host. */
export const RPC_DESKTOP_BROWSER_BRIDGE_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:desktopBrowserBridge.attach", "admin", {
    reason: `${BRIDGE_CALLER} Subscribing makes the caller this host's browser: every browser command the host's agents and command line send, with its parameters, goes to the newest attachment, which answers it, and older attachments wait until it detaches. Subscribing has that effect for as long as the stream stays open.`,
    source: rpcSource(
      `${BRIDGE_METHODS}:23-88`,
      `${REGISTRY}:1,67-117`,
      "src/main/orcad/host-lifecycle/orcad-lifecycle.ts:290",
    ),
  }),
  entry("rpc:desktopBrowserBridge.downloadAbort", "write", {
    reason: `${BRIDGE_CALLER} Drops a download the host expects from the caller's own attachment, so the agent command that started it gets no file.`,
    source: rpcSource(
      `${BRIDGE_METHODS}:135-146`,
      "src/main/runtime/desktop-browser-bridge/desktop-browser-bridge-host-downloads.ts:132-139",
    ),
  }),
  entry("rpc:desktopBrowserBridge.downloadWrite", "write", {
    reason: `${BRIDGE_CALLER} Writes the caller's bytes, in order, as a download the host expects from the caller's own attachment; the final piece saves them at the path the host's agent chose, replacing any file there.`,
    source: rpcSource(
      `${BRIDGE_METHODS}:122-134`,
      "src/main/runtime/desktop-browser-bridge/desktop-browser-bridge-host-downloads.ts:77-130",
    ),
  }),
  entry("rpc:desktopBrowserBridge.fileRead", "read", {
    reason: `${BRIDGE_CALLER} Returns a piece of a file on this host, only while an upload command forwarded to the caller's own attachment is waiting and only a file that command named.`,
    source: rpcSource(`${BRIDGE_METHODS}:111-121`, `${REGISTRY}:191-198`),
  }),
  entry("rpc:desktopBrowserBridge.result", "write", {
    reason: `${BRIDGE_CALLER} Answers a browser command forwarded to the caller's own attachment; the agent or command line that sent it receives the answer as its browser's result.`,
    source: rpcSource(`${BRIDGE_METHODS}:100-110`, `${REGISTRY}:220-244`),
  }),
  entry("rpc:desktopBrowserBridge.resultChunk", "write", {
    reason: `${BRIDGE_CALLER} Adds a piece of a large answer to a browser command forwarded to the caller's own attachment, which desktopBrowserBridge.result then delivers.`,
    source: rpcSource(`${BRIDGE_METHODS}:89-99`, `${REGISTRY}:211-218`),
  }),
];
