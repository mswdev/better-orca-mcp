import { tmpdir } from "node:os";
import { parse } from "node:path";

/** The Orca CLI's name on `PATH` on macOS and Windows. */
export const DEFAULT_CLI_NAME = "orca";

/**
 * The Orca CLI's name on `PATH` on Linux. Orca installs its launcher there as `orca-ide`, and a
 * bare `orca` on Linux is usually the GNOME screen reader, so it is never run.
 *
 * Orca reference (pinned commit): the launchers `resources/linux/bin/orca-ide` and
 * `resources/darwin/bin/orca`.
 */
export const LINUX_CLI_NAME = "orca-ide";

/**
 * Chooses the Orca CLI to run.
 *
 * @param configuredPath - `ORCA_CLI_PATH`, already validated as an absolute path, or `undefined`.
 * @param platform - The operating system, `process.platform` by default.
 * @returns The configured path, else `orca-ide` on Linux and `orca` elsewhere.
 */
export function resolveCliExecutable(
  configuredPath: string | undefined,
  platform: NodeJS.Platform = process.platform,
): string {
  if (configuredPath !== undefined) {
    return configuredPath;
  }
  return platform === "linux" ? LINUX_CLI_NAME : DEFAULT_CLI_NAME;
}

/**
 * The working directory every CLI process starts in: the root of the temporary directory's
 * filesystem. Orca reads the caller's directory to infer a repository, a parent worktree and
 * relative file paths (`resolveInvocationCwd` in `src/cli/index.ts`, `resolveCallerFilePath` in
 * `src/cli/arguments/caller-file-path.ts`), so the server's own directory would be ambient
 * selection. A filesystem root holds no repository and no Orca workspace.
 *
 * @returns An absolute path, such as `/` or `C:\`.
 */
export function neutralWorkingDirectory(): string {
  return parse(tmpdir()).root;
}
