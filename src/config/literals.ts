/**
 * Closed value sets that the configuration accepts. They live in `config/`, the lowest layer,
 * so `loadEnv` can validate them; higher layers derive their types from these tuples
 * (for example `policy/` derives `Tier` and `TransportMode`) instead of redefining them.
 */

/** How MCP clients reach this server: `stdio` for a local child process, `http` for Streamable HTTP. */
export const TRANSPORT_MODES = ["stdio", "http"] as const;

/**
 * Access tiers, lowest first. `observe` allows reads, `message` adds messaging agents,
 * `full-confirm` allows everything except `self` and asks a human before `destructive`
 * operations, and `full` allows everything.
 */
export const TIERS = ["observe", "message", "full-confirm", "full"] as const;

/** pino log levels accepted by `LOG_LEVEL`. */
export const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const;
