# Testing

## Philosophy

Tests are **documentation** that happens to be executable. A test reads like a specification of behaviour.

## Structure: Arrange -> Act -> Assert

Separate the three phases with blank lines:

```typescript
describe("parseOperationAddress", () => {
  it("parses a CLI command path", () => {
    const value = "cli:worktree list";

    const address = parseOperationAddress(value);

    expect(address).toEqual({ surface: "cli", name: "worktree list" });
  });

  it("refuses an unknown surface", () => {
    expect(() => parseOperationAddress("shell:ls")).toThrow(/expected "cli:<command>"/);
  });
});
```

## What to Test

- **Business logic and helpers** — always.
- **CLI envelope parsing** — from recorded fixtures of real Orca output (success, Orca errors, malformed output). Fixtures hold no real handles, hostnames, paths or secrets.
- **The policy matrix** — every tier against every operation class, both transports, confirmation outcomes, deny patterns and target allow-lists.
- **Tool handlers** — through the `PolicyGate` seam with a hand-written fake gate, covering allowed, denied and failed results.
- **The layer rules** — `src/layers.test.ts`, with fixtures that prove each rule fails when broken.

## What Not to Test

- Getters, setters and data types with no logic.
- Framework wiring with no decisions in it.
- Third-party library behaviour.

## Test Doubles

Prefer **hand-written fakes** over mocking libraries. They are simpler to read and catch interface drift at compile time.

## Integration Tests

- Files are named `*.integration.test.ts` and run only inside the container harness (`npm run integration` on the host, `npm run test:integration` inside the runner container).
- **They are never part of `npm test`.** The unit config excludes them and the integration config refuses to run outside the runner container.
- Drive the Orca CLI with argument arrays through the test-support helper, never a shell string.
- They prove behaviour against a real `orca-ide serve`; keep them few and keep secrets out of their output.

## Coverage

Unit coverage thresholds are 100% for statements, branches, functions and lines. Only tests, `src/index.ts`, `src/test-support/` and the generated code (`src/backend/native/vendored/` and `src/catalog/generated/`) are excluded.

## Quality Gates

**Before committing, always run:**
```bash
npm run typecheck && npm run build && npm test && npm run lint
```
