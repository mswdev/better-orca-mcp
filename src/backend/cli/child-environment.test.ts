import { describe, expect, it } from "vitest";
import { AMBIENT_SELECTION_VARIABLES } from "../ambient-variables.js";
import {
  buildChildEnvironment,
  INHERITED_VARIABLES,
  ORCA_USER_DATA_PATH_VARIABLE,
} from "./child-environment.js";

/** A server environment with every ambient selection variable set to a fake value. */
function environmentWithEveryAmbientVariable(): Record<string, string> {
  const variables: Record<string, string> = { PATH: "/usr/bin", HOME: "/path/to/home" };
  for (const name of AMBIENT_SELECTION_VARIABLES) {
    variables[name] = `fake-${name.toLowerCase()}`;
  }
  return variables;
}

describe("buildChildEnvironment", () => {
  it("passes none of the ambient selection variables to the CLI", () => {
    const variables = environmentWithEveryAmbientVariable();

    const environment = buildChildEnvironment({ variables });

    for (const name of AMBIENT_SELECTION_VARIABLES) {
      expect(environment).not.toHaveProperty(name);
    }
    expect(environment).toEqual({ PATH: "/usr/bin", HOME: "/path/to/home" });
  });

  it("never inherits an ambient selection variable by allow-list", () => {
    const inherited: readonly string[] = INHERITED_VARIABLES;

    const overlap = AMBIENT_SELECTION_VARIABLES.filter((name) => inherited.includes(name));

    expect(overlap).toEqual([]);
  });

  it("drops code-loading and caller-context variables", () => {
    const variables = {
      NODE_OPTIONS: "--require /path/to/hook.js",
      ORCA_NODE_OPTIONS: "--require /path/to/hook.js",
      ELECTRON_RUN_AS_NODE: "1",
      WSL_DISTRO_NAME: "Ubuntu",
      SHELL: "/bin/zsh",
      ORCA_SOMETHING_NEW: "x",
    };

    const environment = buildChildEnvironment({ variables });

    expect(environment).toEqual({});
  });

  it("sets ORCA_USER_DATA_PATH only from configuration", () => {
    const variables = { [ORCA_USER_DATA_PATH_VARIABLE]: "/path/to/ambient/orca" };

    const unset = buildChildEnvironment({ variables });
    const configured = buildChildEnvironment({
      variables,
      orcaUserDataPath: "/path/to/data/orca",
    });

    expect(unset).toEqual({});
    expect(configured).toEqual({ [ORCA_USER_DATA_PATH_VARIABLE]: "/path/to/data/orca" });
  });

  it("copies every allow-listed variable that is set", () => {
    const variables = Object.fromEntries(INHERITED_VARIABLES.map((name) => [name, `v-${name}`]));

    const environment = buildChildEnvironment({ variables });

    expect(Object.keys(environment).sort()).toEqual([...INHERITED_VARIABLES].sort());
  });
});
