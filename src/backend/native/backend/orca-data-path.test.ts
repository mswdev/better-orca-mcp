import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultOrcaUserDataPath } from "./orca-data-path.js";

describe("defaultOrcaUserDataPath", () => {
  it("uses the application support folder on macOS", () => {
    const path = defaultOrcaUserDataPath({ platform: "darwin", homeDirectory: "/path/to/home" });

    expect(path).toBe("/path/to/home/Library/Application Support/orca");
  });

  it("uses APPDATA on Windows", () => {
    const path = defaultOrcaUserDataPath({
      platform: "win32",
      homeDirectory: "/path/to/home",
      appData: "/path/to/appdata",
    });

    expect(path).toBe(join("/path/to/appdata", "orca"));
  });

  it("refuses Windows without APPDATA, naming the variable", () => {
    expect(() =>
      defaultOrcaUserDataPath({ platform: "win32", homeDirectory: "/path/to/home" }),
    ).toThrow(/APPDATA/);
  });

  it("uses XDG_CONFIG_HOME on Linux when it is set", () => {
    const path = defaultOrcaUserDataPath({
      platform: "linux",
      homeDirectory: "/path/to/home",
      xdgConfigHome: "/path/to/config",
    });

    expect(path).toBe("/path/to/config/orca");
  });

  it("uses ~/.config on Linux when XDG_CONFIG_HOME is unset or empty", () => {
    const unset = defaultOrcaUserDataPath({ platform: "linux", homeDirectory: "/path/to/home" });
    const empty = defaultOrcaUserDataPath({
      platform: "linux",
      homeDirectory: "/path/to/home",
      xdgConfigHome: "",
    });

    expect(unset).toBe("/path/to/home/.config/orca");
    expect(empty).toBe("/path/to/home/.config/orca");
  });

  it("reads this process's platform by default", () => {
    const path = defaultOrcaUserDataPath();

    expect(path.endsWith("orca")).toBe(true);
  });
});
