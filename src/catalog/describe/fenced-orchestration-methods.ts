import type { OperationNote } from "./operation-notes.js";

/**
 * The orchestration methods Orca refuses from this server at the pinned commit: its mutation list
 * (`ORCHESTRATION_MUTATION_METHODS`, `src/shared/orchestration/orchestration-rpc-contract.ts:21-48`)
 * plus `orchestration.check` and `orchestration.dispatch`, which it fences only sometimes
 * ({@link FENCED_UNLESS}). Orca refuses such a call when the request carries no orchestration
 * contract version, and only Orca's own CLI sends one, so the runtime method never runs from here.
 * Their classes do not depend on this.
 */
const FENCED_ORCHESTRATION_METHODS: ReadonlySet<string> = new Set([
  "orchestration.approvalAnswer",
  "orchestration.ask",
  "orchestration.check",
  "orchestration.dispatch",
  "orchestration.federationAck",
  "orchestration.federationAttachStart",
  "orchestration.federationImport",
  "orchestration.federationRelease",
  "orchestration.federationRetain",
  "orchestration.federationStop",
  "orchestration.gateCreate",
  "orchestration.gateResolve",
  "orchestration.peerRunCancel",
  "orchestration.reply",
  "orchestration.reset",
  "orchestration.run",
  "orchestration.runCreate",
  "orchestration.runStop",
  "orchestration.runUse",
  "orchestration.send",
  "orchestration.taskCreate",
  "orchestration.taskUpdate",
  "orchestration.workerAbandon",
  "orchestration.workerDockAcknowledge",
  "orchestration.workerDockStop",
  "orchestration.workerRelease",
  "orchestration.workerRetain",
  "orchestration.workerStart",
  "orchestration.workerStop",
]);

/** The calls Orca lets through on the two methods it fences only sometimes (`isOrchestrationMutation`). */
const FENCED_UNLESS: Readonly<Record<string, string>> = {
  "orchestration.check":
    " unless the call only reads (no `ack`, and `peek` or `all` true or `unread` false)",
  "orchestration.dispatch": " unless `dryRun` is true",
};

/** Where Orca lists the methods and refuses them, at the pinned commit. */
const FENCE_SOURCE =
  "src/shared/orchestration/orchestration-rpc-contract.ts:21-70 (isOrchestrationMutation); src/main/runtime/rpc/orchestration/compatibility/orchestration-contract-fence.ts:12-41";

/**
 * The note on a runtime method Orca refuses from this server because the request carries no
 * orchestration contract version: Orca answers `orchestration_migration_required` and applies
 * nothing, and the command form, which Orca's CLI sends with the contract, is the one that works.
 *
 * @param name - The method name, without the `rpc:` prefix.
 * @returns The note, or none for a method Orca does not fence.
 * @example
 * fencedOrchestrationNotesOf("orchestration.send"); // one note naming `cli:orchestration …`
 */
export function fencedOrchestrationNotesOf(name: string): OperationNote[] {
  if (!FENCED_ORCHESTRATION_METHODS.has(name)) {
    return [];
  }
  const condition = Object.hasOwn(FENCED_UNLESS, name) ? FENCED_UNLESS[name] : "";
  const text = `Orca refuses this method from this server${condition}: the request carries no orchestration contract version, which only Orca's own CLI sends, so Orca answers \`orchestration_migration_required\` and applies nothing. Call the matching \`cli:orchestration …\` command instead, where Orca has one; orca_search finds it.`;
  return [{ text, source: FENCE_SOURCE }];
}
