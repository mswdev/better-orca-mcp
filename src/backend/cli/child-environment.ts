/**
 * The environment of every Orca CLI process: an allow-list, never the server's whole environment.
 * Orca reads many variables to choose a runtime, a pairing or the caller's identity (see
 * `AMBIENT_SELECTION_VARIABLES`); copying only the variables below means none of them, and no
 * variable a later Orca adds, can reach the CLI.
 */

/** The variable that tells the Orca CLI where its data, and so its saved pairings, live. */
export const ORCA_USER_DATA_PATH_VARIABLE = "ORCA_USER_DATA_PATH";

/**
 * Variables copied from the server's environment, each for a reason:
 *
 * - `PATH`: the launcher is a shell script that runs `dirname`, `readlink` and `env bash`.
 * - `HOME`, `USERPROFILE`: Node's home directory on Unix and Windows; Orca's default data
 *   directory is under it.
 * - `APPDATA`, `XDG_CONFIG_HOME`: Orca's default data directory on Windows and Linux.
 * - `TMPDIR`, `TMP`, `TEMP`: the temporary directory.
 * - `LANG`, `LC_ALL`, `LC_CTYPE`, `TZ`: text encoding and the time zone of printed times.
 * - `SystemRoot`, `windir`, `ComSpec`, `PATHEXT`: needed to start any process on Windows.
 *
 * Deliberately left out: `NODE_OPTIONS` and `ORCA_NODE_OPTIONS` (they load code into the CLI),
 * `ELECTRON_RUN_AS_NODE` (the launcher sets it), `WSL_DISTRO_NAME` and `SHELL` (the caller's
 * context), and every `ORCA_*` variable.
 *
 * Orca reference (pinned commit): `getDefaultUserDataPath` in
 * `src/cli/runtime/profile/metadata.ts`; the launchers in `resources/linux/bin/orca-ide` and
 * `resources/darwin/bin/orca`.
 */
export const INHERITED_VARIABLES = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "XDG_CONFIG_HOME",
  "TMPDIR",
  "TMP",
  "TEMP",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "SystemRoot",
  "windir",
  "ComSpec",
  "PATHEXT",
] as const;

/** Where the child environment comes from. */
export interface ChildEnvironmentSource {
  /** The server's own environment, `process.env` in production. */
  readonly variables: Readonly<Record<string, string | undefined>>;
  /** `ORCA_USER_DATA_PATH` from configuration; when unset, Orca's own default applies. */
  readonly orcaUserDataPath?: string;
}

/**
 * Builds the environment for an Orca CLI process.
 *
 * @param source - The server's environment and the configured Orca data directory.
 * @returns Only the {@link INHERITED_VARIABLES} that are set, plus `ORCA_USER_DATA_PATH` from
 *   configuration. The server's own `ORCA_USER_DATA_PATH` is never copied.
 */
export function buildChildEnvironment(source: ChildEnvironmentSource): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const name of INHERITED_VARIABLES) {
    const value = source.variables[name];
    if (value !== undefined) {
      environment[name] = value;
    }
  }
  if (source.orcaUserDataPath !== undefined) {
    environment[ORCA_USER_DATA_PATH_VARIABLE] = source.orcaUserDataPath;
  }
  return environment;
}
