# Security

## The Four Invariants

Every change must keep these true. A pull request that weakens one is rejected.

1. **One policy gate on every path to a backend.** Tools, resources, prompts and the sandbox reach Orca only through `PolicyGate`. The layer test refuses value imports of `backend/` from those units.
2. **Default-deny classification.** An operation with no operation class needs the `full` tier, and a test fails while any unclassified operation exists.
3. **Only the backend chooses the target.** Callers name a target; the backend turns it into Orca's own selection. Caller arguments can never carry `--environment`, `--pairing-code`, `--host`, `--project-host-setup`, `--parent-environment`, `--include-remote`, `--on` or `--on-client` (`TARGET_SELECTION_FLAGS` in `src/backend/request.ts`). The backend sets `--host` itself, only from the typed execution host (`CliArgs.executionHost`) and only as `local` or `ssh:<id>`, never `runtime:<id>` or a host name. A command that makes Orca's CLI reach a second runtime by itself runs only where this server serves that runtime, or where the README's "What a target fronts" says why it may (the store-id read of `worktree show|current|ps` and the recipe-VM wake of `worktree activate`): the backend refuses the rest (`SECOND_RUNTIME_ROWS` in `src/backend/cli/routed/second-runtime.ts`), and `npm run catalog:check` fails when Orca's CLI builds a runtime client, or calls this machine's runtime directly, in a way its reviewed lists (`scripts/build-catalog/runtime-clients.ts`) do not have. Ambient variables never choose a target, a profile, an execution host or a caller identity: the CLI backend never passes any of the variables below to the CLI it starts (`AMBIENT_SELECTION_VARIABLES` in `src/backend/ambient-variables.ts` is the same list, and a test keeps them equal). `ORCA_USER_DATA_PATH`, which chooses the saved pairings the CLI sees, is set only by the backend, from configuration.
   - Runtime, pairing or profile: `ORCA_ENVIRONMENT`, `ORCA_PAIRING_CODE`, `ORCA_REMOTE_PAIRING`, `ORCA_DEV_USER_DATA_PATH`, `ORCA_E2E_USER_DATA_DIR`, `ORCA_E2E_HOME_DIR`, `ORCA_RUNTIME_SOURCE_ID`, `ORCA_RUNTIME_SOURCE_INCARNATION`, `ORCA_RUNTIME_SOURCE_PROFILE_PATH`, `ORCA_STRUCTURED_SESSION`, `ORCA_CLI_COMMAND`.
   - Host or directory of the caller: `ORCA_ORCHESTRATION_COMPATIBILITY_HOST_KIND`, `ORCA_ORCHESTRATION_COMPATIBILITY_HOST_ID`, `ORCA_ORCHESTRATION_COMPATIBILITY_HOST_INCARNATION`, `ORCA_ORCHESTRATION_COMPATIBILITY_ATTACHMENT`, `ORCA_CLI_CWD`, `ORCA_CLI_WSL_DISTRO`.
   - Identity of the caller (terminal, pane, tab, workspace, agent session, bot or account): `ORCA_TERMINAL_HANDLE`, `ORCA_PANE_KEY`, `ORCA_AGENT_PANE`, `ORCA_TAB_ID`, `ORCA_WORKTREE_ID`, `ORCA_WORKSPACE_ID`, `ORCA_AGENT_SESSION_ID`, `ORCA_AGENT_SESSION_TOOL_TOKEN`, `ORCA_AGENT_LAUNCH_TOKEN`, `ORCA_AGENT_LAUNCH`, `ORCA_BOT_TOOLS_TOKEN`, `ORCA_MCP_TOKEN`, `ORCA_SHARED_TOOL_PROCESS_PROVIDER`, `ORCA_AGENT_TEAMS_TEAM_ID`, `ORCA_AGENT_TEAMS_TOKEN`, `ORCA_CLOUD_AUTH_TOKEN`.
   - A shared tool process's session and an agent-teams tmux pane: `HERMES_SESSION_ID`, `HERMES_SESSION_CHAT_ID`, `HERMES_HOME`, `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_APP_DATA_DIR`, `TMUX_PANE`.
   - Not read by the CLI at the pinned commit, removed in case a later Orca reads it: `ORCA_SESSION_TOOL_TOKEN`.
