import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Orca plugins (`plugins`). Every method but the list and the panel entry needs Orca's `host-admin` permission. Anything that loads, enables, invokes or renders a plugin runs its code on the host, so it is at least `exec`; a method that approves a plugin, or turns the plugin system on or off, is `admin`: a grant of permission to act, or a host setting. */
export const RPC_PLUGIN_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:plugins.catalogAdd", "admin", {
    reason:
      "Adds a plugin catalog: Orca runs git clone on a repository at an address the caller chooses. It accepts only an https or ssh address (owner/repo becomes a GitHub https address), refuses a user or host starting with `-`, passes the address after `--`, and limits git to the https and ssh transports. The repository lists plugins; nothing in it runs until one is installed and approved.",
    source: rpcSource(
      "plugins/plugin-install-methods.ts:159",
      "src/shared/plugins/installation/plugin-git-install-input.ts:46",
      "src/shared/plugins/installation/plugin-install-lockfile.ts:90",
      "src/shared/plugins/installation/plugin-git-arguments.ts:47",
      "src/main/plugins/installation/plugin-git-repository.ts:42",
    ),
  }),
  entry("rpc:plugins.catalogList", "admin", {
    reason: "Lists the saved plugin catalogs; needs host-admin.",
    source: rpcSource("plugins/plugin-install-methods.ts:149"),
  }),
  entry("rpc:plugins.catalogRemove", "destructive", {
    reason:
      "Removes a saved plugin catalog that the caller names; Orca's own CLI marks it destructive.",
    source: rpcSource(
      "plugins/plugin-install-methods.ts:169",
      "src/cli/specs/plugin-install.ts:100",
    ),
  }),
  entry("rpc:plugins.consent", "admin", {
    reason:
      "Approves a plugin's declared capabilities and enables it, which starts its worker code on the host: a grant of permission to act. The approval fingerprint is in the refusal Orca returns, so a caller can approve without a person.",
    source: rpcSource(
      "plugins/plugins.ts:95",
      "src/main/plugins/cli/plugin-cli-approval.ts:60-64,88",
    ),
  }),
  entry("rpc:plugins.devEmit", "exec", {
    reason: "Sends an event to a plugin's worker, which runs its code on the host.",
    source: rpcSource("plugins/plugin-dev-emit.ts:13"),
  }),
  entry("rpc:plugins.devHook", "exec", {
    reason: "Fires a hook in a plugin's worker, which runs its code on the host.",
    source: rpcSource("plugins/plugin-dev-emit.ts:32"),
  }),
  entry("rpc:plugins.devInspect", "write", {
    reason: "Opens DevTools for a plugin's panel frame in the Orca desktop app.",
    source: rpcSource("plugins/plugins.ts:213"),
  }),
  entry("rpc:plugins.devLoad", "admin", {
    reason:
      "Loads a plugin from a folder on the host as a development plugin and approves it, a grant of permission to act, which starts its code.",
    source: rpcSource("plugins/plugins.ts:158-175"),
  }),
  entry("rpc:plugins.devRequest", "exec", {
    reason: "Calls a handler in a plugin's panel code on the host.",
    source: rpcSource("plugins/plugin-dev-request.ts:9"),
  }),
  entry("rpc:plugins.devUnload", "write", {
    reason: "Stops and forgets a development plugin folder; the folder stays.",
    source: rpcSource("plugins/plugins.ts:178"),
  }),
  entry("rpc:plugins.getLogs", "admin", {
    reason:
      "Reads a plugin's worker log, which can hold anything the plugin printed; needs host-admin.",
    source: rpcSource("plugins/plugins.ts:257"),
  }),
  entry("rpc:plugins.install", "exec", {
    reason:
      "Installs a plugin from a catalog, a git repository or a host folder. The caller chooses the source, so a fetched bundle is not limited to a fixed service. Once approved, its code runs on the host.",
    source: rpcSource("plugins/plugin-install-methods.ts:85"),
  }),
  entry("rpc:plugins.invokeCommand", "exec", {
    reason: "Runs one of a plugin's commands with the caller's arguments.",
    source: rpcSource("plugins/plugins.ts:299"),
  }),
  entry("rpc:plugins.list", "read", {
    reason: "Lists the plugins, their state and what they contribute.",
    source: rpcSource("plugins/plugins.ts:87"),
  }),
  entry("rpc:plugins.open", "exec", {
    reason:
      "Opens a plugin's panel or custom editor in Orca's hidden plugin view, which runs the panel's code; the window is never shown.",
    source: rpcSource("plugins/plugin-view.ts:26"),
  }),
  entry("rpc:plugins.panelAction", "exec", {
    reason: "Runs an action in a plugin panel the caller opened.",
    source: rpcSource("plugins/plugins.ts:270"),
  }),
  entry("rpc:plugins.readPanelEntry", "admin", {
    reason:
      "Opens a plugin panel for the caller and returns its frame with a session token that authorizes the panel's host calls; whatever the panel may do, the token's holder may ask.",
    source: rpcSource(
      "plugins/plugins.ts:283",
      "src/shared/plugins/frames/plugin-frame-bridge.ts:91",
    ),
  }),
  entry("rpc:plugins.refresh", "write", {
    reason:
      "Rescans the plugin folders and reloads the plugin list; a new plugin runs only once approved.",
    source: rpcSource("plugins/plugins.ts:227"),
  }),
  entry("rpc:plugins.restart", "write", {
    reason: "Stops a plugin's worker so it starts again on its next use.",
    source: rpcSource("plugins/plugins.ts:238"),
  }),
  entry("rpc:plugins.setEnabled", "admin", {
    reason:
      "Turns a plugin on or off; turning it on approves it as plugins.consent does, a grant of permission to act, which starts its code.",
    source: rpcSource("plugins/plugins.ts:130"),
  }),
  entry("rpc:plugins.setSystemEnabled", "admin", {
    reason:
      "Turns Orca's plugin system on or off, a host setting that needs Orca's `host-admin` permission; on, every enabled plugin's code starts. It approves no plugin itself.",
    source: rpcSource("plugins/plugins.ts:195-209"),
  }),
  entry("rpc:plugins.shot", "exec", {
    reason:
      "Renders a plugin's panel in Orca's hidden plugin view, runs the given acts in it and returns the image.",
    source: rpcSource("plugins/plugin-view.ts:33"),
  }),
  entry("rpc:plugins.shotChrome", "exec", {
    reason:
      "Renders Orca's status bar or window where a plugin draws, in the hidden plugin view, and returns the image.",
    source: rpcSource("plugins/plugin-view.ts:47"),
  }),
  entry("rpc:plugins.shotEditor", "exec", {
    reason:
      "Opens a host file in a plugin's custom editor in the hidden plugin view, runs the given acts and returns the image; with inPlace the acts change the file itself. It stays `exec`, as `files.write` is: it writes a file, and removes nothing by name.",
    source: rpcSource(
      "plugins/plugin-view.ts:40",
      "src/shared/rpc-contract/plugins/plugins-params.ts:175",
    ),
  }),
  entry("rpc:plugins.shotReplay", "admin", {
    reason:
      "Renders a caller-given panel tree in Orca's hidden plugin view and returns the image; it never opens the plugin's panel or reaches its code. Needs host-admin.",
    source: rpcSource("plugins/plugin-view.ts:55"),
  }),
  entry("rpc:plugins.uninstall", "destructive", {
    reason:
      "Removes an installed plugin with its approval, settings and the data its panels stored; reinstalling does not bring the data back.",
    source: rpcSource(
      "plugins/plugin-install-methods.ts:119",
      "src/main/plugins/installation/plugin-uninstall.ts:32",
    ),
  }),
  entry("rpc:plugins.update", "exec", {
    reason: "Updates one or every installed plugin from its source; new code runs once approved.",
    source: rpcSource("plugins/plugin-install-methods.ts:100"),
  }),
];
