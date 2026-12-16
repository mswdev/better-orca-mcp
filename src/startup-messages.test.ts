import type { DestinationStream, Logger } from "pino";
import { describe, expect, it } from "vitest";
import { createAuthenticators } from "./auth/authenticators.js";
import { BearerAuthenticator } from "./auth/bearer.js";
import { SHARED_SOURCES_WARNING } from "./auth/oauth/web/provider/oauth-service.js";
import { type Env, loadEnv } from "./config/env.js";
import { NEVER_EMPTY_SETTINGS, RawEnvSchema } from "./config/env-schema.js";
import { findExposedSecretFiles, SECRET_FILE_SETTINGS } from "./config/secrets.js";
import { createLogger, formatFatalLine } from "./logging.js";
import { createPolicyConfig } from "./policy/engine/policy-config.js";
import { isCredentialKey, REDACTED } from "./redaction.js";
import { resolveAllowedHosts } from "./transport/http/host-allow-list.js";
import { STDIO_IGNORES_OAUTH_WARNING } from "./transport/stdio.js";

/**
 * Every startup problem the server can report for a setting, read as the operator reads it: the
 * fatal line `src/index.ts` writes (`formatFatalLine`, through the strict redactor), and every
 * startup warning through the logger's own redaction. Each must read whole: the redactor removes
 * what follows `<credential-named setting>:`, so a message that took that shape would lose its
 * verb ("MCP_OAUTH_OPERATOR_PASSWORD: [redacted] when ...").
 */

/** One problem: the setting it names, what causes it, and what the fatal line must say. */
interface StartupProblem {
  readonly setting: string;
  readonly variables: Record<string, string>;
  readonly says: string;
  readonly files?: Record<string, string>;
}

const VALID_OPERATOR_PASSWORD = "fake-operator-password-0123";
const OAUTH_ON = {
  MCP_OAUTH_ENABLED: "true",
  MCP_OAUTH_OPERATOR_PASSWORD: VALID_OPERATOR_PASSWORD,
  ORCA_MCP_DATA_DIR: "/path/to/data",
};
const EMPTY_MESSAGE = "is empty: set it or remove the line";
const NO_ENTRIES_MESSAGE = "holds no entries: set it or remove the line";
const ABSOLUTE_PATH_MESSAGE = "must be an absolute path";
const BOOLEAN_MESSAGE = "must be true or false";
const WHOLE_NUMBER_MESSAGE = "must be a whole number";
const BOTH_FORMS_MESSAGE = "are both set: set one of them, not both";
const OAUTH_REQUIRED_MESSAGE = "is required when MCP_OAUTH_ENABLED=true";

/** Each whole-number setting with its bounds, as `env-schema.ts` sets them. */
const INTEGER_SETTINGS: readonly (readonly [string, number, number])[] = [
  ["MCP_HTTP_PORT", 1, 65_535],
  ["ORCA_MCP_TARGET_TIMEOUT_MS", 1000, 600_000],
  ["ORCA_MCP_CALL_TIMEOUT_MS", 1000, 600_000],
  ["ORCA_MCP_CLI_CONCURRENCY", 1, 32],
  ["ORCA_MCP_CLI_PROCESSES", 3, 256],
  ["ORCA_MCP_OUTPUT_LIMIT_BYTES", 1024, 16_777_216],
  ["ORCA_MCP_EVENTS_MAX_TARGETS", 1, 256],
  ["ORCA_MCP_EVENTS_PER_TARGET", 10, 100_000],
  ["ORCA_MCP_EVENTS_BYTES_PER_TARGET", 16_384, 67_108_864],
  ["ORCA_MCP_EVENT_MAX_BYTES", 1024, 1_048_576],
  ["ORCA_MCP_EVENTS_RETRY_MS", 1000, 3_600_000],
];

