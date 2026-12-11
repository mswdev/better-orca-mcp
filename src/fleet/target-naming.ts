import {
  createPairedTarget,
  LOCAL_TARGET_NAME,
  MAX_TARGET_NAME_LENGTH,
  type PairedTarget,
} from "./target.js";

/** One environment saved in Orca's store, as `orca environment list` reports it. */
export interface SavedEnvironment {
  /** Orca's id for the pairing. */
  readonly id: string;
  /** The free-text name it was saved under. */
  readonly name: string;
}

/**
 * Why a saved environment has no target:
 * - `invalid_name`: no usable target name can be made from its name.
 * - `reserved_name`: its name means `local`, which Orca keeps for its own machine.
 * - `duplicate_name`: another saved environment has the same name in Orca's comparison, so
 *   Orca itself refuses the name as ambiguous.
 * - `name_is_other_id`: its name is exactly the id of a different saved environment. Orca
 *   resolves `--environment <selector>` by exact id first, then by name
 *   (`findEnvironmentByName` in `src/cli/hosts/host-selector-alternatives.ts:45-55` and
 *   `resolveEnvironmentFromStore` in
 *   `src/shared/remote-runtime/host-store/runtime-environment-selection.ts:23-33`, pinned
 *   release), so routing by this name would reach the other environment.
 * - `name_collision`: another environment's name makes the same target name.
 */
export type SkipReason =
  | "invalid_name"
  | "reserved_name"
  | "duplicate_name"
  | "name_is_other_id"
  | "name_collision";

/** A saved environment left out of the targets. */
export interface SkippedEnvironment {
  readonly environment: SavedEnvironment;
  readonly reason: SkipReason;
}

/** The targets made from Orca's saved environments, and the environments left out. */
export interface DerivedTargets {
  /** Paired targets, sorted by name. */
  readonly targets: readonly PairedTarget[];
  /** Environments without a target, sorted by name then id. */
  readonly skipped: readonly SkippedEnvironment[];
}

/** Runs of characters a target name cannot hold. */
const INVALID_RUN = /[^a-z0-9._-]+/g;
/** Combining marks, removed so `é` becomes `e`. */
const COMBINING_MARKS = /\p{M}/gu;
/** Separators that may not start a target name, and are trimmed from its end. */
const LEADING_SEPARATORS = /^[._-]+/;
const TRAILING_SEPARATORS = /[._-]+$/;
const SEPARATOR = "-";

/**
 * Makes a target name from an environment name: lowercase, accents removed, every run of other
 * characters replaced by `-`, separators trimmed from both ends, cut to
 * {@link MAX_TARGET_NAME_LENGTH}. A name that is already a valid target name is unchanged.
 *
 * @param environmentName - Free-text name from Orca's store.
 * @returns The target name, or `undefined` when nothing usable is left.
 * @example deriveTargetName("Build Server (Linux)") // "build-server-linux"
 */
export function deriveTargetName(environmentName: string): string | undefined {
  const slug = trimSeparators(
    environmentName
      .normalize("NFKD")
      .replace(COMBINING_MARKS, "")
      .toLowerCase()
      .replace(INVALID_RUN, SEPARATOR),
  );
  const name = trimSeparators(slug.slice(0, MAX_TARGET_NAME_LENGTH));
  return name === "" ? undefined : name;
}

/**
 * Makes one paired target per saved environment. Deterministic: the result depends only on the
 * set of environments, never on their order. Environments whose names collide are all left out
 * rather than one winning by order, so a target name never silently changes machines.
 *
 * @param environments - Orca's saved environments.
 * @returns The targets and the environments left out, each with its reason.
 */
