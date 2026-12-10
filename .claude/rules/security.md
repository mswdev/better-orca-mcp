# Security

## The Four Invariants

Every change must keep these true. A pull request that weakens one is rejected.

1. **One policy gate on every path to a backend.** Tools, resources, prompts and the sandbox reach Orca only through `PolicyGate`. The layer test refuses value imports of `backend/` from those units.
2. **Default-deny classification.** An operation with no operation class needs the `full` tier, and a test fails while any unclassified operation exists.
3. **Only the backend chooses the target.** Callers name a target; the backend turns it into Orca's own selection. Caller arguments can never carry `--environment`, `--pairing-code`, `--host`, `--on` or `--on-client`. The backend sets `--host` itself, only from the typed execution host (`CliArgs.executionHost`) and only as `local` or `ssh:<id>`, never `runtime:<id>` or a host name. Ambient `ORCA_ENVIRONMENT` / `ORCA_PAIRING_CODE` / `ORCA_REMOTE_PAIRING` never choose a target.
4. **No pairing codes or tokens in any output or log.** Not in tool results, errors, logs, test output, fixtures, CI logs or commit messages. There is one redactor, `src/redaction.ts`: text that leaves the process goes through `redactText`, structured values through `redactValue`, literal secrets known at startup are added with `registerSecretValues`, and the logger runs it over every line. Never write a second one.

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
