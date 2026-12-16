import { z } from "zod";
import {
  absolutePathField,
  booleanField,
  httpUrlField,
  integerField,
  listWithEntriesField,
  NO_ENTRIES_MESSAGE,
  oneOfField,
  parseCommaList,
} from "./env-fields.js";
import { LOG_LEVELS, TIERS, TRANSPORT_MODES } from "./literals.js";
import { DEFAULT_CLIENT_METADATA_HOSTS, normalizeClientMetadataHost } from "./oauth-settings.js";
import { parseTrustedProxies } from "./trusted-proxies.js";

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
// The server's Orca CLI processes, across every target. At least 3: one slot kept for the listing of
// the targets, one no long wait may hold, and one a long wait may (`MIN_PROCESS_SLOTS` in the
// backend).
const MIN_CLI_PROCESSES = 3;
const MAX_CLI_PROCESSES = 256;
const DEFAULT_CLI_PROCESSES = 8;
const BYTES_PER_KIBIBYTE = 1024;
const MIN_OUTPUT_LIMIT_BYTES = 1 * BYTES_PER_KIBIBYTE;
const MAX_OUTPUT_LIMIT_BYTES = 16 * BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE;
const DEFAULT_OUTPUT_LIMIT_BYTES = 64 * BYTES_PER_KIBIBYTE;
const BYTES_PER_MEBIBYTE = BYTES_PER_KIBIBYTE * BYTES_PER_KIBIBYTE;

// Live events. One watched target opens 3 sockets of the native backend's 16 per target, and
// holds at most its byte budget, so the defaults bound the journal at 32 MiB in all.
const MIN_EVENTS_TARGETS = 1;
const MAX_EVENTS_TARGETS = 256;
const DEFAULT_EVENTS_TARGETS = 32;
// A tab frame or notification reduces to roughly 0.3-2 KiB, so 1000 events fit the byte budget.
const MIN_EVENTS_PER_TARGET = 10;
const MAX_EVENTS_PER_TARGET = 100_000;
const DEFAULT_EVENTS_PER_TARGET = 1000;
const MIN_EVENTS_BYTES_PER_TARGET = 16 * BYTES_PER_KIBIBYTE;
const MAX_EVENTS_BYTES_PER_TARGET = 64 * BYTES_PER_MEBIBYTE;
const DEFAULT_EVENTS_BYTES_PER_TARGET = 1 * BYTES_PER_MEBIBYTE;
// One worktree's whole tab frame, cut to 512 characters a text, fits in 16 KiB with dozens of tabs.
const MIN_EVENT_BYTES = 1 * BYTES_PER_KIBIBYTE;
const MAX_EVENT_BYTES = 1 * BYTES_PER_MEBIBYTE;
const DEFAULT_EVENT_BYTES = 16 * BYTES_PER_KIBIBYTE;
// A stream that failed is reopened on a later read at most this often: well above the backend's
// own redial window (about 7.5 seconds over five attempts), so a dead target is not dialled on
// every read.
const MIN_EVENTS_RETRY_MS = 1 * MILLISECONDS_PER_SECOND;
const MAX_EVENTS_RETRY_MS = 3600 * MILLISECONDS_PER_SECOND;
const DEFAULT_EVENTS_RETRY_MS = 60 * MILLISECONDS_PER_SECOND;

/** How clients reach the server, and logging. */
const transportShape = {
  MCP_TRANSPORT: oneOfField(TRANSPORT_MODES).default("stdio"),
  MCP_HTTP_HOST: z.string().min(1).default(DEFAULT_HTTP_HOST),
  MCP_HTTP_PORT: integerField({ min: MIN_PORT, max: MAX_PORT, defaultValue: DEFAULT_HTTP_PORT }),
  MCP_HTTP_ALLOWED_HOSTS: listWithEntriesField(),
  MCP_HTTP_TRUSTED_PROXIES: z
    .string()
    .optional()
    .transform((value, context) => parseTrustedProxies(value, context)),
  MCP_PUBLIC_URL: httpUrlField(),
  LOG_LEVEL: oneOfField(LOG_LEVELS).default("info"),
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
  ORCA_MCP_TIER: oneOfField(TIERS).default("full"),
  ORCA_MCP_EXECUTE: booleanField(true),
  ORCA_MCP_TARGETS: listWithEntriesField(),
  ORCA_MCP_DENY: listWithEntriesField(),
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
  ORCA_MCP_CLI_PROCESSES: integerField({
    min: MIN_CLI_PROCESSES,
    max: MAX_CLI_PROCESSES,
    defaultValue: DEFAULT_CLI_PROCESSES,
  }),
  ORCA_MCP_OUTPUT_LIMIT_BYTES: integerField({
    min: MIN_OUTPUT_LIMIT_BYTES,
    max: MAX_OUTPUT_LIMIT_BYTES,
    defaultValue: DEFAULT_OUTPUT_LIMIT_BYTES,
  }),
};

