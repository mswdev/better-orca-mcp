# better-orca-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server for [Orca ADE](https://github.com/stablyai/orca). It lets MCP clients observe Orca on this machine and on every Orca runtime the operator has paired with it.

> **Early version.** The server offers ten tools: seven that only read (`orca_targets`, `orca_worktree_list`, `orca_fleet_status`, `orca_agent_list`, `orca_agent_read`, `orca_session_search` and `orca_agent_wait`) and three that act (`orca_agent_send`, `orca_agent_respond` and `orca_work_start`). More tools, resources and prompts will follow.

> [!WARNING]
> **Choose a tier before you connect a client.** `ORCA_MCP_TIER` defaults to `full`, the highest tier, which is meant to let a client do anything Orca can do on every target: run commands, drive agents and remove worktrees. Set `ORCA_MCP_TIER=observe` unless you need more. At `full-confirm` or `full`, the tools in this version can start coding agents and type into their terminals, and the tier you set now is the ceiling for every tool added later.

## Requirements

- Node.js 24.11 or newer
- The Orca CLI (`orca`, or `orca-ide` on Linux) on the machine that runs the server
- Docker, only for the container image or the integration harness

## Quick start: stdio

The client starts the server as a child process and talks to it over standard input and output. In stdio mode the server also offers `local`, the Orca running on this machine, as a target.

```bash
npm ci
npm run build
```

Then add it to your MCP client. Most clients take a JSON entry like this one:

```json
{
  "mcpServers": {
    "orca": {
      "command": "node",
      "args": ["/path/to/better-orca-mcp/dist/index.js"],
      "env": {
        "ORCA_MCP_TIER": "observe",
        "ORCA_MCP_DATA_DIR": "/path/to/data"
      }
    }
  }
}
```

Over stdio the server's Orca CLI uses Orca's own data directory, as the `orca` command in your shell does: it reaches the Orca running on this machine as `local`, and every machine your desktop Orca has paired with is a target too. `ORCA_MCP_DATA_DIR` holds only the server's own files (the audit log). Set `ORCA_USER_DATA_PATH` only to point the CLI at another Orca data directory.

A stdio client runs the server with your own rights. Nothing authenticates it; the tier is the only limit.

## Quick start: HTTP in a container

The image runs Streamable HTTP on port 3000, keeps its data in `/data` and carries its own Orca CLI. Over HTTP there is no `local` target: the server reaches Orca only through runtimes you pair with it.

```bash
docker build -t better-orca-mcp .

# Pair a remote Orca runtime (see "Pairing" below); the code is read from the file, never typed.
docker run --rm -i -v /path/to/data:/data better-orca-mcp \
  pair add --name build-server < /path/to/secrets/pairing-code

docker run -d --name better-orca-mcp \
  -p 127.0.0.1:3000:3000 \
  -v /path/to/data:/data \
  -v /path/to/secrets/bearer-token:/run/secrets/bearer-token:ro \
  -e MCP_HTTP_BEARER_TOKEN_FILE=/run/secrets/bearer-token \
  -e MCP_HTTP_ALLOWED_HOSTS=orca.example.com,localhost \
  -e ORCA_MCP_TIER=observe \
  better-orca-mcp
```

Clients connect to `http://localhost:3000/mcp` (or `https://orca.example.com/mcp` behind a TLS proxy) and send `Authorization: Bearer <token>`.

## Pairing and doctor

A **target** is a machine the server can act on: `local` (stdio only) or a paired Orca runtime, addressed by the name you pair it under. Pairings live in the Orca data directory the server's CLI uses (`ORCA_USER_DATA_PATH`). Over HTTP that defaults to `<ORCA_MCP_DATA_DIR>/orca`, the server's own (`/data/orca` in the image). Over stdio it defaults to Orca's own data directory, so `pair add` and `pair remove` change your desktop Orca's saved pairings, unless you set `ORCA_USER_DATA_PATH`.

