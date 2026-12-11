/**
 * The environment the scripts run git with. Git reads many `GIT_*` variables that point it at
 * another repository (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, ...) or add
 * configuration (`GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_COUNT`, ...), and git exports some of them
 * to everything it starts: hooks, `git rebase -x`, `git bisect run`. A script started from one of
 * those and passing its own environment on would read or write that other repository instead of
 * the directory it names with `-C`. So git gets an allow-list, not the parent's environment.
 */

/**
 * Variables passed through to git, and why:
 *
 * - `PATH`, `HOME`, `XDG_CONFIG_HOME`, `TMPDIR`: finding git's own helpers, the operator's git
 *   configuration and a temp directory.
 * - The Windows equivalents, which git for Windows needs to start at all.
 * - The proxy variables in both spellings, for a fetch behind a proxy.
 * - The certificate variables, for a fetch through a proxy with its own certificate authority.
 *   `GIT_SSL_CAINFO` and `GIT_SSL_CAPATH` name only a certificate file or directory.
 */
export const GIT_ENVIRONMENT_ALLOW_LIST: readonly string[] = [
  "PATH",
  "HOME",
  "XDG_CONFIG_HOME",
  "TMPDIR",
  "SystemRoot",
  "windir",
  "ComSpec",
  "PATHEXT",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "APPDATA",
  "LOCALAPPDATA",
  "TEMP",
  "TMP",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "CURL_CA_BUNDLE",
  "GIT_SSL_CAINFO",
  "GIT_SSL_CAPATH",
];

/**
 * The allow-listed variables from `source`, plus `GIT_TERMINAL_PROMPT=0` so git fails instead of
 * waiting for a password nobody will type.
 *
 * @param source - The variables to pick from; the process's own by default.
 * @returns A new environment for a git child process.
 */
export function gitEnvironment(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const name of GIT_ENVIRONMENT_ALLOW_LIST) {
    const value = source[name];
    if (value !== undefined) {
      environment[name] = value;
    }
  }
  environment.GIT_TERMINAL_PROMPT = "0";
  return environment;
}
