import { z } from "zod";
import {
  absolutePathField,
  booleanField,
  commaListField,
  httpUrlField,
  integerField,
  parseCommaList,
} from "./env-fields.js";
import { LOG_LEVELS, TIERS, TRANSPORT_MODES } from "./literals.js";
import { DEFAULT_CLIENT_METADATA_HOSTS, normalizeClientMetadataHost } from "./oauth-settings.js";

const DEFAULT_HTTP_HOST = "127.0.0.1";
const DEFAULT_HTTP_PORT = 3000;
const MIN_PORT = 1;
const MAX_PORT = 65_535;

/** A bearer token shorter than this is refused: it guards command execution on every machine. */
export const MIN_BEARER_TOKEN_LENGTH = 32;
/** The OAuth login password is the only gate in front of open client registration. */
export const MIN_OPERATOR_PASSWORD_LENGTH = 12;

const MILLISECONDS_PER_SECOND = 1000;
const MIN_TIMEOUT_MS = 1 * MILLISECONDS_PER_SECOND;
const MAX_TIMEOUT_MS = 600 * MILLISECONDS_PER_SECOND;
const DEFAULT_TARGET_TIMEOUT_MS = 15 * MILLISECONDS_PER_SECOND;
const DEFAULT_CALL_TIMEOUT_MS = 30 * MILLISECONDS_PER_SECOND;
const MIN_CLI_CONCURRENCY = 1;
const MAX_CLI_CONCURRENCY = 32;
const DEFAULT_CLI_CONCURRENCY = 4;
const BYTES_PER_KIBIBYTE = 1024;
const MIN_OUTPUT_LIMIT_BYTES = 1 * BYTES_PER_KIBIBYTE;
const MAX_OUTPUT_LIMIT_BYTES = 16 * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE;
const DEFAULT_OUTPUT_LIMIT_BYTES = 64 * BYTES_PER_KIBIBYTE;

/** How clients reach the server, and logging. */
const transportShape = {
  MCP_TRANSPORT: z.enum(TRANSPORT_MODES).default("stdio"),
  MCP_HTTP_HOST: z.string().min(1).default(DEFAULT_HTTP_HOST),
  MCP_HTTP_PORT: integerField({ min: MIN_PORT, max: MAX_PORT, defaultValue: DEFAULT_HTTP_PORT }),
  MCP_HTTP_ALLOWED_HOSTS: commaListField(),
  MCP_PUBLIC_URL: httpUrlField(),
  LOG_LEVEL: z.enum(LOG_LEVELS).default("info"),
};

/** HTTP authentication. Each secret may come from the variable or from a file named by `<NAME>_FILE`. */
const authShape = {
  MCP_HTTP_BEARER_TOKEN: z.string().optional(),
  MCP_HTTP_BEARER_TOKEN_FILE: absolutePathField(),
  MCP_HTTP_ALLOW_UNAUTHENTICATED: booleanField(false),
  MCP_OAUTH_ENABLED: booleanField(false),
  MCP_OAUTH_OPERATOR_PASSWORD: z.string().optional(),
  MCP_OAUTH_OPERATOR_PASSWORD_FILE: absolutePathField(),
  MCP_OAUTH_DYNAMIC_REGISTRATION: booleanField(false),
  MCP_OAUTH_REDIRECT_URIS: z
    .string()
    .optional()
    .transform((value, context) => parseRedirectUris(value, context)),
  MCP_OAUTH_CLIENT_METADATA_HOSTS: z
    .string()
    .optional()
    .transform((value, context) => parseClientMetadataHosts(value, context)),
};

/** What callers may do. Target names and deny patterns stay raw strings; higher layers parse them. */
const policyShape = {
  ORCA_MCP_TIER: z.enum(TIERS).default("full"),
  ORCA_MCP_EXECUTE: booleanField(true),
  ORCA_MCP_TARGETS: commaListField(),
  ORCA_MCP_DENY: commaListField(),
};

/** Where Orca and this server keep their data. */
const orcaShape = {
  ORCA_CLI_PATH: absolutePathField(),
  ORCA_MCP_DATA_DIR: absolutePathField(),
  ORCA_USER_DATA_PATH: absolutePathField(),
};

/** Per-call limits applied by the backends. */
const limitsShape = {
  ORCA_MCP_TARGET_TIMEOUT_MS: integerField({
    min: MIN_TIMEOUT_MS,
    max: MAX_TIMEOUT_MS,
    defaultValue: DEFAULT_TARGET_TIMEOUT_MS,
  }),
  ORCA_MCP_CALL_TIMEOUT_MS: integerField({
    min: MIN_TIMEOUT_MS,
    max: MAX_TIMEOUT_MS,
    defaultValue: DEFAULT_CALL_TIMEOUT_MS,
  }),
  ORCA_MCP_CLI_CONCURRENCY: integerField({
    min: MIN_CLI_CONCURRENCY,
    max: MAX_CLI_CONCURRENCY,
    defaultValue: DEFAULT_CLI_CONCURRENCY,
  }),
  ORCA_MCP_OUTPUT_LIMIT_BYTES: integerField({
    min: MIN_OUTPUT_LIMIT_BYTES,
    max: MAX_OUTPUT_LIMIT_BYTES,
    defaultValue: DEFAULT_OUTPUT_LIMIT_BYTES,
  }),
};

/**
 * Parses the extra OAuth redirect URIs, reporting each entry that is not an absolute URL.
 *
 * @param value - Raw comma-separated list, or `undefined` when unset.
 * @param context - zod refinement context used to report invalid entries.
 * @returns The URIs, or `undefined` when none are configured.
 */
function parseRedirectUris(
  value: string | undefined,
  context: z.core.$RefinementCtx,
): string[] | undefined {
  const entries = parseCommaList(value);
  for (const entry of entries ?? []) {
    if (!URL.canParse(entry)) {
      context.addIssue({ code: "custom", message: "each entry must be an absolute URL" });
    }
  }
  return entries;
}

/**
 * Parses the hosts whose OAuth client metadata documents may be fetched, reporting each entry
 * that is not a DNS name (the message never repeats the entry).
 *
 * @param value - Raw comma-separated list, or `undefined` when unset.
 * @param context - zod refinement context used to report invalid entries.
 * @returns Lowercased host names; Claude's and ChatGPT's when unset.
 */
function parseClientMetadataHosts(
  value: string | undefined,
  context: z.core.$RefinementCtx,
): string[] {
  const entries = parseCommaList(value) ?? DEFAULT_CLIENT_METADATA_HOSTS;
  const hosts = entries.map(normalizeClientMetadataHost);
  if (hosts.some((host) => host === undefined)) {
    context.addIssue({
      code: "custom",
      message:
        "each entry must be a DNS host name such as claude.ai: no scheme, port, path, wildcard, IP address or loopback name",
    });
  }
  return hosts.filter((host) => host !== undefined);
}

/**
 * Every environment variable the product reads, before secrets are resolved and cross-field
 * rules run. Later milestones add variables here and nowhere else.
 */
export const RawEnvSchema = z.object({
  ...transportShape,
  ...authShape,
  ...policyShape,
  ...orcaShape,
  ...limitsShape,
});

/** The environment after per-field validation, defaults and parsing. */
export type RawEnv = z.infer<typeof RawEnvSchema>;