/** The problems a whole-number setting can have: not a number, a fraction, out of range. */
function integerProblems([setting, min, max]: readonly [string, number, number]): StartupProblem[] {
  return [
    { setting, variables: { [setting]: "many" }, says: `${setting} ${WHOLE_NUMBER_MESSAGE}` },
    { setting, variables: { [setting]: "1.5" }, says: `${setting} ${WHOLE_NUMBER_MESSAGE}` },
    { setting, variables: { [setting]: "Infinity" }, says: `${setting} ${WHOLE_NUMBER_MESSAGE}` },
    { setting, variables: { [setting]: `${min - 1}` }, says: `${setting} must be at least ${min}` },
    { setting, variables: { [setting]: `${max + 1}` }, says: `${setting} must be at most ${max}` },
  ];
}

/** One problem a setting has with one value. */
function problem(setting: string, value: string, message: string): StartupProblem {
  return { setting, variables: { [setting]: value }, says: `${setting} ${message}` };
}

/** Problems every setting of a kind shares: an empty value, an empty list, a word, a path. */
const SHARED_PROBLEMS: readonly StartupProblem[] = [
  ...[...NEVER_EMPTY_SETTINGS].map((setting) => problem(setting, "", EMPTY_MESSAGE)),
  ...[
    "MCP_HTTP_ALLOWED_HOSTS",
    "MCP_HTTP_TRUSTED_PROXIES",
    "MCP_OAUTH_CLIENT_METADATA_HOSTS",
    "ORCA_MCP_TARGETS",
    "ORCA_MCP_DENY",
  ].map((setting) => problem(setting, ",", NO_ENTRIES_MESSAGE)),
  ...[
    "MCP_HTTP_BEARER_TOKEN_FILE",
    "MCP_OAUTH_OPERATOR_PASSWORD_FILE",
    "ORCA_CLI_PATH",
    "ORCA_MCP_DATA_DIR",
    "ORCA_USER_DATA_PATH",
  ].map((setting) => problem(setting, "relative/path", ABSOLUTE_PATH_MESSAGE)),
  ...[
    "MCP_HTTP_ALLOW_UNAUTHENTICATED",
    "MCP_OAUTH_ENABLED",
    "MCP_OAUTH_DYNAMIC_REGISTRATION",
    "ORCA_MCP_EXECUTE",
  ].map((setting) => problem(setting, "yes", BOOLEAN_MESSAGE)),
  ...INTEGER_SETTINGS.flatMap(integerProblems),
];

/** Problems of one setting's own rules. */
const OWN_PROBLEMS: readonly StartupProblem[] = [
  problem("MCP_TRANSPORT", "sse", "must be one of stdio, http"),
  {
    setting: "MCP_TRANSPORT",
    variables: { MCP_TRANSPORT: "http" },
    says: "MCP_TRANSPORT is http, which requires MCP_HTTP_BEARER_TOKEN (or _FILE) or MCP_OAUTH_ENABLED=true, or MCP_HTTP_ALLOW_UNAUTHENTICATED=true to run an open endpoint on a trusted network",
  },
  problem("LOG_LEVEL", "loud", "must be one of fatal, error, warn, info, debug, trace, silent"),
  problem("ORCA_MCP_TIER", "admin", "must be one of observe, message, full-confirm, full"),
  problem(
    "MCP_HTTP_ALLOWED_HOSTS",
    "https://orca.example.com",
    "must hold only host names or bracketed IPv6 addresses, without scheme, port or path",
  ),
  problem("MCP_HTTP_TRUSTED_PROXIES", "proxy.example.com", "must hold only IPv4 or IPv6 addresses"),
  problem("MCP_PUBLIC_URL", "orca.example.com", "must be an http or https URL"),
  problem("MCP_OAUTH_REDIRECT_URIS", "/callback", "must hold only absolute URLs"),
  problem(
    "MCP_OAUTH_CLIENT_METADATA_HOSTS",
    "localhost",
    "must hold only DNS host names such as claude.ai: no scheme, port, path, wildcard, IP address or loopback name",
  ),
  {
    setting: "ORCA_MCP_TARGETS",
    variables: { ORCA_MCP_TARGETS: "Build Server" },
    says: 'ORCA_MCP_TARGETS entry 1 is not a valid target name (lowercase letters, digits, ".", "_" or "-")',
  },
  {
    setting: "ORCA_MCP_DENY",
    variables: { ORCA_MCP_DENY: "computer *" },
    says: 'ORCA_MCP_DENY entry 1: a deny pattern starts with "cli:" or "rpc:"',
  },
  {
    setting: "ORCA_MCP_DENY",
    variables: { ORCA_MCP_DENY: "rpc:.." },
    says: "ORCA_MCP_DENY entry 1: a deny pattern must be able to match a well-formed rpc name",
  },
];

