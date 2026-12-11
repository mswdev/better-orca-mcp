# better-orca-mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server for [Orca ADE](https://github.com/stablyai/orca): it will let MCP clients observe and control Orca across every machine the operator has paired.

> **Under construction.** This repository holds the project scaffold, shared contracts and test harness. The server does not serve MCP yet: running it validates the configuration and exits.

## Requirements

- Node.js 24.11 or newer
- Docker with Compose v2, for the integration harness only

## Development

```bash
npm ci                  # install dependencies
npm run dev             # run from source (validates configuration, then exits)
npm run build           # bundle to dist/
npm run typecheck       # TypeScript, no emit
npm test                # unit tests (never contacts Orca)
npm run test:coverage   # unit tests with the 100% coverage thresholds
npm run lint            # Biome check
npm run format          # Biome format and fix
```

Configuration comes from environment variables; `.env.example` lists every one with a comment.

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

## License

[MIT](LICENSE)
