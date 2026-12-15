import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.js";
import { NEVER_EMPTY_SETTINGS, RawEnvSchema } from "./env-schema.js";

const ENV_EXAMPLE = new URL("../../.env.example", import.meta.url);
const ASSIGNMENT = /^([A-Z][A-Z0-9_]*)=/gm;
/** The settings that hold a secret, or name a file that does. */
const SECRET_SETTINGS = [
  "MCP_HTTP_BEARER_TOKEN",
  "MCP_HTTP_BEARER_TOKEN_FILE",
  "MCP_OAUTH_OPERATOR_PASSWORD",
  "MCP_OAUTH_OPERATOR_PASSWORD_FILE",
];
/** An HTTP configuration that loads with no secret at all. */
const HTTP_WITHOUT_SECRETS = { MCP_TRANSPORT: "http", MCP_HTTP_ALLOW_UNAUTHENTICATED: "true" };

describe(".env.example", () => {
  it("lists exactly the variables of the configuration schema", () => {
    const listed = [...readFileSync(ENV_EXAMPLE, "utf8").matchAll(ASSIGNMENT)].map(
      (match) => match[1],
    );

    expect([...listed].sort()).toEqual(Object.keys(RawEnvSchema.shape).sort());
  });

  it('marks each setting whose empty value stops startup "Never empty", and no other', () => {
    const lines = readFileSync(ENV_EXAMPLE, "utf8").split("\n");

    const marked = lines
      .map((line, index) => ({ line, comment: commentAbove(lines, index) }))
      .filter(({ line, comment }) => /^[A-Z]/.test(line) && comment.includes("Never empty"))
      .map(({ line }) => line.split("=")[0]);

    expect(marked.sort()).toEqual([...NEVER_EMPTY_SETTINGS].sort());
  });

  it.each(SECRET_SETTINGS)(
    "gives %s a placeholder that is left unset or refused, never a usable secret",
    (setting) => {
      const value = exampleValue(setting);

      const outcome = loadOutcome(setting, { ...HTTP_WITHOUT_SECRETS, [setting]: value });

      expect(outcome).toBe(value === "" ? "unset" : "refused");
    },
  );

  it("puts a comment directly above every variable", () => {
    const lines = readFileSync(ENV_EXAMPLE, "utf8").split("\n");

    const uncommented = lines.filter(
      (line, index) => /^[A-Z]/.test(line) && !lines[index - 1]?.startsWith("#"),
    );

    expect(uncommented).toEqual([]);
  });
});

/** The value `.env.example` gives a setting. */
function exampleValue(setting: string): string {
  const line = readFileSync(ENV_EXAMPLE, "utf8")
    .split("\n")
    .find((candidate) => candidate.startsWith(`${setting}=`));
  return line?.slice(setting.length + 1) ?? "";
}

/**
 * What loading does with a setting: leaves it unset, refuses it with an error naming it, or
 * takes it ("usable"). Secret files are read from disk, as the server reads them.
 */
function loadOutcome(setting: string, variables: Record<string, string>): string {
  try {
    loadEnv({ variables });
  } catch (error) {
    return String(error).includes(setting) ? "refused" : "failed otherwise";
  }
  return variables[setting] === "" ? "unset" : "usable";
}

/** The comment block directly above a line, joined. */
function commentAbove(lines: readonly string[], index: number): string {
  const comment: string[] = [];
  for (let above = index - 1; lines[above]?.startsWith("#"); above -= 1) {
    comment.unshift(lines[above] ?? "");
  }
  return comment.join(" ");
}