/** The problems of a secret's two forms: both set, and a file that cannot be read or is empty. */
function secretFileProblems(setting: string): StartupProblem[] {
  return [
    {
      setting,
      variables: { [setting]: VALID_OPERATOR_PASSWORD.repeat(2), [`${setting}_FILE`]: "/run/x" },
      files: { "/run/x": VALID_OPERATOR_PASSWORD.repeat(2) },
      says: `${setting} and ${setting}_FILE ${BOTH_FORMS_MESSAGE}`,
    },
    {
      setting: `${setting}_FILE`,
      variables: { [`${setting}_FILE`]: "/run/missing" },
      says: `${setting}_FILE names a secret file that could not be read`,
    },
    {
      setting: `${setting}_FILE`,
      variables: { [`${setting}_FILE`]: "/run/empty" },
      files: { "/run/empty": "\n" },
      says: `${setting}_FILE names a secret file that is empty`,
    },
  ];
}

/** Problems of the secrets and of OAuth, which span more than one setting. */
const SECRET_AND_OAUTH_PROBLEMS: readonly StartupProblem[] = [
  problem("MCP_HTTP_BEARER_TOKEN", "fake-short-token", "must be at least 32 characters"),
  problem("MCP_OAUTH_OPERATOR_PASSWORD", "fake-short", "must be at least 12 characters"),
  ...["MCP_HTTP_BEARER_TOKEN", "MCP_OAUTH_OPERATOR_PASSWORD"].flatMap(secretFileProblems),
  ...["MCP_PUBLIC_URL", "MCP_OAUTH_OPERATOR_PASSWORD", "ORCA_MCP_DATA_DIR"].map((setting) => ({
    setting,
    variables: { MCP_OAUTH_ENABLED: "true" },
    says: `${setting} ${OAUTH_REQUIRED_MESSAGE}`,
  })),
  {
    setting: "MCP_PUBLIC_URL",
    variables: { ...OAUTH_ON, MCP_PUBLIC_URL: "http://orca.example.com" },
    says: "MCP_PUBLIC_URL must use https: (http: only for a loopback host, such as http://127.0.0.1:3000) when OAuth is on",
  },
  {
    setting: "MCP_PUBLIC_URL",
    variables: { ...OAUTH_ON, MCP_PUBLIC_URL: "https://orca.example.com/orca" },
    says: "MCP_PUBLIC_URL must be the server's origin only, such as https://orca.example.com: no path, query, fragment or user name when OAuth is on",
  },
];

const STARTUP_PROBLEMS: readonly StartupProblem[] = [
  ...SHARED_PROBLEMS,
  ...OWN_PROBLEMS,
  ...SECRET_AND_OAUTH_PROBLEMS,
];

/** Settings that cannot stop startup: any value is taken, and an empty one counts as unset. */
const SETTINGS_WITHOUT_PROBLEMS: ReadonlySet<string> = new Set(["MCP_HTTP_HOST"]);

/** Reads secret files from a fixed map; a path it does not hold cannot be read. */
function fakeFiles(files: Record<string, string> = {}) {
  return (path: string): string => {
    const content = files[path];
    if (content === undefined) {
      throw new Error(`ENOENT: ${path}`);
    }
    return content;
  };
}

