# File Organization

## Directory Size Limits

These are **hard limits**:
- **MAXIMUM 10 source files per directory.** Count only `.ts` source files; colocated `.test.ts` files do not count. When a directory has 10, the next file goes in a subdirectory.
- **Colocate tests with their source.** `target.ts` and `target.test.ts` sit side by side.

Group subdirectories by **domain or feature**, not by file type.

## Layer Order

Top-level units of `src/` form layers, lowest first. A unit may import only from units in a **lower** row, or from inside itself. Units in the same row are siblings and never import each other.

| Row | Units | Holds |
|-----|-------|-------|
| 1 | `redaction/` | The redactor's pure text tests: base64 runs, pieces of a pairing code, QR rows, row breaks, narrow rows |
| 2 | `redaction.ts` | The shared redactor for pairing codes, tokens and registered secrets |
| 3 | `config/`, `logging.ts`, `version.ts` | Environment schema, data layout, pin file, what the CLI process setting allows each kind of work, logger, version |
| 4 | `fleet/` | Targets, execution hosts, target health, target registry |
| 5 | `catalog/` | Operation addresses, operation classes, classification |
| 6 | `backend/` | `OrcaBackend`, requests and results, routing, backend errors |
| 7 | `policy/` | Tiers, auth context, confirmation, the policy gate |
| 8 | `sandbox/`, `events/` | Code-mode sandbox; the live-event journal |
| 9 | `tools/`, `resources/`, `prompts/` | MCP tools, resources and prompts |
| 10 | `server.ts` | MCP server assembly |
| 11 | `transport/` | stdio and Streamable HTTP, request authentication, HTTP routes |
| 12 | `auth/` | OAuth |
| 13 | `cli/` | Command-line subcommands |
| 14 | `index.ts` | Process entry point |
| 15 | `test-support/` | Helpers for tests only; product code never imports it |

**One more rule:** `tools/`, `resources/`, `prompts/`, `sandbox/`, `events/` and `server.ts` reach Orca only through the policy gate. They may import **types** from `backend/` (`import type`), never values. `import { type A, B }` loads the module at runtime, so it counts as a value import.

**The layer test enforces both rules.** `src/layers.test.ts` reads every import, re-export and dynamic `import()` under `src/` and fails on an upward or sideways import, an import of `backend/` values from a gated unit, or a unit missing from its table. Its table is the single source of truth: add a row entry there (and here) when you add a top-level unit. Test files are exempt.

## Directory Grouping Inside a Layer

- **Parents do not import from child feature directories.** Shared code lives at the nearest common ancestor.
- **Sibling feature directories do not import from each other.** Extract shared code to their parent or a `_shared/` directory.

## Outside `src/`

- `integration/` holds the container integration harness (Dockerfile, compose file, scripts). It is never imported by product code.
- `orca-pin.json` pins one Orca release: its version, tag, server tarball checksums and the single `commit` its tag points to. The harness runs that release, and Orca facts, vendoring and the catalog are read at that commit.

## Do Not Mimic Bad Patterns

- **Never add a file to a directory already at the cap.** Propose a restructure instead.
- **Create new files from these rules,** not by copying the layout of a nearby directory.

## Code Review Checklist

- [ ] **Is every directory under the 10-source-file cap?**
- [ ] **Are tests colocated with their source?**
- [ ] **Are subdirectories grouped by domain, not file type?**
- [ ] **Do imports follow the layer order, with no value imports of `backend/` from gated units?**