```bash
better-orca-mcp pair add --name <name>    # reads the pairing code or link from standard input
better-orca-mcp pair list [--json]
better-orca-mcp pair remove --name <name>
better-orca-mcp doctor [--json]
```

- Get a pairing code from the runtime you want to reach (for example `orca-ide pair` on a server running `orca-ide serve`). A pairing code is a secret: `pair add` accepts it only from a pipe or a redirected file, never from a terminal, and never prints it. Delete the file afterwards; a code is single use.
- `doctor` checks every target: reachable, accepts this server's pairing, speaks a compatible protocol, and whether it runs a newer Orca than the release this server was built against. It exits non-zero when any target is unhealthy.

Run these with the same `ORCA_MCP_DATA_DIR` (or `ORCA_USER_DATA_PATH`) as the server, and with `MCP_TRANSPORT=http` if the server runs over HTTP, so `doctor` does not check `local`.

## HTTP authentication

The HTTP transport refuses to start without one of these:

- **OAuth**, for hosted clients such as Claude and ChatGPT: `MCP_OAUTH_ENABLED=true`. See [OAuth](#oauth).
- **A bearer token**, at least 32 characters: `MCP_HTTP_BEARER_TOKEN_FILE` (preferred) or `MCP_HTTP_BEARER_TOKEN`. Every client that holds the token gets `ORCA_MCP_TIER`. A request with a missing or wrong token gets `401`. With OAuth on, a bearer token keeps working beside it; OAuth is tried first.
- **`MCP_HTTP_ALLOW_UNAUTHENTICATED=true`**, only for a trusted private network: anyone who can reach the port gets `ORCA_MCP_TIER`. The server warns at startup. It is ignored, with a warning, while a bearer token or OAuth is configured.

### Host allow-list

Against DNS rebinding, the server answers only requests whose `Host` (and a browser's `Origin`) names an allowed host. By default that is `localhost`, `127.0.0.1` and `[::1]`, plus the host of `MCP_PUBLIC_URL`. Behind a proxy, or when clients reach the server by another name, list every name in `MCP_HTTP_ALLOWED_HOSTS` (host names only, no ports). Other hosts get `403`.

## OAuth

Hosted MCP clients such as Claude (claude.ai, Claude Desktop, Claude Code) and ChatGPT sign in with OAuth instead of a static token. With OAuth on, the server is its own authorization server: one operator, one password, no user accounts and no identity provider. You approve each client once in your browser and choose its tier there; the client then refreshes its tokens on its own.

### Set it up

OAuth works over HTTP only (on stdio it is ignored, with a warning). Run the server behind a TLS proxy that answers on a public https name:

```bash
docker run -d --name better-orca-mcp \
  -p 127.0.0.1:3000:3000 \
  -v /path/to/data:/data \
  -v /path/to/secrets/operator-password:/run/secrets/operator-password:ro \
  -e MCP_OAUTH_ENABLED=true \
  -e MCP_PUBLIC_URL=https://orca.example.com \
  -e MCP_OAUTH_OPERATOR_PASSWORD_FILE=/run/secrets/operator-password \
  -e ORCA_MCP_TIER=observe \
  better-orca-mcp
```

- **`MCP_PUBLIC_URL`**: the origin clients reach, https and no path. It is the OAuth issuer, and `<MCP_PUBLIC_URL>/mcp` is the protected resource. The OAuth endpoints take their scheme and host from it, never from forwarding headers.
- **The operator password**, at least 12 characters: `MCP_OAUTH_OPERATOR_PASSWORD_FILE` (preferred) or `MCP_OAUTH_OPERATOR_PASSWORD`. It is what you type to approve a client.
- **`ORCA_MCP_DATA_DIR`** (`/data` in the image): the grant store and keys live in its `oauth/` directory, with mode 0600. Treat it as a secret, like the pairings.

In the client, add a custom connector (or remote MCP server) with the URL `https://orca.example.com/mcp`, and leave the client id and secret empty. The client then identifies itself with a client metadata document that the server fetches from the client's own host: `claude.ai` for Claude Code, and `chatgpt.com` for ChatGPT when client metadata documents (CIMD) are the registration method chosen for the connector. Anthropic's documentation does not give the host of hosted Claude's document; if its sign-in shows "Unknown client", see [Metadata hosts and redirect URIs](#metadata-hosts-and-redirect-uris).

The client then opens your browser at the sign-in page. It shows the client's name, its client id, who publishes its details (or that it registered itself, so its name is only its own claim) and where the approval goes. Choose a tier, type the operator password and allow.

### Tiers at sign-in

- The page offers every tier up to `ORCA_MCP_TIER`, with none preselected. A client that asks for a narrower scope is offered only the tiers in it.
- The client's tokens carry the tier you chose (scope `orca:<tier>`). Restarting with a lower `ORCA_MCP_TIER` lowers every client above it; a higher one raises no one, so sign in again to choose a higher tier.
- Access tokens last 10 minutes and the client refreshes them; each refresh replaces the refresh token, and replaying an old one revokes the whole grant. An approval (a grant) expires 30 days after you give it.

### Grants and the sign-in lock

```bash
better-orca-mcp grants list [--json]       # id, tier, live tokens, created, client name, client id
better-orca-mcp grants revoke <grant-id>   # one grant and all its tokens
better-orca-mcp grants revoke --all
better-orca-mcp oauth unlock               # clears the sign-in lock
```

These commands need only `ORCA_MCP_DATA_DIR`, not the password or the transport settings, and they work while the server runs: in the container, `docker exec better-orca-mcp node /app/dist/index.js grants list`. They never print a token. A revoked client is refused from its next request on.

When a client revokes its own access token, its tokens go and its grant is listed with no live token until the server removes it: every 15 minutes it removes grants that have had no live token or code for 15 minutes.

Five wrong passwords in a row lock sign-in for 15 minutes, for everyone, and the lock survives a restart; while it holds, even the right password is refused. **Anyone who can reach the sign-in page can trigger the lock**, without knowing anything. It stops only new approvals: clients you already approved keep working and refreshing. `oauth unlock` clears it at once and says whether a lock was in force and until when.

### Keep the sign-in page private

Only your own browser needs the sign-in page: `/oauth/authorize`, the paths under it, and `/oauth/interaction`. A hosted client's servers need `/mcp`, the two `/.well-known/` metadata documents, `/oauth/token` and `/oauth/revoke` (and `/oauth/register` with dynamic registration). If your proxy can, serve the sign-in paths only to the networks your browser uses.

Two ceilings, each for the whole server and each a fixed one-minute window, stop a flood from filling the store or making the server fetch without limit:

- **30 new sign-ins a minute.** Past it, opening a sign-in shows "Too many sign-ins" (`429`) until the minute is over; sign-ins already open carry on.
- **10 client metadata documents fetched a minute.** Past it, nothing is fetched until the minute is over, and a client the server does not already know is treated as unknown: its sign-in shows "Unknown client" (`400`), and its token and revocation requests fail with `invalid_client`. Anyone who can reach the token endpoint can fill this ceiling. A client you approved keeps working through it:
  - The server keeps a fetched document for at least an hour, or longer if its publisher allows, up to a day. So a refresh every ten minutes needs no fetch, and **a client that changes its own document is seen within the hour**.
  - While the ceiling is full, a client whose document has run out of that hour gets the last good copy the server fetched, if that copy is no more than a day old. The server keeps a few dozen copies, those of clients you approved before any other. A copy is never used in place of a fetch that failed, and a document found removed is forgotten.
  - A flood that lasts longer than a day, or a restart during one (copies are kept in memory only), can still stop a client you approved until one of its fetches gets through.

With dynamic registration on, a third ceiling allows 8 registrations a minute; past it, registration answers `429`.

### Metadata hosts and redirect URIs

- A hosted client's id is the https address of its client metadata document. The server fetches it only from a host in `MCP_OAUTH_CLIENT_METADATA_HOSTS` (default `claude.ai,chatgpt.com`), over https with no port, and refuses any other before connecting. If a client's sign-in shows "Unknown client", the `client_id` in the sign-in page's address names the host its document is on; add that host if you trust it.
- An approval returns only to a redirect URI on the allow-list: by default `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect`, and `http://localhost/callback` and `http://127.0.0.1/callback` at any port (Claude Code and other local clients). A client whose document names no allowed redirect URI is refused. Add others with `MCP_OAUTH_REDIRECT_URIS`; if ChatGPT's connector settings show another redirect URI for this server, add that exact address.

### Dynamic registration

Off by default. With `MCP_OAUTH_DYNAMIC_REGISTRATION=true`, any client that can reach the server can register itself, with no credential, and the name it gives is only its own claim (the sign-in page says so). Approving it still needs the operator password, and its redirect URIs must be on the allow-list. The server keeps at most 100 registered clients and removes one that has held no grant for a day.

### Not supported

- **Browser-only clients**, which exchange their code from a web page: the token endpoint refuses a request that carries a browser `Origin`.
- **`DEBUG=oidc-provider:*` in production.** The OAuth library's debug lines go straight to standard error, around the server's redaction.

## Tiers

Every call is classified by what the Orca operation can do, and runs only if that class fits the caller's tier:

| Tier | Allows |
|------|--------|
| `observe` | `read`: listing and reading |
| `message` | `read`, and `message`: messaging an agent or answering its question |
| `full-confirm` | `read`, `message`, `write`, `exec` and `admin`; a `destructive` operation needs a human's confirmation, and is refused where none can be asked |
| `full` | Everything, including operations no class covers yet |

`self` operations act on the machine running this server and need `full` over stdio; they are always refused over HTTP. An operation with no class needs `full`.

### What tiers do not protect

- **What an agent does with a message.** At `message`, a client can instruct an agent, and the agent may run anything its own permissions allow on that target.
- **What reading reveals.** At `observe`, a client sees whatever Orca shows: branch names, paths, titles, agent states, agent conversations, terminal screens, past sessions found by search and, with later tools, file contents. Text from a target is returned as data, never as instructions, but its content is only as trustworthy as the target.
- **Who a stdio client is.** A stdio client is whoever started the server. A bearer token is one identity shared by every holder.
- **The targets themselves.** A tier limits this server's requests. It does not change what a paired runtime or its pairing allows anyone else.

## Restricting targets and operations

- **`ORCA_MCP_TARGETS`**: a comma-separated allow-list of target names, such as `local,build-server`. Any other target is hidden: it never appears in a result or an error, and naming it gets the same `unknown_target` error as a name that does not exist. Unset means every target.
- **`ORCA_MCP_DENY`**: comma-separated operation patterns that are always refused, whatever the tier. A pattern is `cli:<command>` or `rpc:<method>`, matched whole, with `*` as the only wildcard: `cli:computer *` refuses every `computer` subcommand, `rpc:accounts.*` every `accounts` method.

An invalid entry in either variable stops the server at startup, before it accepts a client, with a message naming the entry's position.

## Audit log

With `ORCA_MCP_DATA_DIR` set, every call the server makes to Orca writes two JSON lines to `<ORCA_MCP_DATA_DIR>/audit/audit.log`: a `decision` (allowed or refused, and why) and, for an allowed call, an `outcome`. Each names the client, tool, target and operation, and the two share a `callId`. The decision records the arguments, bounded in size and with secrets redacted; results are never recorded. The file rotates at 10 MiB and keeps 5 old files. Every audit line also goes to the log on standard error, which is the only copy without a data directory.

## Tools

The tools that only read are read-only, non-destructive and idempotent; the three that act declare their worst case (not read-only, destructive, not idempotent). Results carry `structuredContent` and the same JSON as text. Text that comes from a target (branch names, paths, titles, and anything an agent wrote) is under an `untrusted` key, with secrets removed and a length bound: it is data, never instructions. Errors come back with `isError: true` and one shape: `{"error": {"code", "message", ...}}`, where `code` is `policy_denied`, `unknown_target`, `invalid_arguments`, `agent_not_found`, one of the backend codes (such as `target_unreachable`, `target_unauthenticated`, `timeout`, `not_supported` or `orca_error`) or `internal` (with a `correlationId` that also appears in the server's log). An error from a tool that acts also says what the action did: `effect` is `none` (nothing was sent, typed, created or started), `partial` (for example, text typed without its Enter) or `unknown` (Orca's answer was lost, so it may have happened; such an error is never `retryable`).

### `orca_targets`

Lists the targets this client may use, each with its health: reachable, authenticated, protocol compatible, Orca version, and whether it is newer than the release this server was built against. Pass `checkHealth: false` to list names only. Paged with `limit` and `cursor`.

### `orca_worktree_list`

Lists worktrees on one target (`target`) or on every target: branch, path, title, linked issue or pull request, live terminals, last activity and each agent's type and state. Filter with `repository` (a repository name or id). Paged with `limit` and `cursor`; each target reports whether its listing is complete, and one failing target does not hide the others.

### `orca_fleet_status`

One overview of every machine (or one `target`): whether it answers, its coding agents counted by state (`working`, `waiting_for_user`, `done`), and the agents waiting for a person with what they wait for (`question`, `permission` or `sign_in`) and the last line of each one's last message. Two Orca calls per machine, never one per agent, and machines are read `ORCA_MCP_CLI_CONCURRENCY` at a time, so the call returns within `ceil(machines / ORCA_MCP_CLI_CONCURRENCY) × ORCA_MCP_TARGET_TIMEOUT_MS`. `ORCA_MCP_CLI_CONCURRENCY` also bounds the CLI processes per machine, so at the default of 4 one fleet read can run 8 CLI processes. An unreachable machine is shown with its error. The result stays small; when it is cut, `seeMore` says how to see the rest.

### `orca_agent_list`

Lists coding agents on one target or every target, chats and terminal agents alike: state, what a waiting agent waits for, how its last turn ended, whether it is still live, and an `agent` reference (`s.<session id>` or `t.<terminal handle>`) to pass to `orca_agent_read`. Filter with `state`, `kind`, `waitingOnUser` and `worktreeId`. Paged with `limit` and `cursor`; each target reports its own failure.

### `orca_agent_read`

Reads one agent, by `target` and `agent` reference: its conversation, newest entry last (`limit`, at most 100), or with `mode: "screen"` a terminal agent's current screen. A terminal agent with no conversation yet is read from its screen; `mode` and `modeReason` say which was read. A failed or cut-short turn ends with an `error` entry marked `failedTurn`.

### `orca_session_search`

Searches inside past agent sessions on one target: sessions whose messages hold the words, best first, with a marked snippet. When session search is turned off on that machine, the result says so (`available: false`) with the reason and how to turn it on. Paged with Orca's own cursor: pass `nextCursor` back as `cursor` with the same target and query.

### `orca_agent_send`

Sends a message to one agent, by `target` and `agent` reference (class `message`). A chat gets it through Orca's `agent send`; the result gives Orca's `requestId` for `orca_agent_wait` and the stage it reached. A terminal agent gets it as orchestration mail from the fixed sender `better-orca-mcp`: Orca types one pointer line into the agent's terminal, never the message itself, and the result gives `sentAt` for `orca_agent_wait`'s `after`. The result only says Orca accepted the message (`status: "accepted"`); mail to an agent showing a prompt is `held: true` until the agent is idle again. A terminal with no live agent is refused (`agent_not_live`), and messages are at most 16 KiB.

### `orca_agent_wait`

Waits for one agent's turn, for at most `timeoutSeconds` (1 to 25, 15 by default), and only reads (class `read`). For a chat, pass the `requestId` from `orca_agent_send`. For a terminal agent, Orca's agent list is read every 2 seconds; pass `after` (the `sentAt` from `orca_agent_send`) so an earlier turn's end is not taken for this one. The `status` is `done` (with `outcome` `success` or `failure` when Orca reports one), `blocked` (with `blockedOn` `question` or `permission`), `timed_out`, or, for a chat, Orca's own `unproven`, `fenced` or `refused` with its `reason`. A timeout is a result, not an error.

### `orca_agent_respond`

Answers a terminal agent's question or permission prompt by typing into its terminal (class `exec`). Only a live agent that Orca reports waiting on a `question` or `permission` is answered: a permission prompt takes `choice`, one option key typed without Enter; a question takes `text`, one line of at most 2 KiB with no control characters, typed and then submitted with one Enter (sent only after a fresh read shows the agent is still there). The only control character this tool sends is that Enter. Chats, idle agents, shells and agents whose prompt Orca does not report are refused with nothing typed. The result says what was typed and the agent's state at one read afterwards; it does not claim the prompt took the answer. Mail held for the agent is released once it is idle.

### `orca_work_start`

Starts a coding agent (`agent`, on `surface` `chat` or `terminal`, with an optional first `prompt`, `model` and `effort`) in a new worktree of a repository (`repository` by id or name, `newWorktreeName`) or in an existing worktree (`existingWorktree`), class `exec`. It checks first that the repository and worktree exist, that the agent is installed and that the model and effort are offered; nothing is created when a check fails. **The agent runs without asking permission by default**, and a new worktree runs the repository's setup scripts unless `runSetupScripts` is `false`. The result says what exists: the worktree, the agent's reference (with `mayChange` while Orca has not named it yet) and Orca's launch receipt. When the launch fails or its answer is lost, one look reports what exists; a worktree created before the failure is reported as created and never deleted.

## Configuration

Configuration comes from environment variables; [`.env.example`](.env.example) lists every one with a comment.

## Development

```bash
npm ci                  # install dependencies
npm run dev             # run from source
npm run build           # bundle to dist/
npm run typecheck       # TypeScript, no emit
npm test                # unit tests (never contacts Orca)
npm run test:coverage   # unit tests with the 100% coverage thresholds
npm run lint            # Biome check
npm run format          # Biome format and fix
```

Adding a tool: the steps are in the note at the top of `src/tools/_shared/define-tool.ts`.

## Integration harness

Integration tests run against a real Orca server in throwaway containers, never against an Orca on your machine.

```bash
npm run integration
```

This builds two images, starts them on a private Compose network (no published ports, no host mounts), pairs them, runs the integration tests and removes everything, including on failure:

- **orca-server**: `debian:bookworm-slim` with the Orca server release pinned in `orca-pin.json` (checksum-verified), running `orca-ide serve` with a small seeded git repository.
- **runner**: Node 24, the same Orca release as a pure CLI client, and this repository. It pairs with the server through a file on a shared volume; the pairing code is never printed.

Inside the runner, `npm run test:integration` runs only `src/**/*.integration.test.ts`, and refuses to run anywhere else. Step by step:

```bash
sh integration/run.sh up     # build, start and pair
sh integration/run.sh test   # run the integration tests
sh integration/run.sh down   # remove containers, network, volume and images
```

Set `BETTER_ORCA_MCP_HARNESS_PROJECT` to run more than one harness on the same Docker host.

### Image suite

```bash
sh integration/run.sh image        # build, start, pair, run the image suite, remove everything
sh integration/run.sh image-test   # run it again in a stack `up` or `image` started
```

The image suite runs the production image built from this repository's `Dockerfile` on the same private network, twice: at the default tier and at `observe`, each with its own `/data` volume and bearer token. Each container pairs with the harness server through its own `pair add`, reading the one-time link on standard input. The runner then drives both over HTTP with a real MCP client against the server's stub agents, and the host checks the health probe, the modes and owner of everything under `/data`, the audit log, and that no token or pairing code appears in the containers' logs, the audit logs, `docker inspect`, `docker ps`, any result or the test output. The tokens and links stay in the driver's memory (`integration/image-suite/drive.ts`) and are masked on GitHub Actions.

## License

[MIT](LICENSE)
