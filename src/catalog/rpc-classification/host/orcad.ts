import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of a headless Orca server's lifecycle methods (`orcad`): moving a desktop's state onto it, and counting its terminals before a restart. */
export const RPC_ORCAD_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:orcad.migration.abortCatalog", "admin", {
    reason:
      "Orca requires host administration and answers only a paired runtime client, such as a desktop moving its state onto this server; the caller builds the manifest, whose digest it computes itself. Drops a staged migration and its staged scrollback and blobs; a committed one is left alone, and the source keeps its own state.",
    source: rpcSource(
      "orcad/orcad-migration.ts:63",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:63-74",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:193-210",
    ),
  }),
  entry("rpc:orcad.migration.abortCatalogByReference", "admin", {
    reason:
      "Orca requires host administration and answers only a paired runtime client, such as a desktop moving its state onto this server; the caller builds the manifest, whose digest it computes itself. Drops a staged migration named by reference instead of by manifest, as abortCatalog does.",
    source: rpcSource(
      "orcad/orcad-migration.ts:76",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:76-86",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:212-220",
    ),
  }),
  entry("rpc:orcad.migration.catalogState", "admin", {
    reason:
      "Orca requires host administration and answers only a paired runtime client. Returns whether a migration is absent, staged or committed here; for a committed one it also finishes installing the history the commit received, as the commit's own follow-up does.",
    source: rpcSource(
      "orcad/orcad-migration.ts:88",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:88-96",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:222-226",
      "src/main/runtime/hosts/migration/orcad-migration-catalog-import.ts:55-66",
      "src/main/runtime/hosts/migration/orcad-migration-catalog-import.ts:97-110",
    ),
  }),
  entry("rpc:orcad.migration.commitCatalog", "exec", {
    reason:
      "Orca requires host administration and answers only a paired runtime client, such as a desktop moving its state onto this server; the caller builds the manifest, whose digest it computes itself. Imports a staged manifest into this server: new projects with their hook scripts, which Orca runs when it creates their worktrees, project groups, folder workspaces, terminal and shell history, sleeping agent sessions with their launch settings, and automations, which must arrive disabled. It refuses ids or project paths that already exist, so it replaces nothing.",
    source: rpcSource(
      "orcad/orcad-migration.ts:28",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:28-39",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:161-191",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:234-256",
      "src/main/persistence/migrating-orcad-catalog/catalog-commit/orcad-catalog-records.ts:92-140",
      "src/main/persistence/migrating-orcad-catalog/path-rewrite/orcad-migration-path-fields.ts:190-199",
      "src/shared/orcad-migration/orcad-migration-dormant-automation-validation.ts:140-148",
      "src/main/persistence/migrating-orcad-catalog/destination/orcad-dormant-state-records.ts:124-150",
    ),
  }),
  entry("rpc:orcad.migration.stageBlobChunk", "admin", {
    reason:
      "Orca requires host administration and answers only a paired runtime client, such as a desktop moving its state onto this server; the caller builds the manifest, whose digest it computes itself. Writes a chunk of a blob the staged manifest lists, such as shell or automation-run history, into Orca's staging folder; the file name comes from the blob's checked key and digest, so the caller cannot choose a path.",
    source: rpcSource(
      "orcad/orcad-migration.ts:53",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:53-61",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:146-157",
      "src/main/persistence/migrating-orcad-catalog/blob-transfer/orcad-migration-blob-staging.ts:85-110",
      "src/main/persistence/migrating-orcad-catalog/blob-transfer/orcad-migration-blob-staging.ts:320-330",
    ),
  }),
  entry("rpc:orcad.migration.stageCatalog", "admin", {
    reason:
      "Orca requires host administration and answers only a paired runtime client, such as a desktop moving its state onto this server; the caller builds the manifest, whose digest it computes itself. Saves a migration manifest as staged on this server, after pruning expired stages; nothing it lists is used until a commit.",
    source: rpcSource(
      "orcad/orcad-migration.ts:16",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:16-26",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:96-108",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:89-130",
      "src/main/orcad/migration/orcad-migration-manifest-digest.ts:15-26",
    ),
  }),
  entry("rpc:orcad.migration.stageSnapshotChunk", "admin", {
    reason:
      "Orca requires host administration and answers only a paired runtime client, such as a desktop moving its state onto this server; the caller builds the manifest, whose digest it computes itself. Writes a chunk of terminal scrollback for a staged migration into Orca's staging storage.",
    source: rpcSource(
      "orcad/orcad-migration.ts:41",
      "src/main/runtime/rpc/methods/orcad/orcad-migration.ts:41-50",
      "src/main/persistence/migrating-orcad-catalog/orcad-catalog-import.ts:132-144",
    ),
  }),
  entry("rpc:orcad.terminalCensus", "destructive", {
    reason:
      "Orca requires host administration. Counts the live terminal and chat sessions on this server. With `releaseFinishedAutomationTerminals` it first closes, with no grace and none kept, the terminal of every automation run that no client used and that has completed or whose shell is back at its prompt, ending its process; a completed run's own workspace is put to sleep instead. With `closeAdmissionForMs` it refuses new terminals for up to that long, and 0 reopens.",
    source: rpcSource(
      "orcad/orcad-terminal-census.ts:19",
      "src/main/runtime/rpc/methods/orcad/orcad-terminal-census.ts:19-77",
      "src/main/runtime/integrations/automations/runtime-automation-controller.ts:63-65",
      "src/main/automations/terminal-retention/run-terminal-retention.ts:52-149",
      "src/main/automations/terminal-retention/runtime-run-terminal-retention.ts:45-53",
      "src/shared/remote-runtime/orcad-lifecycle/orcad-terminal-census.ts:77-95",
    ),
  }),
];
