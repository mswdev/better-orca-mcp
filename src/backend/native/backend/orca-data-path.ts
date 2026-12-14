import { homedir } from "node:os";
import { join } from "node:path";

/** What the default Orca data directory is derived from. */
export interface PlatformFacts {
  /** `process.platform`. */
  readonly platform: NodeJS.Platform;
  /** The user's home directory. */
  readonly homeDirectory: string;
  /** `APPDATA` (Windows). */
  readonly appData?: string;
  /** `XDG_CONFIG_HOME` (Linux and other Unix systems). */
  readonly xdgConfigHome?: string;
}

/** The directory name Orca's profile has under the platform's application-data directory. */
const ORCA_PROFILE_DIRECTORY = "orca";

/**
 * The Orca data directory the Orca CLI uses when `ORCA_USER_DATA_PATH` is unset: the packaged
 * app's own profile. The native backend reads the same saved pairings and the same local runtime
 * metadata as the CLI it runs beside, so both reach the same `local` runtime and the same paired
 * targets.
 *
 * Orca reference (pinned commit): `getPlatformUserDataPath` in
 * `src/cli/runtime/profile/metadata.ts`, which `getDefaultUserDataPath` falls back to.
 *
 * @param facts - The platform, home directory and the two variables Orca reads; this process's by
 *   default.
 * @returns The directory.
 * @throws Error on Windows when `APPDATA` is unset, naming the variable, as Orca does.
 * @example defaultOrcaUserDataPath({ platform: "linux", homeDirectory: "/path/to/home" }) // "/path/to/home/.config/orca"
 */
export function defaultOrcaUserDataPath(facts: PlatformFacts = processFacts()): string {
  if (facts.platform === "darwin") {
    return join(facts.homeDirectory, "Library", "Application Support", ORCA_PROFILE_DIRECTORY);
  }
  if (facts.platform === "win32") {
    if (!facts.appData) {
      throw new Error("APPDATA is not set, so Orca's data directory cannot be found");
    }
    return join(facts.appData, ORCA_PROFILE_DIRECTORY);
  }
  // Orca matches Electron's packaged userData path; an empty XDG_CONFIG_HOME counts as unset.
  return join(facts.xdgConfigHome || join(facts.homeDirectory, ".config"), ORCA_PROFILE_DIRECTORY);
}

/** This process's platform facts. */
function processFacts(): PlatformFacts {
  return {
    platform: process.platform,
    homeDirectory: homedir(),
    appData: process.env.APPDATA,
    xdgConfigHome: process.env.XDG_CONFIG_HOME,
  };
}
