import {
  type ArgumentRule,
  type ClassificationEntry,
  entry,
  self,
} from "../../classification-row.js";

/** `plugin catalog list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const PLUGIN_CATALOG_LIST_RULE: ArgumentRule = {
  plainFlags: [],
  otherFlags: [],
  otherwise: "write",
};

/** `plugin list` takes no flags of its own; any flag a later Orca adds is not trusted. */
const PLUGIN_LIST_RULE: ArgumentRule = { plainFlags: [], otherFlags: [], otherwise: "write" };

/** Which `plugin logs` calls only read: which plugin. */
const PLUGIN_LOGS_RULE: ArgumentRule = {
  plainFlags: [
    {
      name: "plugin",
      reason:
        "The plugin whose buffered log lines are read; reading drains nothing (src/cli/plugins/plugin-runtime.ts:220-223; src/main/plugins/logging/plugin-log-buffer.ts:29-33).",
    },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca plugin`, one row per command path and alias. */
export const PLUGINS_ROWS: readonly ClassificationEntry[] = [
  entry("cli:plugin catalog add", "admin", {
    reason:
      "Adds a plugin catalog, a source of installable code, to the host (plugins.catalogAdd, host-admin).",
    source: "src/cli/specs/plugin-install.ts:81; src/cli/plugins/plugin-install.ts",
  }),
  entry("cli:plugin catalog list", "read", {
    reason: "Lists the host's plugin catalogs (plugins.catalogList).",
    source: "src/cli/specs/plugin-install.ts:71; src/cli/plugins/plugin-install.ts",
    argumentRule: PLUGIN_CATALOG_LIST_RULE,
  }),
  entry("cli:plugin catalog remove", "destructive", {
    reason: "Alias of plugin catalog rm.",
    source:
      "src/cli/specs/plugin-install.ts:98; src/cli/plugins/plugin-install.ts (alias of plugin catalog rm)",
  }),
  entry("cli:plugin catalog rm", "destructive", {
    reason: "Removes a plugin catalog; Orca marks it destructive (plugins.catalogRemove).",
    source: "src/cli/specs/plugin-install.ts:98; src/cli/plugins/plugin-install.ts",
  }),
  self("cli:plugin check", {
    reason: "Runs a plugin's code unsandboxed on this machine.",
    source:
      "src/cli/specs/plugin.ts:68; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)",
  }),
  self("cli:plugin create", {
    reason: "Scaffolds a plugin folder on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:21; src/cli/specs/plugin.ts:14",
  }),
  entry("cli:plugin dev emit", "exec", {
    reason: "Fires a caller event at a plugin's worker, which runs its code (plugins.devEmit).",
    source: "src/cli/specs/plugin.ts:274; src/cli/plugins/plugin-dev-emit.ts",
  }),
  entry("cli:plugin dev hook", "exec", {
    reason: "Runs a hook through a plugin's worker (plugins.devHook).",
    source: "src/cli/specs/plugin-dev-request.ts:6; src/cli/plugins/plugin-dev-emit.ts",
  }),
  entry("cli:plugin dev inspect", "write", {
    reason: "Opens DevTools for a plugin's panels (plugins.devInspect).",
    source: "src/cli/specs/plugin.ts:262; src/cli/plugins/plugin-runtime.ts",
  }),
  entry("cli:plugin dev load", "exec", {
    reason: "Loads a plugin folder on the selected runtime and runs its code (plugins.devLoad).",
    source: "src/cli/specs/plugin.ts:233; src/cli/plugins/plugin-runtime.ts",
  }),
  entry("cli:plugin dev reload", "exec", {
    reason: "Reloads development plugins, running their code (plugins.devLoad, plugins.refresh).",
    source: "src/cli/specs/plugin.ts:250; src/cli/plugins/plugin-runtime.ts",
  }),
  entry("cli:plugin dev request", "exec", {
    reason: "Calls a plugin worker's handler with caller data (plugins.devRequest).",
    source: "src/cli/specs/plugin-dev-request.ts:22; src/cli/plugins/plugin-dev-request.ts",
  }),
  entry("cli:plugin dev unload", "write", {
    reason: "Removes a development folder from Orca (plugins.devUnload).",
    source: "src/cli/specs/plugin.ts:293; src/cli/plugins/plugin-runtime.ts",
  }),
  entry("cli:plugin dev watch", "exec", {
    reason:
      "Loads and runs a plugin folder's code on the target (plugins.devLoad); on a remote target its folder is a path there and --check is refused, and --shot is a local path the gate handles.",
    source:
      "src/cli/specs/plugin.ts:207; src/cli/plugins/dev-watch/plugin-dev-watch.ts:117; src/cli/plugins/dev-watch/plugin-dev-watch.ts:128; src/cli/plugins/plugin-runtime.ts:89; src/cli/plugins/plugin-runtime.ts:154",
  }),
  entry("cli:plugin disable", "write", {
    reason: "Disables a plugin (plugins.setEnabled).",
    source: "src/cli/specs/plugin.ts:161; src/cli/plugins/plugin-runtime.ts",
  }),
  entry("cli:plugin enable", "exec", {
    reason: "Enables a plugin, which runs its code (plugins.setEnabled).",
    source: "src/cli/specs/plugin.ts:148; src/cli/plugins/plugin-runtime.ts",
  }),
  self("cli:plugin inspect", {
    reason: "Reads a plugin folder on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:21; src/cli/specs/plugin.ts:96",
  }),
  entry("cli:plugin install", "exec", {
    reason: "Installs plugin code from a catalog, a Git repository or a folder (plugins.install).",
    source: "src/cli/specs/plugin-install.ts:18; src/cli/plugins/plugin-install.ts",
  }),
  entry("cli:plugin list", "read", {
    reason: "Lists the host's plugins (plugins.list).",
    source: "src/cli/specs/plugin.ts:129; src/cli/plugins/plugin-runtime.ts",
    argumentRule: PLUGIN_LIST_RULE,
  }),
  entry("cli:plugin logs", "read", {
    reason: "Prints a plugin's recent log lines (plugins.getLogs).",
    source: "src/cli/specs/plugin.ts:139; src/cli/plugins/plugin-runtime.ts",
    argumentRule: PLUGIN_LOGS_RULE,
  }),
  entry("cli:plugin open", "exec", {
    reason: "Shows a plugin's panel or editor, which runs the plugin's code (plugins.open).",
    source: "src/cli/specs/plugin-view.ts:7; src/cli/plugins/view/plugin-view.ts",
  }),
  self("cli:plugin release-entry", {
    reason: "Reads a plugin folder's git state on this machine.",
    source:
      "src/cli/specs/plugin.ts:109; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)",
  }),
  entry("cli:plugin restart", "write", {
    reason: "Stops a plugin's worker; its next use starts it again (plugins.restart).",
    source: "src/cli/specs/plugin.ts:194; src/cli/plugins/plugin-runtime.ts",
  }),
  self("cli:plugin shot", {
    reason:
      "Writes the picture on the machine running this server on every call, to --out or a default shots folder; it also runs the plugin's code to draw it.",
    source:
      "src/cli/specs/plugin-view.ts:26; src/cli/plugins/view/plugin-view.ts:241; src/cli/plugins/view/plugin-view.ts:280",
  }),
  entry("cli:plugin system off", "admin", {
    reason: "Turns plugins off for the whole host (plugins.setSystemEnabled).",
    source: "src/cli/specs/plugin.ts:183; src/cli/plugins/plugin-runtime.ts",
  }),
  entry("cli:plugin system on", "exec", {
    reason: "Turns plugins on for the host, starting their code (plugins.setSystemEnabled).",
    source: "src/cli/specs/plugin.ts:172; src/cli/plugins/plugin-runtime.ts",
  }),
  self("cli:plugin test", {
    reason: "Runs a plugin's tests unsandboxed on this machine.",
    source:
      "src/cli/specs/plugin.ts:53; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)",
  }),
  self("cli:plugin types", {
    reason: "Writes plugin typings into a folder on this machine.",
    source:
      "src/cli/specs/plugin.ts:39; src/cli/plugins/plugin-cli-output.ts:24 (resolveLocalPluginPath)",
  }),
  entry("cli:plugin uninstall", "destructive", {
    reason:
      "Removes an installed plugin and deletes its saved data and storage, which cannot be brought back (plugins.uninstall).",
    source:
      "src/cli/specs/plugin-install.ts:60; src/main/runtime/rpc/methods/plugins/plugin-install-methods.ts:119; src/main/plugins/installation/plugin-removal.ts:49; src/main/startup/plugin-startup/main-process-plugin-rpc.ts:38",
  }),
  entry("cli:plugin update", "exec", {
    reason: "Updates installed plugin code (plugins.update).",
    source: "src/cli/specs/plugin-install.ts:41; src/cli/plugins/plugin-install.ts",
  }),
  self("cli:plugin validate", {
    reason: "Checks a plugin folder on this machine.",
    source: "src/cli/dispatch/remote-selection-scope.ts:21; src/cli/specs/plugin.ts:83",
  }),
];
