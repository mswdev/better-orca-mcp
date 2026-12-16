# better-orca-mcp

better-orca-mcp is a [Model Context Protocol](https://modelcontextprotocol.io) server for [Orca ADE](https://github.com/stablyai/orca). It lets an MCP client see and steer the coding agents, worktrees and sessions that Orca runs, on this machine and on every Orca runtime you pair with it.

> [!WARNING]
> **Choose a tier before you connect a client.** `ORCA_MCP_TIER` defaults to `full`, the highest tier, which lets a client do anything this server can do on every target. With this version's tools, a client at `full` or `full-confirm` can start coding agents that run without asking permission, type into their terminals, answer their permission prompts and run any Orca CLI command its tier allows, shell commands in terminals included. At `message` it can send messages to agents, which can then act on them. At `observe` it can only read, but reading shows agent conversations, terminal screens and past sessions. Set `ORCA_MCP_TIER=observe` unless you need more: the tier you set is also the ceiling for every tool added later. See [Tiers](#tiers).

It offers sixteen [tools](#tools) (fifteen with `ORCA_MCP_EXECUTE=false`), six [resources](#resources) (two of them listed only while a paired target exists) and four [prompts](#prompts).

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

A stdio client runs the server with your own rights. Nothing authenticates it; the tier, `ORCA_MCP_TARGETS` and `ORCA_MCP_DENY` are its only limits.

When the client leaves (it closes the server's standard input), the server stops as it does on `SIGTERM` or `SIGINT`: it ends its live subscriptions, closes the audit log and exits. A shutdown, however it starts, that has not finished after 8 seconds exits with status 1.

## Quick start: HTTP in a container

The image runs Streamable HTTP on port 3000, keeps its data in `/data` and carries its own Orca CLI. It runs as an unprivileged user (uid 10001), so keep `/data` on a named volume, which Docker creates with that owner. Over HTTP there is no `local` target: the server reaches Orca only through runtimes you pair with it.

```bash
# The build arguments (this package's version and the pinned Orca release) come from package.json and orca-pin.json.
npm ci
docker build $(npx --no-install tsx docker/build-args.ts | sed 's/^/--build-arg /') -t better-orca-mcp .
docker volume create better-orca-mcp-data

# A bearer token for your clients, stored on the volume, readable by the server alone.
openssl rand -hex 32 > /path/to/secrets/bearer-token
docker run --rm -i --entrypoint sh -v better-orca-mcp-data:/data better-orca-mcp \
  -c 'umask 077 && cat > /data/bearer-token' < /path/to/secrets/bearer-token

# Pair a remote Orca runtime (see "Pairing" below); the code is read from the file, never typed.
docker run --rm -i -v better-orca-mcp-data:/data better-orca-mcp \
  pair add --name build-server < /path/to/secrets/pairing-code

docker run -d --name better-orca-mcp \
  -p 127.0.0.1:3000:3000 \
  -v better-orca-mcp-data:/data \
  -e MCP_HTTP_BEARER_TOKEN_FILE=/data/bearer-token \
  -e MCP_HTTP_ALLOWED_HOSTS=orca.example.com,localhost \
  -e ORCA_MCP_TIER=observe \
  better-orca-mcp

# Check the CLI and every paired target.
docker run --rm -v better-orca-mcp-data:/data better-orca-mcp doctor
```

Clients connect to `http://localhost:3000/mcp` (or `https://orca.example.com/mcp` behind a TLS proxy) and send `Authorization: Bearer <token>`. Docker reports the container healthy once the server answers.

Give the container at least 1 GB of memory (`--memory 1g`), which gives the image's Node a 560 MiB heap, and size it for the targets in use. Nothing bounds the Orca CLI processes across targets yet: each target runs up to `ORCA_MCP_CLI_CONCURRENCY` of them (4 by default), a client at `observe` can fill every target's slots, and the next change adds a server-wide limit. Until then, allow about 60 MB for each process that can be a held wait (`agent wait`, `terminal wait`), that is the setting times the targets in use, on top of the server's own share described below. In the runs, at the default setting and 1 GB unless said: short `cli:` reads back to back on every slot of four targets (16 to 17 processes) and of five (18 to 21) were killed by the kernel in every run, within a second of the first read; four targets each holding three `terminal wait`s (13 processes) were killed in every run, once after 19 seconds at the limit answering nothing; five targets at 2 GB peaked at 1,410 MB and lived; four targets at a setting of 3 (13 processes of short reads) peaked at 952 to 966 MB and lived. A held wait took 52 to 60 MB (at most 66) and keeps it; a short read took 41 to 43 MB (at most 63) and is replaced. Answers waiting for their turns are at most the setting for each target in use, because each call keeps its target's slot until its answer has run its steps. The largest answer an honest runtime sends in one frame (3.7 MB) takes about 13 MB of heap once parsed, and the largest frame a misbehaving runtime can send (about 6 MB) about 16 MB: 24 of the former in the house at once (two targets at a setting of 12) lived, at a heap peak of 498 MB, 16 of the latter on one target lived at 478 MB, and 32 of the former ended the server on its heap limit. A caller on a target whose slots are all full of such answers waits: an `rpc:` call that is still waiting for a slot when `ORCA_MCP_CALL_TIMEOUT_MS` passes fails with `timeout`, and it was never sent; one that got a slot is answered however long its answer then waits for its turns (40 to 58 seconds in the runs); a `cli:` call waits until a slot frees or its client cancels it. The `docker run` example above sets no limit: there nothing ends the container, and the server takes that much of the host's memory instead. That holds the largest answers the server reads, from the CLI, a paired runtime or `local`: 16 MiB of JSON, nested at most 128 deep, with at most 524,288 of the characters `{ } [ ] , :` and line breaks inside its strings together (a paired runtime's answer, as Orca's own limits have it, is also at most 64 deep with at most 262,144 of the characters `{ } [ ] , :` alone). An answer past any of these, or over 16 MiB once secrets are removed, is refused with an `internal` error (`orcaCode` `reply_too_large`) that says Orca ran the call and asks for less; nothing of the answer is returned. Across the server two large answers are read at a time (CLI output past its first 1 MiB, a staged answer, or a `local` answer past its first 1 MiB), and one at a time from each target; others wait their turn. Each answer is read in steps: counting and parsing it, the backend's check for secrets, building the result, the gate's check, and the tool's output. One queue, shared by every call, grants one step at a time. Between two steps of any answer the server goes back to its other work: it twice passes the point where it accepts new connections and reads requests, and after a step that held it for 100 ms or more it also waits 5% of that step's time. Node accepts one new connection each time it passes that point, so the wait lets every connection that arrived during a step be accepted and answered, and lets a small call finish its file and network work, before the next step starts. A new connection therefore waits for at most the step in progress and the gap after it: up to 2.3 seconds for the largest answers in the runs. The waits add about 5% to the time a large answer takes: about 240 ms to the costliest answer from the CLI, which takes about 4.8 seconds. The image's health check gives up on a probe after 4 seconds, and the container is marked unhealthy after three failures in a row, 30 seconds apart. The figures here come from runs on one machine, with nothing else running; they describe those runs and are not limits. In the container the largest answers come from paired runtimes. Orca's own client, in the CLI as in this server, holds each answer it reads to 262,144 tokens; a CLI command that prints several answers together can pass that, up to this server's 524,288. The costliest such answer the runs found, one object of 131,000 distinct keys with 60-character values, now holds the server for one step at a time, 1.4 to 1.5 seconds at the longest in the runs (before this change one answer held it for 3.2 seconds, and two finishing together for up to 6.7). Asked for back to back from two paired targets, two at a time each, for ten minutes, these answers failed no probe of a new connection every 250 milliseconds; the slowest took 1.4 seconds, and Docker's check never failed (on the code before this change, 11% of probes failed in three minutes). The costliest answer the count allows, one object of 262,000 distinct keys from a stand-in CLI, holds the server for up to 2.3 seconds a step: asked for back to back on one target or two, it failed no probe, and the slowest took 2.3 seconds (before: 22 to 30% failed). Over stdio a `local` answer of that size, read from the runtime's socket, held the server for at most 2.1 seconds at a time (before: 5.0 to 5.2 seconds). Text of 500,000 lines, at the count's limit, held it for about 1.1 seconds a step, and failed no probe. The other callers wait for the gaps between steps: a small call to another target, which takes about 0.01 seconds with no flood, took up to 3.2 seconds under the paired flood and up to 4.9 seconds under the CLI flood, because its file and network work runs only in those gaps. A target beside the paired flood that sends ten small events a second had them recorded up to 1.5 seconds late (half within 0.5 seconds), with no gap and no stream ended. Answers and live events are paced by two schedulers that do not know of each other: the gaps are left after answer steps, and a stream's frames take their own turns (see [Live events](#live-events)), so an event frame's turn can follow an answer step with no gap between them. In the one run with the paired flood beside a target flooding events, no probe failed, but the slowest new connection waited for an answer step, then an event frame's turn, then the next step: 2.7 seconds. A flood like this takes a client that keeps asking for the largest answers a target gives. A misbehaving paired runtime can give them at will, and honest reads can come near: `rpc:files.listAll` lists a worktree's paths with no cap on their number (Orca holds a paired runtime's listing to about 4 MiB, and a `local` one only to its own 64 MiB), and `rpc:aiVault.listSessions` with `unlimited` lists every agent session the host's scan finds, with no cap on their number (a paired runtime sends a reply of up to 64 MiB in parts, and Orca's client then holds it to 262,144 tokens). In the runs the health check never failed under these floods; a client whose timeout is shorter than a step, up to about 2.5 seconds, may still give up. In the stream runs, a stream frame that carries an event held it for about 1.2 seconds at the longest (see [Live events](#live-events)).

## Pairing and doctor

A **target** is a machine the server can act on: `local` (stdio only) or a paired Orca runtime, addressed by the name you pair it under. Pairings live in the Orca data directory the server's CLI uses (`ORCA_USER_DATA_PATH`). Over HTTP that defaults to `<ORCA_MCP_DATA_DIR>/orca`, the server's own (`/data/orca` in the image). Over stdio it defaults to Orca's own data directory, so `pair add` and `pair remove` change your desktop Orca's saved pairings, unless you set `ORCA_USER_DATA_PATH`.

```bash
better-orca-mcp pair add --name <name>    # reads the pairing code or link from standard input
better-orca-mcp pair list [--json]
better-orca-mcp pair remove --name <name>
better-orca-mcp doctor [--json]
```

- Get a pairing code from the runtime you want to reach (for example `orca-ide pair` on a server running `orca-ide serve`), in a shell on that machine: the server's tools refuse Orca's `pair` and `serve`, which mint an offer whose code this server never shows. A pairing code is a secret: `pair add` accepts it only from a pipe or a redirected file, never from a terminal, and never prints it. Orca's CLI, though, takes the code only as a command-line flag (`--pairing-code`) in the release this server is built against. For as long as the exchange takes, the code is in the argument list of the `orca` process that `pair add` starts, and anyone who can list that machine's processes can read it. Run `pair add` where no other user can inspect processes. Delete the file afterwards; a code is single use. A value shorter than 12 characters is refused before Orca sees it: it cannot be a pairing code, and it is too short to remove from Orca's answer.
- `doctor` first says whether the Orca CLI the server runs is the release this server was built and tested against, or a newer or older one. Then it checks every target: reachable, accepts this server's pairing, speaks a compatible protocol, and whether it runs a newer Orca than that release. It exits non-zero when any target is unhealthy. A connected client can read the same checks, and more, from the [`orca://doctor`](#resources) resource.

Run these with the same `ORCA_MCP_DATA_DIR` (or `ORCA_USER_DATA_PATH`) as the server, and with `MCP_TRANSPORT=http` if the server runs over HTTP, so `doctor` does not check `local`.

## HTTP authentication

The HTTP transport refuses to start without one of these:

- **OAuth**, for hosted clients such as Claude and ChatGPT: `MCP_OAUTH_ENABLED=true`. See [OAuth](#oauth).
- **A bearer token**, at least 32 characters: `MCP_HTTP_BEARER_TOKEN_FILE` (preferred) or `MCP_HTTP_BEARER_TOKEN`. Every client that holds the token gets `ORCA_MCP_TIER`. A request with a missing or wrong token gets `401`. With OAuth on, a bearer token keeps working beside it; OAuth is tried first.
- **`MCP_HTTP_ALLOW_UNAUTHENTICATED=true`**, only for a trusted private network: anyone who can reach the port gets `ORCA_MCP_TIER`. The server warns at startup. It is ignored, with a warning, while a bearer token or OAuth is configured.

### Host allow-list

Against DNS rebinding, the server answers only requests whose `Host` (and a browser's `Origin`) names an allowed host. By default that is `localhost`, `127.0.0.1` and `[::1]`, plus the host of `MCP_PUBLIC_URL`. Behind a proxy, or when clients reach the server by another name, list every name in `MCP_HTTP_ALLOWED_HOSTS` (host names only, no ports). Other hosts get `403`.

### Connection limits

The server holds at most 512 connections at once and closes a new one past that at once: room for 256 `subscriptions/listen` streams, the server-wide cap (one more gets "Subscription limit reached"), and 256 for calls, idle keep-alive connections and the OAuth pages. A connection must send a request's headers within 10 seconds of opening (or of the request's start, for a later request on it) and its whole body within 30 seconds; otherwise it gets `408` and the connection closes (checked every second), even one that has sent nothing. An idle keep-alive connection closes about 6 seconds after its last answer: Node's 5-second keep-alive timeout plus the 1 second it adds to it. A client that keeps connections alive should stop reusing one after 5 seconds idle, or retry a request once when a reused connection is reset: one reused just as the server closes it gets a reset. No limit applies to an answer: a long call or a listen stream stays open as long as it needs, so there is no inactivity timeout. A body declared over 1 MiB gets `413` once the client has sent it (the server reads at most 4 MiB of it, for at most 5 seconds), so the client sees the answer rather than a reset. A body declared over 4 MiB, a chunked body past 1 MiB, and an OAuth form past 16 KiB get their `413` and an immediate close, which a client still sending may see as a reset. A server reached directly has only these limits, all server-wide: one client can hold every connection or every listen stream (the MCP SDK caps listen streams per server only, not per session or caller), and holding every connection is cheap. A connection that sends nothing closes after 10 to 11 seconds, but a request that declares a body and never sends it holds its connection for 30 to 31 seconds, until its `408`, even when the server has already answered it (a `401` without a token, for one): so one address holds all 512 with about 17 new connections a second, with or without OAuth. While it does, every new connection is closed at once: every client's, and the image's own health check's, which uses the same listener, so after three failed checks 30 seconds apart the container turns unhealthy, and an orchestrator that restarts unhealthy containers restarts the server. **Keep the port behind a proxy that limits connections and rates per address, and do not publish it directly.**

## OAuth

Hosted MCP clients such as Claude (claude.ai, Claude Desktop, Claude Code) and ChatGPT sign in with OAuth instead of a static token. With OAuth on, the server is its own authorization server: one operator, one password, no user accounts and no identity provider. You approve each client once in your browser and choose its tier there; the client then refreshes its tokens on its own.

### Set it up

OAuth works over HTTP only (on stdio it is ignored, with a warning, but the settings it requires below must still be present, or the server does not start). Run the server behind a TLS proxy that answers on a public https name:

```bash
# Write the operator password onto the data volume, as the server's user, readable by it only.
docker run --rm -i --entrypoint sh -v better-orca-mcp-data:/data better-orca-mcp \
  -c 'umask 077 && cat > /data/operator-password' < /path/to/secrets/operator-password

docker run -d --name better-orca-mcp \
  -p 127.0.0.1:3000:3000 \
  -v better-orca-mcp-data:/data \
  -e MCP_OAUTH_ENABLED=true \
  -e MCP_PUBLIC_URL=https://orca.example.com \
  -e MCP_OAUTH_OPERATOR_PASSWORD_FILE=/data/operator-password \
  -e ORCA_MCP_TIER=observe \
  better-orca-mcp
```

- **`MCP_PUBLIC_URL`**: the origin clients reach, https and no path. It is the OAuth issuer, and `<MCP_PUBLIC_URL>/mcp` is the protected resource. The OAuth endpoints take their scheme and host from it, never from forwarding headers.
- **The operator password**, at least 12 characters: `MCP_OAUTH_OPERATOR_PASSWORD_FILE` (preferred) or `MCP_OAUTH_OPERATOR_PASSWORD`. It is what you type to approve a client. Written as the example does, the file belongs to the server's user (uid 10001) with mode 0600, so the server reads it without the warning about [secret files](#configuration); to mount a file instead, see that warning.
- **`ORCA_MCP_DATA_DIR`** (`/data` in the image): the grant store and keys live in its `oauth/` directory, with mode 0600. Treat it as a secret, like the pairings.
- **`MCP_HTTP_TRUSTED_PROXIES`** behind a reverse proxy: the proxy's address, or a CIDR range (comma-separated, for example `192.0.2.10`). The sign-in limits below count by the address a request comes from. Behind a proxy every connection comes from the proxy, so **without this setting every client shares one address: a stranger's wrong passwords lock your sign-in too, and only 3 sign-ins a minute can start for every client together**; the server warns at startup when OAuth is on, the setting is unset, and it listens on a non-loopback address or its public URL is not loopback. A proxy on the same host counts: list its loopback address (`127.0.0.1`). With it, `X-Forwarded-For` is read only on connections from a listed proxy, and the source is its right-most address that is not itself a listed proxy; everything left of that may be forged. An entry is read only as a plain address, `a.b.c.d:port` or `[v6]:port`; any other spelling (`127.1`, `0x7f.0.0.1`) stops the walk at the last listed proxy. List only proxies you run, since a listed address can claim any source. The server refuses to start, naming the setting, with a range wider than a /8 for IPv4 (10.0.0.0/8, the widest private range) or a /16 for IPv6, or an IPv6 range that holds IPv4-mapped addresses (`::ffff:0:0/96`, which `::/16` does), since such a range would let clients far outside your network name their own source.
  - **Every listed proxy must write `X-Forwarded-For` itself**, setting it or appending the address it received the connection from. A proxy that passes the client's own header through unchanged lets any client name its source: it escapes its own lock, can lock an address it names, and can reach the server-wide backstop alone. nginx passes the client's header through by default (it redefines only `Host` and `Connection`), so add `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`, in every block that sets headers of its own, since such a block inherits none of the `proxy_set_header` lines above it. Caddy's `reverse_proxy` sets or appends it by default and ignores the incoming value unless the client is one of Caddy's own `trusted_proxies`; Traefik appends the client's address by default, unless `notAppendXForwardedFor` is set.
  - **The address to list is the one the server sees**, which in a container may be a Docker network's gateway rather than the proxy host's own. When the listed address is a gateway that other connections also come through, publish the port only where the proxy reaches it (bound to loopback, as the examples do, or on a private container network): a connection that reaches the port without the proxy comes from the same trusted address and can name any source. Each refused password is logged with the source it was counted under.

In the client, add a custom connector (or remote MCP server) with the URL `https://orca.example.com/mcp`, and leave the client id and secret empty. The client then identifies itself with a client metadata document that the server fetches from the client's own host: `claude.ai` for Claude Code, and `chatgpt.com` for ChatGPT when client metadata documents (CIMD) are the registration method chosen for the connector. Anthropic's documentation does not give the host of hosted Claude's document; if its sign-in shows "Unknown client", see [Metadata hosts and redirect URIs](#metadata-hosts-and-redirect-uris).

The client then opens your browser at the sign-in page. It shows the client's name, its client id, who publishes its details (or that it registered itself, so its name is only its own claim) and where the approval goes. Choose a tier, type the operator password and allow.

### Tiers at sign-in

- The page offers every tier up to `ORCA_MCP_TIER`, with none preselected. A client that asks for a narrower scope is offered only the tiers in it.
- The client's tokens carry the tier you chose (scope `orca:<tier>`). Restarting with a lower `ORCA_MCP_TIER` lowers every client above it; a higher one raises no one, so sign in again to choose a higher tier.
- Access tokens last 10 minutes and the client refreshes them; each refresh replaces the refresh token, and replaying an old one revokes the whole grant. An approval (a grant) expires 30 days after you give it, however often the client refreshes: refreshing never extends it. When it runs out, the client's next refresh is refused and the client needs a new approval: start its sign-in again from the client (for a hosted client, reconnect the connector) and approve it as the first time, choosing its tier again.

### Grants and the sign-in lock

```bash
better-orca-mcp grants list [--json]       # id, tier, live tokens, created, client name, client id
better-orca-mcp grants revoke <grant-id>   # one grant and all its tokens
better-orca-mcp grants revoke --all
better-orca-mcp oauth unlock               # clears every sign-in lock
```

These commands need only `ORCA_MCP_DATA_DIR`, not the password or the transport settings, and they work while the server runs: in the container, `docker exec better-orca-mcp node /app/dist/index.js grants list`. They never print a token. A revoked client is refused from its next request on.

When a client revokes its own access token, its tokens go and its grant is listed with no live token until the server removes it: every 15 minutes it removes grants that have had no live token or code for 15 minutes.

Wrong passwords are limited three ways. The counts and locks survive a restart, except the count of one sign-in.

- **One sign-in accepts three passwords.** After the third wrong one it ends ("Sign-in ended"), and the browser has to start again from the client.
- **Five wrong passwords in 15 minutes from one address lock sign-in from that address for 15 minutes.** An IPv4 address counts on its own; an IPv6 address counts with its whole /64 network. Every other address carries on, so a stranger who locks their own address does not lock you out. While the lock holds, a password from that address is refused without being checked and the lock is not extended; the right password gets the same answer as a wrong one.
- **A hundred wrong passwords in an hour, from all addresses together, lock sign-in for everyone for an hour.** This backstop limits someone with many addresses to about a hundred guesses an hour. It can still be used to lock you out: five addresses, each spending its five wrong passwords every 15 minutes, reach it in 45 minutes and keep sign-in locked for 60 of every 105 minutes; twenty addresses keep it locked without a break. Someone with an IPv6 network of their own has that many. `oauth unlock` clears the lock, though it can be set again as quickly; serving the sign-in page only to your own networks (below) stops it.

The right password from an address that is not locked signs in whatever other addresses did, unless the backstop holds. A lock stops only new approvals: clients you already approved keep working and refreshing. `oauth unlock` clears every lock at once and says how many were in force and until when.

The server counts up to 1,024 addresses at once. When every one of them has had a wrong password in the last 15 minutes, each further address is counted with the others past that number, as one, so they lock sooner, never later; the backstop holds as before.

### Keep the sign-in page private

Only your own browser needs the sign-in page: `/oauth/authorize`, the paths under it, and `/oauth/interaction`. A hosted client's servers need `/mcp`, the two `/.well-known/` metadata documents, `/oauth/token` and `/oauth/revoke` (and `/oauth/register` with dynamic registration). **Wherever your proxy can, serve the sign-in paths only to the networks your browser uses**; with only local clients such as Claude Code, every `/oauth/` path and both metadata documents can be served to your networks alone.

A stranger who can reach those paths can never approve a client, since that takes the operator password, but can keep new sign-ins refused for as long as they keep sending:

- **Ten addresses** (ten IPv4 addresses, or ten IPv6 /64 networks, which one /60 holds), each opening three sign-ins a minute for a client the server knows, fill the shared ceiling below, and every new sign-in shows "Too many sign-ins". A public client's id, such as a hosted client's document address, is enough. A client id the server does not know takes nothing from the shared ceiling, only from its sender's own address.
- **1,024 addresses** (1,024 IPv6 /64 networks, which one /54 holds), each opening one sign-in a minute with any client id, fill the table of addresses the server counts, and every other address then shares one count of 3 a minute, which the stranger can spend too.
- **Four addresses**, each making the server fetch three unknown metadata documents a minute (at the token endpoint, for example), fill the fetch ceiling, and a client whose document the server holds no copy of (cached or kept, as below) is treated as unknown.
- **Behind a proxy you have not listed in `MCP_HTTP_TRUSTED_PROXIES`**, every request comes from the proxy's address, so three sign-ins a minute from anyone refuse everyone. Listing the proxy fixes that.

Meanwhile clients you already approved keep working: their grants, tokens and refreshes go through none of the sign-in ceilings. The one exception is a client with a metadata document while the fetch ceiling is held for more than a day; see the last point below.

Ceilings, each a fixed one-minute window that starts at the first request after the last one ended, stop a flood from filling the store or making the server fetch without limit:

- **3 new sign-ins a minute from one address, 30 from all addresses together.** A sign-in takes its address's slot before its client is looked up, and a shared slot only once the client is known and may be given a tier. While the shared ceiling is full, a sign-in is refused without taking its address's slot, so retrying then costs you nothing. Past either, opening a sign-in shows "Too many sign-ins" (`429`) until the window ends, and again in each window someone fills; sign-ins already open carry on. A request refused by its address's ceiling takes nothing from the shared one. Addresses are counted as for wrong passwords (see `MCP_HTTP_TRUSTED_PROXIES` above): the server counts up to 1,024 addresses in a window, and past that every further address shares one count of 3.
- **10 client metadata documents fetched a minute for the whole server, 3 for any one address.** A fetch is counted against the address of the request that needs it: a sign-in, a token or revocation request, or the sign-in page. Past either, nothing more is fetched for that address, or for anyone, until the window ends, and a client the server does not already know is treated as unknown: its sign-in shows "Unknown client" (`400`), and its token and revocation requests fail with `invalid_client`. A client you approved keeps working through it:
  - The server keeps a fetched document for at least an hour, or longer if its publisher allows, up to a day. So a refresh every ten minutes needs no fetch, and **a client that changes its own document is seen within the hour**.
  - While the ceiling is full, a client whose document has run out of that hour gets the last good copy the server fetched, if that copy is no more than a day old. The server keeps a few dozen copies, those of clients you approved before any other. A copy is never used in place of a fetch that failed, and a document found removed is forgotten.
  - A flood that lasts longer than a day, or a restart during one (copies are kept in memory only), can still stop a client you approved: its refreshes fail until one of its fetches gets through. Starting its sign-in again from your browser fetches the document under your own address, unless the server-wide ceiling is full as well.

With dynamic registration on, another ceiling allows 8 registrations a minute, 3 from any one address; past either, registration answers `429`.

### Metadata hosts and redirect URIs

- A hosted client's id is the https address of its client metadata document. The server fetches it only from a host in `MCP_OAUTH_CLIENT_METADATA_HOSTS` (default `claude.ai,chatgpt.com`), over https with no port, and refuses any other before connecting. If a client's sign-in shows "Unknown client", the `client_id` in the sign-in page's address names the host its document is on; add that host if you trust it.
- An approval returns only to a redirect URI on the allow-list: by default `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector_platform_oauth_redirect`, and `http://localhost/callback` and `http://127.0.0.1/callback` at any port (Claude Code and other local clients). A client whose document names no allowed redirect URI is refused. Add others with `MCP_OAUTH_REDIRECT_URIS`; if ChatGPT's connector settings show another redirect URI for this server, add that exact address.

### Dynamic registration

Off by default. With `MCP_OAUTH_DYNAMIC_REGISTRATION=true`, any client that can reach the server can register itself, with no credential, and the name it gives is only its own claim (the sign-in page says so). Approving it still needs the operator password, and its redirect URIs must be on the allow-list. The server keeps at most 100 registered clients and removes one that has held no grant for a day.

### Not supported

- **Browser-only clients**, which exchange their code from a web page: the token endpoint refuses a request that carries a browser `Origin`.
- **`DEBUG=oidc-provider:*` in production.** The OAuth library's debug lines go straight to standard error, around the server's redaction.

## Tiers

Set the server's tier with `ORCA_MCP_TIER`: a stdio or bearer-token client gets it, and an OAuth client gets the tier chosen at sign-in, never higher. Every call is classified by what the Orca operation can do with the arguments given, and runs only if that class fits the caller's tier. A refused operation is never sent to Orca: the tool answers `policy_denied`, and the audit log records the refusal.

| Tier | Allows | Tools and resources it opens in this version |
|------|--------|-------|
| `observe` | `read`: listing and reading | `orca_targets`, `orca_worktree_list`, `orca_fleet_status`, `orca_agent_list`, `orca_agent_read`, `orca_events_since`, `orca_session_search`, `orca_agent_wait`, `orca_search`, `orca_describe`, `orca_run_read`, every resource, and `orca_execute` for scripts whose calls read |
| `message` | `read`, and `message`: messaging an agent | adds `orca_agent_send`, `orca_agent_respond` for a chat's question, and `orca_run_write` and a script's calls for `message` |
| `full-confirm` | `read`, `message`, `write`, `exec` and `admin`; a `destructive` operation waits for a confirmation that the client asks and answers, and is refused where none can be asked. The confirmation guards against the model, not against the client application (see below) | adds `orca_agent_respond` for a terminal agent and a chat's approval, `orca_work_start`, `orca_run_write` for `write`, `exec` and `admin` calls and for `destructive` calls the client confirms, and a script's `write`, `exec` and `admin` calls; a script's `destructive` call is refused, because a script cannot ask a person |
| `full` (default) | Everything, including operations no class covers yet | `orca_run_write` and a script's calls of every class, without confirmation, and every runtime method the gate does not refuse; over stdio also `self` calls and commands the catalog does not have |

`self` operations act on the machine running this server and need `full` over stdio; they are always refused over HTTP. An operation with no class needs `full`; over HTTP, a command missing from the catalog is refused in every tier. Flags that make the Orca CLI open a path on the machine running this server (such as `--out` on a download) are refused over HTTP and on a paired target, and raise a call to at least `exec` over stdio on `local`.

### What tiers do not protect

- **What an agent does with a message.** At `message`, a client can instruct an agent, and the agent may run anything its own permissions allow on that target.
- **What reading reveals.** At `observe`, a client sees whatever Orca shows: branch names, paths, titles, agent states, agent conversations, terminal screens, past sessions found by search and, through `orca_run_read`, whatever an Orca read command returns, such as files, mail and chat messages from accounts connected to Orca. Text from a target is returned as data, never as instructions, but its content is only as trustworthy as the target.
- **A client that answers its own confirmation.** At `full-confirm`, a `destructive` call waits for a confirmation that the client application asks for and returns. That stops a model that was talked into a destructive call, in a client that honestly asks its person. It cannot tell a person's click from a client that answers by itself: a client that is itself hostile, or that confirms without asking, runs every `destructive` call it is allowed to make. A client you do not trust to ask belongs at `message` or `observe`.
- **What a command does once its class fits.** `orca_run_write` runs any Orca CLI command whose class the tier allows: at `full-confirm` that includes running commands in terminals (`exec`) and changing Orca's settings and connected accounts (`admin`), with no prompt. On `orchestration` commands other than `send`, `--from` names the party the call is made as, and `orchestration check --terminal` names the terminal whose mail it reads and marks handled; for a call made through this server nothing checks that the caller is that party or owns that terminal, so a client can act as any agent or terminal on the target (the commands that change something this way are classed `write`, or `exec` for `dispatch` and `worker-start`).
- **Connected accounts.** At `observe`, a client can read through every account Orca is connected to on a target (mail, calendars, files, chat, issue trackers and code hosts), because reading them is a `read`. To keep a service out, deny both its commands and its runtime methods by pattern, for example `ORCA_MCP_DENY=cli:gmail *,rpc:google.gmail.*` for Gmail:

  | Service | Deny patterns |
  |---------|---------------|
  | Gmail | `cli:gmail *`, `rpc:google.gmail.*` |
  | Google Calendar | `cli:calendar *`, `rpc:google.calendar.*` |
  | Google Drive | `cli:drive *`, `rpc:google.drive.*` |
  | Google Docs | `cli:docs *`, `rpc:google.docs.*` |
  | Google Sheets | `cli:sheets *`, `rpc:google.sheets.*` |
  | Google Contacts | `cli:contacts *`, `rpc:google.contacts.*` |
  | Slack | `cli:slack *`, `rpc:*slack*` |
  | Linear | `cli:linear *`, `rpc:linear.*`, `rpc:bots.linear.*` |
  | Jira | `cli:jira *`, `rpc:jira.*`, `rpc:ui.*Jira*` |
  | GitHub | `rpc:github.*`, `rpc:bots.github.*` |
  | GitLab | `rpc:gitlab.*` |
  | Bitbucket | `rpc:bitbucket.*` |
  | Hosted reviews (pull and merge requests on any code host) | `rpc:hostedReview.*` |
- **What a target fronts.** A target is an Orca runtime and everything it manages. A call can read or act on a workspace that lives on a machine the target manages, such as one of its SSH hosts or a server it is paired with, without that machine being a target here: `ORCA_MCP_TARGETS` limits the runtimes this server calls, not the machines behind them. A few CLI commands also make Orca's CLI reach a second runtime by itself. This server runs the first two kinds below only where it serves that runtime, and otherwise refuses them in its own words, before the command is started (code `not_supported`, or `backend_unavailable` when this server cannot list the saved environments it must check; the audit log records an allowed decision and a failed outcome). The other two run, for the reasons given:
  - `terminal focus` and `terminal switch` on a paired target can ask the Orca on the machine running this server to reveal the terminal, which can move its window. They run only in stdio mode with `local` allowed (or no `ORCA_MCP_TARGETS`). Otherwise use `rpc:terminal.focus` with `navigation: "host"`, which acts on the target alone.
  - `automations create` on `local`, unless `--bot` names a bot, can write the automation to a paired Orca server when the project lives on a managed SSH host. `bot work list`, on any target, also reads worktrees from every saved environment the answering runtime leaves out, not only from the named target, and its audit record names only the target of the call. Both run only when `ORCA_MCP_TARGETS` is unset or allows every saved environment; with it set, the server lists the saved environments to check before it starts the command.
  - `worktree activate` on a paired target whose saved environment is a recipe VM asks the Orca app on the machine running this server to wake that VM, whether or not this server serves it as `local`. It runs: the wake serves the named target only. Where no app answers, as in a container over HTTP, a sleeping VM is not woken and the call fails saying nothing here can wake it. When the wake fails, the error (code `target_unreachable`, Orca's code `runtime_environment_wake_failed`) holds none of that app's text. Any other failure on the way, such as that app not finding the environment, comes from that app, not from the target, and its text can appear in the error as untrusted text, redacted; it can name things on that machine, such as one of its SSH hosts or a file path.
  - `worktree show`, `worktree current` and `worktree ps` on a paired target read the store id of the Orca on the machine running this server, to label a parent workspace kept in another Orca store. They run: the read returns only that id, and where no Orca answers there, as over HTTP, the parent's environment is reported as unknown.

  Every other runtime client Orca's CLI builds, and every other request it sends straight to this machine's Orca, reaches the chosen target, belongs to a command this server refuses, or needs a flag or variable this server never passes. `npm run catalog:check` fails when a later Orca's CLI builds a client or sends such a request that the reviewed lists do not have.
- **What an agent later reads.** `rpc:skills.install` and `rpc:skills.installBundle` (class `destructive`) install a skill whose bytes the caller chooses: an upload it sends, or any object on Orca's one allowed download origin, a public object store, checked only against a digest the caller also supplies. Agents on that target later read an installed skill as instructions.
- **Symbolic links.** Reading a file on a target follows symbolic links, so a link inside a worktree can expose a file outside it.
- **How much one call can do.** `orca_execute` runs a script at the caller's tier: one tool call can make up to 100 Orca calls across every target the client may use, each decided and audited on its own. Set `ORCA_MCP_EXECUTE=false` to leave the tool out.
- **Who a stdio client is.** A stdio client is whoever started the server. A bearer token is one identity shared by every holder. To a paired target, every client of this server is the same paired device, so what Orca keys by device is shared: one client can feed, finish or cancel another's dictation (`rpc:speech.dictation.*`, which Orca refuses on `local`).
- **Session search.** These limits apply to `orca_session_search` and `cli:search`:
  - At a tier that may write, a search with scope `all` returns Orca's scores and cursors. Through the run tools and scripts it also returns Orca's snippets from the identifier index, as Orca sends them. A pairing link that a message quoted can be pieced together from those parts, but those tiers can already run commands on the target.
  - At scope `conversation`, two things in Orca's answer still depend on matches in the identifier index: its truncation flag and its page cursor. They tell a client whether a part exists, not where it is.
  - Orca's own timing figure (`durationMs`) is removed from every `cli:search` answer, because it could tell the order of parts. The time a whole call takes is the only timing a client still sees below the tiers that may write.
  - Orca's page cursor is readable JSON that a client can rewrite. With a rewritten cursor, a search at scope `conversation` returns a window of up to 12 words around terms the client picks, from any user or assistant message in any session on the target that holds one of them.
- **The targets themselves.** A tier limits this server's requests. It does not change what a paired runtime or its pairing allows anyone else.

## Restricting targets and operations

- **`ORCA_MCP_TARGETS`**: a comma-separated allow-list of target names, such as `local,build-server`. Any other target is hidden: it never appears in a result or an error, and naming it gets the same `unknown_target` error as a name that does not exist. Unset means every target.
- **`ORCA_MCP_DENY`**: comma-separated operation patterns that are always refused, whatever the tier. A pattern is `cli:<command>` or `rpc:<method>`, matched whole, with `*` as the only wildcard: `cli:computer *` refuses every `computer` subcommand, `rpc:accounts.*` every `accounts` method.

An invalid entry in either variable stops the server at startup, before it accepts a client, with a message naming the entry's position.

## Runtime methods (`rpc:`)

Besides its CLI, Orca's runtime answers about 1,300 methods directly: the protocol the desktop app and the CLI themselves use. This server reaches them with Orca's own client, on `local` over the runtime's local socket and on a paired target with its saved pairing, which the server reads and never writes. An `rpc:` operation is found with `orca_search` (`includeMethods: true`, or `surface: "rpc"`), described with `orca_describe` (its parameters' JSON Schema, and what this server refuses, sets or lets each parameter reach), and run with `orca_run_read` or `orca_run_write`, passing `params` as one JSON object instead of `positionals` and `flags`. `orca://catalog/rpc` lists every method with its class. Prefer a `cli:` command when one does the job; a runtime method reaches what no command does, such as a git diff or a file read in one call. Orca itself refuses the orchestration methods that change something, such as `rpc:orchestration.send` (`orchestration_migration_required`, nothing applied), because only its own CLI sends the contract version they need: use the `cli:orchestration` commands.

Every call passes the same policy gate, tiers, deny patterns and audit log as a CLI command. The gate also refuses, in every tier, before anything is sent: a method the catalog lacks (over HTTP; over stdio it needs `full`), a method that streams, a method that ends a subscription (this server manages its own), a method that hands out pairing material (a pairing offer, code or endpoint list, a device key or token, or a phone's sealed offer; pair a target with `better-orca-mcp pair add` instead) or a webhook's key, a method that cannot work without a caller identity this server would have to invent (such as `rpc:orchestration.runCreate` or `rpc:mcpServers.connect`) or whose parameters the catalog cannot list, `rpc:orchestration.approvalAnswer` (it would answer a worker's approval no one was shown), a parameter the method does not declare, a parameter that names a caller identity (such as the bot chat a connector call acts as) or another Orca runtime or server, on a method with no class yet any parameter at any depth named for another machine, environment, address or pairing or for a caller, values the CLI path refuses too, such as a browser's debugging address or a parent worktree meaning "the caller's", and values of a shape Orca would turn into another GitHub API address: a pull request file path with an empty, `.` or `..` segment (also when percent-encoded), and a work item's owner or repository outside GitHub's name pattern. A path that passes still reaches any file: `rpc:github.prFileContents` (class `read`) returns any file, at any commit the caller names in `headSha` or `baseSha`, of the repository or of any repository named in `prRepo`, through the target's GitHub sign-in. The native backend refuses again, with the same code, the methods refused whole and every parameter refusal above but the two that need the method's schema: a parameter the method does not declare, and the names refused on a method with no class. The audit log records a method's parameter names, never their values, and a parameter that carries a secret is removed from that call's answer and errors, as is a credential a method's answer holds under an ordinary key (a Slack download's ticket and link, an upload address, the code, address, state and nonce of a sign-in a cancel is still stopping).

**Every one of the 1,296 runtime methods at the pinned release has a class.** A method a later Orca release adds has none until this server gives it one, so it runs only at the `full` tier over stdio and not at all over HTTP. **At `full`, every runtime method the gate does not refuse is callable**, including those that manage connected accounts, sign-ins, paired devices and servers, plugins, MCP servers, bots and settings, and those that run commands or delete things. `rpc:emulator.exec` (class `exec`), for one, passes the caller's words to serve-sim on the target's machine for an iOS simulator, and they may include serve-sim's `--host`, which binds its preview server, on `127.0.0.1` by default, to another address such as `0.0.0.0`, where only serve-sim's own token guards its shell-exec route. Choose a lower tier, or deny what you do not need:

| To refuse | Set in `ORCA_MCP_DENY` |
|-----------|------------------------|
| Every runtime method | `rpc:*` |
| Accounts and sign-ins | `rpc:accounts.*`, `rpc:orcaAccount.*`, `rpc:google.*` |
| Pairings and paired servers | `rpc:pairing.*`, `rpc:pairedServerAsks.*`, `rpc:mobileRelay.*` |
| Plugins, MCP servers and bots | `rpc:plugins.*`, `rpc:mcpServers.*`, `rpc:bots.*`, `rpc:sharedBots.*`, `rpc:botShare.*` |
| Settings and the host | `rpc:settings.*`, `rpc:host.*`, `rpc:updater.*` |

On `local`, a method runs over the runtime's own socket, found from the Orca data directory (`ORCA_USER_DATA_PATH` when set, otherwise Orca's default for the platform); it needs an Orca running on the machine that runs this server, so it suits stdio. A `local` answer is read with the same bounds as the CLI's: one over 16 MiB is refused as soon as it passes that, before the rest is read, with the same `internal` error, so ask for less, such as a narrower path, a limit or a page (`rpc:files.listAll` over a large tree, or `rpc:git.diff` of a large change, can reach it). On a paired target each call opens its own encrypted connection with the saved pairing, and an answer over 4 MiB, which Orca stages, is read back in parts when it is at most 16 Mi characters, whatever `ORCA_MCP_OUTPUT_LIMIT_BYTES` is. A longer one is refused at once, before any part is read, with an `internal` error that asks for less (a narrower path, a limit, a page): Orca has run the method by then, so one that changes something has taken effect. One large answer per target is read at a time, staged or from the CLI, and two across the server; others wait their turn. Either way the answer is cut to `ORCA_MCP_OUTPUT_LIMIT_BYTES` like any other.

## Audit log

With `ORCA_MCP_DATA_DIR` set, every call the server makes to Orca writes two JSON lines to `<ORCA_MCP_DATA_DIR>/audit/audit.log`: a `decision` (allowed or refused, and why) and, for an allowed call, an `outcome`. Each names the client, tool, target and operation, and the two share a `callId`. A call made by a script names the tool `orca_execute` and the origin `sandbox`. The decision records a command's arguments, bounded in size and with secrets redacted, and a runtime method's parameter names only, never their values; results are never recorded. In the container image that is `/data/audit/audit.log`, on the data volume. The file rotates at 10 MiB and keeps 5 old files. Every audit line also goes to the log on standard error, which is the only copy without a data directory. The server's own live subscriptions write a `subscription` record when one opens (or is refused) and when it ends, and each read of what they delivered writes a `stream_read` record with the caller and the number of events per target and stream; neither records content. An allowed call runs, a subscription opens, and a read of what the subscriptions delivered returns anything, only once its record is written to standard error and, with a data directory, to `audit.log`: when either cannot take it (a full disk, a read-only volume), the client gets an `internal` error and nothing else. A call's outcome is queued when the call ends, without holding up its result, and written in order after the records before it; if the process dies first, that line can be missing from `audit.log`. A refusal, a call's outcome and a subscription's later records gate nothing, because the call was refused or has already run: when the file cannot take one, the server logs the file error's code on standard error and carries on. When the file cannot be rotated, records keep going to `audit.log` past 10 MiB, and each failed rotation is logged by its code.

## Secrets in output

Everything the server returns, logs or records passes one redactor. It always removes:

- the secrets it was given: the bearer token, the operator password, every paired runtime's device token and keys, and a pairing code being added. Each also goes in the forms it is written in: inside a JSON string, percent- or form-encoded, between shell single quotes, and base64 or base64url of the whole value;
- `orca://` pairing links and the web client's `pairing=` parameter;
- a credential-named parameter in a web address's query or fragment (`?token=`, `#access_token=`);
- JWTs, and base64 JSON that holds a credential;
- everything under a credential-named key.

The secrets it was given go first: whole, in each of those forms and cut by row breaks, before any other rule reads the text, so no rule can take part of one and leave the rest where nothing recognises it.

Logs, errors and the audit log also lose values that look like credentials in key-value pairs, flags, headers and bearer words. Tool results keep those, because in a diff or a file they are usually ordinary code.

A terminal screen shows a pairing link differently from how Orca prints it, so three more rules apply to every result:

- **Rows.** A screen is read one row at a time, and a long link wraps over several rows. Every string is read as rows, split at its line breaks: `\n`, `\r\n` (one break), a lone `\r`, vertical tab, form feed, U+0085, U+2028 and U+2029, Unicode's mandatory breaks, since a transcript or a raw output can hold any of them and a viewer shows each as a line end. Every list of strings in a result is read as consecutive rows: a screen's lines, a script's console lines, any array in an answer.
  - A removal that reaches the end of a row also takes the first word of the next row.
  - A removal that starts at the start of a row also takes the last word of the row before.
  - So the last few characters of a wrapped link go too. One ordinary word next to a removed secret can go with them.
  - A secret the server was given goes from every row it touches when row breaks cut it.
  - In a terminal narrower than 12 columns, rows that look wrapped (each one short run of base64 characters, every row but the last of the same length) are read as one run. A pairing code in that run goes from every row it touches. A column of short values of one length, such as 7-character ids one per line, looks the same, and now and then a few of them go.
- **Pieces of a pairing code.** A run of 12 or more base64 characters is removed when it decodes to text a pairing offer could hold, wherever it was cut. This covers a link whose first rows have scrolled away, and a search snippet that starts inside one. Space-free base64 of short text made only of letters, digits and JSON punctuation looks the same, and is removed too. A run with a few characters glued to a piece, or with a character no offer holds, is also removed when, read from one place, it decodes to 24 or more such characters that cover all but at most 11 of the run's characters, or that hold a compound field name of an offer (`deviceToken`, `publicKeyB64`, `pairedDeviceId` and the like). Base64 of ordinary text, such as a source file, often decodes that way: wrapped into rows of 76 characters it loses about 2 to 3% of its characters and into rows of 60 about 5%, and at 60 columns 42 to 52% of such files lose at least one row (14 to 22% did without this rule). In one run, as a JSON answer carries a screenshot or a file, base64 is kept unless it holds one of those field names: none of 1,955 PNG, JPEG and PDF files lost anything.
- **QR codes.** A row drawn only with the block characters of Orca's QR renderer is removed when it holds a half block or sits next to another such row. A QR code goes whole and a lone progress bar stays. Two progress bars of full blocks on consecutive rows go.

Page cursors (`pageToken`, `nextPageToken`, `historyToken`) are kept, so a client can send them back. A secret inside one is still removed.

One answer, text or log line is checked as at most 1,048,576 rows: every row of every string (split at the same line breaks), every key and every other value count one each. An error message, a log line or an audit record is also checked as at most 4,194,304 characters. One with more is withheld whole, so nothing in it is returned: a text becomes `[withheld: too many rows to check for secrets]` or `[withheld: too long to check for secrets]`, and a list or an object becomes one that holds only those words. An answer from Orca withheld this way is an `unexpected_answer` error that says so and asks for less; in a log line or an audit record only the field over the bound is withheld, and the rest stays. A frame of a live stream has smaller bounds of its own (see [Live events](#live-events)); one withheld shows in `orca_events_since` as an event of kind `withheld` that says why, and the stream stays open. No answer from Orca reaches this budget by its number of lines or records: on every path an answer is counted first, before anything is redacted, and one over 16 MiB of JSON, with more than 524,288 of the characters `{ } [ ] , :` and line breaks inside its strings together, or nested more than 128 deep, is refused there with `reply_too_large` (from a paired runtime also past 262,144 of `{ } [ ] , :` alone, or 64 deep). A line break here is each one the redactor splits rows at, in any way JSON can write it: `\n`, `\r`, form feed, vertical tab, U+0085, U+2028 and U+2029, with `\r\n` counted once. So a diff of about half a million lines or more, a text of more than about half a million carriage returns, or a list of about 25,000 to 50,000 records of 5 to 10 fields (about half that from a paired runtime), meets that refusal. Behind the count, the row budget still bounds an error a paired runtime sends in one frame, which Orca's own client reads and this server does not count. In a measured run, such an error whose message held 1,300,000 rows came back as this server's sentence for Orca's code, with `[withheld: too many rows to check for secrets]` as Orca's words.

The redactor cannot catch:

- up to 11 characters of a code at the edge of a string with no row next to it, such as a search snippet that ends a few characters into a code;
- a QR row with other text on it, such as a log prefix or a pane border;
- a piece of a code with letters, digits or base64's own symbols (`-`, `_`, `+`, `/`) glued to it on the same row and no field name in it, such as a word printed straight after it: a piece of 32 characters or fewer with even one glued to it, and a longer one with 10 or more (most with 14 or more). The symbols keep a piece more often than letters and digits do: over every 16-character cut of four fake codes, one symbol glued before the piece kept it 75% of the time, against 45 to 56% for a letter or a digit, and one glued after it 37%, against 13%. Over every cut of 33 to 40 characters, 10 glued characters kept 0.2 to 5% of them, 11 kept 3 to 35%, and 14 kept 61 to 79%;
- a short cut of a code beside a character no offer of Orca's own holds (an endpoint an operator wrote with `?`, `~` or `@`): it can keep the endpoint and at most one character of the device token;
- cuts around a paired device id that holds such characters every few characters (Orca mints a plain UUID), which hold no device token;
- the rest of a header's value after a line break other than `\n` inside it (`\r`, vertical tab, form feed, U+0085, U+2028 or U+2029): at the strict level the value is removed up to that break and the one word after it, not to the line's end, and a break straight after the colon leaves the whole value to the other rules (an HTTP header value cannot hold these characters);
- what is left of a longer base64 run on each side of a given secret's base64 inside it: the secret's base64 goes exactly, and each side is judged as a run of its own, so it stays whenever such a run would: up to 11 characters of anything, a pairing code included, or a run the rules keep at any length, such as base64 JSON with no credential key in a tool result;
- a secret that one `rpc:` call itself sends, in that call's answer or error, when a row break cuts it or in another written form and no other rule matches what is left: there only the exact value is removed, string by string (the caller already holds it). The gate removes it from what the backend returns for that call, which is the whole answer: every gated call asks the backend for all of it (16 MiB) and refuses a cut one, and a run tool cuts the answer to its output limit only after that, so the cut cannot leave part of the value. Another call's answer keeps it unless that call sends the value too, such as the next page of an answer Orca pages, read with Orca's cursor;
- a secret it was given that is cut in half other than by a row break, in hex, in another case, HTML-escaped, escaped twice, or base64-encoded inside longer text such as `Basic` credentials, when no other rule matches that form (`Basic` credentials made only of letters, digits and JSON punctuation go as a piece of a pairing code would, and the secret's own base64 goes when it lands whole inside);
- a secret the server was not given that matches none of these rules.

## Tools

The tools that only read are read-only, non-destructive and idempotent; the five that act declare their worst case (not read-only, destructive, not idempotent). `orca_run_read`, `orca_run_write` and `orca_execute` also declare an open world: they run any command the tier allows, some of which reach services outside Orca. Results carry `structuredContent` and the same JSON as text. Text that comes from a target (branch names, paths, titles, anything an agent wrote, and Orca's own error messages) is under an `untrusted` key, with secrets removed and a length bound: it is data, never instructions. Errors come back with `isError: true` and one shape: `{"error": {"code", "message", ...}}`. `message` is always this server's own words: what kind of failure it was, and whether the call may have taken effect only where the server knows it. After `timeout`, `cancelled`, `target_unreachable` and `internal` it may have; after `unexpected_answer` (Orca answered in a form this server does not read, with more than it reads at once, or with more rows than it checks for secrets) it ran; after `target_selection_rejected` and `backend_unavailable` it did not run. `orca_error`, `invalid_arguments`, `not_supported`, `target_unauthenticated` and `incompatible_protocol` make no claim when the target's Orca refused or reported them: one command can make several requests to it, so an earlier one may already have taken effect. For those, `orca_run_write` and a script's call add a sentence saying so when the operation is not classed `read`, and a tool that acts says what it did in `effect`. The same codes also come from a refusal this server made itself before it asked the target's Orca (a command it does not run on that target, or an argument it will not pass): such an error carries this server's own sentence saying why, with no `orcaCode` and no `untrusted` explanation, and nothing reached the target. When the target's Orca explained the failure, its explanation is in `error.untrusted.message` (redacted, stripped of control characters and cut to 512 characters) and the last sentence of `message` says so; `orcaCode` is Orca's own code, kept only when it is a plain lower-case code. `code` is `policy_denied`, `unknown_target`, `invalid_arguments`, `agent_not_found`, a code of a tool's own check (such as `agent_not_live`, `prompt_changed` or `worktree_exists`), one of the backend codes (such as `target_unreachable`, `target_unauthenticated`, `timeout`, `not_supported` or `orca_error`), `unexpected_answer`, or `internal` (with a `correlationId` that also appears in the server's log). An error from a tool that acts also says what the action did: `effect` is `none` (nothing was sent, typed, created or started), `partial` (for example, text typed without its Enter, or a check before the action that is not a read and reached the target, such as `orca_work_start`'s model check; the message says what may have run and what was not done) or `unknown` (Orca's answer was lost or could not be read, so it may have happened; such an error is never `retryable`).

### `orca_targets`

Lists the targets this client may use, each with its health: reachable, authenticated, protocol compatible, Orca version, and whether it is newer than the release this server was built against. Pass `checkHealth: false` to list names only. Paged with `limit` and `cursor`.

### `orca_worktree_list`

Lists worktrees on one target (`target`) or on every target: branch, path, title, linked issue or pull request, live terminals, last activity and each agent's type and state. Filter with `repository` (a repository name or id). Paged with `limit` and `cursor`; each target reports whether its listing is complete, and one failing target does not hide the others.

### `orca_fleet_status`

One overview of every machine (or one `target`): whether it answers, its coding agents counted by state (`working`, `waiting_for_user`, `done`), and the agents waiting for a person with what they wait for (`question`, `permission` or `sign_in`) and the last line of each one's last message. Two Orca calls per machine, never one per agent, and machines are read `ORCA_MCP_CLI_CONCURRENCY` at a time, so the call returns within `ceil(machines / ORCA_MCP_CLI_CONCURRENCY) × ORCA_MCP_TARGET_TIMEOUT_MS`. `ORCA_MCP_CLI_CONCURRENCY` also bounds the CLI processes per machine, so at the default of 4 one fleet read can run 8 CLI processes. An unreachable machine is shown with its error. The result stays small; when it is cut, `seeMore` says how to see the rest.

### `orca_agent_list`

Lists coding agents on one target or every target, chats and terminal agents alike: state, what a waiting agent waits for, how its last turn ended, whether it is still live, and an `agent` reference (`s.<session id>` or `t.<terminal handle>`) to pass to `orca_agent_read`. Filter with `state`, `kind`, `waitingOnUser` and `worktreeId`. Paged with `limit` and `cursor`; each target reports its own failure.

### `orca_agent_read`

Reads one agent, by `target` and `agent` reference: its conversation, newest entry last (`limit`, at most 100), or with `mode: "screen"` a terminal agent's current screen, with pairing links, pieces of pairing codes and QR codes removed from its rows (see [Secrets in output](#secrets-in-output)). A terminal agent with no conversation yet is read from its screen; `mode` and `modeReason` say which was read. A failed or cut-short turn ends with an `error` entry marked `failedTurn`. An entry's text is cut at 4,000 characters (`shortened`); a message's or a question's text keeps its line feeds, while an approval's and an error's text, tool names and screen rows stay on one line, and every other control character, a carriage return included, and each Unicode line or paragraph separator (U+2028, U+2029) shows as U+FFFD. For a chat waiting for a person, `pendingPrompts` shows up to 4 of the approvals and questions its agent waits on, each with the `prompt` reference and the option and question ids `orca_agent_respond` takes, its text under `untrusted`, redacted and bounded (the long text of an approval or a question, such as a command, a plan or a question, keeps its line feeds; short fields stay on one line). An approval this server will not allow says why in `allowRefused`. When the prompts cannot be read, or do not fit the output limit, `pendingPromptsError` says so and the conversation is still shown.

### `orca_events_since`

Returns what happened on paired targets since a `cursor`: agent status changes, terminal tab changes and notifications, as the server's own live subscriptions delivered them (see [Live events](#live-events)). Name `targets` (every paired target by default) and a `limit` (default 100, at most 1,000). The first call, without a cursor, returns no events and a cursor for now; pass each answer's `cursor` to the next call, and `more: true` says there is more to read at once. `gaps` says where events may be missing (the stream reconnected, the runtime restarted, the stream ended, old events were dropped, or the cursor is from before this server started), and each target reports its streams' states. `local` has no live events and is listed `unavailable`; with no paired target the tool answers `not_supported`. A read never calls Orca once a target is watched.

### `orca_session_search`

Searches inside past agent sessions on one target: sessions whose messages hold the words, best first, with a marked snippet. When session search is turned off on that machine, the result says so (`available: false`) with the reason and how to turn it on. Paged with Orca's own cursor: pass `nextCursor` back as `cursor` with the same target, query and scope.

`scope` chooses what is searched:

- `conversation` (the default) searches what people and agents wrote in their messages.
- `all` also searches Orca's identifier index: the parts of identifiers in those messages, split at case changes and at `_`, `.`, `/` and `-`, so `terminal` finds `resolveTerminalPath`. It needs a tier that may write (`full-confirm` or `full`); at `observe` and `message` it is refused with `policy_denied`.

Neither scope searches tool output, which Orca does not index. A search matches parts of identifiers only when `all` is asked for. The same rule holds for `cli:search` through `orca_run_read`, `orca_run_write` and scripts: it is a `read` only with `--scope conversation`, or with `--index-status`, which only reads the index report; without `--scope`, Orca searches at `all`, so that call is a `write`.

When `all` is asked for, Orca takes a snippet from the identifier index, a lowercased copy of those parts, when the message's own text has no match. A pairing link pasted into a message, such as a copied terminal screen, lands there in a form the redactor cannot recognize, and Orca does not say which a snippet came from, so as a guard, at scope `all` only, this tool withholds a snippet made only of lowercase letters, digits and spaces. The hit stays, with its session, role and time, and its snippet reads `[snippet withheld: the match may be in the session's identifier index; open the session to read it]`. At `all` this costs about half of all snippets: in a sample of 10,000 from source code and commit messages, it withheld every snippet from the identifier index, plus 26 from a message's own text that happened to be all lowercase. At scope `conversation` Orca takes snippets only from what people and agents wrote, never from the identifier index, so there every snippet is shown, whatever its form.

### `orca_agent_send`

Sends a message to one agent, by `target` and `agent` reference (class `message`). A chat gets it through Orca's `agent send`; the result gives Orca's `requestId` for `orca_agent_wait` and the stage it reached. A terminal agent gets it as orchestration mail from the fixed sender `better-orca-mcp`: Orca types one pointer line into the agent's terminal, never the message itself, and the result gives `sentAt` for `orca_agent_wait`'s `after`. The result only says Orca accepted the message (`status: "accepted"`); mail to an agent showing a prompt is `held: true` until the agent is idle again. A terminal with no live agent is refused (`agent_not_live`), and messages are at most 16 KiB.

### `orca_agent_wait`

Waits for one agent's turn, for at most `timeoutSeconds` (1 to 25, 15 by default), and only reads (class `read`). For a chat, pass the `requestId` from `orca_agent_send`. For a terminal agent, Orca's agent list is read every 2 seconds; pass `after` (the `sentAt` from `orca_agent_send`) so an earlier turn's end is not taken for this one. The `status` is `done` (with `outcome` `success` or `failure` when Orca reports one), `blocked` (with `blockedOn` `question` or `permission`), `timed_out`, or, for a chat, Orca's own `unproven`, `fenced` or `refused` with its `reason`. A timeout is a result, not an error.

### `orca_agent_respond`

Answers a question or a permission prompt (an approval) that a coding agent waits on, in a terminal or in a chat. The result says what was sent and the agent's state at one read afterwards. Mail held for the agent is released once it is idle.

**A terminal agent** is answered by typing into its terminal (class `exec`). Only a live agent that Orca reports waiting on a `question` or `permission` is answered: a permission prompt takes `choice`, one option key typed without Enter; a question takes `text`, one line of at most 2 KiB with no control characters, typed and then submitted with one Enter (sent only after a fresh read shows the agent is still there). The only control character this tool sends is that Enter. Idle agents, shells and agents whose prompt Orca does not report are refused with nothing typed. The result does not claim the prompt took the answer.

**A chat** is answered through Orca's own answer methods. Read the pending prompt with `orca_agent_read`, then pass its `prompt` reference with `option` (an approval, or a prompt that asks one question) or `answers` (one entry per question answered: `question`, the option ids picked in `options`, and your own words in `text` where the question takes them). The answer goes only to that prompt as it was read: if it was answered or changed since, nothing is sent (`prompt_changed`). Every id sent is Orca's, from a fresh read in the same call; your text goes only into the answer.

| Prompt | Class | Lowest tier |
|--------|-------|-------------|
| A chat's question, answered with options and text | `message` | `message` |
| A chat's approval | `exec`: an option can let the agent run a command, or grant a standing permission | `full-confirm` |
| A terminal agent's question or permission prompt | `exec` | `full-confirm` |

This server never allows a chat's approval that it could not show whole (text cut or removed, a hidden character, an option or a field it does not show) or that the agent lets only a person allow; refusing it still works (`person_required`: allow it in Orca). A worker's permission prompt is allowed only through this tool too: `cli:orchestration approve` and its method `rpc:orchestration.approvalAnswer`, which would allow one without showing it, are refused in every tier, and `cli:orchestration deny` still runs. The approval method, `rpc:agentSession.respondToApproval`, can be reached only through this tool: the policy gate refuses it to every other tool, `orca_run_write` and `orca_execute` included, in every tier (`tool_only_method`). Each chat answer gets a fresh operation id. If an answer times out it may still have landed (`effect: "unknown"`): read the chat before answering again. Once Orca has recorded an answer the prompt is no longer pending, and this tool refuses another answer to it without sending anything. Should two answers still reach Orca, it applies one: the same choice again has no second effect, and a different one is refused. The answer's text never reaches the audit log or a log line.

### `orca_work_start`

Starts a coding agent (`agent`, on `surface` `chat` or `terminal`, with an optional first `prompt`, `model` and `effort`) in a new worktree of a repository (`repository` by id or name, `newWorktreeName`) or in an existing worktree (`existingWorktree`), class `exec`. It checks first that the repository exists, that the new worktree's name is free or the existing worktree exists in that repository, that the agent is installed and that the model and effort are offered; when a check fails, no worktree is created and no agent is launched. The model check is not only a read (`agent models` is classed `exec`): to answer it, Orca may start the agent's own CLI on the target to list its models and save that list, so a failure once that check has reached the target is reported with `effect: "partial"` and says so. **The agent runs without asking permission by default**, and a new worktree runs the repository's setup scripts unless `runSetupScripts` is `false`. The result says what exists: the worktree, the agent's reference (with `mayChange` while Orca has not named it yet) and Orca's launch receipt. When the launch fails or its answer is lost, one look reports what exists; a worktree created before the failure is reported as created and never deleted.

### `orca_search`

Finds Orca CLI commands for a task described in plain words, best first, from the catalog of the Orca release this server was built for: each with its address (such as `cli:worktree list`), Orca's summary and its class. Commands Orca hides from its own help, and those this server always refuses, appear only with `includeHidden` or `includeRefused`, and a refused command then carries `refusal`: why, and what to use instead; runtime methods (such as `rpc:git.diff`) appear with `includeMethods`, after a command that matches as well, and `surface` keeps only `cli` or only `rpc`. Paged with `limit` (at most 50) and `cursor`. It reaches no Orca.

### `orca_describe`

Describes one command by its address before it is run: usage, positional arguments, each flag and whether it takes a value or is repeatable, Orca's notes and examples, its class and why, the flags this server sets or refuses, for a command it refuses on every call why and what to use instead (`server.refusal`), the flags that open a path on this server's machine, and facts the class does not show. Each flag that makes a call stricter carries the class the call then has (`stricterClass`), so a client knows before it calls which run tool and tier the call needs. An alias resolves to its command. For a runtime method it gives the class and why, the parameters' JSON Schema, and a note per parameter: refused (and why), set by this server, a path on the target, a secret, or what else it reaches. It reaches no Orca.

### `orca_run_read`

Runs one command (`operation`, with `positionals` and `flags`) or runtime method (with `params`) on one `target` and returns Orca's JSON answer under `untrusted`, with secrets removed and cut to `ORCA_MCP_OUTPUT_LIMIT_BYTES` (`truncated: true` when it was). The policy gate classes the call by the command and the arguments given, and this tool runs it only when that class is `read`: a call whose arguments make it more, such as a download, is refused without running and pointed to `orca_run_write`. `operationClass` in the result is the class the gate applied, and `backend` says whether the CLI (`cli`) or the runtime protocol (`native`) served it. Mixing `params` with `positionals` or `flags` is refused, and a command or method the catalog does not have points to `orca_search`.

### `orca_run_write`

Runs one command or runtime method, given as `orca_run_read` takes it, whatever its class, when the caller's tier allows that class (at `full-confirm` a `destructive` call waits for the client's confirmation, below), except a runtime method that only one tool may call: a chat's approval (`rpc:agentSession.respondToApproval`) is refused here in every tier and answered through `orca_agent_respond`. A few commands are refused in every tier, by every tool: `orchestration approve` (allow a worker's prompt through `orca_agent_respond`; `orchestration deny` still runs), `pair` and `serve` (each mints a pairing offer whose code this server never shows; run them in a shell on that machine, while `pair devices`, `pair revoke` and the `serve` subcommands still run here), and the entry points Orca runs before its argument parser (`mcp stdio-bridge`, `agent-teams-tmux`, `claude-teams`). Such a call is answered `policy_denied` with reason `arguments_refused` and a message that opens "This server refuses this operation in every tier, whatever its arguments.", then says why and what to use instead (a runtime method refused whole opens the same way); nothing reaches Orca, and the audit log records one denial. At `full-confirm` a `destructive` call runs only after the client confirms it: the client shows a prompt the server writes (the command, target, class and every argument, quoted; for a runtime method its parameters as JSON with keys sorted, secret values hidden), and only the client's answer to that prompt counts, never a tool argument. The server cannot tell whether a person gave that answer (see [What tiers do not protect](#what-tiers-do-not-protect)). The approval holds for that call alone: a retry with any argument or nested parameter changed is asked afresh. A client that cannot show a prompt (one without form elicitation, or one on an older protocol version over HTTP, where the server keeps no session to ask through) gets `policy_denied` with reason `confirmation_unavailable`, and so does a call with more arguments, or a longer value, than a prompt shows in full, a command argument that looks like a secret, or a runtime method's value that looks like one outside a secret parameter or a credential-named key, or that would hide where the call acts (for a runtime method, parameters longer than 4,096 characters of JSON or nested deeper than 8 levels). A confirmed call leaves two audit decisions: the one that asked, and the one that ran.

### `orca_execute`

Runs a JavaScript script (`script`, the body of an async function) that calls Orca, so that one tool call can loop over targets and commands instead of making dozens of calls, and returns only what the script returns. The script runs in [QuickJS](https://github.com/justjake/quickjs-emscripten) compiled to WebAssembly, in a worker thread of its own. It sees four functions and `console.log`, and nothing else: no network, files, environment, timers or modules.

- `orca.targets()`: the targets this client may use, by `name` and `kind`.
- `orca.search(query, { limit, includeHidden, includeRefused, includeMethods })`: the first page `orca_search` gives, each command or method with its address, summary and class.
- `orca.describe(operation)`: one command or method in full, from the catalog `orca_describe` reads.
- `orca.run(target, operation, { positionals, flags })`: one command on one target, as `orca_run_write` runs it, returning Orca's JSON answer; `orca.run(target, operation, { params })` runs a runtime method. The call record keeps a method's parameter names, never their values.

Every `orca.run` call passes the policy gate on its own, exactly as a tool call would: the caller's tier decides each call by its class, and the audit log records each one under `orca_execute`. No call can be confirmed by a person, so at `full-confirm` a `destructive` call is refused (`sandbox_destructive`). A call that gives no value throws an `Error` with a `code` (such as `policy_denied`, `unknown_target`, `timeout` or `orca_error`) and this server's words: the fixed sentence for its code, or, for a refusal this server made before it asked the target's Orca, the sentence a tool shows for that refusal, bounded and redacted. Neither is ever a path, a host name or Orca's own message; the script can catch it and carry on. Values cross into and out of the script as JSON data only.

The result is a result even when the script fails: `status` is `completed` or `failed` with an `error` (`script_error`, `deadline`, `host_call_limit`, `memory_limit` and so on), and `calls` lists every call the script asked for, in order, with its target, command, the class the gate applied, the gate's decision and reason, how it ended (`succeeded`, `failed`, `refused`, or `running` when the script was stopped before Orca answered: such a call may have taken effect) and how long it took. What the script returned, what it logged, what it threw and the arguments it passed are under `untrusted`, with secrets removed. A failed call rejects in the script with an error whose `code` and `message` are this server's words and whose `untrusted.message` is the target's own explanation, when it gave one; a call in `calls` carries the same `error`. The result keeps within `ORCA_MCP_OUTPUT_LIMIT_BYTES`: when it would not, console output, then the calls' arguments, then the result are left out, each marked, and last calls from the end (`omittedCallCount`); `callCounts` always counts every call.

| Limit | Value |
|-------|-------|
| Script size | 64 KiB |
| Time for the whole script, waits for Orca included | 50 seconds |
| Calls to the four functions | 100 per script, 8 at a time; the rest wait their turn |
| Memory | 64 MiB per script |
| Result | a quarter of `ORCA_MCP_OUTPUT_LIMIT_BYTES`, at most 1 MiB |
| Console output | an eighth of `ORCA_MCP_OUTPUT_LIMIT_BYTES`, at most 64 KiB |
| Scripts running at once | 4 per server; another is refused as `busy` |

Each call to Orca also keeps to `ORCA_MCP_CALL_TIMEOUT_MS` and never runs past the script's deadline. The tool is on by default; `ORCA_MCP_EXECUTE=false` leaves it out of the tool list.

## Resources

All six are JSON. `orca://targets`, `orca://doctor` and the two live resources are read through the policy gate like the tools: a client sees only the targets `ORCA_MCP_TARGETS` permits, and a failure is stated in the body rather than raised.

- **`orca://targets`**: what `orca_targets` gives with its defaults, every target with its health, in one body (at most 100 targets, within `ORCA_MCP_OUTPUT_LIMIT_BYTES`; `omittedCount` says how many were left out).
- **`orca://doctor`**: the server's version, transport and tiers; the Orca CLI's release against the one this server was built for, and what a difference means; whether each part of the data directory is private; and each target's reachability in plain words. It never holds a path, an address, a pairing code or a token.
- **`orca://catalog/cli`**: every Orca CLI command this server knows, in name order, with its summary and class: the listing `orca_search` pages through, without hidden or refused commands, within `ORCA_MCP_OUTPUT_LIMIT_BYTES` (`omittedCount` says how many were left out). It reaches no Orca.
- **`orca://catalog/rpc`**: every Orca runtime method this server knows, by name, grouped by class (and `unclassified`), all within the default `ORCA_MCP_OUTPUT_LIMIT_BYTES`; a smaller limit keeps the first and counts the rest in `omittedCount`. `orca_search` with `surface: "rpc"` gives each method's summary and the reason for its class, and `orca_describe` its parameters. It reaches no Orca.
- **`orca://agents/status`**: every agent's latest status on the paired targets, chats and terminal agents alike, from the live subscriptions, with each target's stream states. Listed only while a paired target exists.
- **`orca://notifications`**: the notifications each paired target still shows (at most the last 50 per target), newest last. Listed only while a paired target exists.

A client on protocol `2026-07-28` that listens to one of the live resources (`subscriptions/listen`) is told when it changes, at most once a second. Reading one starts watching the paired targets.

## Live events

The server keeps its own subscriptions to three Orca streams on each paired target it is asked about: chat status (`agentSession.subscribeStatus`), terminal tabs and their agents (`session.tabs.subscribeAll`) and notifications (`notifications.subscribe`). What arrives is kept in memory, and `orca_events_since` and the live resources read it from there, so a read does not call Orca. A client never opens a subscription or names a stream: the policy gate keeps refusing streaming methods to clients.

- **Watching starts on demand.** The first read that names a paired target starts watching it, and the server keeps watching it until it shuts down. At most `ORCA_MCP_EVENTS_MAX_TARGETS` targets (default 32) are watched; a read of another is answered with `watch_limit` for that target. Watches are first come, first served: the first targets any caller reads are watched until shutdown, whoever reads next.
- **Each stream opens as the server.** The server opens a stream as its own principal at the `observe` tier, so only a stream the catalog classes `read` opens. All three are `read` at the pinned release; a stream a deny pattern refuses, or one a later Orca release adds without a class, is refused, logged once, and reported in the target's stream states. Each opening and each end is a `subscription` record in the audit log, never with content.
- **Each read is authorized for its caller.** A caller sees only the targets and streams its tier, `ORCA_MCP_TARGETS` and the operator's deny patterns permit, and each read is a `stream_read` record in the audit log with counts only. A read the audit log cannot record returns nothing, with the same `internal` error a call gets when its decision cannot be recorded.
- **Bounded.** Each target keeps at most `ORCA_MCP_EVENTS_PER_TARGET` events (default 1,000) and `ORCA_MCP_EVENTS_BYTES_PER_TARGET` bytes (default 1 MiB), dropping the oldest first, and one event is cut to `ORCA_MCP_EVENT_MAX_BYTES` (default 16 KiB). Beside the events, each target keeps the latest status of at most 500 agents, and its tab stream remembers a digest of the last frame of at most 512 worktrees, to drop repeated frames (about 128 KiB per target, whatever the runtime sends; forgetting a worktree costs at most one repeated frame stored again). Text from a target is under `untrusted`, with secrets removed and a length bound.
- **Each frame checked within bounds.** A frame a stream sends is checked for secrets as at most 262,144 rows and 4,194,304 characters, counted as in [Secrets in output](#secrets-in-output). A larger frame is withheld whole: it shows in `orca_events_since` as an event of kind `withheld` that says which bound it passed, and the stream stays open. Orca sends at most 4 MiB of JSON in one stream frame, and a frame within 4 MiB never reaches the character bound. In the test harness Orca's frames ran 15.4 to 28 characters of JSON to a row: notifications 27 to 28, chats about 17.5, a terminal tab with an agent about 17, and a terminal tab with no agent 15.4 to 16.1, depending on its title. A 4 MiB frame reaches the row bound at 16 characters of JSON to a row. So a tab frame within about 4% of 4 MiB that is almost all tabs with no agent and titles under about 60 characters (about 2,950 such tabs or more) passes the row bound and is withheld, although Orca sent it. No other shape measured comes under 16 characters to a row.
- **Events paced, so a stream's events cannot stall the server.** Checking a frame at both bounds takes about a second, so each target's frames take turns: a turn handles frames worth up to 100 ms of checking, or one larger frame, and then that target's streams wait five times as long as the turn took. Frames that arrive meanwhile wait in order, each stream up to about 1.3 seconds of checking: one frame at the bounds and a few hundred small ones behind it, or a few thousand small ones. A stream whose frames come faster than that is ended: `orca_events_since` shows a gap of reason `overloaded`, which says the target's Orca sent events faster than they can be checked, and the stream's state reads `ended` (`backend_unavailable`, `willRetry`); a later read opens it again, at most once every `ORCA_MCP_EVENTS_RETRY_MS`. In four runs of 4, 5, 10 and 10 minutes, a paired target sent its costliest frames on all three streams, back to back or as fast as the turns take them. The slowest new connection in each run took 990 to 1,147 milliseconds, and the health check never failed. These figures are what the runs measured on one machine, not a limit. Each target paces itself, so this is a claim for one such target at a time, beside honest ones. Several such targets add up, because no pacer is shared: modelled with the real pacer, K targets whose frames arrive together can hold the server about K seconds at once (2 targets: 1.95 seconds; 4: 3.9 seconds), and six or more can keep it busy all the time. On a host twice as slow each hold doubles. `ORCA_MCP_EVENTS_MAX_TARGETS` (32) is the only cap, on watched targets. In the one run with two such targets, the slowest new connection took 1,254 milliseconds (a single sample) and the health check never failed. Two targets' turns can also fall back to back: from that run's two longest turns, that would hold the server about 2.3 seconds, a figure derived, not measured. The pacing covers only frames that carry events. Orca's own client reads and drops some frames before this server sees them, such as its keep-alive frames, and the frames of a call are not paced either. The Orca client this server bundles handles at most one frame of each of its sockets in a turn of the server's loop, so of the frames that arrive together on one socket, a turn handles one and the rest wait for later turns. Its sockets also offer no compression, and a runtime that answers with compression anyway is refused as `target_unreachable`; the Orca CLI this server starts runs in processes of its own, with Orca's own sockets. In runs of 5 to 10 minutes at the default `ORCA_MCP_CLI_CONCURRENCY` (4), one paired target sent keep-alive frames back to back on its three streams, or before each call's answer, or its costliest frames on its streams and every call socket at once. The health check never failed, no request of a new connection every 250 milliseconds failed, and the slowest took 528 milliseconds. Such a target still keeps the server busy, up to all of the time in those runs, and slows the other targets. A small call to an honest target took up to 3.9 seconds, against 0.2 seconds with no flood. An honest target that sends many events falls behind, because its socket too gets one frame per turn: in one run its events arrived up to 14 seconds late, some were dropped (a gap of reason `evicted`), and a keep-alive frame on its socket waited up to 18 seconds behind them. By Orca's source (a 15-second sweep that ends a socket after three missed probes), its runtime ends a client's socket after 45 to 60 seconds with no message or keep-alive answer from it, and the measured 18 seconds stays under that; the runs used a stand-in runtime, not Orca's own transport. One turn takes one frame from every busy socket, about a quarter of a second each at the costliest, so the hold grows with the busy sockets, which grow with `ORCA_MCP_CLI_CONCURRENCY` and with the number of such targets. At 8 busy call sockets no request failed but the slowest took up to 3.2 seconds, and at 16 the health check failed. In the one run with two such targets at the default, no request failed, but the slowest took 3.7 seconds of the probe's 4, 65% took over a second, and an authenticated client's small calls took up to 24 seconds; the reader's `orca_events_since` calls timed out, only one of four answered, and one took 104 seconds. There a keep-alive frame on an honest target's socket waited up to 52 seconds, long enough for its runtime to end that socket. This server then reopens the stream, and a reader sees a gap of reason `reconnected` or `ended`. So the claim is for frames from one such target at the default, not for two or more; what reading the largest answers does is described under [Quick start: HTTP in a container](#quick-start-http-in-a-container).
- **An opening larger than Orca sends.** A stream whose current state is over 4 MiB of JSON does not reach this server: Orca stages that frame for a client to read in parts, a stream reads no parts, and the stream ends at once. With short messages, as in the test harness, that takes more than about 1,600 terminal tabs running agents on the tab stream (about 1,100 when each is in a worktree of its own), or more than about 5,800 open chats on the chat stream. Orca lets those messages be much longer, so far fewer can be enough. With an 8,000-character last message on each agent, about 400 tabs are enough (about 360 in worktrees of their own). If each agent also waits on a 16,000-character question, about 150 are. With a chat's prompt and last message both at their 200-character cap, about 3,950 chats are. Fewer still are enough if other fields are long too. Its state reads `ended` (`orca_error`, `willRetry`), with no gap, since nothing came before; each later read opens it again at most once every `ORCA_MCP_EVENTS_RETRY_MS`, and it ends the same way until the state is smaller. Calls and the target's other streams are not affected.
- **Retried, never polled.** A stream that ended is opened again on a later read, at most once every `ORCA_MCP_EVENTS_RETRY_MS` (default 60 seconds). No timer in the server calls Orca for events. A stream Orca refuses to this server for good is reported `unsupported` and not retried.

## Prompts

A prompt is a ready-made instruction for the client's model: which tools to call, in which order, and what to report. It reaches no Orca itself, and every argument is passed to the model marked as the user's own words. Each says which tier its steps need; a step the tier refuses is reported, not worked around.

| Prompt | Arguments | What it does | Tier |
|--------|-----------|--------------|------|
| `status-roundup` | `target` (optional) | Reports, machine by machine, what the agents are doing and what each waiting agent asks (`orca_fleet_status`, `orca_agent_list`, `orca_agent_read`) | `observe` |
| `unblock-agents` | `target` (optional) | Shows each agent waiting for a person and, once you have said what to answer, answers it, chat or terminal agent (`orca_agent_list`, `orca_agent_read`, `orca_agent_respond`, `orca_agent_wait`) | reading at `observe`; a chat's question at `message`; any other answer at `full-confirm` |
| `kick-off-work` | `task`; `repository` and `target` (optional) | Agrees a worktree name, agent and surface with you, then starts the agent on the task in a new worktree (`orca_targets`, `orca_worktree_list`, `orca_work_start`, `orca_agent_read`) | `full-confirm` |
| `recall-decision` | `topic`; `target` (optional) | Searches past agent sessions for what was decided and shows where and when (`orca_targets`, `orca_session_search`) | `observe` |

## Configuration

Configuration comes from environment variables; [`.env.example`](.env.example) lists every one with a comment.

- **Empty values.** `NAME=` counts as unset, except where the unset value would let clients do or reach more than a value you may have meant: `ORCA_MCP_TIER` (unset means `full`), `ORCA_MCP_EXECUTE`, `ORCA_MCP_TARGETS` (every target), `ORCA_MCP_DENY` (no pattern), `MCP_HTTP_ALLOWED_HOSTS`, `MCP_OAUTH_CLIENT_METADATA_HOSTS`, `MCP_HTTP_BEARER_TOKEN` and its `_FILE`, `MCP_OAUTH_ENABLED` (either could leave `MCP_HTTP_ALLOW_UNAUTHENTICATED=true` in force), `ORCA_MCP_DATA_DIR` and `ORCA_USER_DATA_PATH` (Orca's own data, with its pairings, in place of the server's). For these an empty value, or a list with no entries such as `NAME=,`, stops the server at startup with a message naming the setting: set it or remove the line.
- **CLI slots.** Each target runs at most `ORCA_MCP_CLI_CONCURRENCY` Orca CLI processes at once (default 4), shared by every client, first come, first served. Calls that wait on purpose, such as `agent wait`, `terminal wait`, `orchestration check --wait`, `orchestration worker-start` or a sign-in, may hold all of a target's slots but one, so an ordinary call always finds one; at `ORCA_MCP_CLI_CONCURRENCY=1` a wait can still take the only slot. Ordinary calls are not limited per client: one client's calls can fill every slot, each until it ends or times out. Each running Orca CLI process (the CLI the image ships) added 40 to 43 MB to the container's memory in the runs for a short read, which ends and is replaced, and 52 to 60 MB (at most 66) for a held `terminal wait`, which keeps it. Every call first lists the targets with one more CLI process, but one listing runs at a time in the server's process. A call that asks while one runs waits for the next and shares it with every call waiting by then, and no call gets a listing that started before it asked, so a call never sees a pairing removed before it arrived and always sees one added before it. So the processes to allow for are `ORCA_MCP_CLI_CONCURRENCY` for each target in use, plus one. A call keeps its target's slot until its answer has run every step, not only until its process exits, so the answers read and waiting for their turns are at most the slots; a `cli:` call that waits for a slot waits until one frees or its client cancels it (no timer covers that wait), and under a flood of large answers that wait is now longer than before. A `pair` command the operator runs is a process of its own, with a listing of its own. A listing that does not answer is stopped at `ORCA_MCP_CALL_TIMEOUT_MS`, and every call waits for it: a call that arrives meanwhile waits for that listing and then for a whole second one, so it can wait about twice the call timeout (up to 65 s at the default 30 s) before it starts. A call its client cancels still waits for the listing it shares, at most that long, holding its request until then. One listing that fails fails every call that shared it, each with the listing's error; before listings were shared, a failed listing failed one call. The memory to allow is the server's own, about 220 MB with small calls, about 450 MB under the floods described under [Live events](#live-events) and up to 710 MB under a flood with 32 slots, plus 43 MB for each of those processes, and room above that sum: the peaks below ran up to about 170 MB over it. Peaks of the container's memory in the runs, given 1 GB, with calls back to back on every slot: small runtime calls on one target, which start only the listing, took 255 MB at the default 4, 254 MB at 16 and 267 MB at 32, with one listing running at a time (before listings were shared: 418 MB, 1,024 MB, and at 32 the kernel ended the container); small `cli:` reads at the default took 457 MB on one target, 707 MB on two at once and 948 MB on three, close to the 1 GB, with at most 5, 9 and 13 CLI processes running. Nothing bounds these processes across targets yet; the next change adds a server-wide limit. What lived and what was killed at 1 GB is under [Quick start: HTTP in a container](#quick-start-http-in-a-container): 13 processes of short reads lived (948 to 966 MB), 13 of which twelve were held waits did not, and 16 or more short reads did not. Until the limit, size the container for `ORCA_MCP_CLI_CONCURRENCY` times the targets in use at about 60 MB for each process that can be a held wait, or lower the setting. Before listings were shared, the listing queue held these calls back (on three targets, 12 processes and 744 MB), so for short calls the peak with many busy targets is higher now than it was. Long waits could already fill every target's slots: `agent wait` and `terminal wait` are class `read` and hold a slot for minutes, and the listing queue never held them back, so three waits and one call on each target, plus four listings, was already `4 × targets + 4` processes. Measured before listings were shared: the largest answers a runtime sends in one frame took 559 MB at 8, and at 32 the peak was 1.6 to 1.9 GB where 4 GB was allowed, with those answers or with a flood.
- **Output limit.** A result waits in memory until its client reads it, so raising `ORCA_MCP_OUTPUT_LIMIT_BYTES` raises what each waiting result holds, for up to 256 connections over HTTP; the default (64 KiB) keeps that under about 100 MiB.
- **Secret files.** The server warns at startup, naming the setting, when the file `MCP_HTTP_BEARER_TOKEN_FILE` or `MCP_OAUTH_OPERATOR_PASSWORD_FILE` names may be opened by its group or other users, as `ssh` does for a key. Make it readable by its owner only (mode 0400 or 0600), with the server's user as that owner: uid 10001 in the image, which a file written as the examples write it already is. For a secret mounted into the container, the warning means any user in it could read the file, not only the server; fix it rather than learn to ignore it. A bind-mounted file keeps its owner and mode from the host, so give it owner 10001 and mode 0400 (`sudo chown 10001 <file> && sudo chmod 0400 <file>`); one that only another user can read fails with "the secret file could not be read". A secret declared in a Compose file is mounted world-readable (`0444`) unless the service's entry for it says otherwise, which warns: give that entry `uid: "10001"` and `mode: 0400`. Swarm (`docker stack deploy`) honours both; `docker compose` honours them only for a secret whose source is `environment`, and bind-mounts a `file` secret as it is, so prepare that file as above. Nothing is checked on Windows.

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

The image suite runs the production image built from this repository's `Dockerfile` on the same private network, three times: at the default tier, at `observe` and at `message`, each with its own `/data` volume and bearer token. Each container pairs with the harness server through its own `pair add`, reading the one-time link on standard input. The runner then drives them over HTTP with a real MCP client against the server's stub agents: reading, sending, waiting, answering prompts and starting work at the default tier, and the refusals each lower tier must give. The host checks the health probe, the modes and owner of everything under `/data`, the audit log, and that no token or pairing code appears in the containers' logs, the audit logs, `docker inspect`, `docker ps`, any result or the test output. The tokens and links stay in the driver's memory (`integration/image-suite/drive.ts`) and are masked on GitHub Actions.

## License

[MIT](LICENSE)
