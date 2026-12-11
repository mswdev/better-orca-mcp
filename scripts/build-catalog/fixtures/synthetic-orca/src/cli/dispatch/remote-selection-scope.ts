// Stand-in for Orca's `ignoresRemoteSelection`.
export function ignoresRemoteSelection(commandPath: readonly string[]): boolean {
  return commandPath[0] === "account";
}
