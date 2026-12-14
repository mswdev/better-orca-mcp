import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** `--worktree` on an emulator read: which workspace's attached device, resolved by reads only. */
const EMULATOR_WORKTREE_REASON =
  "Names the workspace whose attached device is read, resolved by reads only (src/cli/emulator/emulator-command-target.ts:32-44).";

/** `--device` and `--emulator` on an emulator read: a device that must already be running. */
const EMULATOR_DEVICE_REASON =
  "Names a device that must already be running; nothing is booted or attached (src/cli/emulator/emulator-command-target.ts:70-78; src/main/emulator/emulator-bridge.ts:292-310; src/main/emulator/backends/android-emulator-backend.ts:161-175).";

/** Which `emulator ax` calls only read a device's accessibility tree. */
const EMULATOR_AX_RULE: ArgumentRule = {
  plainFlags: [
    { name: "device", reason: EMULATOR_DEVICE_REASON },
    { name: "emulator", reason: EMULATOR_DEVICE_REASON },
    { name: "worktree", reason: EMULATOR_WORKTREE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Which `emulator devices` calls only read: which workspace. */
const EMULATOR_DEVICES_RULE: ArgumentRule = {
  plainFlags: [{ name: "worktree", reason: EMULATOR_WORKTREE_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/** Which `emulator list` calls only read: which workspace. */
const EMULATOR_LIST_RULE: ArgumentRule = {
  plainFlags: [{ name: "worktree", reason: EMULATOR_WORKTREE_REASON }],
  otherFlags: [],
  otherwise: "write",
};

/** Which `emulator logcat` calls only read a dump of the device log. */
const EMULATOR_LOGCAT_RULE: ArgumentRule = {
  plainFlags: [
    { name: "device", reason: EMULATOR_DEVICE_REASON },
    { name: "emulator", reason: EMULATOR_DEVICE_REASON },
    {
      name: "lines",
      reason:
        "How many recent lines to dump; logcat runs with -d, so nothing is cleared (src/cli/emulator/emulator.ts:296; src/main/emulator/android/android-capability-operations.ts:82; src/main/emulator/android/android-logcat.ts:7-12).",
    },
    { name: "worktree", reason: EMULATOR_WORKTREE_REASON },
  ],
  otherFlags: [],
  otherwise: "write",
};

/** Classification of `orca emulator`, one row per command path and alias. */
export const EMULATOR_ROWS: readonly ClassificationEntry[] = [
  entry("cli:emulator attach", "destructive", {
    reason:
      "Starts a device helper and attaches the device to the worktree (emulator.attach). Switching a worktree to another device shuts its previous device down when it is not an Android device and no other worktree holds it, as `emulator.attach` does.",
    source:
      "src/cli/specs/emulator.ts:18; src/cli/emulator/emulator.ts:128-137; src/main/runtime/emulator/runtime-emulator-attach.ts:192-205; src/main/emulator/emulator-bridge.ts:79-83",
  }),
  entry("cli:emulator ax", "read", {
    reason: "Dumps a device's accessibility tree (emulator.ax).",
    source: "src/cli/specs/emulator.ts:121; src/cli/emulator/emulator.ts",
    argumentRule: EMULATOR_AX_RULE,
  }),
  entry("cli:emulator button", "exec", {
    reason: "Presses a hardware button on the device (emulator.button).",
    source: "src/cli/specs/emulator.ts:55; src/cli/emulator/emulator.ts",
  }),
  entry("cli:emulator devices", "read", {
    reason: "Lists simulator and emulator devices (emulator.listDevices).",
    source: "src/cli/specs/emulator.ts:12; src/cli/emulator/emulator.ts",
    argumentRule: EMULATOR_DEVICES_RULE,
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
    argumentRule: EMULATOR_LIST_RULE,
  }),
  entry("cli:emulator logcat", "read", {
    reason: "Returns a one-shot logcat dump (emulator.logcat).",
    source: "src/cli/specs/emulator.ts:127; src/cli/emulator/emulator.ts",
    argumentRule: EMULATOR_LOGCAT_RULE,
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