/** What stops startup with these settings: the configuration, the policy or the host list. */
function startupError(variables: Record<string, string>, files?: Record<string, string>): Error {
  try {
    const env = loadEnv({ variables, readFile: fakeFiles(files) });
    createPolicyConfig(env);
    resolveAllowedHosts({
      allowedHosts: env.MCP_HTTP_ALLOWED_HOSTS,
      publicUrl: env.MCP_PUBLIC_URL,
    });
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected these settings to stop startup");
}

describe("the fatal line for a startup problem", () => {
  it.each(STARTUP_PROBLEMS.map((entry) => [entry.says, entry] as const))(
    "reads whole: %s",
    (_says, entry) => {
      const error = startupError(entry.variables, entry.files);

      const line = formatFatalLine(error);

      expect(line).toBe(`Fatal: ${error.message}\n`);
      expect(line).toContain(entry.says);
      expect(line).not.toContain(REDACTED);
    },
  );

  it("covers every setting the server reads", () => {
    const covered = new Set([
      ...STARTUP_PROBLEMS.map((entry) => entry.setting),
      ...SETTINGS_WITHOUT_PROBLEMS,
    ]);

    expect([...covered].sort()).toEqual(Object.keys(RawEnvSchema.shape).sort());
  });
});

/** A bad value of a credential-named setting, and the values the fatal line must not hold. */
interface BadSecret {
  readonly setting: string;
  readonly variables: Record<string, string>;
  readonly hidden: readonly string[];
  readonly files?: Record<string, string>;
}

const SHORT_TOKEN = "fake-bearer-value-23-ch";
const SHORT_PASSWORD = "fake-pw-9";
const BAD_SECRETS: readonly BadSecret[] = [
  {
    setting: "MCP_HTTP_BEARER_TOKEN",
    variables: { MCP_HTTP_BEARER_TOKEN: SHORT_TOKEN },
    hidden: [SHORT_TOKEN, `${SHORT_TOKEN.length} characters`],
  },
  {
    setting: "MCP_HTTP_BEARER_TOKEN_FILE",
    variables: { MCP_HTTP_BEARER_TOKEN_FILE: "fake/token-file-path" },
    hidden: ["fake/token-file-path"],
  },
  {
    setting: "MCP_HTTP_BEARER_TOKEN_FILE",
    variables: { MCP_HTTP_BEARER_TOKEN_FILE: "/run/fake-short-token" },
    files: { "/run/fake-short-token": `${SHORT_TOKEN}\n` },
    hidden: [SHORT_TOKEN, "/run/fake-short-token", `${SHORT_TOKEN.length} characters`],
  },
  {
    setting: "MCP_OAUTH_OPERATOR_PASSWORD",
    variables: { MCP_OAUTH_OPERATOR_PASSWORD: SHORT_PASSWORD },
    hidden: [SHORT_PASSWORD, `${SHORT_PASSWORD.length} characters`],
  },
  {
    setting: "MCP_OAUTH_OPERATOR_PASSWORD_FILE",
    variables: { MCP_OAUTH_OPERATOR_PASSWORD_FILE: "fake/password-file-path" },
    hidden: ["fake/password-file-path"],
  },
  {
    setting: "MCP_OAUTH_OPERATOR_PASSWORD_FILE",
    variables: { MCP_OAUTH_OPERATOR_PASSWORD_FILE: "/run/fake-short-password" },
    files: { "/run/fake-short-password": SHORT_PASSWORD },
    hidden: [SHORT_PASSWORD, "/run/fake-short-password", `${SHORT_PASSWORD.length} characters`],
  },
];

describe("the fatal line for a bad secret", () => {
  it.each(BAD_SECRETS.map((entry) => [entry.setting, entry] as const))(
    "names %s and the rule, never the value or its length",
    (setting, entry) => {
      const error = startupError(entry.variables, entry.files);

      const line = formatFatalLine(error);

      expect(line).toContain(setting.replace(/_FILE$/, ""));
      expect(line).toMatch(/ must | names a secret file /);
      for (const hidden of entry.hidden) {
        expect(line).not.toContain(hidden);
      }
    },
  );

  it("covers every credential-named setting", () => {
    const credentialSettings = Object.keys(RawEnvSchema.shape).filter((name) =>
      isCredentialKey(name),
    );

    const covered = new Set(BAD_SECRETS.map((entry) => entry.setting));

    expect([...covered].sort()).toEqual(credentialSettings.sort());
  });

  it("holds neither form's value when both forms of a secret are set", () => {
    const inline = "fake-inline-bearer-token-0123456789";
    const fromFile = "fake-file-bearer-token-0123456789";
    const variables = { MCP_HTTP_BEARER_TOKEN: inline, MCP_HTTP_BEARER_TOKEN_FILE: "/run/x" };

    const error = startupError(variables, { "/run/x": fromFile });

    expect(formatFatalLine(error)).not.toMatch(new RegExp(`${inline}|${fromFile}`));
  });
});

/** The lines a logger writes, as the destination receives them after its redaction. */
function loggedLines(log: (logger: Logger) => void): Record<string, unknown>[] {
  const lines: string[] = [];
  const destination: DestinationStream = { write: (line: string) => void lines.push(line) };
  log(createLogger("trace", () => destination));
  return lines.map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The defaults over HTTP, changed as a case needs. */
function httpEnv(overrides: Partial<Env>): Env {
  return { ...loadEnv({ variables: {} }), MCP_TRANSPORT: "http", ...overrides };
}

const STAND_IN_TOKEN = "fake-oauth-stand-in-token-0123456789";

/** Each startup warning, how the server logs it, and the message it must keep whole. */
const STARTUP_WARNINGS: readonly (readonly [string, (logger: Logger) => void, string])[] = [
  ...SECRET_FILE_SETTINGS.map((setting) => {
    const [warning = ""] = findExposedSecretFiles(
      { [setting]: "/run/secret" },
      { platform: "linux", readMode: () => 0o100644 },
    );
    return [setting, (logger: Logger) => logger.warn(warning), warning] as const;
  }),
  [
    "stdio with OAuth",
    (logger) => logger.warn(STDIO_IGNORES_OAUTH_WARNING),
    STDIO_IGNORES_OAUTH_WARNING,
  ],
  [
    "no trusted proxy",
    (logger) => logger.warn({ address: "0.0.0.0" }, SHARED_SOURCES_WARNING),
    SHARED_SOURCES_WARNING,
  ],
  [
    "the opt-out beside a token",
    (logger) =>
      createAuthenticators(
        httpEnv({ MCP_HTTP_BEARER_TOKEN: STAND_IN_TOKEN, MCP_HTTP_ALLOW_UNAUTHENTICATED: true }),
        logger,
      ),
    "MCP_HTTP_ALLOW_UNAUTHENTICATED=true is ignored: a bearer token is configured, and every request must present a valid token",
  ],
  [
    "the opt-out beside OAuth",
    (logger) =>
      createAuthenticators(
        httpEnv({ MCP_OAUTH_ENABLED: true, MCP_HTTP_ALLOW_UNAUTHENTICATED: true }),
        logger,
        new BearerAuthenticator(STAND_IN_TOKEN, "observe"),
      ),
    "MCP_HTTP_ALLOW_UNAUTHENTICATED=true is ignored: OAuth is on, and every request must present a valid token",
  ],
  [
    "an open endpoint",
    (logger) => createAuthenticators(httpEnv({ MCP_HTTP_ALLOW_UNAUTHENTICATED: true }), logger),
    "HTTP AUTHENTICATION IS OFF (MCP_HTTP_ALLOW_UNAUTHENTICATED=true): anyone who can reach this address gets the full tier, with orca_execute on (ORCA_MCP_EXECUTE), and the full tier runs commands on every paired machine. Use it only on a trusted private network.",
  ],
];

describe("a startup warning", () => {
  it.each(STARTUP_WARNINGS)(
    "reads whole after the logger's redaction: %s",
    (_case, log, message) => {
      const lines = loggedLines(log);

      expect(lines).toMatchObject([{ level: 40, msg: message }]);
      expect(JSON.stringify(lines)).not.toContain(REDACTED);
    },
  );
});
