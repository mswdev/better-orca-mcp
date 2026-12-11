# Security

## The Four Invariants

Every change must keep these true. A pull request that weakens one is rejected.

1. **One policy gate on every path to a backend.** Tools, resources, prompts and the sandbox reach Orca only through `PolicyGate`. The layer test refuses value imports of `backend/` from those units.
2. **Default-deny classification.** An operation with no operation class needs the `full` tier, and a test fails while any unclassified operation exists.
3. **Only the backend chooses the target.** Callers name a target; the backend turns it into Orca's own selection. Caller arguments can never carry `--environment`, `--pairing-code`, `--host`, `--project-host-setup`, `--parent-environment`, `--include-remote`, `--on` or `--on-client` (`TARGET_SELECTION_FLAGS` in `src/backend/request.ts`). The backend sets `--host` itself, only from the typed execution host (`CliArgs.executionHost`) and only as `local` or `ssh:<id>`, never `runtime:<id>` or a host name. Ambient variables never choose a target, a profile, an execution host or a caller identity: the CLI backend never passes any of the variables below to the CLI it starts (`AMBIENT_SELECTION_VARIABLES` in `src/backend/ambient-variables.ts` is the same list, and a test keeps them equal). `ORCA_USER_DATA_PATH`, which chooses the saved pairings the CLI sees, is set only by the backend, from configuration.
   - Runtime, pairing or profile: `ORCA_ENVIRONMENT`, `ORCA_PAIRING_CODE`, `ORCA_REMOTE_PAIRING`, `ORCA_DEV_USER_DATA_PATH`, `ORCA_E2E_USER_DATA_DIR`, `ORCA_E2E_HOME_DIR`, `ORCA_RUNTIME_SOURCE_ID`, `ORCA_RUNTIME_SOURCE_INCARNATION`, `ORCA_RUNTIME_SOURCE_PROFILE_PATH`, `ORCA_STRUCTURED_SESSION`, `ORCA_CLI_COMMAND`.
   - Host or directory of the caller: `ORCA_ORCHESTRATION_COMPATIBILITY_HOST_KIND`, `ORCA_ORCHESTRATION_COMPATIBILITY_HOST_ID`, `ORCA_ORCHESTRATION_COMPATIBILITY_HOST_INCARNATION`, `ORCA_ORCHESTRATION_COMPATIBILITY_ATTACHMENT`, `ORCA_CLI_CWD`, `ORCA_CLI_WSL_DISTRO`.
   - Identity of the caller (terminal, pane, tab, workspace, agent session, bot or account): `ORCA_TERMINAL_HANDLE`, `ORCA_PANE_KEY`, `ORCA_AGENT_PANE`, `ORCA_TAB_ID`, `ORCA_WORKTREE_ID`, `ORCA_WORKSPACE_ID`, `ORCA_AGENT_SESSION_ID`, `ORCA_AGENT_SESSION_TOOL_TOKEN`, `ORCA_AGENT_LAUNCH_TOKEN`, `ORCA_AGENT_LAUNCH`, `ORCA_BOT_TOOLS_TOKEN`, `ORCA_MCP_TOKEN`, `ORCA_SHARED_TOOL_PROCESS_PROVIDER`, `ORCA_AGENT_TEAMS_TEAM_ID`, `ORCA_AGENT_TEAMS_TOKEN`, `ORCA_CLOUD_AUTH_TOKEN`.
   - A shared tool process's session and an agent-teams tmux pane: `HERMES_SESSION_ID`, `HERMES_SESSION_CHAT_ID`, `HERMES_HOME`, `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_APP_DATA_DIR`, `TMUX_PANE`.
   - Not read by the CLI at the pinned commit, removed in case a later Orca reads it: `ORCA_SESSION_TOOL_TOKEN`.
4. **No pairing codes or tokens in any output or log.** Not in tool results, errors, logs, test output, fixtures, CI logs or commit messages. In `src/` there is one redactor, `src/redaction.ts`, with two levels. The strict level (`redactText`, and `redactValue` by default) adds key-value, flag, header and bearer heuristics and is for logs, errors, audit records and diagnostics; the content level (`redactContentText`, `redactValue(value, "content")`) removes only what is certain (registered secrets, `orca://` links, the web client's `pairing=` parameter, JWTs, and base64 JSON that holds a credential-named key or a value it would remove, such as a bare pairing code) and is for result payloads that carry observed content or values a client sends back, such as Orca's base64 JSON page cursors, which it must not rewrite. At both levels every string under a credential-named key is replaced (at the content level `attachmentId` and `connectionIncarnation` are ordinary ids; compatibility evidence is still replaced whole). Literal secrets known at startup are added with `registerSecretValues`, and the logger runs the strict level over every line. Never write a second redactor in `src/`. (The integration harness's shell script keeps its own small filter, because it runs outside Node.)

## No-Touch Zones

These require **explicit approval** before any change:

- `src/backend/native/vendored/` — the bundled Orca client, produced by a script at the commit pinned in `orca-pin.json`. **Never hand-edit;** regenerate it.
- Generated catalog files (`*.generated.ts` and catalog data under `src/catalog/`) — produced by the catalog build. **Never hand-edit;** regenerate them.
- `orca-pin.json` — change only together with the harness and with checksums verified against the release.
- `.env*` files, CI workflows, authentication and authorization code, cryptography.

## Secrets

- **Pairing codes, pairing files and tokens are never logged or returned.** Treat an `orca://` pairing link, its query values, bearer tokens, OAuth secrets and the operator password the same way.
- **Pass secrets by file or pipe,** never as an echoed value. No `set -x` near them. Mask them in CI.
- **Error messages name the variable or command, never the value.** Build your own errors around child processes: Node's spawn errors carry the full argument list.
- **Never hardcode secrets.** Tests use obviously fake values.

## Safety

- **Never touch a real Orca from tests.** `npm test` reaches no Orca; integration tests run only inside the container harness.
- **Validate all input** from MCP clients with a schema. Never trust client input.
- **Flag security concerns proactively.**
