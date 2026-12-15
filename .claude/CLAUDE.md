# CLAUDE.md

See @README.md for the project overview and @package.json for available commands.

> **Product:** better-orca-mcp — a Model Context Protocol server that gives MCP clients observation and control of Orca ADE across every machine the operator has paired.
> **Repo:** Single-package TypeScript MCP server (Node 24).

## Quick Reference

**Core Rules:**
- @.claude/rules/code-style.md — Naming, complexity limits, documentation
- @.claude/rules/testing.md — Test structure, what to test, quality gates
- @.claude/rules/security.md — No-touch zones, secrets, the four invariants
- @.claude/rules/file-organization.md — Directory structure, file caps, layer order

## How to Use These Instructions

1. **Always follow** the core philosophy and code standards.
2. **Rule files extend, never override** these shared standards (a later rule file may add requirements but never removes the 25-line method limit).

## 1. Project Overview

better-orca-mcp is a standalone TypeScript MCP server. It runs over stdio on a machine with Orca, or over Streamable HTTP in a container. It reaches Orca through the Orca CLI for `cli:` operations and through a native runtime client for `rpc:` operations, and every call passes one policy gate.

**Domain terms:**

| Term | Definition |
|------|-----------|
| **target** | A machine the server can act on: `local` (this machine's Orca) or a paired environment, addressed by a stable target name. |
| **runtime** | A running Orca instance (desktop app or `orca-ide serve`) that answers RPC calls; the CLI is one client of it. |
| **pairing** | The saved trust between an Orca client and a remote runtime, created from a one-time pairing code. Pairing codes and files are secrets. |
| **worktree** | A git worktree (or folder workspace) that Orca manages; terminals and agents live inside one. |
| **agent** | A coding agent (Claude Code, Codex, ...) running in an Orca terminal or chat. |
| **execution host** | Where a command runs inside a target's runtime: that runtime's own machine (`local`) or one of its saved SSH targets (`ssh:<id>`). It never names another runtime. |
| **terminal handle** | The runtime-issued id of one terminal (`term_…`). Handles belong to the runtime that issued them, so they are always scoped to a target. |
| **operation** | One addressable Orca capability: a CLI command path (`cli:worktree list`) or an RPC method (`rpc:git.diff`). |
| **operation class** | What an operation can do: `read`, `message`, `write`, `exec`, `destructive`, `admin` or `self`. An unclassified operation needs the `full` tier. |
| **tier** | How much a client may do: `observe`, `message`, `full-confirm` or `full`. A request runs only if its operation class fits the caller's tier. |
| **catalog** | The machine-readable list of operations with their classes, generated from Orca at the pinned commit (`orca-pin.json`). |

## 2. Core Engineering Philosophy

1. **KISS** — The simplest solution that works is the best solution.
2. **Clarity over cleverness** — No tricks, no golf, no one-liners that need a comment to explain.
3. **Functional decomposition** — Small, named, single-purpose functions.
4. **Object-Oriented Design** — Clear objects, well-defined boundaries, explicit contracts.
5. **Test what matters** — If logic makes a decision, it gets a test.
6. **SOLID Principles.**

## 3. Code Review Checklist

Before approving any PR, verify:
- [ ] **Can I understand every method without reading its callees?**
- [ ] **There are NO MAGIC NUMBERS.**
- [ ] **Is every method <= 25 lines?** No exceptions.
- [ ] **Is nesting <= 2 levels deep?**
- [ ] **Does each class have a single, obvious responsibility?**
- [ ] **Are there tests for every decision point?**
- [ ] **Do new tools validate their input with a schema?**
- [ ] **Do all exported symbols have JSDoc?**
- [ ] **Does every path to Orca go through the policy gate?**
- [ ] **Could any output, log line or error contain a pairing code or token?**

## 4. Infrastructure & Services

| Service | Purpose |
|---------|---------|
| Orca ADE (`stablyai/orca`) | The system under control: its CLI and runtime RPC |
| Orca server release tarballs | The pinned `orca-ide serve` build used by the integration harness (`orca-pin.json`) |
| GitHub Actions | CI: build, unit tests with coverage, lint, and the container integration harness |

## 5. Git Workflow

**Branch naming:** `feature/<short-name>` (no ticket numbers); branches are cut from `develop`.
**Commit messages:** Conventional commits, one logical change per commit.
**Always use feature branches and pull requests.** Never commit directly to `main` or `develop`.
**Always open draft pull requests into `develop`** (`gh pr create --draft --base develop`). The author decides when to mark them ready.
**PR description:** What changed and why.

## 6. Public Repository

This repository is public. Everything committed, every commit message and every pull request is readable by anyone.

- **Never commit plans, design notes, decision records, status reports or a `docs/` folder.** The only committed prose is what the product needs to be used and built: `README.md`, `LICENSE`, `.env.example`, these rule files, and code comments.
- **Never commit identifying information:** no local paths or usernames, hostnames, IP addresses, domains, network layout, email addresses or account names, in code, fixtures, comments, commit messages or pull request text.
- **Examples use placeholders:** `orca.example.com`, `192.0.2.10`, `/path/to/data`.
- Read your own diff and messages for identifying information before every push.

## 7. AI-Specific Instructions

- **Read before you edit.** Never speculate about code you have not opened.
- **These rules are authoritative over observed patterns.** Code that breaks a rule is debt, not a convention.
- **Check Orca facts against Orca's source at the pinned commit** (`commit` in `orca-pin.json`, the release tag's commit), never against summaries. Orca ships often; a fact without a source reference is a guess.
- **Look up current library documentation** before coding against the MCP SDK or any other dependency.
- **Reuse existing helpers and types** before creating new ones.
- **Flag security concerns proactively.**
- **Never run integration tests against a real Orca.** They run only inside the container harness.
