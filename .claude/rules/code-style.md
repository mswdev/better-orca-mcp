# Code Style

## Method Size & Complexity

These are **hard limits**, not guidelines:
- **MAXIMUM 25 lines per method** (excluding blank lines and closing braces).
- **MAXIMUM 2 levels of control flow nesting** per method. If you need a third level, extract a method.
- **MAXIMUM 3 parameters** per method. Beyond that, introduce a parameter object or rethink the design.

## Use Early Returns Over Deep Nesting

Guard clauses go at the top. The happy path reads straight down.

## Naming Conventions

Names are **descriptive and unambiguous**. A reader should never have to open a method body to know what it does. Avoid abbreviations.

- **Classes/Interfaces**: PascalCase nouns (`OrcaBackendError`, `TargetRegistry`)
- **Methods/Functions**: camelCase verbs (`parseOperationAddress`, `loadEnv`)
- **Booleans**: prefix with `is`, `has`, `can`, `should` (`isTier`, `hasControlCharacter`)
- **Collections**: plural (`targets`, `operations`)
- **Constants**: UPPER_SNAKE_CASE (`MAX_TARGET_NAME_LENGTH`)
- **Files**: kebab-case (`target-registry.ts`)

## General Rules

- **Never use `any`.** Use precise types, or `unknown` with a type guard.
- **Use `async`/`await`** over raw promise chains.
- **No magic numbers.** Extract every literal with meaning to a named constant.
- **Run external programs with argument arrays**, never a shell string.

## Code Documentation & Comments

Write comments so a junior developer understands what is done and why.

**JSDoc is required on every exported function, method, class, interface, type and constant.**

Use these tags where they apply: `@param` (purpose and constraints), `@returns`, `@throws`, `@example` for non-trivial functions, `@see`, `@deprecated` with a migration path.

**Inline comments explain why, not what:** workarounds, edge cases, Orca behaviour the code depends on (with the source reference), non-obvious decisions.

## Linting

Biome: `npm run lint` checks, `npm run format` writes. Configuration in `biome.json`.