4. **No pairing codes or tokens in any output or log.** Not in tool results, errors, logs, test output, fixtures, CI logs or commit messages. In `src/` there is one redactor, `src/redaction.ts`, with two levels, built on the pure helpers in `src/redaction/`.
   - **Content level** (`redactContentText`, `redactValue(value, "content")`). It removes only what is certain:
     - registered secrets and `orca://` links (raw or percent-encoded);
     - the web client's `pairing=` parameter, and a credential-named parameter in a web address's query or fragment;
     - the token in a loopback browser debugging address;
     - JWTs, and base64 JSON that holds a credential-named key, a pairing offer's own key or a value it would remove, such as a bare pairing code.

     It is for result payloads that carry observed content or values a client sends back, such as Orca's base64 JSON page cursors, which it must not rewrite.
   - **Strict level** (`redactText`, and `redactValue` by default). It adds key-value, flag, header and bearer heuristics and removes all base64 JSON. It is for logs, errors, audit records and diagnostics.
   - **Both levels:**
     - Text is read as rows: a string splits at its line breaks (`\n`, `\r\n` (one break), a lone `\r`, vertical tab, form feed, U+0085, U+2028 and U+2029: Unicode's mandatory breaks, one list in `redaction/row-breaks.ts`), and the strings of an array (and `redactLines`) are consecutive rows. A list of rows is never redacted one element at a time.
     - Registered secrets go first: whole, in each written form and cut by row breaks, before any other rule reads the text (`removeSecretsFromRows` in `redaction/row-breaks.ts`), so no rule can take part of one and leave the rest.
     - Each row also loses any base64 run of 12 or more characters that is a piece of a pairing code (`redaction/encoded-pieces.ts`), and any row of a QR code drawn in text (`redaction/qr-rows.ts`).
     - A removal that reaches a row's edge takes the neighbouring word across the row break, and a registered secret that row breaks cut goes from every row it touches (`redaction/row-breaks.ts`).
     - Rows too narrow to hold a 12-character piece that look wrapped are read as one run, and any piece of a pairing code in it goes from every row it touches (`redaction/narrow-rows.ts`).
     - Every string under a credential-named key is replaced. Page cursors (`pageToken`, `nextPageToken`, `historyToken`) are not credential keys. At the content level `attachmentId` and `connectionIncarnation` are ordinary ids; compatibility evidence is still replaced whole.
   - **A budget for one call** (`redaction/call-budget.ts`), counted before any rule runs:
     - at both levels at most 1,048,576 rows (`ROW_BUDGET`): every row of every string, split at the same breaks and counted from the same list, keys included, and every other item, array and object;
     - at the strict level also at most 4,194,304 characters (`STRICT_CHARACTER_BUDGET`); a content-level call counts characters only when its caller sets a character budget of its own (`contentCharacters`).

     A call over either is withheld whole, never returned in part. A text becomes `[withheld: too many rows to check for secrets]` (`WITHHELD`) or `[withheld: too long to check for secrets]` (`WITHHELD_TOO_LONG`). A list of lines keeps its length, with the marker first and empty lines after it. An array becomes `[marker]` and an object `{ "withheld": marker }`. Neither marker is `[redacted]`, so a reader can tell "too much to check" from "a secret was here". What each caller shows:
     - an answer, typed or untyped: an `unexpected_answer` failure that says why (`withheldAnswer` in `src/policy/access/gated-call.ts`);
     - an Orca error message: this server's sentence for the code, with the marker as Orca's words;
     - a stream frame: a journal event of kind `withheld`, with its reason (`too_many_rows` or `too_long`) in this server's words.
   - **The answer count** (`findJsonTextExcess` in `backend/_shared/json-text-count.ts`), before an answer from Orca is redacted: its `{ } [ ] , :` and every row break inside its strings, from the same list (`ROW_BREAK_CHARACTERS`), escaped or not and `\r\n` as one, against one limit (524,288 in `ANSWER_TEXT_LIMITS`; a staged paired answer is also held to `PAIRED_ANSWER_TEXT_LIMITS`). An answer past it is refused with `reply_too_large`, not withheld. Every row and item the budget counts but the first follows a character the count counts, so an answer the count allows stays under the row budget. A test fails if the count and the redactor break at different characters. An error a paired runtime sends in one frame is not counted (Orca's own client reads it), so the row budget still bounds its message.
   - **Field by field:** an audit record and a log line are redacted one field at a time (`redactFieldByField`). In an audit record each CLI flag and each RPC parameter is a field of its own; a CLI call's positionals stay one list. So a field over the budget withholds only itself, and what this server wrote about the call stays. Below the budget the output is the same as one call over the whole object.
   - **Literal secrets** known at startup or pairing are added with `registerSecretValues`, which refuses values under 12 characters (`MIN_REGISTERED_SECRET_LENGTH`).
   - **The logger** runs the strict level over every line, field by field.
   - **Answers are read in turns** (`AnswerTurns` in `backend/_shared/answer-turns.ts`, made once with the answer slots in `backend/orca-access.ts`). Every heavy step of reading an answer (the count and parse, the backend's redaction pass, building the result, the gate's redaction pass, the tool's output) runs only on a grant from that one queue, on every path: CLI, paired one-frame and staged, `local`, and an error's data. The gate's call type requires the run, so no caller of `execute` reads an answer outside it. Both redaction passes still run, over the same data, in the same order relative to the decision and the audit line: the outcome is audited before the gate's pass, and a call cancelled between the passes is audited as before and returns no data. Waiting for a turn never fails a call for time; only the caller's cancellation drops the steps left, with a `cancelled` error that is not retryable and says Orca ran the call. A call keeps its target's slot (native or CLI) until its run closes, so the answers waiting for their turns are at most `ORCA_MCP_CLI_CONCURRENCY` for each target in use. Across targets, the text they hold is bounded by the server's one budget for answer text (`AnswerBudget` in `backend/_shared/answer-budget.ts`, made once with the answer slots), and the CLI processes by the server's pool (`SERVER_PROCESS_SLOTS`).
   - **The policy gate** also removes, for one `rpc:` call only, the secret values the call sends (`findCallSecrets`) and the credentials its method's answer holds under ordinary keys (`RPC_ANSWER_SECRET_PATHS`).

   Never write a second redactor in `src/`. (The integration harness's shell script keeps its own small filter, because it runs outside Node.)

## No-Touch Zones

These require **explicit approval** before any change:

- `src/backend/native/vendored/` — the bundled Orca client, produced by a script at the commit pinned in `orca-pin.json`. **Never hand-edit;** regenerate it.
  - The script changes two things in Orca's code, and nothing else (both in `scripts/vendor-orca-client/client-bundle.ts`, recorded in the bundle's metadata under `moduleSubstitutions`):
    - **The socket** (`WS_SUBSTITUTE`): its imports of `ws` load `src/backend/native/socket/deferred-web-socket.ts` instead, and `npm run vendor:check` fails on any other import of `ws` in the bundle. It also fails on a socket built any other way: the bundle's socket sites, the globals and Node built-ins that could build one, and its loads of a computed name are counted against a pinned list (`scripts/vendor-orca-client/checks/socket-sites.ts`, which names what the count cannot see).
    - **The request router's parse** (`FRAMES_SUBSTITUTE`): the router's one import of `parseRemoteRuntimeJsonText` loads a module the build writes, which exports Orca's own function wrapped by `countedRequestFrameParse` (`src/backend/native/socket/counted-request-frames.ts`). Every other importer, the stream's frame router among them, keeps Orca's function. `npm run vendor:check` fails on a parse beyond a pinned list, site by site: the references to Orca's frame parse, the router's counted call among them, the bundle's `JSON.parse` calls, and its other references to `JSON` (`scripts/vendor-orca-client/checks/parse-sites.ts`, which names what the count cannot see).
  - The socket module is `ws`'s own `WebSocket`, with two options set on every client socket, overriding the caller's values:
    - `allowSynchronousEvents: false`, so each frame is handled in a loop turn of its own;
    - `perMessageDeflate: false`, so no compression is offered, and a runtime that answers with it anyway fails the handshake (`target_unreachable`).
  - Each socket also carries an answer account: it reads `callAccounts` (`src/backend/_shared/answer-budget.ts`) once, when it is built, keeps it, and runs the listeners of each `message` event inside `frameAccounts` set to it. A socket built outside any dial (a stream's) carries none. Every other event, and what `emit` returns, are `ws`'s own; it reads nothing of a frame and logs nothing. This holds because every request dials a socket of its own: `npm run vendor:check` fails if anything in the bundle registers Orca's one link, a long-lived socket for many requests (`scripts/vendor-orca-client/checks/one-link.ts`).
  - It sets nothing else.
  - The counted parse reads only a frame's length and its socket's account, and logs nothing. It charges the frame to the account, then calls Orca's function with the same text. A frame with no account, a charge the budget refuses, or a frame on a socket whose call has closed is not parsed and takes nothing: Orca's router ends that request as an invalid answer, and the paired channel reads a refusal from the account.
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
- **Every Orca CLI process starts in `runProcess`** (`src/backend/cli/process-runner.ts`), which holds a slot of the server's one pool (`SERVER_PROCESS_SLOTS`, sized by `ORCA_MCP_CLI_PROCESSES`) from before the spawn until the process exits. A call takes its target's slot first, then the pool's, and its waits come out of its own time. No other file in `src/` reaches `node:child_process` except for its types; a test fails if one does. The `pair` command's processes run in a pool of their own. One pool slot is the listing's only, and calls that wait on purpose leave at least one more (`config/cli-processes.ts`, `ProcessSlots`).
- **A fan-out over targets fits the pool.** It runs no more targets at once than `fanOutTargetsFor` allows, so it alone never leaves a target unasked. A call this server never started carries `serverNeverStarted` (set only by the backend, never read from Orca's data; a fan-out that stops a target's work sets it only by copying the flag of that work's own outcome), and readers show it as not asked, never as unreachable.
- **Flag security concerns proactively.**