/** Bounds of the live-event journal: watched targets, per-target memory, and reopening. */
const eventsShape = {
  ORCA_MCP_EVENTS_MAX_TARGETS: integerField({
    min: MIN_EVENTS_TARGETS,
    max: MAX_EVENTS_TARGETS,
    defaultValue: DEFAULT_EVENTS_TARGETS,
  }),
  ORCA_MCP_EVENTS_PER_TARGET: integerField({
    min: MIN_EVENTS_PER_TARGET,
    max: MAX_EVENTS_PER_TARGET,
    defaultValue: DEFAULT_EVENTS_PER_TARGET,
  }),
  ORCA_MCP_EVENTS_BYTES_PER_TARGET: integerField({
    min: MIN_EVENTS_BYTES_PER_TARGET,
    max: MAX_EVENTS_BYTES_PER_TARGET,
    defaultValue: DEFAULT_EVENTS_BYTES_PER_TARGET,
  }),
  ORCA_MCP_EVENT_MAX_BYTES: integerField({
    min: MIN_EVENT_BYTES,
    max: MAX_EVENT_BYTES,
    defaultValue: DEFAULT_EVENT_BYTES,
  }),
  ORCA_MCP_EVENTS_RETRY_MS: integerField({
    min: MIN_EVENTS_RETRY_MS,
    max: MAX_EVENTS_RETRY_MS,
    defaultValue: DEFAULT_EVENTS_RETRY_MS,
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
      context.addIssue({ code: "custom", message: "must hold only absolute URLs" });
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
 * @returns Lowercased host names; Claude's and ChatGPT's when unset. A value with only separators
 *   is refused: it would mean the defaults, which may be wider than the list meant.
 */
function parseClientMetadataHosts(
  value: string | undefined,
  context: z.core.$RefinementCtx,
): string[] {
  const listed = parseCommaList(value);
  if (value !== undefined && listed === undefined) {
    context.addIssue({ code: "custom", message: NO_ENTRIES_MESSAGE });
  }
  const hosts = (listed ?? DEFAULT_CLIENT_METADATA_HOSTS).map(normalizeClientMetadataHost);
  if (hosts.some((host) => host === undefined)) {
    context.addIssue({
      code: "custom",
      message:
        "must hold only DNS host names such as claude.ai: no scheme, port, path, wildcard, IP address or loopback name",
    });
  }
  return hosts.filter((host) => host !== undefined);
}

/**
 * Settings whose empty value (`NAME=`) stops startup instead of counting as unset. For each, the
 * value used when it is unset lets clients do more, reach more or authenticate less than a value
 * the operator may have meant, so a templating mistake that leaves it empty must not pass
 * silently: the full tier, `orca_execute` on, every target, no deny pattern, the default host or
 * metadata-host lists, an endpoint left open by `MCP_HTTP_ALLOW_UNAUTHENTICATED=true` once the
 * token or OAuth switch is gone, or the CLI's own default Orca data (with the desktop's pairings)
 * in place of the server's. Every other setting's empty value still counts as unset, because its
 * unset value is the narrower one or changes nothing that clients can do.
 */
export const NEVER_EMPTY_SETTINGS: ReadonlySet<string> = new Set([
  "MCP_HTTP_ALLOWED_HOSTS",
  "MCP_HTTP_BEARER_TOKEN",
  "MCP_HTTP_BEARER_TOKEN_FILE",
  "MCP_OAUTH_ENABLED",
  "MCP_OAUTH_CLIENT_METADATA_HOSTS",
  "ORCA_MCP_TIER",
  "ORCA_MCP_EXECUTE",
  "ORCA_MCP_TARGETS",
  "ORCA_MCP_DENY",
  "ORCA_MCP_DATA_DIR",
  "ORCA_USER_DATA_PATH",
]);

/** Why an empty value of a {@link NEVER_EMPTY_SETTINGS} setting is refused. */
export const EMPTY_VALUE_MESSAGE = "is empty: set it or remove the line";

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
  ...eventsShape,
});

/** The environment after per-field validation, defaults and parsing. */
export type RawEnv = z.infer<typeof RawEnvSchema>;
