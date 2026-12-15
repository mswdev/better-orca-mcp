/**
 * Replaces every redacted value. No redaction pattern matches it, so redaction is idempotent. It
 * lives here, below `redaction.ts`, so the row helpers beside it can recognise it; `redaction.ts`
 * exports it again for everyone else.
 */
export const REDACTED = "[redacted]";
