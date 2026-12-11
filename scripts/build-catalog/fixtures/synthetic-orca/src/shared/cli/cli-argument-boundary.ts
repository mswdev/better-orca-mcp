// Stand-in for Orca's global flag lists.
export const CLI_GLOBAL_VALUE_FLAGS: readonly string[] = ["pairing-code", "environment"];
export const CLI_GLOBAL_FLAGS: readonly string[] = ["help", "json", ...CLI_GLOBAL_VALUE_FLAGS];
export const CLI_BOOLEAN_FLAGS = new Set(["force", "help", "json", "tab"]);
