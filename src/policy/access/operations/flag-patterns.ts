/**
 * Patterns for the flag values the action operations take. `buildCliArgs` matches each against
 * the whole value (it anchors the pattern itself) and refuses a NUL character, so these only say
 * what a value may hold. Free text from a client is only ever a flag value, which the backend
 * renders as one `--name=value` token: Orca's parser reads it back whole, even when it starts
 * with `--` (`parseArgs` in `src/cli/arguments/args.ts`, pinned commit).
 */

/**
 * Free text a client sends (a message, a prompt, an answer): one character or more, any
 * character but NUL. `[\s\S]` rather than `.`, so line breaks match too. Tools bound its length
 * and its control characters before it gets here.
 */
export const FREE_TEXT_PATTERN = /[\s\S]+/;

/**
 * An agent CLI id as `agent installed` lists it and `--agent` takes it (`claude`, `codex`,
 * `gemini`, ...): lowercase letters, digits and `-`, starting with a letter.
 *
 * Orca reference (pinned commit): `isTuiAgent` and the agent catalog in
 * `src/shared/agent-launch/`; the ids `agent installed` prints in `src/cli/specs/agent-launch.ts`.
 */
export const AGENT_ID_PATTERN = /[a-z][a-z0-9-]{0,31}/;

/** A request id Orca issued: a UUID (`isOrchestrationRetryRequestId`, pinned commit). */
export const REQUEST_ID_PATTERN =
  /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/;

/** A repository id as `repo list` reports it (a UUID at the pinned release). */
export const REPOSITORY_ID_PATTERN = /[A-Za-z0-9][A-Za-z0-9_-]{0,127}/;

/**
 * A worktree id as `worktree ps` reports it: `<repository id>::<absolute path>`. The path may
 * hold any character but a control character (C0, DEL or C1) or a Unicode line or paragraph
 * separator: the characters this server never shows, so never passes back, in an id
 * (`toUntrustedIdentifier`).
 */
export const WORKTREE_ID_PATTERN = new RegExp(
  `${REPOSITORY_ID_PATTERN.source}::/[^\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]{0,4096}`,
);

/**
 * A repository id behind Orca's `id:` selector prefix. Pinned to the `id:` form so the selector
 * can never be a path, a name or `current`, which the CLI resolves on this server's own machine.
 */
export const REPOSITORY_SELECTOR_PATTERN = new RegExp(`id:${REPOSITORY_ID_PATTERN.source}`);

/** A worktree id behind Orca's `id:` selector prefix, for the same reason. */
export const WORKTREE_SELECTOR_PATTERN = new RegExp(`id:${WORKTREE_ID_PATTERN.source}`);

/**
 * A new worktree's name: letters, digits, `.`, `_` and `-`, starting with a letter or digit, at
 * most 64 characters. Orca uses it for the worktree's folder and branch, so it is kept to
 * characters every file system and git accept.
 */
export const WORKTREE_NAME_PATTERN = /[A-Za-z0-9][A-Za-z0-9._-]{0,63}/;

/**
 * A model id as `agent models` lists it: provider ids such as `sonnet`, `gpt-6-astra`,
 * `provider/model`, or a bracketed variant. Only ids Orca listed are passed.
 */
export const MODEL_ID_PATTERN = /[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,127}/;

/** A reasoning effort as `agent models` lists it (`low`, `high`, `xhigh`, ...). */
export const EFFORT_PATTERN = /[a-z][a-z0-9-]{0,31}/;

/**
 * A pattern that matches only a whole value, as `buildCliArgs` applies flag rules: for checking a
 * client's argument against the same rule in its input schema.
 *
 * @param pattern - A pattern written without `^` and `$`.
 * @returns The anchored pattern.
 * @example wholeValuePattern(REQUEST_ID_PATTERN).test("x" + uuid) // false
 */
export function wholeValuePattern(pattern: RegExp): RegExp {
  return new RegExp(`^(?:${pattern.source})$`);
}
