import { join } from "node:path";
import { DATA_SUBDIRECTORIES } from "./data-layout.js";
import {
  MIN_BEARER_TOKEN_LENGTH,
  MIN_OPERATOR_PASSWORD_LENGTH,
  type RawEnv,
  RawEnvSchema,
} from "./env-schema.js";
import { resolveSecret, type SecretFileReader } from "./secrets.js";

/**
 * Validated server configuration. Secrets supplied through `<NAME>_FILE` have been read into
 * `<NAME>`, and `ORCA_USER_DATA_PATH` has its derived default.
 */
export type Env = Omit<RawEnv, "MCP_HTTP_BEARER_TOKEN_FILE" | "MCP_OAUTH_OPERATOR_PASSWORD_FILE">;

/** Where configuration comes from; injectable for tests. */
export interface EnvSources {
  /** Raw variables, `process.env` by default. */
  variables?: Record<string, string | undefined>;
  /** Reads `<NAME>_FILE` secret files; the real filesystem by default. */
  readFile?: SecretFileReader;
}

/** One configuration problem: the variable it concerns and why. */
interface EnvIssue {
  variable: string;
  message: string;
}

/**
 * Validates and returns the server configuration, failing fast with every problem listed.
 *
 * @param sources - Raw variables and the secret-file reader (both default to the real process).
 * @returns The parsed, typed configuration.
 * @throws Error naming every invalid variable. Messages never include secret values.
 * @example
 * const env = loadEnv();
 * if (env.MCP_TRANSPORT === "http") startHttp(env);
 */
