/**
 * CLI flags whose value is a secret: a password, a cookie, a stored token, a sign-in's code. The
 * policy gate never records such a value (the audit record keeps the flag's name and the redaction
 * marker) and removes it from that call's own answer and error, as it does for a runtime method's
 * parameter the reach table marks `secret`. A confirmation prompt shows the marker in its place.
 *
 * Found by a sweep at the pinned commit (`orca-pin.json`) from both ends: every CLI row whose reason
 * names a runtime method with a `secret` parameter, and every call site, under Orca's `src/cli`, of
 * such a method, traced back to what fills the parameter (a flag, a positional, stdin or an
 * environment variable). Orca's own redaction of its arguments was swept too: at the pin it
 * redacts only `account add --answer` (`redactLoginAnswers`). The methods whose secret no flag
 * carries are listed, with why, in `secret-flag-exemptions.ts`; the test beside this file fails on
 * a method or a twin pair in neither list.
 *
 * Every row's `source` is relative to the Orca repository.
 */

/**
 * Which part of each value is secret: all of it, or what follows its first `=` (a `key=value`
 * answer, whose key Orca itself shows).
 */
export type SecretPart = "whole" | "after-first-equals";

/** The runtime method parameter a flag's value fills. */
export interface FilledParameter {
  /** The method, such as `browser.setCredentials`. */
  readonly method: string;
  /** Its parameter the reach table marks `secret`, such as `pass`. */
  readonly parameter: string;
}

/** One CLI flag whose value is a secret. */
export interface SecretFlag {
  /** The canonical command path, such as `set credentials`. */
  readonly command: string;
  /** The flag, without `--`. */
  readonly flag: string;
  /** The method parameter the value fills; absent when the value goes to no runtime method. */
  readonly fills?: FilledParameter;
  /** Which part of each value is secret. */
  readonly part: SecretPart;
  /** Why the value is a secret, in one line. */
  readonly reason: string;
  /** Where the handler reads it, at the pinned commit. */
  readonly source: string;
}

/** A row for a flag whose whole value fills a method's secret parameter. */
function fills(
  command: string,
  flag: string,
  details: FilledParameter & Pick<SecretFlag, "reason" | "source">,
): SecretFlag {
  const { method, parameter, reason, source } = details;
  return { command, flag, fills: { method, parameter }, part: "whole", reason, source };
}

/** Every secret CLI flag at the pin, by command, then by flag. */
export const SECRET_FLAGS: readonly SecretFlag[] = [
  {
    command: "account add",
    flag: "answer",
    part: "after-first-equals",
    reason:
      "An answer to the OpenCode sign-in form, `key=value`, handed to its local login; Orca itself shows only the key, since form answers can hold secrets.",
    source:
      "src/cli/accounts/data-account-commands.ts:118-123,150-161; src/cli/accounts/account.ts:132; src/cli/specs/account.ts:11-12",
  },
  fills("bot tools connect", "finish", {
    method: "bots.tools.finishSignIn",
    parameter: "address",
    reason: "The pasted redirect address, which carries the sign-in's authorization code.",
    source: "src/cli/bots/bot-tools.ts:229,244-248; src/cli/specs/bot.ts:221-223",
  }),
  fills("cookie set", "value", {
    method: "browser.cookie.set",
    parameter: "value",
    reason: "A cookie value the page sends, which can be a session credential.",
    source: "src/cli/browser/browser-cookie.ts:46-50,74; src/cli/specs/browser-advanced.ts:32",
  }),
  fills("set credentials", "pass", {
    method: "browser.setCredentials",
    parameter: "pass",
    reason: "An HTTP authentication password the page sends.",
    source: "src/cli/browser/browser-env.ts:75-85; src/cli/specs/browser-advanced.ts:179-182",
  }),
  fills("set headers", "headers", {
    method: "browser.setHeaders",
    parameter: "headers",
    reason: "Extra HTTP headers the page sends, as one JSON text, which can carry a credential.",
    source: "src/cli/browser/browser-env.ts:69-73; src/cli/specs/browser-advanced.ts:173",
  }),
  fills("storage local set", "value", {
    method: "browser.storage.local.set",
    parameter: "value",
    reason: "A localStorage value the page reads, where sites keep access tokens.",
    source: "src/cli/browser/browser-storage.ts:13-21; src/cli/specs/browser-advanced.ts:223",
  }),
  fills("storage session set", "value", {
    method: "browser.storage.session.set",
    parameter: "value",
    reason: "A sessionStorage value the page reads, where sites keep access tokens.",
    source: "src/cli/browser/browser-storage.ts:36-44; src/cli/specs/browser-advanced.ts:242",
  }),
];

/**
 * The secret flags of one command, by flag name.
 *
 * @param command - The canonical command path, such as `cookie set`.
 * @returns Each secret flag's name with the part of its value that is secret; empty for a command
 *   with none.
 */
export function findSecretFlags(command: string): ReadonlyMap<string, SecretPart> {
  return new Map(
    SECRET_FLAGS.filter((row) => row.command === command).map((row) => [row.flag, row.part]),
  );
}
