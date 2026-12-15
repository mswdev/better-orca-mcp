import { pathReach, type RpcParameterReach, selectorReach, valueReach } from "../reach-row.js";

/** Where Orca declares the accounts methods' parameters. */
const ACCOUNT_PARAMS = "src/shared/rpc-contract/accounts/accounts-params.ts";
/** Where Orca declares the Antigravity account methods' parameters. */
const ANTIGRAVITY_PARAMS = "src/shared/rpc-contract/accounts/antigravity-accounts-params.ts";
/** Where Orca declares the saved usage keys' and cookies' parameters. */
const USAGE_PARAMS = "src/shared/rpc-contract/accounts/usage-credentials-params.ts";

/** What a WSL distro parameter reaches, as the other WSL rows say. */
const WSL_DISTRO = "a WSL distro on the runtime's machine, which the call can start";

/** The accounts methods whose `wslDistro` names the distro the account lives in. */
const WSL_DISTRO_METHODS: Readonly<Record<string, string>> = {
  "accounts.addCodexFromHome": "wslDistro",
  "accounts.antigravityAddCurrent": "wslDistro",
  "accounts.antigravityList": "wslDistro",
  "accounts.antigravityReadCurrent": "wslDistro",
  "accounts.antigravityRemove": "target.wslDistro",
  "accounts.antigravityRename": "target.wslDistro",
  "accounts.antigravityReorder": "target.wslDistro",
  "accounts.antigravitySelect": "target.wslDistro",
  "accounts.beginClaudeSignIn": "wslDistro",
  "accounts.cancelClaudeSignIn": "wslDistro",
  "accounts.consumeCodexResetCredit": "expectedScope.target.wslDistro",
  "accounts.finishClaudeSignIn": "wslDistro",
  "accounts.selectCodexForTarget": "target.wslDistro",
};

/** The methods that save a provider's API key for reading its usage. */
const USAGE_KEY_METHODS = [
  "accounts.deepseekSaveApiKey",
  "accounts.minimaxSaveApiKey",
  "accounts.zcodePlanSaveApiKey",
];

const WSL_ROWS: readonly RpcParameterReach[] = Object.entries(WSL_DISTRO_METHODS).map(
  ([method, parameter]) =>
    selectorReach(method, parameter, {
      selector: "other-machine",
      detail: WSL_DISTRO,
      source: method.includes("antigravity") ? ANTIGRAVITY_PARAMS : ACCOUNT_PARAMS,
    }),
);

const SECRET_ROWS: readonly RpcParameterReach[] = [
  valueReach("accounts.antigravityChatApiKeySave", "apiKey", {
    kind: "secret",
    detail: "an Antigravity chat API key the runtime saves",
    source: `${ANTIGRAVITY_PARAMS}:93`,
  }),
  valueReach("accounts.antigravityChatSignInComplete", "callbackUrl", {
    kind: "secret",
    detail: "the sign-in's callback address, which carries its authorization code",
    source: `${ANTIGRAVITY_PARAMS}:87`,
  }),
  valueReach("accounts.hostSignInSubmitCode", "code", {
    kind: "secret",
    detail: "the code that completes a host sign-in",
    source: `${ACCOUNT_PARAMS}:217`,
  }),
  valueReach("accounts.minimaxSaveSessionCookie", "cookie", {
    kind: "secret",
    detail: "a MiniMax session cookie the runtime saves",
    source: `${USAGE_PARAMS}:14`,
  }),
  ...USAGE_KEY_METHODS.map((method) =>
    valueReach(method, "apiKey", {
      kind: "secret",
      detail: "a provider API key the runtime saves to read the account's usage",
      source: `${USAGE_PARAMS}:8`,
    }),
  ),
];

const PATH_AND_HOST_ROWS: readonly RpcParameterReach[] = [
  valueReach("accounts.list", "refreshUsage", {
    kind: "switch",
    raisesTo: "write",
    detail:
      "forces the full usage fetch, which saves a refreshed Gemini access token back into the Gemini CLI's credential file when the old one has expired",
    source:
      "src/main/runtime/rpc/methods/accounts/accounts.ts:182-183; src/main/rate-limits/service/service-account-refresh.ts:30-43; src/main/rate-limits/providers/gemini/gemini-usage-fetcher.ts:182-204",
  }),
  pathReach("accounts.addCodexFromHome", "sourceHome", {
    access: "read",
    scope: "host",
    detail: "a Codex home folder on the host, or in the named WSL distro, whose login Orca copies",
    source: `${ACCOUNT_PARAMS}:138`,
  }),
  pathReach("accounts.addDataFromHome", "sourceDataHome", {
    access: "read",
    scope: "host",
    detail: "a provider's data folder on the host whose login Orca copies",
    source: `${ACCOUNT_PARAMS}:15`,
  }),
  ...["claude", "terminal"].map((parameter) =>
    pathReach("accounts.setHostLaunchEnv", parameter, {
      access: "run-in",
      scope: "host",
      detail:
        "account folders (CLAUDE_CONFIG_DIR, CODEX_HOME) every later launch for the distro uses as its config home",
      source: "src/shared/agent-launch/startup/agent-launch-account-env.ts:37",
    }),
  ),
  selectorReach("accounts.setHostLaunchEnv", "wslDistro", {
    selector: "other-machine",
    detail: "the WSL distro on the runtime's machine whose later launches get the account folders",
    source: "src/shared/agent-launch/startup/host-account-launch-env.ts:7",
  }),
];

/** What the parameters of the runtime's accounts methods reach, by kind of row. */
export const RPC_ACCOUNT_PARAMETER_REACH: readonly RpcParameterReach[] = [
  ...WSL_ROWS,
  ...SECRET_ROWS,
  ...PATH_AND_HOST_ROWS,
];
