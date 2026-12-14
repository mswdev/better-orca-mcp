import { pathReach, type RpcParameterReach, selectorReach } from "../reach-row.js";

/** Where Orca declares the plugin methods' parameters. */
const PLUGIN_PARAMS = "src/shared/rpc-contract/plugins/plugins-params.ts";
/** Where Orca matches a development folder against the stored list. */
const LOADED_DEV_FOLDER = "src/main/plugins/development/plugin-dev-folders.ts:202";

/** The development methods whose `path` names a folder already loaded. */
const LOADED_DEV_FOLDER_METHODS = [
  "plugins.devEmit",
  "plugins.devHook",
  "plugins.devRequest",
  "plugins.devUnload",
];

const LOADED_FOLDER_ROWS: readonly RpcParameterReach[] = LOADED_DEV_FOLDER_METHODS.map((method) =>
  selectorReach(method, "path", {
    selector: "record",
    detail: "a development folder already loaded; Orca refuses any other path",
    source: LOADED_DEV_FOLDER,
  }),
);

const HOST_PATH_ROWS: readonly RpcParameterReach[] = [
  pathReach("plugins.devLoad", "path", {
    access: "run-in",
    scope: "host",
    detail: "a host folder whose plugin Orca loads in place and runs once approved",
    source: "src/main/plugins/development/plugin-dev-folders.ts:128",
  }),
  pathReach("plugins.install", "source.path", {
    access: "read",
    scope: "host",
    detail: "a host folder Orca copies the plugin from; the copy runs once approved",
    source: "src/main/plugins/installation/plugin-staged-install.ts:115",
  }),
  pathReach("plugins.open", "filePath", {
    access: "read",
    scope: "host",
    detail: "a host file the plugin's custom editor opens in the hidden plugin view",
    source: `${PLUGIN_PARAMS}:141`,
  }),
  pathReach("plugins.shotEditor", "filePath", {
    access: "write",
    scope: "host",
    detail:
      "a host file the plugin's custom editor opens; with inPlace the acts change the file, otherwise a copy",
    source: `${PLUGIN_PARAMS}:175`,
  }),
];

/** What the parameters of the runtime's plugin methods reach, by kind of row. */
export const RPC_PLUGIN_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...LOADED_FOLDER_ROWS,
  ...HOST_PATH_ROWS,
];
