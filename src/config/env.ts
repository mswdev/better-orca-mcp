import { join } from "node:path";
import type { z } from "zod";
import { DATA_SUBDIRECTORIES } from "./data-layout.js";
import {
  EMPTY_VALUE_MESSAGE,
  MIN_BEARER_TOKEN_LENGTH,
  MIN_OPERATOR_PASSWORD_LENGTH,
  NEVER_EMPTY_SETTINGS,
  type RawEnv,
  RawEnvSchema,
} from "./env-schema.js";
import { findOAuthPublicUrlProblem } from "./oauth-settings.js";
import { resolveSecret, type SecretFileReader } from "./secrets.js";

/**
 * Validated server configuration. Secrets supplied through `<NAME>_FILE` have been read into
 * `<NAME>`, and `ORCA_USER_DATA_PATH` has its derived default over HTTP.
 */
export type Env = Omit<RawEnv, "MCP_HTTP_BEARER_TOKEN_FILE" | "MCP_OAUTH_OPERATOR_PASSWORD_FILE">;

/**
 * What the operator commands (`pair`, `doctor`) read. `MCP_TRANSPORT` only decides whether the
 * local Orca is a target; no secret and no transport authentication rule is part of it.
 */
const OperatorEnvSchema = RawEnvSchema.pick({
  MCP_TRANSPORT: true,
  ORCA_CLI_PATH: true,
  ORCA_MCP_DATA_DIR: true,
  ORCA_USER_DATA_PATH: true,
  ORCA_MCP_CALL_TIMEOUT_MS: true,
  ORCA_MCP_CLI_CONCURRENCY: true,
  ORCA_MCP_CLI_PROCESSES: true,
  ORCA_MCP_OUTPUT_LIMIT_BYTES: true,
  ORCA_MCP_TARGET_TIMEOUT_MS: true,
});

/** Validated operator command configuration, with the same `ORCA_USER_DATA_PATH` default. */
export type OperatorEnv = z.infer<typeof OperatorEnvSchema>;

/** Where configuration comes from; injectable for tests. */
export interface EnvSources {
  /** Raw variables, `process.env` by default. */
  variables?: Record<string, string | undefined>;
  /** Reads `<NAME>_FILE` secret files; the real filesystem by default. */
  readFile?: SecretFileReader;
}

/**
 * One configuration problem: the variable it concerns and why. The message is a clause that
 * follows the variable's name ("is required when ..."), so the line reads `<NAME> <message>` and
 * never `<NAME>: <words>`: the fatal line goes through the strict redactor, which removes what
 * follows `<credential-named setting>:` and would take the verb with it. No message holds a
 * setting's value or a secret's length.
 */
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
  const raw = parseVariables(RawEnvSchema, sources.variables ?? process.env);
  throwIfAny(findSecretConflicts(raw));
  const env = resolveEnv(raw, sources.readFile);
  throwIfAny(findCrossFieldIssues(env));
  return env;
}

/**
 * Validates only what the operator commands use, so they run where the server would refuse to
 * start: an image that defaults to HTTP with no token, for example. Secrets are not read.
 *
 * @param variables - Raw variables, `process.env` by default.
 * @returns The operator configuration.
 * @throws Error naming every invalid variable it reads.
 * @example
 * const env = loadOperatorEnv();
 * process.exitCode = await runOperatorCommand(argv, createOperatorDependencies(env));
 */
export function loadOperatorEnv(
  variables: Record<string, string | undefined> = process.env,
): OperatorEnv {
  const raw = parseVariables(OperatorEnvSchema, variables);
  return { ...raw, ORCA_USER_DATA_PATH: resolveOrcaDataPath(raw) };
}

/**
 * Parses variables with a schema, throwing one error that lists every invalid variable: those
 * the schema refuses, and those of its settings that are in {@link NEVER_EMPTY_SETTINGS} and set
 * to an empty value.
 */
function parseVariables<Schema extends z.ZodObject>(
  schema: Schema,
  variables: Record<string, string | undefined>,
): z.infer<Schema> {
  const emptyIssues = findForbiddenEmptyValues(Object.keys(schema.shape), variables);
  const parsed = schema.safeParse(withoutEmptyValues(variables));
  if (!parsed.success || emptyIssues.length > 0) {
    const schemaIssues = parsed.success ? [] : parsed.error.issues.map(toEnvIssue);
    throw configurationError([...emptyIssues, ...schemaIssues]);
  }
  return parsed.data;
}