export function derivePairedTargets(environments: readonly SavedEnvironment[]): DerivedTargets {
  const skipped: SkippedEnvironment[] = [];
  const unique = withoutSharedKeys(environments, BY_ORCA_NAME, skipped);
  const selectable = withoutOtherIds(unique, environments, skipped);
  const named = selectable.flatMap((environment) => {
    const target = targetFor(environment);
    if (typeof target === "string") {
      skipped.push({ environment, reason: target });
      return [];
    }
    return [{ environment, target }];
  });
  const targets = withoutSharedKeys(named, BY_TARGET_NAME, skipped).map((entry) => entry.target);
  return {
    targets: targets.sort((first, second) => compare(first.name, second.name)),
    skipped: skipped.sort(
      (first, second) =>
        compare(first.environment.name, second.environment.name) ||
        compare(first.environment.id, second.environment.id),
    ),
  };
}

/** How {@link withoutSharedKeys} groups items, and what it records for a shared key. */
interface Grouping<Item> {
  readonly keyOf: (item: Item) => string;
  readonly environmentOf: (item: Item) => SavedEnvironment;
  readonly reason: SkipReason;
}

/** A target made from an environment. */
interface NamedEnvironment {
  readonly environment: SavedEnvironment;
  readonly target: PairedTarget;
}

const BY_ORCA_NAME: Grouping<SavedEnvironment> = {
  keyOf: (environment) => orcaNameKey(environment),
  environmentOf: (environment) => environment,
  reason: "duplicate_name",
};

const BY_TARGET_NAME: Grouping<NamedEnvironment> = {
  keyOf: (entry) => entry.target.name,
  environmentOf: (entry) => entry.environment,
  reason: "name_collision",
};

/** Keeps the items whose key no other item shares, recording the others as skipped. */
function withoutSharedKeys<Item>(
  items: readonly Item[],
  grouping: Grouping<Item>,
  skipped: SkippedEnvironment[],
): Item[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const key = grouping.keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return items.filter((item) => {
    if (counts.get(grouping.keyOf(item)) === 1) {
      return true;
    }
    skipped.push({ environment: grouping.environmentOf(item), reason: grouping.reason });
    return false;
  });
}

/**
 * Keeps the candidates whose name is not the id of a different saved environment, recording the
 * others as skipped. Ids are compared exactly, as Orca compares them; every saved environment
 * counts, skipped or not, because Orca's lookup sees them all.
 */
function withoutOtherIds(
  candidates: readonly SavedEnvironment[],
  environments: readonly SavedEnvironment[],
  skipped: SkippedEnvironment[],
): SavedEnvironment[] {
  const ids = new Set(environments.map((environment) => environment.id));
  return candidates.filter((environment) => {
    if (environment.name === environment.id || !ids.has(environment.name)) {
      return true;
    }
    skipped.push({ environment, reason: "name_is_other_id" });
    return false;
  });
}

/**
 * True when a name is exactly the id of a saved environment, so Orca would select that
 * environment by it (see {@link SkipReason}).
 *
 * @param environments - Orca's saved environments.
 * @param name - A name to route by.
 * @returns Whether any saved environment has that id.
 */
export function isEnvironmentId(environments: readonly SavedEnvironment[], name: string): boolean {
  return environments.some((environment) => environment.id === name);
}

/** The target for one environment, or why there is none. */
function targetFor(environment: SavedEnvironment): PairedTarget | SkipReason {
  const name = deriveTargetName(environment.name);
  if (name === undefined) {
    return "invalid_name";
  }
  if (name === LOCAL_TARGET_NAME || orcaNameKey(environment) === LOCAL_TARGET_NAME) {
    return "reserved_name";
  }
  try {
    return createPairedTarget({ name, environmentName: environment.name });
  } catch {
    return "invalid_name";
  }
}

/** An environment's name the way Orca compares typed names: trimmed, lowercase, composed. */
function orcaNameKey(environment: SavedEnvironment): string {
  return environment.name.trim().toLowerCase().normalize("NFC");
}

/** Removes separators from both ends. */
function trimSeparators(value: string): string {
  return value.replace(LEADING_SEPARATORS, "").replace(TRAILING_SEPARATORS, "");
}

/** Orders strings by UTF-16 code unit, the same everywhere (unlike `localeCompare`). */
function compare(first: string, second: string): number {
  if (first === second) {
    return 0;
  }
  return first < second ? -1 : 1;
}
