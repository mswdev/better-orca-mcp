import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { GIT_ENVIRONMENT_ALLOW_LIST, gitEnvironment } from "./git-environment.js";

describe("gitEnvironment", () => {
  it("keeps the allow-listed variables and turns off git's password prompt", () => {
    const source = {
      PATH: "/usr/bin",
      HOME: "/path/to/home",
      HTTPS_PROXY: "http://192.0.2.10:3128",
    };

    expect(gitEnvironment(source)).toEqual({ ...source, GIT_TERMINAL_PROMPT: "0" });
  });

  it("drops every variable git reads to choose a repository or add configuration", () => {
    const localVariables = execFileSync("git", ["rev-parse", "--local-env-vars"], {
      encoding: "utf8",
    })
      .split("\n")
      .filter((name) => name !== "");
    const source = Object.fromEntries(
      [
        ...localVariables,
        "GIT_CONFIG_GLOBAL",
        "GIT_CONFIG_SYSTEM",
        "GIT_EXEC_PATH",
        "GIT_SSH_COMMAND",
      ].map((name) => [name, "/path/to/elsewhere"]),
    );

    expect(localVariables).toEqual(
      expect.arrayContaining(["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]),
    );
    expect(gitEnvironment({ ...source, GIT_TERMINAL_PROMPT: "1" })).toEqual({
      GIT_TERMINAL_PROMPT: "0",
    });
  });

  it("allows no git variable other than the certificate locations", () => {
    const gitVariables = GIT_ENVIRONMENT_ALLOW_LIST.filter((name) => name.startsWith("GIT_"));

    expect(gitVariables).toEqual(["GIT_SSL_CAINFO", "GIT_SSL_CAPATH"]);
  });
});