export function loadEnv(sources: EnvSources = {}): Env {
  const parsed = RawEnvSchema.safeParse(withoutEmptyValues(sources.variables ?? process.env));
  if (!parsed.success) {
    throw configurationError(
      parsed.error.issues.map((issue) => ({
        variable: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  throwIfAny(findSecretConflicts(parsed.data));
  const env = resolveEnv(parsed.data, sources.readFile);
  throwIfAny(findCrossFieldIssues(env));
  return env;
}

/**
 * Treats `NAME=` as unset, so an env file can keep placeholders for variables it does not use.
 */
function withoutEmptyValues(
  variables: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(variables).filter(([, value]) => value !== ""));
}

/** Builds one error listing every issue. */
function configurationError(issues: readonly EnvIssue[]): Error {
  const summary = issues.map((issue) => `${issue.variable}: ${issue.message}`).join("; ");
  return new Error(`Invalid environment configuration: ${summary}`);
}

/** Throws when there is at least one issue. */
function throwIfAny(issues: readonly EnvIssue[]): void {
  if (issues.length > 0) {
    throw configurationError(issues);
  }
}

/** A secret may be given inline or as a file, never both. */
function findSecretConflicts(raw: RawEnv): EnvIssue[] {
  const pairs = [
    ["MCP_HTTP_BEARER_TOKEN", raw.MCP_HTTP_BEARER_TOKEN, raw.MCP_HTTP_BEARER_TOKEN_FILE],
    [
      "MCP_OAUTH_OPERATOR_PASSWORD",
      raw.MCP_OAUTH_OPERATOR_PASSWORD,
      raw.MCP_OAUTH_OPERATOR_PASSWORD_FILE,
    ],
  ] as const;
  return pairs
    .filter(([, value, file]) => value !== undefined && file !== undefined)
    .map(([name]) => ({ variable: name, message: `set ${name} or ${name}_FILE, not both` }));
}

/** Reads file-based secrets and derives defaults that depend on other variables. */
function resolveEnv(raw: RawEnv, readFile: SecretFileReader | undefined): Env {
  const { MCP_HTTP_BEARER_TOKEN_FILE, MCP_OAUTH_OPERATOR_PASSWORD_FILE, ...rest } = raw;
  return {
    ...rest,
    MCP_HTTP_BEARER_TOKEN: resolveSecret(
      {
        name: "MCP_HTTP_BEARER_TOKEN",
        value: raw.MCP_HTTP_BEARER_TOKEN,
        file: MCP_HTTP_BEARER_TOKEN_FILE,
      },
      readFile,
    ),
    MCP_OAUTH_OPERATOR_PASSWORD: resolveSecret(
      {
        name: "MCP_OAUTH_OPERATOR_PASSWORD",
        value: raw.MCP_OAUTH_OPERATOR_PASSWORD,
        file: MCP_OAUTH_OPERATOR_PASSWORD_FILE,
      },
      readFile,
    ),
    ORCA_USER_DATA_PATH: raw.ORCA_USER_DATA_PATH ?? defaultOrcaDataPath(raw.ORCA_MCP_DATA_DIR),
  };
}

/**
 * Orca's data lives under the server's data directory when one is set (`/data/orca` in the
 * image). Without one, the local Orca's own default applies, so stdio mode shares its pairings.
 */
function defaultOrcaDataPath(dataDirectory: string | undefined): string | undefined {
  return dataDirectory === undefined ? undefined : join(dataDirectory, DATA_SUBDIRECTORIES.orca);
}

/** Rules that span more than one variable. */
function findCrossFieldIssues(env: Env): EnvIssue[] {
  return [...findSecretStrengthIssues(env), ...findHttpAuthIssues(env), ...findOauthIssues(env)];
}

/** Secrets must be long enough, whichever form supplied them. */
function findSecretStrengthIssues(env: Env): EnvIssue[] {
  const issues: EnvIssue[] = [];
  if (
    env.MCP_HTTP_BEARER_TOKEN !== undefined &&
    env.MCP_HTTP_BEARER_TOKEN.length < MIN_BEARER_TOKEN_LENGTH
  ) {
    issues.push({
      variable: "MCP_HTTP_BEARER_TOKEN",
      message: `must be at least ${MIN_BEARER_TOKEN_LENGTH} characters`,
    });
  }
  const password = env.MCP_OAUTH_OPERATOR_PASSWORD;
  if (password !== undefined && password.length < MIN_OPERATOR_PASSWORD_LENGTH) {
    issues.push({
      variable: "MCP_OAUTH_OPERATOR_PASSWORD",
      message: `must be at least ${MIN_OPERATOR_PASSWORD_LENGTH} characters`,
    });
  }
  return issues;
}

/** HTTP refuses to start without authentication unless the operator explicitly opts out. */
function findHttpAuthIssues(env: Env): EnvIssue[] {
  const hasAuthentication = env.MCP_HTTP_BEARER_TOKEN !== undefined || env.MCP_OAUTH_ENABLED;
  if (env.MCP_TRANSPORT !== "http" || hasAuthentication || env.MCP_HTTP_ALLOW_UNAUTHENTICATED) {
    return [];
  }
  return [
    {
      variable: "MCP_TRANSPORT",
      message:
        "http requires MCP_HTTP_BEARER_TOKEN (or _FILE) or MCP_OAUTH_ENABLED=true, or MCP_HTTP_ALLOW_UNAUTHENTICATED=true to run an open endpoint on a trusted network",
    },
  ];
}

/** OAuth needs the public URL (issuer and resource), the login password and a grant store. */
function findOauthIssues(env: Env): EnvIssue[] {
  if (!env.MCP_OAUTH_ENABLED) {
    return [];
  }
  const missing: Array<[string, unknown]> = [
    ["MCP_PUBLIC_URL", env.MCP_PUBLIC_URL],
    ["MCP_OAUTH_OPERATOR_PASSWORD", env.MCP_OAUTH_OPERATOR_PASSWORD],
    ["ORCA_MCP_DATA_DIR", env.ORCA_MCP_DATA_DIR],
  ];
  return missing
    .filter(([, value]) => value === undefined)
    .map(([variable]) => ({ variable, message: "required when MCP_OAUTH_ENABLED=true" }));
}
