import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of `orca emulator`, one row per command path and alias. */
export const EMULATOR_ROWS: readonly ClassificationEntry[] = [
  entry("cli:emulator attach", "exec", {
    reason: "Starts a device helper and attaches the device to the worktree (emulator.attach).",
    source: "src/cli/specs/emulator.ts:18; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator ax", "read", {
    reason: "Dumps a device's accessibility tree (emulator.ax).",
    source: "src/cli/specs/emulator.ts:121; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator button", "exec", {
    reason: "Presses a hardware button on the device (emulator.button).",
    source: "src/cli/specs/emulator.ts:55; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator devices", "read", {
    reason: "Lists simulator and emulator devices (emulator.listDevices).",
    source: "src/cli/specs/emulator.ts:12; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator exec", "exec", {
    reason: "Runs a raw caller command against the device (emulator.exec).",
    source: "src/cli/specs/emulator.ts:69; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator gesture", "exec", {
    reason: "Sends a gesture to the device (emulator.gesture).",
    source: "src/cli/specs/emulator.ts:39; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator install", "exec", {
    reason: "Installs an APK from a path on the runtime's machine (emulator.install).",
    source: "src/cli/specs/emulator.ts:91; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator kill", "destructive", {
    reason: "Stops the device helper; Orca marks it destructive (emulator.kill).",
    source: "src/cli/specs/emulator.ts:76; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator launch", "exec", {
    reason: "Launches an Android app (emulator.launch).",
    source: "src/cli/specs/emulator.ts:98; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator list", "read", {
    reason: "Lists the worktree's attached emulator sessions (emulator.list).",
    source: "src/cli/specs/emulator.ts:6; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator logcat", "read", {
    reason: "Returns a one-shot logcat dump (emulator.logcat).",
    source: "src/cli/specs/emulator.ts:127; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator permissions", "exec", {
    reason: "Grants or revokes an app's runtime permissions on the device (emulator.permissions).",
    source: "src/cli/specs/emulator.ts:105; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator rotate", "exec", {
    reason: "Rotates the device (emulator.rotate).",
    source: "src/cli/specs/emulator.ts:62; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator shutdown", "destructive", {
    reason: "Shuts the simulator down; Orca marks it destructive (emulator.shutdown).",
    source: "src/cli/specs/emulator.ts:83; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator tap", "exec", {
    reason: "Taps the device screen (emulator.tap).",
    source: "src/cli/specs/emulator.ts:25; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator type", "exec", {
    reason: "Types caller text on the device (emulator.type).",
    source: "src/cli/specs/emulator.ts:32; src/cli/emulator/emulator.ts",
  }),
];
