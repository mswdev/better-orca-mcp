/**
 * The bundle's external packages, checked against the versions Orca locks at the pin. The
 * client was built and tested by Orca with those exact versions, so the ones this repository
 * installs must match, and any patch Orca applies to one must have been reviewed here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALLOWED_PACKAGES } from "./bundle-checks.js";

/**
 * Orca's patches to external packages that have been reviewed, with the decision taken. A patch
 * Orca adds, or a reviewed one whose version changes, fails the run until it is reviewed.
 */
export const REVIEWED_PATCHES: Readonly<Record<string, string>> = {
  "ws@8.23.1":
    "Not applied. Orca's config/patches/ws@8.23.1.patch makes Sender.sendFrame skip a zero-length " +
    "socket.write, which fails with EFAULT under Electron on arm64 kernels with 39-bit virtual " +
    "addresses (stablyai/orca#23398). The frame header already encodes the zero length, so the " +
    "bytes on the wire are the same either way, and this server runs in plain Node, not Electron. " +
    "The unpatched npm release is installed at the exact locked version, and the integration " +
    "tests exercise it against the pinned server.",
};

/** One external package: Orca's locked version, the installed one, and any Orca patch. */
export interface LockedExternal {
  readonly name: string;
  readonly orcaLocked: string;
  readonly installed: string;
  readonly orcaPatch?: string;
  readonly patchDecision?: string;
}

/** Where the versions are read from. */
export interface VersionSources {
  readonly checkout: string;
  readonly repositoryRoot: string;
}

/**
 * Reads each allowed external's locked and installed versions and checks them.
 *
 * @param sources - The checkout and this repository.
 * @returns One entry per external, sorted by name.
 * @throws Error when a version differs, a declared pin is not exact, or a patch is unreviewed.
 */
export function readLockedExternals(sources: VersionSources): LockedExternal[] {
  const lock = readFileSync(join(sources.checkout, "pnpm-lock.yaml"), "utf8");
  const patches = patchedDependencies(join(sources.checkout, "pnpm-workspace.yaml"));
  return [...ALLOWED_PACKAGES].sort().map((name) => {
    const orcaLocked = rootLockedVersion(lock, name);
    const external = { name, orcaLocked, installed: installedVersion(sources, name) };
    assertMatches(external, sources.repositoryRoot);
    return withPatch(external, patches.get(`${name}@${orcaLocked}`));
  });
}

/** Adds Orca's patch for an external, refusing one nobody has reviewed. */
function withPatch(external: LockedExternal, patch: string | undefined): LockedExternal {
  if (patch === undefined) {
    return external;
  }
  const key = `${external.name}@${external.orcaLocked}`;
  const decision = REVIEWED_PATCHES[key];
  if (decision === undefined) {
    throw new Error(`Orca patches ${key} (${patch}); review it and record a decision`);
  }
  return { ...external, orcaPatch: patch, patchDecision: decision };
}

/** Fails unless the installed version is Orca's, and an exact pin, when declared, is too. */
function assertMatches(external: LockedExternal, repositoryRoot: string): void {
  if (external.installed !== external.orcaLocked) {
    throw new Error(
      `${external.name} ${external.installed} is installed; Orca locks ${external.orcaLocked}`,
    );
  }
  const declared = declaredDependency(repositoryRoot, external.name);
  const isExactPinRequired = external.name !== "zod";
  if (isExactPinRequired && declared !== external.orcaLocked) {
    throw new Error(`package.json must pin ${external.name} to exactly ${external.orcaLocked}`);
  }
}

/**
 * The version of a package in Orca's root importer, without pnpm's patch suffix. The lock file
 * holds two YAML documents, each with an `importers` section (the first for pnpm itself), so
 * every root importer section is searched.
 */
function rootLockedVersion(lock: string, name: string): string {
  const roots = [...lock.matchAll(/^importers:\n\n {2}\.:\n([\s\S]*?)(?=^ {2}\S|^\S)/gm)];
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^ {6}${escaped}:\\n {8}specifier: .*\\n {8}version: ([^(\\s]+)`, "m");
  const version = roots.map((root) => pattern.exec(root[1] ?? "")?.[1]).find(Boolean);
  if (version === undefined) {
    throw new Error(`Orca's lock file has no root dependency on ${name}`);
  }
  return version;
}

/** Orca's `patchedDependencies`, keyed by `name@version`. */
function patchedDependencies(workspaceFile: string): Map<string, string> {
  const text = readFileSync(workspaceFile, "utf8");
  const block = /^patchedDependencies:\n((?: {2}.*\n?)*)/m.exec(text)?.[1] ?? "";
  const entries = block
    .split("\n")
    .map((line) => /^ {2}'?([^':]+)'?:\s*(\S+)/.exec(line))
    .filter((match) => match !== null)
    .map((match): [string, string] => [match[1] ?? "", match[2] ?? ""]);
  return new Map(entries);
}

/** The version installed in this repository's `node_modules`. */
function installedVersion(sources: VersionSources, name: string): string {
  const manifest = join(sources.repositoryRoot, "node_modules", name, "package.json");
  return (JSON.parse(readFileSync(manifest, "utf8")) as { version: string }).version;
}

/** The range this repository's `package.json` declares for a dependency. */
function declaredDependency(repositoryRoot: string, name: string): string | undefined {
  const manifest = JSON.parse(readFileSync(join(repositoryRoot, "package.json"), "utf8")) as {
    dependencies?: Record<string, string>;
  };
  return manifest.dependencies?.[name];
}