/** One schema problem, as the variable it concerns and why. */
function toEnvIssue(issue: z.core.$ZodIssue): EnvIssue {
  return { variable: issue.path.join("."), message: issue.message };
}

/**
 * The settings a schema reads that are set to an empty value although an empty value of theirs
 * would widen what clients may do or reach. Only the schema's own settings count, so an operator
 * command never fails on a setting it does not read.
 */
function findForbiddenEmptyValues(
  settings: readonly string[],
  variables: Record<string, string | undefined>,
): EnvIssue[] {
  return settings
    .filter((setting) => NEVER_EMPTY_SETTINGS.has(setting) && variables[setting] === "")
    .map((setting) => ({ variable: setting, message: EMPTY_VALUE_MESSAGE }));
}

/**
 * Treats `NAME=` as unset, so an env file can keep placeholders for variables it does not use.
 * The settings in {@link NEVER_EMPTY_SETTINGS} are refused before this, by
 * {@link findForbiddenEmptyValues}.
 */
function withoutEmptyValues(
  variables: Record<string, string | undefined>,
): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(variables).filter(([, value]) => value !== ""));
}

/** Builds one error listing every issue, each as the variable's name and then why. */
function configurationError(issues: readonly EnvIssue[]): Error {
  const summary = issues.map((issue) => `${issue.variable} ${issue.message}`).join("; ");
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
    .map(([name]) => ({
      variable: name,
      message: `and ${name}_FILE are both set: set one of them, not both`,
    }));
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
    ORCA_USER_DATA_PATH: resolveOrcaDataPath(raw),
  };
}

/** The settings the Orca data path is derived from. */
type OrcaDataPathSettings = Pick<
  RawEnv,
  "MCP_TRANSPORT" | "ORCA_MCP_DATA_DIR" | "ORCA_USER_DATA_PATH"
>;

/**
 * The Orca data directory the server's CLI uses. An explicit `ORCA_USER_DATA_PATH` always wins.
 * Over HTTP it defaults to `<ORCA_MCP_DATA_DIR>/orca` (`/data/orca` in the image), so the
 * server keeps its own pairings in its data volume. Over stdio it stays unset, so the CLI uses
 * Orca's own default: that is how it finds the Orca running on this machine (`local`), and its
 * saved pairings are the operator's own.
 *
 * Orca reference (pinned commit): `getDefaultUserDataPath` in
 * `src/cli/runtime/profile/metadata.ts` reads `ORCA_USER_DATA_PATH` first, then the platform's
 * default under the home directory.
 */
function resolveOrcaDataPath(settings: OrcaDataPathSettings): string | undefined {
  if (settings.ORCA_USER_DATA_PATH !== undefined) {
    return settings.ORCA_USER_DATA_PATH;
  }
  const dataDirectory = settings.ORCA_MCP_DATA_DIR;
  if (settings.MCP_TRANSPORT !== "http" || dataDirectory === undefined) {
    return undefined;
  }
  return join(dataDirectory, DATA_SUBDIRECTORIES.orca);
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
        "is http, which requires MCP_HTTP_BEARER_TOKEN (or _FILE) or MCP_OAUTH_ENABLED=true, or MCP_HTTP_ALLOW_UNAUTHENTICATED=true to run an open endpoint on a trusted network",
    },
  ];
}

/**
 * OAuth needs the public URL (issuer and resource), the login password and a grant store. The
 * public URL's stricter rules apply only here: bearer-only setups use it just for the host
 * allow-list.
 */
function findOauthIssues(env: Env): EnvIssue[] {
  if (!env.MCP_OAUTH_ENABLED) {
    return [];
  }
  const missing: Array<[string, unknown]> = [
    ["MCP_PUBLIC_URL", env.MCP_PUBLIC_URL],
    ["MCP_OAUTH_OPERATOR_PASSWORD", env.MCP_OAUTH_OPERATOR_PASSWORD],
    ["ORCA_MCP_DATA_DIR", env.ORCA_MCP_DATA_DIR],
  ];
  const issues = missing
    .filter(([, value]) => value === undefined)
    .map(([variable]) => ({ variable, message: "is required when MCP_OAUTH_ENABLED=true" }));
  const urlProblem =
    env.MCP_PUBLIC_URL === undefined ? undefined : findOAuthPublicUrlProblem(env.MCP_PUBLIC_URL);
  if (urlProblem !== undefined) {
    issues.push({ variable: "MCP_PUBLIC_URL", message: `${urlProblem} when OAuth is on` });
  }
  return issues;
}
