import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the device emulator (`emulator`): iOS simulators and Android emulators or devices that the runtime's own machine sees. Every method needs only Orca's `workspace` permission. Input sent to a device can do whatever its apps do, so it is `exec`, as the CLI rows are. */
export const RPC_EMULATOR_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:emulator.attach", "destructive", {
    reason:
      "Starts a device helper on the host and attaches a simulator or emulator to the worktree, which can boot it. Switching a worktree to another device shuts its previous device down when it is not an Android device and no other worktree holds it, as `emulator.shutdown` does; its apps lose what they had not saved.",
    source: rpcSource(
      "emulator/emulator.ts:49",
      "src/main/runtime/emulator/runtime-emulator-attach.ts:192-205",
      "src/main/emulator/emulator-bridge.ts:79-83,121-154",
      "src/main/emulator/emulator-start-lease-registry.ts:53-96",
    ),
  }),
  entry("rpc:emulator.availability", "read", {
    reason: "Reports whether the host can run simulators or emulators; it starts nothing.",
    source: rpcSource("emulator/emulator.ts:135"),
  }),
  entry("rpc:emulator.ax", "read", {
    reason:
      "Returns a device's accessibility tree; it never starts or boots a device. On Android, uiautomator writes the dump to the fixed scratch file /sdcard/window_dump.xml on the device before Orca reads it back; nothing else changes.",
    source: rpcSource(
      "emulator/emulator.ts:170",
      "src/main/emulator/emulator-bridge.ts:199,292-310",
      "src/main/emulator/android/android-capability-operations.ts:10,63",
    ),
  }),
  entry("rpc:emulator.button", "exec", {
    reason: "Presses a hardware button on the device.",
    source: rpcSource("emulator/emulator.ts:78"),
  }),
  entry("rpc:emulator.checkInput", "read", {
    reason: "Checks that the worktree's active simulator still takes input.",
    source: rpcSource("emulator/emulator.ts:92"),
  }),
  entry("rpc:emulator.exec", "exec", {
    reason:
      "Runs a caller command against the device: an adb shell line on Android, or serve-sim arguments on the host for iOS. A caller-written command is `exec` whatever it does, so this stays `exec` though a command can delete device data.",
    source: rpcSource(
      "emulator/emulator.ts:106",
      "src/main/emulator/android/android-input-commands.ts:135",
      "src/main/emulator/backends/ios-emulator-backend.ts:188",
    ),
  }),
  entry("rpc:emulator.gesture", "exec", {
    reason: "Sends a gesture to the device.",
    source: rpcSource("emulator/emulator.ts:64"),
  }),
  entry("rpc:emulator.install", "exec", {
    reason: "Installs an app from a path on the runtime's machine onto the device.",
    source: rpcSource("emulator/emulator.ts:149"),
  }),
  entry("rpc:emulator.kill", "destructive", {
    reason: "Stops the device helper; Orca's own CLI marks it destructive.",
    source: rpcSource("emulator/emulator.ts:113", "src/cli/specs/emulator.ts:77"),
  }),
  entry("rpc:emulator.launch", "exec", {
    reason: "Launches an app on the device.",
    source: rpcSource("emulator/emulator.ts:156"),
  }),
  entry("rpc:emulator.list", "read", {
    reason: "Lists the worktree's attached simulator and emulator sessions.",
    source: rpcSource("emulator/emulator.ts:42"),
  }),
  entry("rpc:emulator.listDevices", "read", {
    reason: "Lists the emulators and devices the host sees.",
    source: rpcSource("emulator/emulator.ts:142"),
  }),
  entry("rpc:emulator.listSimulators", "read", {
    reason: "Lists the host's simulators, shut down ones included.",
    source: rpcSource("emulator/emulator.ts:128"),
  }),
  entry("rpc:emulator.logcat", "exec", {
    reason:
      "Returns a one-shot logcat dump from the device. Each `filters` entry is appended unchecked to `adb logcat`'s command line, so an entry that is an option rather than a filter runs as one on the device.",
    source: rpcSource(
      "emulator/emulator.ts:177",
      "src/main/runtime/emulator/runtime-emulator-commands.ts:256-265",
      "src/main/emulator/android/android-logcat.ts:2-18",
      "src/main/emulator/android/android-capability-operations.ts:74-89",
      "src/shared/rpc-contract/emulator/emulator-params.ts:141-149",
    ),
  }),
  entry("rpc:emulator.permissions", "exec", {
    reason: "Grants or revokes an app's runtime permissions on the device.",
    source: rpcSource("emulator/emulator.ts:163"),
  }),
  entry("rpc:emulator.rotate", "exec", {
    reason: "Rotates the device.",
    source: rpcSource("emulator/emulator.ts:99"),
  }),
  entry("rpc:emulator.shutdown", "destructive", {
    reason: "Shuts the simulator or emulator down; Orca's own CLI marks it destructive.",
    source: rpcSource("emulator/emulator.ts:120", "src/cli/specs/emulator.ts:84"),
  }),
  entry("rpc:emulator.syncKeyboardLayout", "write", {
    reason: "Sets the active simulator's hardware keyboard layout to match the host's.",
    source: rpcSource("emulator/emulator.ts:85", "src/main/emulator/emulator-bridge.ts:179"),
  }),
  entry("rpc:emulator.tap", "exec", {
    reason: "Taps the device screen.",
    source: rpcSource("emulator/emulator.ts:57"),
  }),
  entry("rpc:emulator.type", "exec", {
    reason: "Types caller text on the device.",
    source: rpcSource("emulator/emulator.ts:71"),
  }),
  entry("rpc:emulator.unregisterActive", "write", {
    reason: "Forgets the worktree's active emulator; the device keeps running.",
    source: rpcSource("emulator/emulator.ts:184"),
  }),
];
