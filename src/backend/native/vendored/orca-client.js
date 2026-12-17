// GENERATED from stablyai/orca v1.4.302 (e83ff258fc5826a63feb2948c9f6f9b7800d029a) by scripts/vendor-orca-client. Do not edit; run `npm run vendor`.
import { createRequire as __orcaCreateRequire } from 'node:module';
import { fileURLToPath as __orcaFileURLToPath } from 'node:url';
import { dirname as __orcaDirname } from 'node:path';
const require = __orcaCreateRequire(import.meta.url);
const __filename = __orcaFileURLToPath(import.meta.url);
const __dirname = __orcaDirname(__filename);

// src/shared/json-stream/node-bounded-json-stringify.ts
var JsonStringifyByteLimitError = class extends Error {
  constructor(observedBytes, maxBytes) {
    super(`JSON output exceeds ${maxBytes} bytes`);
    this.observedBytes = observedBytes;
    this.maxBytes = maxBytes;
    this.name = "JsonStringifyByteLimitError";
  }
  observedBytes;
  maxBytes;
};
function jsonStringBytes(value) {
  let bytes = 2;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 34 || code === 92 || code === 8 || code === 9 || code === 10 || code === 12 || code === 13) {
      bytes += 2;
    } else if (code < 32) {
      bytes += 6;
    } else if (code <= 127) {
      bytes += 1;
    } else if (code <= 2047) {
      bytes += 2;
    } else if (code >= 55296 && code <= 56319) {
      const next = value.charCodeAt(index + 1);
      if (next >= 56320 && next <= 57343) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 6;
      }
    } else if (code >= 56320 && code <= 57343) {
      bytes += 6;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
function normalizedJsonValue(value, container) {
  const tag = value !== null && typeof value === "object" ? Object.prototype.toString.call(value) : "";
  if (tag === "[object Number]" || tag === "[object String]" || tag === "[object Boolean]") {
    return value.valueOf();
  }
  if (value === void 0 || typeof value === "function" || typeof value === "symbol") {
    return Array.isArray(container) ? null : void 0;
  }
  return value;
}
function primitiveJsonBytes(value) {
  if (value === null) {
    return 4;
  }
  if (typeof value === "string") {
    return jsonStringBytes(value);
  }
  if (typeof value === "boolean") {
    return value ? 4 : 5;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value).length : 4;
  }
  return null;
}
function rawJsonBytes(value) {
  const isRawJSON = JSON.isRawJSON;
  if (!isRawJSON?.(value)) {
    return null;
  }
  const rawJSON = value.rawJSON;
  return typeof rawJSON === "string" ? Buffer.byteLength(rawJSON, "utf8") : null;
}
function normalizedJsonIndent(space) {
  if (typeof space === "number") {
    const width = Number.isNaN(space) || space <= 0 ? 0 : Math.min(10, Math.trunc(space));
    return " ".repeat(width);
  }
  return typeof space === "string" ? space.slice(0, 10) : "";
}
function stringifyJsonWithinByteLimit(value, maxBytes, space) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError("JSON byte limit must be a non-negative safe integer");
  }
  let bytes = 0;
  let root = true;
  const emittedProperties = /* @__PURE__ */ new WeakMap();
  const containerDepths = /* @__PURE__ */ new WeakMap();
  const indent = normalizedJsonIndent(space);
  const indentBytes = Buffer.byteLength(indent, "utf8");
  const addBytes = (count) => {
    bytes += count;
    if (bytes > maxBytes) {
      throw new JsonStringifyByteLimitError(bytes, maxBytes);
    }
  };
  const serialized = JSON.stringify(
    value,
    function(key, rawValue) {
      const normalized = normalizedJsonValue(rawValue, this);
      const isRoot = root;
      root = false;
      if (normalized === void 0) {
        return void 0;
      }
      if (!isRoot) {
        const emitted = emittedProperties.get(this) ?? 0;
        const parentDepth = containerDepths.get(this) ?? 0;
        if (indentBytes > 0) {
          if (emitted === 0) {
            addBytes(2 + indentBytes * (parentDepth * 2 + 1));
          } else {
            addBytes(2 + indentBytes * (parentDepth + 1));
          }
        } else if (emitted > 0) {
          addBytes(1);
        }
        if (!Array.isArray(this)) {
          addBytes(jsonStringBytes(key) + 1 + (indentBytes > 0 ? 1 : 0));
        }
        emittedProperties.set(this, emitted + 1);
      }
      const encodedBytes = rawJsonBytes(normalized) ?? primitiveJsonBytes(normalized);
      if (encodedBytes !== null) {
        addBytes(encodedBytes);
      } else if (normalized !== null && typeof normalized === "object") {
        addBytes(2);
        emittedProperties.set(normalized, 0);
        const parentDepth = isRoot ? -1 : containerDepths.get(this) ?? 0;
        containerDepths.set(normalized, parentDepth + 1);
      }
      return normalized;
    },
    space
  );
  if (serialized === void 0) {
    throw new TypeError("JSON value is not serializable");
  }
  const actualBytes = Buffer.byteLength(serialized, "utf8");
  if (actualBytes > maxBytes) {
    throw new JsonStringifyByteLimitError(actualBytes, maxBytes);
  }
  return { serialized, byteLength: actualBytes };
}

// src/shared/secure-storage/secure-file.ts
import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync as writeFileSync2
} from "node:fs";
import { dirname as dirname2 } from "node:path";

// src/shared/secure-storage/secure-path-hardening-cache.ts
var SECURE_PATH_HARDENING_CACHE_MAX_ENTRIES = 1024;
var SECURE_PATH_HARDENING_CACHE_KEY_MAX_BYTES = 64 * 1024;
var SECURE_PATH_HARDENING_CACHE_KEYS_MAX_BYTES = 512 * 1024;
var DEFAULT_HARDENING_CACHE_BOUNDS = {
  maxEntries: SECURE_PATH_HARDENING_CACHE_MAX_ENTRIES,
  maxKeyBytes: SECURE_PATH_HARDENING_CACHE_KEY_MAX_BYTES,
  maxTotalKeyBytes: SECURE_PATH_HARDENING_CACHE_KEYS_MAX_BYTES
};
var SecurePathHardeningCache = class {
  constructor(bounds) {
    this.bounds = bounds;
  }
  bounds;
  entries = /* @__PURE__ */ new Map();
  retainedKeyBytes = 0;
  get(path) {
    const retained = this.entries.get(path);
    if (!retained) {
      return void 0;
    }
    this.entries.delete(path);
    this.entries.set(path, retained);
    return retained.value;
  }
  set(path, value) {
    const keyBytes = Buffer.byteLength(path, "utf8");
    this.delete(path);
    if (keyBytes > this.bounds.maxKeyBytes || keyBytes > this.bounds.maxTotalKeyBytes || this.bounds.maxEntries <= 0) {
      return false;
    }
    while (this.entries.size >= this.bounds.maxEntries || this.retainedKeyBytes + keyBytes > this.bounds.maxTotalKeyBytes) {
      const oldest = this.entries.keys().next().value;
      if (oldest === void 0) {
        return false;
      }
      this.delete(oldest);
    }
    this.entries.set(path, { value, keyBytes });
    this.retainedKeyBytes += keyBytes;
    return true;
  }
  delete(path) {
    const retained = this.entries.get(path);
    if (!retained) {
      return;
    }
    this.entries.delete(path);
    this.retainedKeyBytes -= retained.keyBytes;
  }
  clear() {
    this.entries.clear();
    this.retainedKeyBytes = 0;
  }
  state() {
    return {
      entries: this.entries.size,
      keyBytes: this.retainedKeyBytes,
      paths: [...this.entries.keys()]
    };
  }
};

// src/shared/secure-storage/secure-path-hardening-report.ts
var consoleReporter = (entry) => {
  if (entry.stage === "recovered") {
    console.info("[secure-path.windows-acl] path hardening recovered", entry);
    return;
  }
  console.warn("[secure-path.windows-acl] failed to restrict path", entry);
};
var reportEntry = consoleReporter;
function reportSecurePathHardening(targetPath, stage, detail) {
  try {
    reportEntry({ targetPath, stage, detail: detail.trim().slice(0, 500) });
  } catch {
  }
}

// src/shared/secure-storage/secure-path-hardening-retry-budget.ts
var HARDENING_RETRY_FLOOR_MS = 6e4;
var HARDENING_RETRY_CEILING_MS = 30 * 6e4;
var monotonicNowMs = () => performance.now();
var HARDENING_THROTTLE_ANNOUNCE_AFTER = 3;
function hardeningRetryDelayMs(attempts) {
  return Math.min(HARDENING_RETRY_FLOOR_MS * 2 ** (attempts - 1), HARDENING_RETRY_CEILING_MS);
}
var hardeningFailures = null;
function failures() {
  hardeningFailures ??= new SecurePathHardeningCache(
    DEFAULT_HARDENING_CACHE_BOUNDS
  );
  return hardeningFailures;
}
function mayAttemptHardening(targetPath) {
  const failure = failures().get(targetPath);
  if (!failure) {
    return true;
  }
  return monotonicNowMs() - failure.at >= hardeningRetryDelayMs(failure.attempts);
}
function recordHardeningOutcome(targetPath, restricted) {
  const previous = failures().get(targetPath);
  if (restricted) {
    failures().delete(targetPath);
    if (previous && previous.attempts >= HARDENING_THROTTLE_ANNOUNCE_AFTER) {
      reportSecurePathHardening(
        targetPath,
        "recovered",
        `hardening succeeded again after ${previous.attempts} consecutive failures`
      );
    }
    return;
  }
  const attempts = (previous?.attempts ?? 0) + 1;
  failures().set(targetPath, { at: monotonicNowMs(), attempts });
  if (attempts === HARDENING_THROTTLE_ANNOUNCE_AFTER) {
    reportSecurePathHardening(
      targetPath,
      "throttled",
      `hardening failed ${attempts} times; backing off toward one retry per ${HARDENING_RETRY_CEILING_MS / 6e4} minutes until it succeeds`
    );
  }
}

// src/shared/secure-storage/secure-path-windows-acl.ts
import { writeFileSync } from "node:fs";

// src/shared/secure-storage/windows-security-addon.ts
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, relative, toNamespacedPath } from "node:path";
import { pathToFileURL } from "node:url";

// src/shared/remote-runtime/orcad-distribution/orcad-artifacts.ts
var ORCAD_WINDOWS_SECURITY_FILENAME = "windows-security.node";
var ORCAD_SERVER_TARGET_FILENAME = ".server-target";
var ORCAD_NODE_RUNTIME_MARKER_FILENAME = ".runtime-node";
var ORCAD_NODE_PTY_DIR = "node_modules/node-pty";
var ORCAD_CLI_ENTRY_FILENAME = "out/cli/index.js";
var ORCAD_CLI_PACKAGE_FILENAME = "out/package.json";
var ORCAD_NODE_PTY_JS_ARTIFACTS = [
  "package.json",
  "lib/conpty_console_list_agent.js",
  "lib/eventEmitter2.js",
  "lib/index.js",
  "lib/interfaces.js",
  "lib/shared/conout.js",
  "lib/terminal.js",
  "lib/types.js",
  "lib/unixTerminal.js",
  "lib/utils.js",
  "lib/windowsConoutConnection.js",
  "lib/windowsPtyAgent.js",
  "lib/windowsTerminal.js",
  "lib/worker/conoutSocketWorker.js"
].map((file) => `${ORCAD_NODE_PTY_DIR}/${file}`);
var ORCAD_PARCEL_WATCHER_ENTRY = "node_modules/@parcel/watcher/index.js";
var ORCAD_PARCEL_WATCHER_NATIVE = "node_modules/@parcel/watcher/watcher.node";
var ORCAD_EMOJI_SHORTCODE_DATASET = "node_modules/emojibase-data/en/shortcodes/emojibase.json";
var ORCAD_LINEAR_SDK_ENTRY = "node_modules/@linear/sdk/index.js";
var ORCAD_LAUNCHER_FILENAME = "orcad.js";
var ORCAD_SERVER_ENTRY_FILENAME = "orcad-server.js";
var ORCAD_FOREIGN_SQLITE_READER_ENTRY = "foreign-sqlite-reader-entry.js";
var ORCAD_PORT_SCAN_COMMAND_WORKER_ENTRY = "port-scan-command-worker-entry.js";
var ORCAD_SESSION_SCANNER_SERVICE_ENTRY = "session-scanner-service-entry.js";
var ORCAD_SESSION_SEARCH_WORKER_ENTRY = "session-search-worker-entry.js";
var ORCAD_COMPUTER_SIDECAR_ENTRY = "computer-sidecar.js";
var ORCAD_COMPUTER_USE_RUNTIME_ARTIFACTS = [
  "computer-use-linux/runtime.py",
  "computer-use-windows/runtime.ps1"
];
var ORCAD_RIPGREP_LICENSE_ARTIFACTS = [
  "ripgrep/licenses/JEMALLOC-COPYING",
  "ripgrep/licenses/LICENSE-MIT",
  "ripgrep/licenses/LLVM-LIBUNWIND-LICENSE.TXT",
  "ripgrep/licenses/MUSL-COPYRIGHT",
  "ripgrep/licenses/PCRE2-LICENCE.md",
  "ripgrep/licenses/README.md",
  "ripgrep/licenses/RUST-CRATE-NOTICES.txt",
  "ripgrep/licenses/SLJIT-LICENSE",
  "ripgrep/licenses/UNLICENSE"
];
var ORCAD_NATIVE_CHAT_VISUALS_ARTIFACTS = [
  "native-chat-visuals/.claude-plugin/plugin.json",
  "native-chat-visuals/skills/orca-chat-visuals/SKILL.md"
];
var ORCAD_MOBILE_WEB_DIR = "out/mobile-web";
var ORCAD_MOBILE_WEB_MANIFEST = `${ORCAD_MOBILE_WEB_DIR}/manifest.json`;
var ORCAD_ARTIFACTS = [
  { filename: ORCAD_CLI_ENTRY_FILENAME },
  { filename: ORCAD_CLI_PACKAGE_FILENAME },
  { filename: ORCAD_LAUNCHER_FILENAME },
  { filename: ORCAD_SERVER_ENTRY_FILENAME },
  // Forked so a native @parcel/watcher fault kills the child, not the server.
  { filename: "parcel-watcher-process-entry.js" },
  // Forked so PTYs outlive the runtime process; its absence makes every restart destructive.
  { filename: "daemon-entry.js" },
  { filename: "runtime-environment-store-worker-entry.js" },
  { filename: "profile-state-writer-worker-entry.js" },
  { filename: "profile-state-backup-worker-entry.js" },
  { filename: "command-path-directory-worker-entry.js" },
  // Worker thread that reads other apps' SQLite (the OpenCode binder and history) off the event loop.
  { filename: ORCAD_FOREIGN_SQLITE_READER_ENTRY },
  { filename: "journal-sql-worker-entry.js" },
  { filename: "journal-sql-reader-entry.js" },
  // Terminal agent identity SQL runs in this worker thread, off the hook server's loop.
  { filename: "agent-identity-worker-entry.js" },
  // Bot stores' SQL (items) runs in this worker thread, off the event loop.
  { filename: "bots-db-worker-entry.js" },
  // Codex launch trust grants edit configs and the ownership ledger in this worker thread.
  { filename: "codex-project-trust-worker-entry.js" },
  { filename: "codex-history-disk-usage-worker-entry.js" },
  { filename: "codex-account-copies-worker-entry.js" },
  // Routine GitHub cache saves commit in this worker thread, off the event loop.
  { filename: "github-cache-writer-worker-entry.js" },
  { filename: "codex-rollout-history-references-worker-entry.js" },
  // Orchestration read queries (connector worker activity) run in this worker thread, off the event loop.
  { filename: "orchestration-reader-entry.js" },
  { filename: ORCAD_PORT_SCAN_COMMAND_WORKER_ENTRY },
  // Forked so transcript parsing stays off the server's event loop.
  { filename: ORCAD_SESSION_SCANNER_SERVICE_ENTRY },
  // Session search queries run in a worker thread, also off the event loop.
  { filename: ORCAD_SESSION_SEARCH_WORKER_ENTRY },
  // Account worker threads keep CLI probes and Claude setup off the event loop.
  { filename: "worker-thread-child-process-entry.js" },
  { filename: "claude-profile-setup-worker-entry.js" },
  // Claude fork and rewind copy a transcript in a worker thread, off the event loop.
  { filename: "claude-conversation-fork-worker-entry.js" },
  // Stats & Usage scans this host's agent transcripts in a worker thread, off the event loop.
  { filename: "usage-scan-worker-entry.js" },
  { filename: "workspace-space-scan-worker-entry.js" },
  // Dictation loads the recognizer named by orca serve (#31174).
  { filename: "stt-worker.js" },
  // Reads a Drive PDF's text off the event loop for `orca drive read`.
  { filename: "google-pdf-text-worker-entry.js" },
  // The forked computer sidecar finds platform runtimes beside itself (#31777).
  { filename: ORCAD_COMPUTER_SIDECAR_ENTRY },
  ...ORCAD_COMPUTER_USE_RUNTIME_ARTIFACTS.map((filename) => ({ filename })),
  // Target-specific even when the JavaScript bundle is shared across packaged slots.
  { filename: ORCAD_SERVER_TARGET_FILENAME },
  // orcad never depends on a host runtime or host-installed native module.
  { filename: ORCAD_NODE_RUNTIME_MARKER_FILENAME },
  { filename: ORCAD_PARCEL_WATCHER_ENTRY },
  { filename: ORCAD_PARCEL_WATCHER_NATIVE },
  { filename: ORCAD_EMOJI_SHORTCODE_DATASET },
  { filename: ORCAD_LINEAR_SDK_ENTRY },
  ...ORCAD_NODE_PTY_JS_ARTIFACTS.map((filename) => ({ filename })),
  ...ORCAD_RIPGREP_LICENSE_ARTIFACTS.map((filename) => ({ filename })),
  ...ORCAD_NATIVE_CHAT_VISUALS_ARTIFACTS.map((filename) => ({ filename })),
  // Missing page suppresses mobileWeb.bundle.v1, leaving paired phones without a page.
  { filename: ORCAD_MOBILE_WEB_MANIFEST }
];

// src/shared/runtime/bun-compiled-executable.ts
var BUN_VIRTUAL_PATH_RE = /^(?:\/\$bunfs\/|(?:\\\\\?\\)?[A-Za-z]:[\\/](?:~BUN|\$bunfs)[\\/])/i;
function isBunVirtualPath(scriptPath) {
  return typeof scriptPath === "string" && BUN_VIRTUAL_PATH_RE.test(scriptPath);
}
function readBunMain() {
  const bun = Object.getOwnPropertyDescriptor(globalThis, "Bun")?.value;
  if (typeof bun === "object" && bun !== null && "main" in bun && typeof bun.main === "string") {
    return bun.main;
  }
  return void 0;
}
function isBunCompiledExecutable(scriptPath) {
  if (!("bun" in process.versions)) {
    return false;
  }
  if (scriptPath !== void 0) {
    return isBunVirtualPath(scriptPath);
  }
  return isBunVirtualPath(process.argv[1]) || isBunVirtualPath(readBunMain());
}

// src/shared/secure-storage/windows-security-addon.ts
var WINDOWS_FILE_ALL_ACCESS = 2032127;
var compiledExecutable = isBunCompiledExecutable();
var nativeLookupDirectory = compiledExecutable ? dirname(process.execPath) : basename(__dirname) === "secure-storage" && (basename(__filename) === "windows-security-addon.ts" || basename(__filename) === "windows-security-addon.js") ? join(__dirname, "..") : __dirname;
var requireFromHere = createRequire(
  compiledExecutable ? join(nativeLookupDirectory, "package.json") : nativeLookupDirectory === __dirname ? __filename : new URL(`../${basename(__filename)}`, pathToFileURL(__filename))
);
var loaded = null;
function loadWindowsSecurity() {
  loaded ??= loadOnce();
  return loaded;
}
function loadOnce() {
  if (process.platform !== "win32") {
    return { error: `unsupported on ${process.platform}` };
  }
  const failures2 = [];
  const candidates = [
    () => join(nativeLookupDirectory, ORCAD_WINDOWS_SECURITY_FILENAME),
    ...compiledExecutable ? [] : [() => join(nativeLookupDirectory, "..", "..", ORCAD_WINDOWS_SECURITY_FILENAME)],
    () => trustedPackagePath(requireFromHere.resolve("@orca/windows-security"), appRoots())
  ];
  for (const candidate of candidates) {
    try {
      const modulePath = candidate();
      return { ...prepare(requireFromHere(modulePath)), modulePath };
    } catch (error) {
      failures2.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { error: failures2.join("; ") };
}
function appRoots() {
  if (compiledExecutable) {
    return [nativeLookupDirectory];
  }
  const checkout = basename(nativeLookupDirectory) === "chunks" ? join(nativeLookupDirectory, "..", "..", "..") : join(nativeLookupDirectory, "..", "..");
  return "resourcesPath" in process && typeof process.resourcesPath === "string" ? [process.resourcesPath, checkout] : [checkout];
}
function trustedPackagePath(resolved, roots) {
  const real = realpathSync(resolved);
  if (roots.some((root) => isInsidePackageRoot(real, realpathSync(root)))) {
    return real;
  }
  throw new Error(`refusing @orca/windows-security outside the app: ${real}`);
}
function isInsidePackageRoot(real, root) {
  const fromRoot = relative(root, real);
  return fromRoot !== "" && !fromRoot.startsWith("..") && !isAbsolute(fromRoot);
}
function prepare(raw) {
  const writes = /* @__PURE__ */ new Map();
  const inPathOrder = (path, write) => {
    const namespaced = toNamespacedPath(path);
    const key = namespaced.toLowerCase();
    const run = () => write(namespaced);
    const next = (writes.get(key) ?? Promise.resolve()).then(run, run);
    const settled = next.catch(() => void 0);
    writes.set(key, settled);
    void settled.then(() => {
      if (writes.get(key) === settled) {
        writes.delete(key);
      }
    });
    return next;
  };
  return {
    userSid: raw.currentUserSid(),
    addon: {
      getDaclAces: (path) => raw.getDaclAces(toNamespacedPath(path)),
      setDaclSddl: (path, sddl) => raw.setDaclSddl(toNamespacedPath(path), sddl),
      setDaclSddlAsync: (path, sddl) => inPathOrder(path, (namespaced) => raw.setDaclSddlAsync(namespaced, sddl)),
      createFileWithDacl: (path, sddl, data, strict) => raw.createFileWithDacl(toNamespacedPath(path), sddl, data, strict),
      readFileWithDacl: (path, maxBytes) => raw.readFileWithDacl(toNamespacedPath(path), maxBytes),
      readGenericCredential: (target) => raw.readGenericCredential(target),
      writeGenericCredential: (target, user, data) => raw.writeGenericCredential(target, user, data),
      compareAndWriteGenericCredential: (target, user, data, expected) => {
        if (typeof raw.compareAndWriteGenericCredential !== "function") {
          throw new Error("compareAndWriteGenericCredential is unavailable in windows-security");
        }
        return raw.compareAndWriteGenericCredential(target, user, data, expected);
      },
      grantAccess: (path, sid, mask, options) => raw.grantAccess(toNamespacedPath(path), sid, mask, options),
      grantAccessAsync: (path, sid, mask, options) => inPathOrder(path, (namespaced) => raw.grantAccessAsync(namespaced, sid, mask, options)),
      clearStdHandleInheritance: () => raw.clearStdHandleInheritance(),
      spawnDetachedIsolated: (file, commandLine, cwd, environmentBlock, onExit) => raw.spawnDetachedIsolated(file, commandLine, cwd, environmentBlock, onExit),
      isolatedSpawnBreaksAwayFromJob: () => raw.isolatedSpawnBreaksAwayFromJob(),
      tcpClientOwnerAsync: (clientHost, clientPort, serverHost, serverPort) => raw.tcpClientOwnerAsync(clientHost, clientPort, serverHost, serverPort),
      // Staged orcad binaries are loaded directly (.node) without index.js's hasNativeExport wrapper.
      hasNativeExport: (name) => typeof raw.hasNativeExport === "function" ? raw.hasNativeExport(name) : typeof Object.getOwnPropertyDescriptor(raw, name)?.value === "function"
    }
  };
}

// src/shared/secure-storage/windows-secure-dacl.ts
var LOCAL_SYSTEM_SID = "S-1-5-18";
var BUILTIN_ADMINISTRATORS_SID = "S-1-5-32-544";
var ACCESS_ALLOWED_ACE_TYPE = 0;
var ACCESS_DENIED_ACE_TYPE = 1;
var OBJECT_INHERIT_ACE = 1;
var CONTAINER_INHERIT_ACE = 2;
var INHERIT_ONLY_ACE = 8;
var GENERIC_ALL = 268435456;
function hardenedDaclSddl(userSid, isDirectory) {
  const flags = isDirectory ? "OICI" : "";
  return `D:P(A;${flags};FA;;;${LOCAL_SYSTEM_SID})(A;${flags};FA;;;${BUILTIN_ADMINISTRATORS_SID})(A;${flags};FA;;;${userSid})`;
}
function findSecureDaclViolation(dacl, userSid, isDirectory) {
  const privateViolation = findPrivateDaclViolation(dacl, userSid);
  if (privateViolation || !dacl) {
    return privateViolation;
  }
  if (!dacl.protected) {
    return "DACL is not protected; the parent still propagates into it";
  }
  const inheritsToChildren = OBJECT_INHERIT_ACE | CONTAINER_INHERIT_ACE;
  const usable = dacl.aces.some(
    (ace) => ace.type === ACCESS_ALLOWED_ACE_TYPE && ace.sid === userSid && (ace.flags & INHERIT_ONLY_ACE) === 0 && ((ace.mask & GENERIC_ALL) !== 0 || (ace.mask & WINDOWS_FILE_ALL_ACCESS) === WINDOWS_FILE_ALL_ACCESS) && (!isDirectory || (ace.flags & inheritsToChildren) === inheritsToChildren)
  );
  return usable ? null : `missing full control for ${userSid}`;
}
function findPrivateDaclViolation(dacl, userSid) {
  if (!dacl) {
    return "the path has a NULL DACL, which grants everyone everything";
  }
  const unsupported = dacl.aces.find(
    (ace) => ace.type !== ACCESS_ALLOWED_ACE_TYPE && ace.type !== ACCESS_DENIED_ACE_TYPE
  );
  if (unsupported) {
    return `unsupported ACE type ${unsupported.type}`;
  }
  const allowed = /* @__PURE__ */ new Set([userSid, LOCAL_SYSTEM_SID, BUILTIN_ADMINISTRATORS_SID]);
  const stranger = dacl.aces.find(
    (ace) => ace.type === ACCESS_ALLOWED_ACE_TYPE && !allowed.has(ace.sid ?? "")
  );
  if (stranger) {
    return `unexpected rule for ${stranger.sid}`;
  }
  return null;
}

// src/shared/secure-storage/secure-path-windows-acl.ts
function restrictWindowsDirectory(dirPath) {
  const security = securityFor(dirPath);
  return security ? restrictAsync(security, dirPath, true) : Promise.resolve(false);
}
async function restrictAsync(security, targetPath, isDirectory) {
  if (violationOf(security, targetPath, isDirectory) === null) {
    return true;
  }
  try {
    await security.addon.setDaclSddlAsync(
      targetPath,
      hardenedDaclSddl(security.userSid, isDirectory)
    );
  } catch (error) {
    reportSecurePathHardening(targetPath, "apply", String(error));
    return false;
  }
  return verifyAfterApply(security, targetPath, isDirectory);
}
function restrictWindowsPathSync(targetPath, isDirectory) {
  const security = securityFor(targetPath);
  if (!security) {
    return false;
  }
  if (violationOf(security, targetPath, isDirectory) === null) {
    return true;
  }
  try {
    security.addon.setDaclSddl(targetPath, hardenedDaclSddl(security.userSid, isDirectory));
  } catch (error) {
    reportSecurePathHardening(targetPath, "apply", String(error));
    return false;
  }
  return verifyAfterApply(security, targetPath, isDirectory);
}
function writeRestrictedWindowsFile(targetPath, contents, strict = false, options = {}) {
  const security = securityFor(targetPath);
  if (!security) {
    if (strict) {
      throw new Error("Private Windows credential-file protection is unavailable.");
    }
    if (!options.ownerOnly) {
      writeFileSync(targetPath, contents, { encoding: "utf-8", mode: 384 });
    }
    return false;
  }
  const data = typeof contents === "string" ? Buffer.from(contents, "utf-8") : contents;
  const sddl = hardenedDaclSddl(security.userSid, false);
  if (!options.ownerOnly) {
    security.addon.createFileWithDacl(targetPath, sddl, data, strict);
    return verifyAfterApply(security, targetPath, false);
  }
  security.addon.createFileWithDacl(targetPath, sddl, Buffer.alloc(0), strict);
  if (!verifyAfterApply(security, targetPath, false)) {
    return false;
  }
  writeFileSync(targetPath, data, { flag: "r+" });
  return true;
}
function verifyAfterApply(security, targetPath, isDirectory) {
  const invalid = violationOf(security, targetPath, isDirectory);
  if (invalid) {
    reportSecurePathHardening(targetPath, "verify", invalid);
    return false;
  }
  return true;
}
function violationOf(security, targetPath, isDirectory) {
  try {
    return findSecureDaclViolation(
      security.addon.getDaclAces(targetPath),
      security.userSid,
      isDirectory
    );
  } catch (error) {
    return String(error);
  }
}
var reportedLoadFailure = false;
function securityFor(targetPath) {
  const loaded2 = loadWindowsSecurity();
  if ("error" in loaded2) {
    if (!reportedLoadFailure) {
      reportedLoadFailure = true;
      reportSecurePathHardening(targetPath, "addon", loaded2.error);
    }
    return null;
  }
  return loaded2;
}

// src/shared/secure-storage/secure-path-metadata-snapshot.ts
import { statSync } from "node:fs";
function getHardenedPathCacheEntry(targetPath, isDirectory) {
  try {
    const stats = statSync(targetPath);
    if (stats.isDirectory() !== isDirectory) {
      return null;
    }
    return {
      isDirectory,
      dev: stats.dev,
      ino: stats.ino,
      size: stats.size,
      // Special bits included: a setuid/setgid/sticky bit is drift that hardening must clear.
      mode: stats.mode & 4095,
      ctimeMs: stats.ctimeMs,
      mtimeMs: stats.mtimeMs,
      birthtimeMs: stats.birthtimeMs
    };
  } catch {
    return null;
  }
}
function hardenedPathCacheEntriesMatch(a, b) {
  return a.isDirectory === b.isDirectory && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mode === b.mode && a.ctimeMs === b.ctimeMs && a.mtimeMs === b.mtimeMs && a.birthtimeMs === b.birthtimeMs;
}

// src/shared/secure-storage/secure-file.ts
var UNSUPPORTED_DIRECTORY_FSYNC_CODES = /* @__PURE__ */ new Set(["EINVAL", "ENOTSUP", "EOPNOTSUPP"]);
var hardenedPathsThisProcess = new SecurePathHardeningCache(
  DEFAULT_HARDENING_CACHE_BOUNDS
);
var hardenedDirectoryPathsThisProcess = new SecurePathHardeningCache(
  DEFAULT_HARDENING_CACHE_BOUNDS
);
function hardenWindowsDirectoryOnce(dirPath) {
  if (hardenedDirectoryPathsThisProcess.get(dirPath) || !mayAttemptHardening(dirPath)) {
    return;
  }
  hardenedDirectoryPathsThisProcess.set(dirPath, true);
  void restrictWindowsDirectory(dirPath).then((restricted) => {
    recordHardeningOutcome(dirPath, restricted);
    if (!restricted) {
      hardenedDirectoryPathsThisProcess.delete(dirPath);
    }
  });
}
function hardenSecurePathOnce(targetPath, isDirectory) {
  if (isDirectory && process.platform === "win32") {
    hardenWindowsDirectoryOnce(targetPath);
    return true;
  }
  const currentEntry = getHardenedPathCacheEntry(targetPath, isDirectory);
  if (!currentEntry) {
    hardenedPathsThisProcess.delete(targetPath);
  }
  const cachedEntry = hardenedPathsThisProcess.get(targetPath);
  if (currentEntry && cachedEntry && hardenedPathCacheEntriesMatch(currentEntry, cachedEntry)) {
    return true;
  }
  if (process.platform === "win32") {
    return hardenExistingWindowsFile(targetPath);
  }
  const mode = isDirectory ? 448 : 384;
  if (currentEntry?.mode === mode) {
    hardenedPathsThisProcess.set(targetPath, currentEntry);
    return true;
  }
  chmodSync(targetPath, mode);
  rememberHardenedPath(targetPath, isDirectory);
  return true;
}
function hardenExistingWindowsFile(targetPath) {
  if (!mayAttemptHardening(targetPath)) {
    return false;
  }
  const restricted = restrictWindowsPathSync(targetPath, false);
  recordHardeningOutcome(targetPath, restricted);
  if (restricted) {
    rememberHardenedPath(targetPath, false);
  }
  return restricted;
}
function writeSecureJsonFile(targetPath, value, options = {}) {
  return writeSecureFile(targetPath, JSON.stringify(value, null, 2), options);
}
function writeSecureFile(targetPath, contents, options = {}) {
  const dir = dirname2(targetPath);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 448 });
  }
  hardenSecurePathOnce(dir, true);
  const tmpFile = `${targetPath}.${process.pid}.${Date.now()}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    const restricted = process.platform === "win32" ? writeRestrictedWindowsFile(tmpFile, contents, false, { ownerOnly: options.ownerOnly }) : writeModeRestrictedFile(tmpFile, contents);
    if (options.ownerOnly && !restricted) {
      rmSync(tmpFile, { force: true });
      return false;
    }
    if (options.durable) {
      fsyncFileSync(tmpFile);
    }
    if (options.shouldPublish && !options.shouldPublish()) {
      rmSync(tmpFile, { force: true });
      return false;
    }
    renameSync(tmpFile, targetPath);
    options.onPublished?.();
    if (restricted) {
      rememberHardenedPath(targetPath, false);
      recordHardeningOutcome(targetPath, true);
    }
    if (options.durable) {
      bestEffortFsyncDirectorySync(dir);
    }
    return restricted;
  } catch (error) {
    rmSync(tmpFile, { force: true });
    throw error;
  }
}
function writeModeRestrictedFile(tmpFile, contents) {
  writeFileSync2(tmpFile, contents, { encoding: "utf-8", mode: 384 });
  chmodSync(tmpFile, 384);
  return true;
}
function fsyncPathSync(path, flags) {
  const descriptor = openSync(path, flags);
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}
function fsyncFileSync(path) {
  fsyncPathSync(path, process.platform === "win32" ? "r+" : "r");
}
function bestEffortFsyncDirectorySync(directory) {
  if (process.platform === "win32") {
    return;
  }
  try {
    fsyncPathSync(directory, "r");
  } catch (error) {
    if (error instanceof Error && UNSUPPORTED_DIRECTORY_FSYNC_CODES.has(error.code ?? "")) {
      return;
    }
    throw error;
  }
}
function hardenExistingSecureFile(targetPath) {
  try {
    const dir = dirname2(targetPath);
    if (existsSync(dir)) {
      hardenSecurePathOnce(dir, true);
    }
    if (existsSync(targetPath)) {
      hardenSecurePathOnce(targetPath, false);
    }
  } catch (error) {
    if (!isPermissionDeniedError(error)) {
      throw error;
    }
  }
}
function isPermissionDeniedError(error) {
  const code = error instanceof Error && "code" in error ? error.code : void 0;
  return code === "EPERM" || code === "EACCES" || code === "EROFS";
}
function rememberHardenedPath(targetPath, isDirectory) {
  const entry = getHardenedPathCacheEntry(targetPath, isDirectory);
  if (entry) {
    hardenedPathsThisProcess.set(targetPath, entry);
  } else {
    hardenedPathsThisProcess.delete(targetPath);
  }
}

// src/shared/remote-runtime/pairing/mobile-relay-pairing-offer.ts
import * as z2 from "zod";

// src/shared/remote-runtime/pairing/mobile-pairing-protocol-limits.ts
var PAIRING_CODE_MAX_CHARACTERS = 128 * 1024;
var PAIRING_INPUT_MAX_CHARACTERS = PAIRING_CODE_MAX_CHARACTERS + 1024;
var PAIRING_ENDPOINT_MAX_CHARACTERS = 16 * 1024;
var PAIRING_DEVICE_TOKEN_MAX_CHARACTERS = 64 * 1024;
var PAIRING_PUBLIC_KEY_MAX_CHARACTERS = 4 * 1024;
var PAIRING_RELAY_URL_MAX_CHARACTERS = 2048;

// src/shared/remote-runtime/host-status/runtime-host-descriptor.ts
import * as z from "zod";
var RuntimeHostDescriptorSchema = z.object({
  installationId: z.string().regex(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/),
  machineBinding: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional()
});

// src/shared/schema/lazy-zod-schema.ts
import { globalRegistry } from "zod";
var lazyResolvers = /* @__PURE__ */ new WeakMap();
function lazyZodSchema(factory) {
  let materialized;
  let maskedInternals;
  const resolve = () => {
    if (materialized === void 0) {
      materialized = factory();
      const meta = globalRegistry.get(materialized);
      if (meta !== void 0) {
        globalRegistry.add(proxy, meta);
      }
    }
    return materialized;
  };
  const internals = (schema) => {
    if (maskedInternals === void 0) {
      maskedInternals = new Proxy(schema._zod, {
        get(target, prop) {
          if (prop === "processJSONSchema") {
            return void 0;
          }
          return target[prop];
        },
        has(target, prop) {
          return prop === "processJSONSchema" ? false : Reflect.has(target, prop);
        }
      });
    }
    return maskedInternals;
  };
  const proxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const schema = resolve();
        if (prop === "_zod") {
          return internals(schema);
        }
        const value = schema[prop];
        return typeof value === "function" ? value.bind(schema) : value;
      },
      has(_target, prop) {
        return Reflect.has(resolve(), prop);
      },
      ownKeys() {
        return Reflect.ownKeys(resolve());
      },
      getOwnPropertyDescriptor(_target, prop) {
        const descriptor = Reflect.getOwnPropertyDescriptor(resolve(), prop);
        return descriptor ? { ...descriptor, configurable: true } : void 0;
      },
      getPrototypeOf() {
        return Reflect.getPrototypeOf(resolve());
      }
    }
  );
  lazyResolvers.set(proxy, resolve);
  return proxy;
}

// src/shared/remote-runtime/pairing/mobile-relay-pairing-offer.ts
var PAIRING_OFFER_VERSION = 2;
var PairingScopeSchema = lazyZodSchema(() => z2.enum(["mobile", "runtime"]));
var BASE64URL_16_PATTERN = /^[A-Za-z0-9_-]{16}$/;
var BASE64URL_43_PATTERN = /^[A-Za-z0-9_-]{43}$/;
var MAX_INVITE_TTL_MS = 10 * 60 * 1e3;
var INVITE_EXPIRY_CLOCK_SKEW_MS = 30 * 1e3;
function isCanonicalHttpsOrigin(value) {
  if (value.length > PAIRING_RELAY_URL_MAX_CHARACTERS || new TextEncoder().encode(value).length > PAIRING_RELAY_URL_MAX_CHARACTERS) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && value === parsed.origin;
  } catch {
    return false;
  }
}
function isCanonicalBase64Key(value) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    return false;
  }
  try {
    const decoded = atob(value);
    return decoded.length === 32 && btoa(decoded) === value;
  } catch {
    return false;
  }
}
var PAIRING_RELAY_OFFER_FIELDS = {
  v: lazyZodSchema(() => z2.literal(1)),
  directorUrl: lazyZodSchema(
    () => z2.string().min(1).refine(isCanonicalHttpsOrigin, "Expected canonical HTTPS origin")
  ),
  cellUrl: lazyZodSchema(
    () => z2.string().min(1).refine(isCanonicalHttpsOrigin, "Expected canonical HTTPS origin")
  ),
  assignmentEpoch: lazyZodSchema(() => z2.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
  relayHostId: lazyZodSchema(() => z2.string().regex(BASE64URL_16_PATTERN)),
  inviteToken: lazyZodSchema(() => z2.string().regex(BASE64URL_43_PATTERN)),
  e2eeFraming: lazyZodSchema(() => z2.literal(2))
};
function createPairingOfferSchema(now = () => Date.now()) {
  const relaySchema = z2.object({
    ...PAIRING_RELAY_OFFER_FIELDS,
    inviteExpiresAt: z2.number().int().refine((value) => {
      const currentTime = now();
      return value > currentTime && value <= currentTime + MAX_INVITE_TTL_MS + INVITE_EXPIRY_CLOCK_SKEW_MS;
    }, "Expected a future invite expiry no more than 10 minutes away")
  });
  return z2.object({
    v: z2.literal(PAIRING_OFFER_VERSION),
    endpoint: z2.string().min(1).max(PAIRING_ENDPOINT_MAX_CHARACTERS),
    deviceToken: z2.string().min(1).max(PAIRING_DEVICE_TOKEN_MAX_CHARACTERS),
    // Pairing pins the Curve25519 key; verify relayHostId from its decoded bytes later.
    publicKeyB64: z2.string().min(1).max(PAIRING_PUBLIC_KEY_MAX_CHARACTERS),
    pairedDeviceId: z2.string().min(1).max(128).optional(),
    scope: PairingScopeSchema.optional(),
    relay: relaySchema.optional(),
    // Why catch: a descriptor this build cannot read is dropped, never a reason to refuse pairing.
    hostDescriptor: RuntimeHostDescriptorSchema.optional().catch(void 0)
  }).superRefine((offer, ctx) => {
    if (offer.relay && offer.scope === "runtime") {
      ctx.addIssue({
        code: "custom",
        path: ["relay"],
        message: "Relay is invalid for runtime scope"
      });
    }
    if (offer.relay && !isCanonicalBase64Key(offer.publicKeyB64)) {
      ctx.addIssue({
        code: "custom",
        path: ["publicKeyB64"],
        message: "Relay offers require a canonical 32-byte public key"
      });
    }
  });
}
var PairingOfferSchema = lazyZodSchema(() => createPairingOfferSchema());

// src/shared/workspace/identity/person-workspace-key.ts
var PREFIX = "person:";
var ENCODED_PART = /^(?:[\w.!~*'()-]|%[0-9A-Fa-f]{2})+$/;
function parsePersonWorkspaceKey(value) {
  if (!value.startsWith(PREFIX)) {
    return null;
  }
  const parts = value.slice(PREFIX.length).split(":");
  if (parts.length !== 3 || !parts.every((part) => ENCODED_PART.test(part))) {
    return null;
  }
  try {
    const [folderWorkspaceId, botId, accountId] = parts.map(decodeURIComponent);
    return { folderWorkspaceId, botId, accountId };
  } catch {
    return null;
  }
}
function isPersonWorkspaceKey(value) {
  return typeof value === "string" && parsePersonWorkspaceKey(value) !== null;
}

// src/shared/execution-host/execution-host.ts
var LOCAL_EXECUTION_HOST_ID = "local";
var LOCAL_PARSED_EXECUTION_HOST = Object.freeze({
  kind: "local",
  id: LOCAL_EXECUTION_HOST_ID
});

// src/shared/workspace/identity/teammate-view-owner-name.ts
var VIEW_OWNER_PREFIX = "teammate-view:";
function isTeammateViewOwner(owner) {
  return typeof owner === "string" && owner.startsWith(VIEW_OWNER_PREFIX);
}
function teammateViewKeyOf(owner) {
  const key = isTeammateViewOwner(owner) ? owner.slice(VIEW_OWNER_PREFIX.length) : null;
  return isPersonWorkspaceKey(key) ? key : null;
}

// src/shared/remote-runtime/pairing/paired-teammate-views.ts
var hostOfView = /* @__PURE__ */ new Map();
function pairedTeammateViewAuth(environmentId) {
  if (environmentId === void 0 || !hostOfView.has(environmentId)) {
    return null;
  }
  const key = teammateViewKeyOf(environmentId);
  const ref = key ? parsePersonWorkspaceKey(key) : null;
  return ref ? { accountId: ref.accountId, botId: ref.botId } : null;
}

// src/shared/remote-runtime/pairing/paired-runtime-connection.ts
function pairedRuntimeConnectionFromOffer(offer) {
  return {
    endpoint: offer.endpoint,
    hostPublicKeyB64: offer.publicKeyB64,
    credential: { kind: "token", deviceToken: offer.deviceToken },
    ...offer.pairedDeviceId ? { pairedDeviceId: offer.pairedDeviceId } : {}
  };
}
function pairedRuntimeConnectionToken(connection) {
  return connection.credential.kind === "token" ? connection.credential.deviceToken : "";
}
function pairedRuntimeConnectionIdentity(connection) {
  return connection.credential.kind === "token" ? connection.credential.deviceToken : `device-key:${connection.credential.deviceId}`;
}
function pairedRuntimeConnectionViewIdentity(connection) {
  const view = connection.credential.teammateView;
  const identity = pairedRuntimeConnectionIdentity(connection);
  return view ? `${identity}
view:${view.botId ?? ""}:${view.accountId}` : identity;
}

// src/shared/remote-runtime/pairing/runtime-relay-endpoint.ts
import * as z3 from "zod";

// src/shared/remote-runtime/remote-runtime-client-error.ts
var RemoteRuntimeClientError = class extends Error {
  code;
  /** Structured recovery data must survive the WebSocket adapter unchanged. */
  data;
  pairingStage;
  closeCode;
  constructor(code, message, details) {
    super(message);
    this.name = "RemoteRuntimeClientError";
    this.code = code;
    this.data = details?.data;
    this.pairingStage = details?.pairingStage;
    this.closeCode = details?.closeCode;
  }
};

// src/shared/remote-runtime/pairing/runtime-relay-endpoint.ts
var RELAY_ENDPOINT_PREFIX = "orca-relay:";
var RuntimeRelayReachSchema = lazyZodSchema(
  () => z3.object({
    cellUrl: PAIRING_RELAY_OFFER_FIELDS.cellUrl,
    relayHostId: PAIRING_RELAY_OFFER_FIELDS.relayHostId,
    inviteToken: PAIRING_RELAY_OFFER_FIELDS.inviteToken,
    inviteExpiresAt: z3.number().int(),
    // Where the client asks for the host's current cell when the one it knows stops answering.
    directorUrl: PAIRING_RELAY_OFFER_FIELDS.directorUrl.optional(),
    assignmentEpoch: PAIRING_RELAY_OFFER_FIELDS.assignmentEpoch.optional()
  })
);
function isRuntimeRelayEndpoint(endpoint) {
  return endpoint.startsWith(RELAY_ENDPOINT_PREFIX);
}
function relayOnlyEndpointRefusal(endpoint) {
  return isRuntimeRelayEndpoint(endpoint) ? new RemoteRuntimeClientError(
    "remote_runtime_unavailable",
    "This server is reached only over Relay, and its Relay link is not open."
  ) : null;
}

// src/shared/remote-runtime/pairing/shared-host-keys.ts
var SHARED_HOST_TOKEN_PREFIX = "shared-host:";
var hosts = null;
var markRegistered = () => {
};
var registered = new Promise((resolve) => markRegistered = resolve);
function sharedHostKey(environmentId) {
  return hosts?.host(environmentId) ?? null;
}
function sharedHostConnection(endpoint, pairedDeviceId) {
  if (!endpoint.deviceToken.startsWith(SHARED_HOST_TOKEN_PREFIX)) {
    return null;
  }
  const environmentId = endpoint.deviceToken.slice(SHARED_HOST_TOKEN_PREFIX.length);
  return {
    endpoint: endpoint.endpoint,
    hostPublicKeyB64: endpoint.publicKeyB64,
    credential: sharedHostKey(environmentId)?.credential ?? {
      kind: "device-key",
      deviceId: environmentId,
      // Never reached over Relay: without its share there is no Relay credential to dial either.
      sign: () => Promise.reject(new Error("This agent is no longer shared with you."))
    },
    ...pairedDeviceId ? { pairedDeviceId } : {}
  };
}

// src/shared/remote-runtime/host-catalog/runtime-environment-schemas.ts
import { z as z6 } from "zod";

// src/shared/network/tailnet-address.ts
function isTailnetIPv4Address(address) {
  const parts = address.split(".");
  if (parts.length !== 4) {
    return false;
  }
  const octets = parts.map((part) => {
    if (!/^\d+$/.test(part)) {
      return Number.NaN;
    }
    return Number(part);
  });
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return false;
  }
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

// src/shared/remote-runtime/pairing/remote-pairing-address.ts
var LOOPBACK_HOSTS = /* @__PURE__ */ new Set([
  "localhost",
  "localhost.localdomain",
  "localhost6",
  "localhost6.localdomain6",
  "ip6-localhost",
  "ip6-loopback",
  "127.0.0.1",
  "::1"
]);
function isPrivateIPv4Address(hostname) {
  const octets = hostname.split(".").map(Number);
  if (octets.length !== 4 || octets.some((octet) => !Number.isInteger(octet))) {
    return false;
  }
  return octets[0] === 10 || octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31 || octets[0] === 192 && octets[1] === 168;
}
function isPrivateIPv6Address(hostname) {
  if (!hostname.includes(":")) {
    return false;
  }
  const firstHextet = Number.parseInt(hostname.split(":")[0] ?? "", 16);
  return Number.isInteger(firstHextet) && ((firstHextet & 65024) === 64512 || (firstHextet & 65472) === 65152);
}
function getEmbeddedIPv4Address(hostname) {
  const match = hostname.match(/^::(?:ffff:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (!match) {
    return null;
  }
  const high = Number.parseInt(match[1], 16);
  const low = Number.parseInt(match[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}
function classifyRemotePairingHostname(hostname) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const embeddedIPv4 = getEmbeddedIPv4Address(normalized);
  if (embeddedIPv4) {
    return classifyRemotePairingHostname(embeddedIPv4);
  }
  if (LOOPBACK_HOSTS.has(normalized) || normalized.endsWith(".localhost") || normalized.startsWith("127.")) {
    return "loopback";
  }
  if (isTailnetIPv4Address(normalized)) {
    return "tailscale";
  }
  if (isPrivateIPv4Address(normalized) || isPrivateIPv6Address(normalized)) {
    return "lan";
  }
  return normalized.includes(".") || normalized.includes(":") ? "public" : "custom";
}

// src/shared/remote-runtime/host-catalog/runtime-environment-reconciliation-record.ts
import { z as z4 } from "zod";
var RuntimeEnvironmentReconciliationRecordSchema = lazyZodSchema(
  () => z4.object({
    version: z4.literal(1),
    stage: z4.enum(["prepared", "catalog-active"]),
    requestId: z4.string().min(1),
    canonicalEnvironmentId: z4.string().min(1),
    runtimeId: z4.string().min(1),
    preparedAt: z4.number().finite(),
    registrations: z4.array(
      z4.object({
        environmentId: z4.string().min(1),
        authorityDigest: z4.string().regex(/^[a-f0-9]{64}$/)
      })
    ).length(2)
  })
);

// src/shared/remote-runtime/host-catalog/wsl-host-deployment-link.ts
import { z as z5 } from "zod";
var WslDistroNameSchema = lazyZodSchema(
  () => z5.string().max(255).regex(/^[A-Za-z0-9._-]+$/)
);
var WslDistroIdSchema = lazyZodSchema(
  () => z5.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
);
var PortSchema = lazyZodSchema(() => z5.number().int().min(1).max(65535));
var OrcadWslDeploymentLinkSchema = lazyZodSchema(
  () => z5.object({
    kind: z5.literal("wsl"),
    distro: WslDistroNameSchema,
    distroId: WslDistroIdSchema.optional(),
    /** The desktop loopback port the bridge listens on; the pairing endpoint points here. */
    localPort: PortSchema,
    /** orcad's listen port inside the distro, which each bridge connection dials. */
    remotePort: PortSchema
  })
);

// src/shared/remote-runtime/host-catalog/runtime-environment-schemas.ts
var RuntimeAccessEndpointSchema = lazyZodSchema(
  () => z6.object({
    id: z6.string().min(1),
    kind: z6.literal("websocket"),
    label: z6.string().min(1),
    endpoint: z6.string().min(1),
    deviceToken: z6.string().min(1),
    publicKeyB64: z6.string().min(1)
  })
);
var PublicRuntimeAccessEndpointSchema = lazyZodSchema(
  () => RuntimeAccessEndpointSchema.omit({
    deviceToken: true,
    publicKeyB64: true
  })
);
var RuntimeEnvironmentSourceSchema = lazyZodSchema(
  () => z6.enum(["manual", "ephemeral-vm"])
);
var RuntimeSshTunnelLinkSchema = lazyZodSchema(
  () => z6.object({
    sshTargetId: z6.string().min(1),
    sshTargetGeneration: z6.number().int().positive(),
    localPort: z6.number().int().min(1).max(65535),
    remotePort: z6.number().int().min(1).max(65535)
  })
);
var OrcadSshDeploymentLinkSchema = lazyZodSchema(
  () => RuntimeSshTunnelLinkSchema.extend({
    // Absent on disk: the sidecar persists SSH links without it, so older builds read them unchanged.
    kind: z6.literal("ssh").optional()
  })
);
var OrcadDeploymentLinkSchema = lazyZodSchema(
  () => z6.union([OrcadSshDeploymentLinkSchema, OrcadWslDeploymentLinkSchema])
);
var RuntimeSshAccessLinkSchema = lazyZodSchema(
  () => RuntimeSshTunnelLinkSchema.extend({
    requestId: z6.string().min(1).optional(),
    targetFingerprint: z6.string().min(1).optional(),
    endpointId: z6.string().min(1),
    previousPreferredEndpointId: z6.string().min(1)
  })
);
var RuntimeSshAccessOperationSchema = lazyZodSchema(
  () => RuntimeSshTunnelLinkSchema.omit({ localPort: true }).extend({
    requestId: z6.string().min(1),
    operation: z6.enum(["link", "unlink"]),
    targetFingerprint: z6.string().min(1).optional()
  }).refine((intent) => intent.operation !== "link" || !!intent.targetFingerprint, {
    message: "Link intent requires a target fingerprint."
  })
);
var PersistedRuntimeEnvironmentSchema = lazyZodSchema(
  () => z6.object({
    id: z6.string().min(1),
    name: z6.string().min(1),
    createdAt: z6.number().finite(),
    updatedAt: z6.number().finite(),
    pairingRevision: z6.number().finite().optional(),
    pairedDeviceId: z6.string().min(1).optional(),
    lastUsedAt: z6.number().finite().nullable(),
    runtimeId: z6.string().min(1).nullable(),
    source: RuntimeEnvironmentSourceSchema.optional(),
    connectionDependency: z6.literal("ssh-tunnel").optional(),
    endpoints: z6.array(RuntimeAccessEndpointSchema).min(1),
    preferredEndpointId: z6.string().min(1)
  })
);
function getPreferredLoopbackRuntimePort(environment) {
  const endpoint = environment.endpoints.find(
    (entry) => entry.id === environment.preferredEndpointId
  );
  if (!endpoint) {
    return null;
  }
  try {
    const url = new URL(endpoint.endpoint);
    const port = Number(url.port);
    return (url.protocol === "ws:" || url.protocol === "wss:") && classifyRemotePairingHostname(url.hostname) === "loopback" && Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
  } catch {
    return null;
  }
}
var KnownRuntimeEnvironmentSchema = lazyZodSchema(
  () => PersistedRuntimeEnvironmentSchema.extend({
    sshAccess: RuntimeSshAccessLinkSchema.optional(),
    pendingSshAccessOperation: RuntimeSshAccessOperationSchema.optional(),
    orcadDeployment: OrcadDeploymentLinkSchema.optional(),
    /** When a migration into this managed server began committing; older snapshots predate it. */
    orcadMigratedAt: z6.string().datetime().optional(),
    reconciliation: RuntimeEnvironmentReconciliationRecordSchema.optional()
  }).refine(
    ({ pendingSshAccessOperation, sshAccess, orcadDeployment, connectionDependency }) => !pendingSshAccessOperation || !sshAccess && !orcadDeployment && !connectionDependency,
    {
      message: "Pending SSH access operations cannot coexist with active SSH access.",
      path: ["pendingSshAccessOperation"]
    }
  ).refine(
    (environment) => {
      const access = environment.sshAccess;
      return !access || environment.connectionDependency === "ssh-tunnel" && environment.preferredEndpointId === access.endpointId && access.previousPreferredEndpointId !== access.endpointId && environment.endpoints.some(
        (endpoint) => endpoint.id === access.previousPreferredEndpointId
      ) && getPreferredLoopbackRuntimePort(environment) === access.localPort;
    },
    {
      message: "Runtime SSH access must preserve its previous endpoint and prefer its loopback endpoint.",
      path: ["sshAccess"]
    }
  ).refine(
    (environment) => {
      const deployment = environment.orcadDeployment;
      const dependency = deployment?.kind === "wsl" ? void 0 : "ssh-tunnel";
      return !deployment || !environment.sshAccess && environment.connectionDependency === dependency && getPreferredLoopbackRuntimePort(environment) === deployment.localPort;
    },
    {
      message: "A managed deployment must prefer its own tunnel and exclude independent SSH access.",
      path: ["orcadDeployment"]
    }
  )
);
var RuntimeEnvironmentStoreSchema = lazyZodSchema(
  () => z6.object({
    version: z6.literal(1),
    environments: z6.array(PersistedRuntimeEnvironmentSchema)
  })
);

// src/shared/remote-runtime/host-catalog/runtime-environments.ts
function preferredEndpoint(environment) {
  const endpoint = environment.endpoints.find((entry) => entry.id === environment.preferredEndpointId) ?? environment.endpoints[0];
  if (!endpoint) {
    throw new Error(`Environment ${environment.name} has no access endpoints`);
  }
  return endpoint;
}
function getPreferredPairedRuntimeConnection(environment) {
  const endpoint = preferredEndpoint(environment);
  const connection = sharedHostConnection(endpoint, environment.pairedDeviceId) ?? pairedRuntimeConnectionFromOffer({
    endpoint: endpoint.endpoint,
    deviceToken: endpoint.deviceToken,
    publicKeyB64: endpoint.publicKeyB64,
    pairedDeviceId: environment.pairedDeviceId
  });
  const teammateView = pairedTeammateViewAuth(environment.id);
  return teammateView && connection.credential.kind === "token" ? { ...connection, credential: { ...connection.credential, teammateView } } : connection;
}

// src/shared/remote-runtime/host-store/runtime-environment-sidecar.ts
import { z as z8 } from "zod";

// src/shared/file-content/node-bounded-file-reader.ts
import { closeSync as closeSync2, constants, fstatSync, openSync as openSync2, readSync, statSync as statSync2 } from "node:fs";
var MIN_GROWTH_BYTES = 64 * 1024;
var NodeFileReadTooLargeError = class extends Error {
  constructor(observedBytes, maxBytes) {
    super(
      `File too large: ${(observedBytes / 1024 / 1024).toFixed(1)}MB exceeds ${maxBytes / 1024 / 1024}MB limit`
    );
    this.observedBytes = observedBytes;
    this.maxBytes = maxBytes;
    this.name = "NodeFileReadTooLargeError";
  }
  observedBytes;
  maxBytes;
};
var NodeFileNotRegularError = class extends Error {
  constructor() {
    super("Expected a regular file");
    this.name = "NodeFileNotRegularError";
  }
};
function validateSize(size, maxBytes) {
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new Error("File has an invalid byte size");
  }
  if (size > maxBytes) {
    throw new NodeFileReadTooLargeError(size, maxBytes);
  }
}
function readNodeFileSyncWithinLimit(filePath, maxBytes, options = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError("File read limit must be a non-negative safe integer");
  }
  if (options.regularFileOnly && !statSync2(filePath).isFile()) {
    throw new NodeFileNotRegularError();
  }
  const flags = options.regularFileOnly ? constants.O_RDONLY | (process.platform === "win32" ? 0 : constants.O_NONBLOCK) : "r";
  const descriptor = openSync2(filePath, flags);
  try {
    const stats = fstatSync(descriptor);
    if (options.regularFileOnly && !stats.isFile()) {
      throw new NodeFileNotRegularError();
    }
    validateSize(stats.size, maxBytes);
    let buffer = Buffer.allocUnsafe(stats.size || Math.min(MIN_GROWTH_BYTES, maxBytes));
    let offset = 0;
    while (true) {
      while (offset < buffer.length) {
        const bytesRead2 = readSync(descriptor, buffer, offset, buffer.length - offset, offset);
        if (bytesRead2 === 0) {
          return { buffer: buffer.subarray(0, offset), stats };
        }
        offset += bytesRead2;
      }
      const probe = Buffer.allocUnsafe(1);
      const bytesRead = readSync(descriptor, probe, 0, 1, offset);
      if (bytesRead === 0) {
        return { buffer: buffer.subarray(0, offset), stats };
      }
      if (offset >= maxBytes) {
        throw new NodeFileReadTooLargeError(offset + bytesRead, maxBytes);
      }
      const nextCapacity = Math.min(
        maxBytes,
        Math.max(MIN_GROWTH_BYTES, buffer.length * 2, offset + bytesRead)
      );
      const expanded = Buffer.allocUnsafe(nextCapacity);
      buffer.copy(expanded, 0, 0, offset);
      expanded[offset] = probe[0];
      buffer = expanded;
      offset += bytesRead;
    }
  } finally {
    closeSync2(descriptor);
  }
}

// src/shared/remote-runtime/host-store/runtime-environment-store-observation.ts
var observation;
function readEnvironmentRegistryFile(path, maxBytes) {
  if (observation?.has(path)) {
    return observation.get(path) ?? null;
  }
  const read = readHardenedEnvironmentRegistryFile(path, maxBytes);
  observation?.set(path, read);
  return read;
}
function readHardenedEnvironmentRegistryFile(path, maxBytes) {
  let read;
  try {
    read = readPresentEnvironmentRegistryFile(path, maxBytes);
  } catch {
    hardenExistingSecureFile(path);
    return readPresentEnvironmentRegistryFile(path, maxBytes);
  }
  if (read) {
    hardenExistingSecureFile(path);
  }
  return read;
}
function readPresentEnvironmentRegistryFile(path, maxBytes) {
  try {
    return readNodeFileSyncWithinLimit(path, maxBytes);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

// src/shared/remote-runtime/host-store/runtime-environment-store-records.ts
import { join as join2 } from "node:path";
import { z as z7 } from "zod";

// src/shared/file-content/blank-file-content.ts
function isBlankFileContent(text) {
  return /^[\s\0]*$/.test(text);
}

// src/shared/remote-runtime/host-store/runtime-environment-store-records.ts
var ENVIRONMENTS_FILE = "orca-environments.json";
var MAX_RUNTIME_ENVIRONMENT_STORE_FILE_BYTES = 1024 * 1024;
var RuntimeEnvironmentStoreError = class extends Error {
  code;
  /** Set when `message` comes from REMOTE_SERVER_PAIRING_FAILURE_COPY, so clients can translate it. */
  pairingFailure;
  constructor(code, message, pairingFailure) {
    super(message);
    this.name = "RuntimeEnvironmentStoreError";
    this.code = code;
    if (pairingFailure) {
      this.pairingFailure = pairingFailure;
    }
  }
};
function getEnvironmentStorePath(userDataPath) {
  return join2(userDataPath, ENVIRONMENTS_FILE);
}
var StoreEnvelopeSchema = lazyZodSchema(
  () => z7.object({
    version: z7.literal(1),
    environments: z7.array(z7.unknown())
  })
);
function recordId(raw) {
  if (typeof raw !== "object" || raw === null || !("id" in raw)) {
    return void 0;
  }
  return typeof raw.id === "string" && raw.id.length > 0 ? raw.id : void 0;
}
function parseRecord(raw) {
  if (typeof raw === "object" && raw !== null && "kind" in raw) {
    return void 0;
  }
  const parsed = PersistedRuntimeEnvironmentSchema.safeParse(raw);
  return parsed.success ? parsed.data : void 0;
}
function readEnvironmentStoreRecords(userDataPath, options = {}) {
  const path = getEnvironmentStorePath(userDataPath);
  let text;
  try {
    const read = readEnvironmentRegistryFile(path, MAX_RUNTIME_ENVIRONMENT_STORE_FILE_BYTES);
    if (!read) {
      if (options.requireStoreFile) {
        throw invalidEnvironmentStoreError(path);
      }
      return { environments: [], unreadable: [] };
    }
    text = read.buffer.toString("utf8");
  } catch {
    throw invalidEnvironmentStoreError(path);
  }
  if (options.recoverBlankStore && isBlankFileContent(text)) {
    return { environments: [], unreadable: [], blankFile: true };
  }
  return parseEnvironmentStoreRecordsText(path, text);
}
function invalidEnvironmentStoreError(path) {
  return new RuntimeEnvironmentStoreError(
    "runtime_error",
    `Could not read Orca environments at ${path}; the file is invalid.`
  );
}
function parseEnvironmentStoreRecordsText(path, text) {
  let records;
  try {
    records = StoreEnvelopeSchema.parse(JSON.parse(text)).environments;
  } catch {
    throw invalidEnvironmentStoreError(path);
  }
  const result = { environments: [], unreadable: [] };
  for (const raw of records) {
    const environment = parseRecord(raw);
    if (environment) {
      result.environments.push(environment);
    } else {
      result.unreadable.push({ id: recordId(raw), raw });
    }
  }
  return result;
}
var warned = /* @__PURE__ */ new Set();
var warningSink = (message) => console.warn(`[runtime-environments] ${message}`);
function setEnvironmentStoreWarningSink(sink) {
  warningSink = sink;
}
function warnUnreadableEnvironmentState(message) {
  if (warned.has(message)) {
    return;
  }
  warned.add(message);
  warningSink(message);
}

// src/shared/remote-runtime/host-store/runtime-environment-sidecar.ts
var MAX_SIDECAR_FILE_BYTES = 1024 * 1024;
var SidecarBindingSchema = lazyZodSchema(
  () => z8.object({
    createdAt: z8.number().finite(),
    pairingRevision: z8.number().finite(),
    preferredEndpointId: z8.string().min(1)
  })
);
var SidecarSshAccessSchema = RuntimeSshAccessLinkSchema.extend({
  endpoint: RuntimeAccessEndpointSchema
});
var SidecarEntrySchema = lazyZodSchema(
  () => z8.object({
    binding: SidecarBindingSchema,
    // The store state a two-file rebind is moving to; the entry stays current through a crash between them.
    pendingBinding: SidecarBindingSchema.optional(),
    // A verified link’s runtime ID until stored; differing IDs mean restart because orcad mints one each start (#32957).
    runtimeId: z8.string().min(1).optional(),
    sshAccess: SidecarSshAccessSchema.optional(),
    pendingSshAccessOperation: RuntimeSshAccessOperationSchema.optional(),
    // The managed SSH deployment's tunnel, without a `kind` so older builds read it unchanged.
    // WSL deployments live in wsl-host-deployment-store instead.
    orcadDeployment: RuntimeSshTunnelLinkSchema.optional(),
    // A rollback to a snapshot older than this would discard the migrated catalog.
    orcadMigratedAt: z8.string().datetime().optional(),
    // Keeps the overlaid pairing revision monotonic after the access that raised it is removed.
    pairingRevisionFloor: z8.number().finite().optional(),
    reconciliation: RuntimeEnvironmentReconciliationRecordSchema.optional()
  })
);
var SidecarSchema = lazyZodSchema(
  () => z8.object({
    version: z8.literal(1),
    entries: z8.record(z8.string().min(1), SidecarEntrySchema)
  })
);
var SidecarEnvelopeSchema = lazyZodSchema(
  () => z8.object({
    version: z8.literal(1),
    entries: z8.record(z8.string(), z8.unknown())
  })
);

// src/shared/remote-runtime/host-store/wsl-host-deployment-store.ts
import { z as z9 } from "zod";
var MAX_WSL_HOST_DEPLOYMENTS_FILE_BYTES = 256 * 1024;
var WslHostPendingStopSchema = lazyZodSchema(
  () => z9.object({
    since: z9.number().finite(),
    reason: z9.string().max(4096),
    /** `reason`'s WSL_HOST_STATUS_DETAIL_COPY code; older builds drop it and show `reason`. */
    reasonCode: z9.string().max(128).optional(),
    reasonParams: z9.record(z9.string(), z9.union([z9.string().max(4096), z9.number()])).optional(),
    verdict: z9.enum(["live", "unverifiable"])
  })
);
var WslLinuxUserNameSchema = lazyZodSchema(
  () => z9.string().max(64).regex(/^[A-Za-z0-9_][A-Za-z0-9_.-]*\$?$/)
);
var WslHostDeploymentRecordSchema = lazyZodSchema(
  () => OrcadWslDeploymentLinkSchema.extend({
    environmentId: z9.string().min(1),
    createdAt: z9.number().finite(),
    /**
     * The paired orcad's host key, so a stale record cannot claim a server re-paired under the same
     * id and bridge port. Optional: records written before it are bound by port only until refreshed.
     */
    pairingPublicKeyB64: z9.string().min(1).optional(),
    /** The key a refresh replaced, accepted until the pairing write that follows it lands. */
    previousPairingPublicKeyB64: z9.string().min(1).optional(),
    /** orcad's pinned Linux account (`wsl -u`); older records are pinned on their next verified connect. */
    linuxUser: WslLinuxUserNameSchema.optional(),
    pendingStop: WslHostPendingStopSchema.optional(),
    /**
     * #49559: false opts this host out of connecting at launch; absent means on, so only false is
     * stored. Older builds strip the key (non-strict object) rather than reject the record.
     */
    connectOnLaunch: z9.boolean().optional()
  })
);
var EnvelopeSchema = lazyZodSchema(
  () => z9.object({
    version: z9.literal(1),
    deployments: z9.array(z9.unknown())
  })
);

// src/shared/remote-runtime/host-store/runtime-environment-store-read-cache.ts
var MAX_CACHED_KEYS = 8;
function createSecureFileContentCache() {
  const cache = /* @__PURE__ */ new Map();
  return {
    read(key, _directory, files, compute, fallback, select) {
      let bytes;
      try {
        bytes = files.map(
          ({ path, maxBytes }) => readEnvironmentRegistryFile(path, maxBytes)?.buffer ?? null
        );
      } catch {
        cache.delete(key);
        return select(fallback());
      }
      const cached = cache.get(key);
      if (cached && bytes.every(
        (file, i) => file && cached.bytes[i] ? file.equals(cached.bytes[i]) : file === cached.bytes[i]
      )) {
        return structuredClone(select(cached.value));
      }
      cache.delete(key);
      const value = compute(bytes.map((file) => file?.toString("utf8") ?? null));
      cache.set(key, { bytes, value: structuredClone(value) });
      if (cache.size > MAX_CACHED_KEYS) {
        cache.delete(cache.keys().next().value);
      }
      return select(value);
    }
  };
}

// src/shared/remote-runtime/host-store/runtime-environment-store-file.ts
function readPersistedEnvironmentStore(userDataPath, options = {}) {
  return persistedStoreFromRecords(userDataPath, readEnvironmentStoreRecords(userDataPath, options));
}
function persistedStoreFromRecords(userDataPath, { environments, unreadable }) {
  if (unreadable.length > 0) {
    warnUnreadableEnvironmentState(
      `Skipping ${unreadable.length} unreadable server record(s) in ${getEnvironmentStorePath(userDataPath)} (ids: ${unreadable.map((record) => record.id ?? "<none>").join(", ")}); they may need a newer version of Orca and are kept on disk.`
    );
  }
  return {
    version: 1,
    environments: environments.sort((a, b) => a.name.localeCompare(b.name))
  };
}
var mergedStoreCache = createSecureFileContentCache();

// src/shared/remote-runtime/host-store/runtime-environment-selection.ts
function resolveEnvironmentFromStore(store, selector) {
  const byId = store.environments.find((entry) => entry.id === selector);
  if (byId) {
    return byId;
  }
  const matches = store.environments.filter((entry) => entry.name === selector);
  if (matches.length === 1) {
    return matches[0];
  }
  if (matches.length > 1) {
    throw new RuntimeEnvironmentStoreError(
      "invalid_argument",
      `Environment name "${selector}" is ambiguous; use the environment id.`
    );
  }
  throw new RuntimeEnvironmentStoreError("invalid_argument", `Unknown environment: ${selector}`);
}

// src/shared/remote-runtime/e2ee/node/remote-runtime-e2ee-v2-host-latch.ts
import { existsSync as existsSync2 } from "node:fs";
import { join as join3 } from "node:path";
var REMOTE_RUNTIME_E2EE_V2_HOSTS_FILENAME = "remote-runtime-e2ee-v2-hosts.json";
var MAX_LATCHED_HOSTS = 512;
var MAX_FILE_BYTES = 64 * 1024;
var MAX_HOST_KEY_LENGTH = 128;
var configured = null;
function configureRemoteRuntimeE2EEV2HostLatch(userDataPath) {
  if (configured?.userDataPath === userDataPath) {
    return;
  }
  configured = {
    userDataPath,
    store: createNodeE2EEV2HostLatchStore(
      userDataPath ? join3(userDataPath, REMOTE_RUNTIME_E2EE_V2_HOSTS_FILENAME) : null
    )
  };
}
function remoteRuntimeE2EEV2HostLatchStore() {
  configured ??= { userDataPath: null, store: createNodeE2EEV2HostLatchStore(null) };
  return configured.store;
}
function createNodeE2EEV2HostLatchStore(filePath) {
  let latched = null;
  const load = () => {
    const current = latched ?? /* @__PURE__ */ new Set();
    for (const key of readLatchedHosts(filePath)) {
      current.add(key);
    }
    latched = current;
    return current;
  };
  return {
    // Why re-read: the other process (desktop or CLI) may have latched the host since.
    hydrate: async () => {
      load();
    },
    // Why never null: the file read is synchronous, so the answer is always known.
    isLatched: (hostPublicKeyB64) => (latched ?? load()).has(hostPublicKeyB64),
    latch: (hostPublicKeyB64) => {
      const current = latched ?? load();
      if (!hostPublicKeyB64 || current.has(hostPublicKeyB64)) {
        return;
      }
      current.add(hostPublicKeyB64);
      persist(filePath, load());
    },
    unlatch: (hostPublicKeyB64) => {
      const current = load();
      if (current.delete(hostPublicKeyB64)) {
        persist(filePath, current);
      }
    }
  };
}
function persist(filePath, hosts2) {
  if (!filePath) {
    return;
  }
  try {
    writeSecureJsonFile(filePath, { version: 1, hosts: [...hosts2].slice(-MAX_LATCHED_HOSTS) });
  } catch (error) {
    console.warn("[remote-runtime] Could not save the E2EE v2 host list:", error);
  }
}
function readLatchedHosts(filePath) {
  if (!filePath || !existsSync2(filePath)) {
    return [];
  }
  try {
    const parsed = JSON.parse(
      readNodeFileSyncWithinLimit(filePath, MAX_FILE_BYTES).buffer.toString("utf8")
    );
    const hosts2 = typeof parsed === "object" && parsed !== null && "hosts" in parsed ? parsed.hosts : null;
    return Array.isArray(hosts2) ? hosts2.filter(
      (key) => typeof key === "string" && key.length > 0 && key.length <= MAX_HOST_KEY_LENGTH
    ) : [];
  } catch {
    return [];
  }
}

// src/shared/remote-runtime/remote-runtime-memory-limits.ts
var REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES = 4 * 1024 * 1024;
var REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES = 1024 * 1024;
var REMOTE_RUNTIME_MAX_SEALING_OVERHEAD_BYTES = 128;
var REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES = Math.floor(REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES / 4) * 3 - REMOTE_RUNTIME_MAX_SEALING_OVERHEAD_BYTES;
var REMOTE_RUNTIME_MAX_FILE_WRITE_CONTENT_BYTES = 720 * 1024;
var REMOTE_RUNTIME_MAX_WEBSOCKET_FRAME_BYTES = 8 * 1024 * 1024 + 64;
var REMOTE_RUNTIME_MAX_SUBSCRIPTIONS = 256;
var REMOTE_RUNTIME_MAX_SUBSCRIPTION_PARAM_BYTES = 1024 * 1024;
var REMOTE_RUNTIME_MAX_RETAINED_SUBSCRIPTION_BYTES = 16 * 1024 * 1024;
var REMOTE_RUNTIME_MAX_PENDING_REQUESTS = 256;
var REMOTE_RUNTIME_MAX_PENDING_RPC_BYTES = 32 * 1024 * 1024;
var REMOTE_RUNTIME_MAX_PROCESS_PENDING_REQUESTS = REMOTE_RUNTIME_MAX_PENDING_REQUESTS * 2;
var REMOTE_RUNTIME_MAX_PROCESS_PENDING_RPC_BYTES = REMOTE_RUNTIME_MAX_PENDING_RPC_BYTES * 2;
var REMOTE_RUNTIME_MAX_READY_WAITERS = REMOTE_RUNTIME_MAX_PENDING_REQUESTS + REMOTE_RUNTIME_MAX_SUBSCRIPTIONS;
var REMOTE_RUNTIME_MAX_OUTBOUND_BINARY_FRAME_BYTES = 8 * 1024 * 1024;
var REMOTE_RUNTIME_E2EE_V2_FRAME_OVERHEAD_BYTES = 82;
var REMOTE_RUNTIME_MAX_OUTBOUND_BINARY_PAYLOAD_BYTES = REMOTE_RUNTIME_MAX_OUTBOUND_BINARY_FRAME_BYTES - REMOTE_RUNTIME_E2EE_V2_FRAME_OVERHEAD_BYTES;
function serializeRemoteRuntimePayload(value, maxBytes = REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES) {
  try {
    return stringifyJsonWithinByteLimit(value, maxBytes).serialized;
  } catch (error) {
    if (error instanceof JsonStringifyByteLimitError) {
      throw new RemoteRuntimeClientError(
        "invalid_argument",
        `Remote runtime JSON payload exceeds ${maxBytes} bytes.`
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new RemoteRuntimeClientError(
      "invalid_argument",
      `Remote runtime JSON payload could not be serialized: ${message}`
    );
  }
}
function serializeRemoteRuntimeRpcRequest(args) {
  return serializeRemoteRuntimePayload(
    {
      id: args.requestId,
      ...args.idlePassive ? { idlePassive: true } : {},
      ...args.binaryChannel === void 0 ? {} : { binaryChannel: args.binaryChannel },
      deviceToken: args.deviceToken,
      method: args.method,
      params: args.params,
      orchestrationCapability: args.envelope?.orchestrationCapability,
      orchestrationContractVersion: args.envelope?.orchestrationContractVersion,
      orchestrationRequestId: args.envelope?.orchestrationRequestId,
      orchestrationPeerRun: args.envelope?.orchestrationPeerRun,
      compatibilityInvocationId: args.envelope?.compatibilityInvocationId,
      orchestrationCompatibilityEvidence: args.envelope?.orchestrationCompatibilityEvidence,
      ...args.envelope?.executionHost ? { executionHost: args.envelope.executionHost } : {}
    },
    args.maxBytes
  );
}
function retainedRemoteRuntimeJsonStringBytes(value) {
  return value.length * 3;
}
function isRemoteRuntimeBinaryFrameWithinLimit(bytes) {
  return bytes.byteLength <= REMOTE_RUNTIME_MAX_OUTBOUND_BINARY_PAYLOAD_BYTES;
}

// src/shared/remote-runtime/protocol/runtime-binary-channel.ts
var BINARY_CHANNEL_HEADER_BYTES = 8;
var MAX_CLIENT_CHANNEL_PAYLOAD_BYTES = REMOTE_RUNTIME_MAX_INBOUND_FRAME_BYTES - REMOTE_RUNTIME_MAX_SEALING_OVERHEAD_BYTES - BINARY_CHANNEL_HEADER_BYTES;
var MAX_HOST_CHANNEL_PAYLOAD_BYTES = REMOTE_RUNTIME_MAX_OUTBOUND_BINARY_PAYLOAD_BYTES - BINARY_CHANNEL_HEADER_BYTES;

// src/shared/remote-runtime/control/remote-runtime-shared-control-binary-channels.ts
var EMPTY = new Uint8Array();

// src/shared/remote-runtime/rpc/runtime-rpc-envelope.ts
import * as z10 from "zod";
var MetaSuccess = lazyZodSchema(
  () => z10.object({
    runtimeId: z10.string()
  }).strip()
);
var MetaFailure = lazyZodSchema(
  () => z10.object({
    runtimeId: z10.union([z10.string(), z10.null()])
  }).strip().optional()
);
var Success = lazyZodSchema(
  () => z10.object({
    id: z10.string(),
    ok: z10.literal(true),
    result: z10.unknown(),
    _meta: MetaSuccess
  }).strip()
);
var Failure = lazyZodSchema(
  () => z10.object({
    id: z10.string(),
    ok: z10.literal(false),
    error: z10.object({
      code: z10.string(),
      message: z10.string(),
      data: z10.unknown().optional()
    }).strip(),
    _meta: MetaFailure
  }).strip()
);
var Keepalive = lazyZodSchema(
  () => z10.object({
    _keepalive: z10.literal(true)
  }).strip()
);
var RuntimeRpcEnvelopeSchema = lazyZodSchema(() => z10.union([Success, Failure, Keepalive]));
var ExpectedRuntimeSourceSchema = lazyZodSchema(
  () => z10.object({
    sourceId: z10.string().min(1).max(4096),
    runtimeId: z10.string().min(1).max(4096)
  })
);
function isKeepaliveFrame(frame) {
  return typeof frame === "object" && frame !== null && "_keepalive" in frame && frame._keepalive === true;
}

// src/shared/json-stream/json-text-structure-limit.ts
var JsonTextStructureCapacityError = class extends Error {
  constructor(resource, limit) {
    super(
      resource === "structuralTokens" ? `JSON structure exceeds ${limit} tokens` : `JSON nesting exceeds ${limit} levels`
    );
    this.resource = resource;
    this.limit = limit;
    this.name = "JsonTextStructureCapacityError";
  }
  resource;
  limit;
};
function assertJsonTextStructureWithinLimits(content, limits) {
  new JsonTextStructureValidator(limits).consume(content);
}
var JsonTextStructureValidator = class {
  constructor(limits) {
    this.limits = limits;
    assertLimit(limits.structuralTokens);
    assertLimit(limits.nestingDepth);
  }
  limits;
  structuralTokens = 0;
  depth = 0;
  maximumDepth = 0;
  inString = false;
  escaped = false;
  consume(content) {
    let linearString = false;
    for (let index = 0; index < content.length; index += 1) {
      const character = content[index];
      if (this.inString) {
        if (this.escaped) {
          this.escaped = false;
          continue;
        }
        if (!linearString) {
          const quote = content.indexOf('"', index);
          const end = quote === -1 ? content.length : quote;
          let backslashes = 0;
          for (let at = end - 1; at >= index && content[at] === "\\"; at -= 1) {
            backslashes++;
          }
          if (quote === -1) {
            this.escaped = backslashes % 2 !== 0;
            return;
          }
          index = quote;
          if (backslashes % 2 === 0) {
            this.inString = false;
          } else {
            linearString = true;
          }
          continue;
        }
        if (character === "\\") {
          this.escaped = true;
        } else if (character === '"') {
          this.inString = false;
          linearString = false;
        }
        continue;
      }
      if (character === '"') {
        this.inString = true;
        continue;
      }
      if (!isStructuralToken(character)) {
        continue;
      }
      this.structuralTokens++;
      if (this.structuralTokens > this.limits.structuralTokens) {
        throw new JsonTextStructureCapacityError("structuralTokens", this.limits.structuralTokens);
      }
      if (character === "{" || character === "[") {
        this.depth++;
        this.maximumDepth = Math.max(this.maximumDepth, this.depth);
        if (this.depth > this.limits.nestingDepth) {
          throw new JsonTextStructureCapacityError("nestingDepth", this.limits.nestingDepth);
        }
      } else if (character === "}" || character === "]") {
        this.depth = Math.max(0, this.depth - 1);
      }
    }
  }
  usage() {
    return { structuralTokens: this.structuralTokens, nestingDepth: this.maximumDepth };
  }
};
function assertLimit(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("JSON structure limits must be non-negative safe integers");
  }
}
function isStructuralToken(character) {
  return character === "{" || character === "}" || character === "[" || character === "]" || character === "," || character === ":";
}

// src/shared/remote-runtime/requests/remote-runtime-request-frames.ts
var REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS = {
  structuralTokens: 256 * 1024,
  nestingDepth: 64
};
function parseRemoteRuntimeJsonText(content) {
  assertJsonTextStructureWithinLimits(content, REMOTE_RUNTIME_JSON_STRUCTURE_LIMITS);
  return JSON.parse(content);
}
function remoteRuntimeUnavailableError(message = "Remote Orca runtime closed the connection.") {
  return new RemoteRuntimeClientError("remote_runtime_unavailable", message);
}

// src/shared/remote-runtime/control/remote-runtime-one-link.ts
var links = /* @__PURE__ */ new Map();
function linkKey(connection) {
  return `${connection.endpoint}
${connection.hostPublicKeyB64}
${pairedRuntimeConnectionViewIdentity(connection)}`;
}
function remoteRuntimeOneLinkFor(connection) {
  return links.get(linkKey(connection))?.() ?? null;
}
async function sendRemoteRuntimeRequestOnOneLink(link, call) {
  let params = call.params;
  let statusSocket = null;
  if (call.validateStatus || call.requestSelection) {
    const status = await link.request(
      "status.get",
      void 0,
      call.timeoutMs,
      void 0,
      call.signal,
      { beforeSend: () => void (statusSocket = link.socketGeneration.peek()) }
    );
    call.validateStatus?.(status);
    if (call.requestSelection) {
      params = call.requestSelection.paramsForStatus(status.ok ? status.result : void 0);
    }
  }
  const sent = link.request(
    call.method,
    params,
    call.timeoutMs,
    call.envelope,
    call.signal,
    {
      prepareRequest: call.prepareRequest,
      prepareGuard: call.prepareGuard,
      responseTimeoutMs: call.responseTimeoutMs,
      beforeSend: () => {
        if (statusSocket !== null && link.socketGeneration.peek() !== statusSocket) {
          throw remoteRuntimeUnavailableError("Remote runtime connection changed before sending.");
        }
        call.requestSelection?.onDispatch?.();
      }
    }
  );
  return await sent;
}
function refuseRelayOnlyHostWithoutLink(connection) {
  const refusal = relayOnlyEndpointRefusal(connection.endpoint);
  if (refusal) {
    throw refusal;
  }
}

// src/shared/remote-runtime/requests/remote-runtime-request-own-socket.ts
import WebSocket from "../socket/deferred-web-socket.js";

// src/shared/concurrency/abort-signal-reason.ts
var normalizedAbortReasons = /* @__PURE__ */ new WeakMap();
function abortSignalReason(signal) {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  let reason = normalizedAbortReasons.get(signal);
  if (!reason) {
    reason = Object.assign(new Error("The operation was aborted."), { name: "AbortError" });
    normalizedAbortReasons.set(signal, reason);
  }
  return reason;
}
function throwIfSignalAborted(signal) {
  if (signal?.aborted) {
    throw abortSignalReason(signal);
  }
}

// src/shared/agent-session/agent-session-attachment-upload-stream.ts
var ATTACHMENT_STREAM_FRAME_BYTES = 256 * 1024;
var ATTACHMENT_STREAM_WINDOW_FRAMES = 8;
var ATTACHMENT_STREAM_WINDOW_BYTES = ATTACHMENT_STREAM_WINDOW_FRAMES * ATTACHMENT_STREAM_FRAME_BYTES;

// src/shared/agent-session/background-tasks/agent-session-background-task-child-views-capability.ts
var AGENT_SESSION_BACKGROUND_TASK_CHILD_VIEWS_CAPABILITY = "agent-session.background-task-child-views.v1";

// src/shared/agent-session/capabilities/agent-session-runtime-capabilities.ts
var AGENT_SESSION_BOUNDARY_RUNTIME_CAPABILITY = "agent-session.session-boundary.v1";
var AGENT_SESSION_TURN_ITEM_CAPABILITY = "agent-session.turn-item.v1";
var AGENT_SESSION_BACKGROUND_TASK_STOP_CAPABILITY = "agent-session.background-task-stop.v1";
var AGENT_SESSION_BACKGROUND_TASK_ROW_STOP_CAPABILITY = "agent-session.background-task-row-stop.v1";

// src/shared/automations/automation-runtime-capabilities.ts
var AUTOMATION_OWNER_FENCING_RUNTIME_CAPABILITY = "automation.owner-fencing.v1";
var AUTOMATION_CREATE_IDEMPOTENCY_RUNTIME_CAPABILITY = "automation.create-idempotency.v1";
var AUTOMATION_RUNTIME_CLIENT_CAPABILITIES = [
  AUTOMATION_OWNER_FENCING_RUNTIME_CAPABILITY,
  AUTOMATION_CREATE_IDEMPOTENCY_RUNTIME_CAPABILITY
];

// src/shared/workspace-attachments/workspace-attachment-capabilities.ts
var WORKTREE_LINKED_ITEMS_RUNTIME_CAPABILITY = "worktree.linked-items.v1";
var WORKTREE_LINKED_ITEMS_DELTA_RUNTIME_CAPABILITY = "worktree.linked-items-delta.v1";
var WORKSPACE_ATTACHMENT_RUNTIME_CAPABILITIES = [
  WORKTREE_LINKED_ITEMS_RUNTIME_CAPABILITY,
  WORKTREE_LINKED_ITEMS_DELTA_RUNTIME_CAPABILITY
];

// src/shared/sidebar-list/feed/sidebar-inputs-switch.ts
var ORCA_SIDEBAR_INPUTS_IS_MAIN = (
  // oxlint-disable-next-line unicorn/no-typeof-undefined -- undeclared outside electron-vite builds; a bare read throws.
  typeof ORCA_SIDEBAR_INPUTS !== "undefined" && ORCA_SIDEBAR_INPUTS === "main"
);

// src/shared/remote-runtime/protocol/worktree-runtime-capabilities.ts
var WORKTREE_RENAME_ERROR_DISMISS_RUNTIME_CAPABILITY = "worktree.rename-error-dismiss.v1";
var WORKTREE_AUTO_NAME_ACTIONS_RUNTIME_CAPABILITY = "worktree.auto-name-actions.v1";
var WORKTREE_OPEN_EXISTING_BRANCH_RUNTIME_CAPABILITY = "worktree.open-existing-branch.v1";
var WORKTREE_OPEN_EXISTING_BRANCH_V2_RUNTIME_CAPABILITY = "worktree.open-existing-branch.v2";
var WORKTREE_OPEN_EXISTING_BRANCH_V2_REQUEST_RUNTIME_CAPABILITY = "worktree.open-existing-branch.v2-request.v1";
var PROJECT_HOST_SETUP_RUNTIME_CAPABILITY = "project-host-setup.v1";
var PROJECT_HOST_SETUP_HOST_TARGET_RUNTIME_CAPABILITY = "project-host-setup.host-target.v1";
var WORKSPACE_RUN_CONTEXT_RUNTIME_CAPABILITY = "workspace-run-context.v1";
var WORKTREE_PROVISIONED_ROOT_RUNTIME_CAPABILITY = "worktree.provisioned-root.v1";
var WORKTREE_LINKED_WORK_ITEM_CONTEXT_RUNTIME_CAPABILITY = "worktree.linked-work-item-context.v1";
var WORKTREE_GITHUB_PR_SUPPRESSION_RUNTIME_CAPABILITY = "worktree.github-pr-suppression.v1";
var REPO_SEARCH_QUALIFIED_REFS_RUNTIME_CAPABILITY = "repo.search-qualified-refs.v1";
var REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY = "repo.search-canonical-refs.v1";
var FOLDER_WORKSPACE_PATH_STATUS_RUNTIME_CAPABILITY = "folder-workspace.path-status.v1";
var FOLDER_WORKSPACE_UNIQUE_ID_MUTATION_RUNTIME_CAPABILITY = "folder-workspace.unique-id-mutation.v1";
var WORKTREE_CREATE_IDEMPOTENCY_RUNTIME_CAPABILITY = "worktree.create-idempotency.v1";
var WORKTREE_CREATE_REPLAY_ONLY_RUNTIME_CAPABILITY = "worktree.create-replay-only.v1";
var WORKTREE_CREATE_HOST_OWNED_SETTINGS_RUNTIME_CAPABILITY = "worktree.create.host-owned-settings.v1";
var WORKTREE_REMOVE_BRANCH_POLICY_RUNTIME_CAPABILITY = "worktree.remove-branch-policy.v1";
var WORKTREE_ARCHIVE_FAILURE_BLOCKING_RUNTIME_CAPABILITY = "worktree.archive-failure-blocking.v1";
var WORKTREE_VISIBILITY_DEFAULTS_RUNTIME_CAPABILITY = "worktree.visibility-defaults.v1";
var WORKTREE_VISIBILITY_SOURCE_DEFAULTS_RUNTIME_CAPABILITY = "worktree.visibility-source-defaults.v1";
var WORKTREE_CLIENT_AUTOMATION_PROVENANCE_RUNTIME_CAPABILITY = "worktree.create.client-automation-provenance.v1";
var WORKTREE_CREATE_AGENT_OPTIONS_RUNTIME_CAPABILITY = "worktree.create-agent-options.v1";
var WORKTREE_CROSS_STORE_LINEAGE_RUNTIME_CAPABILITY = "worktree.lineage.crossMachine";
var WORKTREE_SET_FOLDER_PARENT_RUNTIME_CAPABILITY = "worktree.set.folder-parent.v1";
var WORKSPACE_SELECTOR_FOLDER_MATCH_RUNTIME_CAPABILITY = "workspace-selector.folder-match.v1";
var WORKTREE_RUN_APPROVED_SETUP_RUNTIME_CAPABILITY = "worktree.run-approved-setup.v1";
var WORKTREE_FOLDER_SETUP_RUNTIME_CAPABILITY = "worktree.folder-setup.v1";
var PROJECT_GROUP_FOLDER_SETUP_RUNTIME_CAPABILITY = "projectGroup.folder-setup.v1";
var PROJECT_GROUP_FOLDER_ARCHIVE_RUNTIME_CAPABILITY = "projectGroup.folder-archive.v1";
var WORKTREE_CREATE_EXACT_NAME_RUNTIME_CAPABILITY = "worktree.create.exact-name.v1";
var WORKTREE_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY = "worktree.rows-changed-event.v1";
var WORKTREE_RUNTIME_CAPABILITIES = [
  WORKTREE_CREATE_AGENT_OPTIONS_RUNTIME_CAPABILITY,
  WORKTREE_RENAME_ERROR_DISMISS_RUNTIME_CAPABILITY,
  WORKTREE_AUTO_NAME_ACTIONS_RUNTIME_CAPABILITY,
  WORKTREE_OPEN_EXISTING_BRANCH_RUNTIME_CAPABILITY,
  WORKTREE_OPEN_EXISTING_BRANCH_V2_RUNTIME_CAPABILITY,
  WORKTREE_OPEN_EXISTING_BRANCH_V2_REQUEST_RUNTIME_CAPABILITY,
  PROJECT_HOST_SETUP_RUNTIME_CAPABILITY,
  PROJECT_HOST_SETUP_HOST_TARGET_RUNTIME_CAPABILITY,
  WORKSPACE_RUN_CONTEXT_RUNTIME_CAPABILITY,
  WORKTREE_PROVISIONED_ROOT_RUNTIME_CAPABILITY,
  WORKTREE_LINKED_WORK_ITEM_CONTEXT_RUNTIME_CAPABILITY,
  ...WORKSPACE_ATTACHMENT_RUNTIME_CAPABILITIES,
  WORKTREE_GITHUB_PR_SUPPRESSION_RUNTIME_CAPABILITY,
  REPO_SEARCH_QUALIFIED_REFS_RUNTIME_CAPABILITY,
  FOLDER_WORKSPACE_PATH_STATUS_RUNTIME_CAPABILITY,
  FOLDER_WORKSPACE_UNIQUE_ID_MUTATION_RUNTIME_CAPABILITY,
  WORKTREE_CREATE_IDEMPOTENCY_RUNTIME_CAPABILITY,
  WORKTREE_CREATE_REPLAY_ONLY_RUNTIME_CAPABILITY,
  WORKTREE_CREATE_HOST_OWNED_SETTINGS_RUNTIME_CAPABILITY,
  WORKTREE_ARCHIVE_FAILURE_BLOCKING_RUNTIME_CAPABILITY,
  WORKTREE_REMOVE_BRANCH_POLICY_RUNTIME_CAPABILITY,
  WORKTREE_VISIBILITY_DEFAULTS_RUNTIME_CAPABILITY,
  WORKTREE_VISIBILITY_SOURCE_DEFAULTS_RUNTIME_CAPABILITY,
  WORKTREE_CLIENT_AUTOMATION_PROVENANCE_RUNTIME_CAPABILITY,
  WORKTREE_CROSS_STORE_LINEAGE_RUNTIME_CAPABILITY,
  WORKTREE_SET_FOLDER_PARENT_RUNTIME_CAPABILITY,
  WORKSPACE_SELECTOR_FOLDER_MATCH_RUNTIME_CAPABILITY,
  WORKTREE_RUN_APPROVED_SETUP_RUNTIME_CAPABILITY,
  WORKTREE_FOLDER_SETUP_RUNTIME_CAPABILITY,
  PROJECT_GROUP_FOLDER_SETUP_RUNTIME_CAPABILITY,
  PROJECT_GROUP_FOLDER_ARCHIVE_RUNTIME_CAPABILITY,
  WORKTREE_CREATE_EXACT_NAME_RUNTIME_CAPABILITY,
  ...ORCA_SIDEBAR_INPUTS_IS_MAIN ? [] : [WORKTREE_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY]
];

// src/shared/remote-runtime/protocol/session-tabs-runtime-capabilities.ts
var SESSION_TAB_CLOSE_INTENT_RUNTIME_CAPABILITY = "session-tabs.close-intent.v1";
var SESSION_TABS_AUTHORITATIVE_INVENTORY_RUNTIME_CAPABILITY = "session-tabs.authoritative-inventory.v1";

// src/shared/terminal/quick-commands/terminal-quick-command-capabilities.ts
var TERMINAL_QUICK_COMMANDS_RUNTIME_CAPABILITY = "terminal.quick-commands.v1";
var TERMINAL_QUICK_COMMAND_LONG_PROMPTS_RUNTIME_CAPABILITY = "terminal.quick-commands.long-prompts.v1";
var TERMINAL_QUICK_COMMAND_LARGE_LISTS_RUNTIME_CAPABILITY = "terminal.quick-commands.large-lists.v1";
var TERMINAL_QUICK_COMMAND_RUNTIME_CAPABILITIES = [
  TERMINAL_QUICK_COMMANDS_RUNTIME_CAPABILITY,
  TERMINAL_QUICK_COMMAND_LONG_PROMPTS_RUNTIME_CAPABILITY,
  TERMINAL_QUICK_COMMAND_LARGE_LISTS_RUNTIME_CAPABILITY
];

// src/shared/skills/capabilities/skill-install-capability.ts
var SKILL_INSTALL_RESULT_V2_CAPABILITY = "skills.install-result.v2";

// src/shared/agent-launch/contracts/agent-launch-runtime-capability.ts
var AGENT_LAUNCH_RUNTIME_CAPABILITY = "agent.launch.v2";

// src/shared/bot-runtime-capabilities.ts
var BOTS_ITEM_WAITING_CAPABILITY = "bots.item-waiting.v1";
var BOTS_PERSISTENT_NEEDS_YOU_CAPABILITY = "bots.persistent-needs-you.v1";
var ITEM_WAIT_ENDED_CAPABILITY = "items.wait-ended.v1";
var BOTS_ITEM_REASSIGN_CAPABILITY = "bots.item-reassign.v1";

// src/shared/remote-runtime/pairing/device-key-capability.ts
var E2EE_V2_TOKEN_CAPABILITIES_RUNTIME_CAPABILITY = "pairing.e2ee-v2-token-capabilities.v1";
var E2EE_V2_AES256GCM_RUNTIME_CAPABILITY = "pairing.e2ee-v2-aes256gcm.v1";

// src/shared/errors/errno-code.ts
var ERRNO_CODE_PATTERN = /^E[A-Z0-9]{1,15}$/;
function errnoCodeOrUnknown(error) {
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : null;
  return typeof code === "string" && ERRNO_CODE_PATTERN.test(code) ? code : "unknown";
}

// src/shared/file-write/staged-file-save.ts
var STAGED_FILE_SAVE_METHODS = {
  begin: "files.saveBegin",
  chunk: "files.saveChunk",
  commit: "files.saveCommit",
  abort: "files.saveAbort"
};
var STAGED_FILE_UPLOAD_METHODS = {
  begin: "files.uploadBegin",
  chunk: STAGED_FILE_SAVE_METHODS.chunk,
  commit: "files.uploadCommit",
  abort: STAGED_FILE_SAVE_METHODS.abort
};
var STAGED_FILE_SAVE_CHUNK_BYTES = 384 * 1024;
var STAGED_FILE_SAVE_LIMITS = {
  // The largest file the editor opens from a remote host (PAGED_REMOTE_FILE_MAX_BYTES); uploads share it.
  maxBytesPerSave: 50 * 1024 * 1024,
  maxSavesPerConnection: 2,
  maxBytesPerConnection: 100 * 1024 * 1024,
  maxSavesPerHost: 8,
  // A save no chunk has touched for this long is dropped with its temp.
  idleMs: 2 * 60 * 1e3
};

// src/shared/file-write/file-bytes-write.ts
var FILE_BYTES_WRITE_CHUNK_BYTES = 384 * 1024;

// src/shared/app-lifecycle/presence/desktop-client-presence.ts
var NOTIFICATIONS_DESKTOP_PRESENCE_RUNTIME_CAPABILITY = "notifications.desktop-presence.v1";
var DESKTOP_PRESENCE_REPORT_INTERVAL_MS = 3e4;
var DESKTOP_PRESENCE_TTL_MS = 3 * DESKTOP_PRESENCE_REPORT_INTERVAL_MS;

// src/shared/remote-runtime/pairing/delegated-mobile-device-contract.ts
import * as z11 from "zod";
var DELEGATED_MOBILE_DEVICES_RUNTIME_CAPABILITY = "pairing.delegated-mobile-devices.v1";
var DELEGATED_MOBILE_DEVICE_SYNC_ORIGIN_RUNTIME_CAPABILITY = "pairing.delegated-mobile-devices-origin.v1";
var DELEGATED_RUNTIME_DEVICES_RUNTIME_CAPABILITY = "pairing.delegated-runtime-devices.v1";
var DELEGATED_MOBILE_DEVICE_SYNC_MAX_PHONES = 32;
var DELEGATED_PHONE_NAME_MAX_CHARS = 128;
var DelegatedPhoneSchema = lazyZodSchema(
  () => z11.object({
    phoneKey: z11.string().min(1).max(128),
    name: z11.string().min(1).max(DELEGATED_PHONE_NAME_MAX_CHARS),
    // A paired desktop/web client relayed to this host; absent means a phone.
    scope: z11.literal("runtime").optional(),
    // A browser session of that client: the host marks its child so desktop-only gates refuse it.
    browser: z11.literal(true).optional()
  }).strict()
);
var DelegatedMobileDeviceSyncParamsSchema = lazyZodSchema(
  () => z11.object({
    phones: z11.array(DelegatedPhoneSchema).max(DELEGATED_MOBILE_DEVICE_SYNC_MAX_PHONES).refine((phones) => new Set(phones.map((phone) => phone.phoneKey)).size === phones.length, {
      message: "duplicate phoneKey"
    }),
    // The syncing desktop installation: only its phones are dropped, whichever row minted them.
    clientInstanceId: z11.string().min(1).max(128).optional()
  }).strict()
);

// src/shared/remote-runtime/pairing/delegated-phone-server-offer-contract.ts
import * as z12 from "zod";
var DELEGATED_PHONE_SERVER_OFFER_RUNTIME_CAPABILITY = "pairing.delegated-phone-server-offers.v1";
var DelegatedPhoneServerOfferParamsSchema = lazyZodSchema(
  () => z12.object({
    // Stamped by the relaying desktop from the phone's own pairing there; absent means LAN only.
    connectionMode: z12.enum(["automatic", "local-only"]).optional()
  }).strict()
);

// src/shared/remote-runtime/relay/mobile-desktop-relay-contract.ts
var MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY = "mobile.desktop-relay.v1";
var MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY = "mobile.relay-host-worktree-deltas.v1";
var MOBILE_RELAY_HOSTS_CHANGED_EVENT_RUNTIME_CAPABILITY = "mobile.relay-hosts-changed-event.v1";
var MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY = "mobile.relay-host-rows-changed-event.v1";
var MOBILE_RELAY_RUNTIME_CAPABILITIES = [
  DELEGATED_MOBILE_DEVICES_RUNTIME_CAPABILITY,
  DELEGATED_MOBILE_DEVICE_SYNC_ORIGIN_RUNTIME_CAPABILITY,
  DELEGATED_RUNTIME_DEVICES_RUNTIME_CAPABILITY,
  DELEGATED_PHONE_SERVER_OFFER_RUNTIME_CAPABILITY,
  MOBILE_DESKTOP_RELAY_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_WORKTREE_DELTAS_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOSTS_CHANGED_EVENT_RUNTIME_CAPABILITY,
  MOBILE_RELAY_HOST_ROWS_CHANGED_EVENT_RUNTIME_CAPABILITY
];

// src/shared/remote-runtime/protocol/mobile-runtime-capabilities.ts
var NOTIFICATIONS_REMOTE_PUSH_RUNTIME_CAPABILITY = "notifications.remote-push.v1";
var NOTIFICATIONS_PUSH_COVERAGE_RUNTIME_CAPABILITY = "notifications.push-coverage.v1";
var MOBILE_PROJECT_ADMISSION_RUNTIME_CAPABILITY = "mobile.project-admission.v1";
var MOBILE_CLONE_CANCEL_RUNTIME_CAPABILITY = "mobile.clone-cancel.v1";
var MOBILE_RUNTIME_CAPABILITIES = [
  "mobile.tasks.v1",
  MOBILE_PROJECT_ADMISSION_RUNTIME_CAPABILITY,
  MOBILE_CLONE_CANCEL_RUNTIME_CAPABILITY,
  NOTIFICATIONS_REMOTE_PUSH_RUNTIME_CAPABILITY,
  NOTIFICATIONS_DESKTOP_PRESENCE_RUNTIME_CAPABILITY,
  NOTIFICATIONS_PUSH_COVERAGE_RUNTIME_CAPABILITY,
  ...MOBILE_RELAY_RUNTIME_CAPABILITIES
];

// src/shared/github/attachments/image-attachment.ts
var GITHUB_IMAGE_ATTACHMENT_CAPABILITY = "github.image-attachments.v1";
var GITHUB_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

// src/shared/jira/jira-agent-capability.ts
var JIRA_AGENT_ACCESS_RUNTIME_CAPABILITY = "jira.agent-access.v1";

// src/shared/jira/jira-attachment-image.ts
var JIRA_IMAGE_CAPABILITY = "jira.attachment-images.v1";
var JIRA_IMAGE_MAX_BYTES = 8 * 1024 * 1024;
var JIRA_IMAGE_CHUNK_BYTES = 64 * 1024;

// src/shared/jira/jira-detail-capabilities.ts
var JIRA_ISSUE_SUMMARY_RUNTIME_CAPABILITY = "jira.issue-summary-generation.v1";
var JIRA_USER_FIELDS_RUNTIME_CAPABILITY = "jira.user-fields.v1";
var JIRA_TRANSITION_FIELDS_RUNTIME_CAPABILITY = "jira.transition-fields.v1";
var JIRA_CURRENT_SPRINT_RUNTIME_CAPABILITY = "jira.current-sprint.v1";
var JIRA_DETAIL_RUNTIME_CAPABILITIES = [
  JIRA_USER_FIELDS_RUNTIME_CAPABILITY,
  JIRA_IMAGE_CAPABILITY,
  JIRA_ISSUE_SUMMARY_RUNTIME_CAPABILITY
];

// src/shared/jira/jira-quick-filters.ts
var JIRA_STATUS_FILTER_RUNTIME_CAPABILITY = "jira.issue-list-statuses.v1";

// src/shared/jira/jira-saved-filter-capability.ts
var JIRA_SAVED_FILTER_RUNTIME_CAPABILITY = "jira.saved-filter-state.v1";

// src/shared/work-items/task-source-runtime-capabilities.ts
var TASK_SOURCE_CONTEXT_RUNTIME_CAPABILITY = "task-source-context.v1";
var GITHUB_CANONICAL_DETAILS_RUNTIME_CAPABILITY = "github.canonical-details.v1";
var GITHUB_EXACT_DETAILS_READ_INTENT_RUNTIME_CAPABILITY = "github.exact-details-read-intent.v1";
var GITHUB_ACCOUNT_EXPECTATION_RUNTIME_CAPABILITY = "github.account-expectation.v1";
var LINEAR_ISSUE_ATTRIBUTE_FILTER_RUNTIME_CAPABILITY = "linear.issue-attribute-filter.v1";
var JIRA_MOBILE_CONNECT_RUNTIME_CAPABILITY = "jira.mobile-connect.v1";
var TASK_SOURCE_RUNTIME_CAPABILITIES = [
  TASK_SOURCE_CONTEXT_RUNTIME_CAPABILITY,
  GITHUB_CANONICAL_DETAILS_RUNTIME_CAPABILITY,
  GITHUB_EXACT_DETAILS_READ_INTENT_RUNTIME_CAPABILITY,
  GITHUB_ACCOUNT_EXPECTATION_RUNTIME_CAPABILITY,
  GITHUB_IMAGE_ATTACHMENT_CAPABILITY,
  LINEAR_ISSUE_ATTRIBUTE_FILTER_RUNTIME_CAPABILITY,
  JIRA_TRANSITION_FIELDS_RUNTIME_CAPABILITY,
  JIRA_AGENT_ACCESS_RUNTIME_CAPABILITY,
  JIRA_CURRENT_SPRINT_RUNTIME_CAPABILITY,
  ...JIRA_DETAIL_RUNTIME_CAPABILITIES,
  JIRA_SAVED_FILTER_RUNTIME_CAPABILITY,
  JIRA_STATUS_FILTER_RUNTIME_CAPABILITY,
  JIRA_MOBILE_CONNECT_RUNTIME_CAPABILITY
];

// src/shared/terminal/runtime-policy/terminal-limit-policy.ts
var TERMINAL_LIMIT_RUNTIME_CAPABILITY = "terminal.limit-policy.v1";

// src/shared/text/utf8-byte-limits.ts
var MAX_UTF8_SCRATCH_BYTES = 1024 * 1024;
var utf8Encoder = new TextEncoder();
var utf8Scratch = new Uint8Array(0);

// src/shared/clipboard/clipboard-text.ts
var CLIPBOARD_TEXT_READ_MAX_BYTES = 16 * 1024 * 1024;
var CLIPBOARD_TEXT_WRITE_MAX_BYTES = 16 * 1024 * 1024;
var CLIPBOARD_TEXT_MEASURE_YIELD_CODE_UNITS = 256 * 1024;

// src/shared/terminal/input/terminal-input.ts
var TERMINAL_INPUT_CHUNK_MAX_BYTES = 16 * 1024;
var TERMINAL_INPUT_MAX_BYTES = 16 * 1024 * 1024;

// src/shared/terminal/input/terminal-ordered-input.ts
var TERMINAL_ORDERED_INPUT_CAPABILITY = "terminal.ordered-input.v1";
var TERMINAL_ORDERED_INPUT_MAX_BYTES = TERMINAL_INPUT_MAX_BYTES + 1024 * 1024;
var TERMINAL_ORDERED_INPUT_HOST_MAX_BYTES = 64 * 1024 * 1024;

// src/shared/program-status/protocol.ts
var PROGRAM_STATUS_OSC_PREFIX = "\x1B]7501;";
var PROGRAM_STATUS_RUNTIME_CAPABILITY = "terminal.program-status.v1";
var PROGRAM_STATUS_STATES = ["idle", "working", "done", "blocked", "error"];
var PROGRAM_STATUS_KINDS = ["permission", "question", "auth"];
var PROGRAM_STATUS_QUERY_REPLY = `${PROGRAM_STATUS_OSC_PREFIX}?:states=${PROGRAM_STATUS_STATES.join(",")}:kinds=${PROGRAM_STATUS_KINDS.join(",")}\x1B\\`;
var utf8Decoder = new TextDecoder("utf-8", { fatal: true });

// src/shared/terminal/runtime-policy/terminal-runtime-capabilities.ts
var TERMINAL_QUERY_REPLY_INPUT_RUNTIME_CAPABILITY = "terminal.query-reply-input.v1";
var TERMINAL_PROMPT_DELIVERY_RUNTIME_CAPABILITY = "terminal.prompt-delivery.v1";
var TERMINAL_PAIRED_PARKING_RUNTIME_CAPABILITY = "terminal.paired-parking.v1";
var AGENT_STATUS_TURN_END_RUNTIME_CAPABILITY = "agent-status.turn-ended-at.v1";
var TERMINAL_SPAWN_INTENT_RUNTIME_CAPABILITY = "terminal.spawn-intent.v1";
var TERMINAL_CREATE_IDEMPOTENCY_RUNTIME_CAPABILITY = "terminal.create-idempotency.v2";
var TERMINAL_CREATE_SHELL_SELECTION_RUNTIME_CAPABILITY = "terminal.create-shell-selection.v1";
var TERMINAL_SPLIT_RETRY_RUNTIME_CAPABILITY = "terminal.split-retry.v1";
var TERMINAL_SEND_APPROVAL_GUARD_RUNTIME_CAPABILITY = "terminal.send-approval-guard.v1";
var TERMINAL_RUNTIME_CAPABILITIES = [
  TERMINAL_ORDERED_INPUT_CAPABILITY,
  TERMINAL_LIMIT_RUNTIME_CAPABILITY,
  "terminal.binary-stream.v1",
  PROGRAM_STATUS_RUNTIME_CAPABILITY,
  "terminal.multiplex.v1",
  TERMINAL_QUERY_REPLY_INPUT_RUNTIME_CAPABILITY,
  TERMINAL_PROMPT_DELIVERY_RUNTIME_CAPABILITY,
  TERMINAL_PAIRED_PARKING_RUNTIME_CAPABILITY,
  AGENT_STATUS_TURN_END_RUNTIME_CAPABILITY,
  TERMINAL_SPAWN_INTENT_RUNTIME_CAPABILITY,
  ...TERMINAL_QUICK_COMMAND_RUNTIME_CAPABILITIES,
  TERMINAL_CREATE_IDEMPOTENCY_RUNTIME_CAPABILITY,
  TERMINAL_CREATE_SHELL_SELECTION_RUNTIME_CAPABILITY,
  TERMINAL_SPLIT_RETRY_RUNTIME_CAPABILITY,
  TERMINAL_SEND_APPROVAL_GUARD_RUNTIME_CAPABILITY
];

// src/shared/remote-runtime/protocol/protocol-version.ts
var RUNTIME_PROTOCOL_VERSION = 3;
var MIN_COMPATIBLE_RUNTIME_SERVER_VERSION = 2;
var NATIVE_REMOTE_RUNTIME_CLIENT_CAPABILITIES = [
  SESSION_TAB_CLOSE_INTENT_RUNTIME_CAPABILITY,
  AGENT_SESSION_BOUNDARY_RUNTIME_CAPABILITY,
  WORKTREE_VISIBILITY_DEFAULTS_RUNTIME_CAPABILITY,
  WORKTREE_VISIBILITY_SOURCE_DEFAULTS_RUNTIME_CAPABILITY,
  WORKTREE_GITHUB_PR_SUPPRESSION_RUNTIME_CAPABILITY,
  REPO_SEARCH_QUALIFIED_REFS_RUNTIME_CAPABILITY,
  REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY,
  ...AUTOMATION_RUNTIME_CLIENT_CAPABILITIES,
  AGENT_LAUNCH_RUNTIME_CAPABILITY
];

// src/shared/worktree/metadata/workspace-unread-raise-capability.ts
var WORKSPACE_UNREAD_HOST_RAISES_CAPABILITY = "workspace-unread.host-raises.v1";

// src/shared/google/google-connect-types.ts
var GOOGLE_TRIGGERS_RUNTIME_CAPABILITY = "google.triggers.v1";

// src/shared/remote-runtime/e2ee/paired-e2ee-compressed-frame.ts
var COMPRESSED_FRAMES_CLIENT_CAPABILITY = "transport.compressed-frames.v1";
function compressedFramesDisabled() {
  return typeof process !== "undefined" && process.env?.ORCA_DISABLE_MOBILE_COMPRESSED_FRAMES === "1";
}
var COMPRESSED_FRAME_KIND = 122;
var COMPRESSED_FRAME_HEADER_BYTES = 6;
var PAYLOAD_KIND_BYTES = { text: 1, binary: 2 };
function readCompressedFrame(frame) {
  if (frame.byteLength < COMPRESSED_FRAME_HEADER_BYTES || frame[0] !== COMPRESSED_FRAME_KIND) {
    return null;
  }
  const payloadKind = frame[1] === PAYLOAD_KIND_BYTES.text ? "text" : frame[1] === PAYLOAD_KIND_BYTES.binary ? "binary" : null;
  if (!payloadKind) {
    return null;
  }
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  return {
    payloadKind,
    inflatedByteLength: view.getUint32(2, true),
    gzipped: frame.subarray(COMPRESSED_FRAME_HEADER_BYTES)
  };
}
function inflateCompressedFrame(frame, codec) {
  const compressed = readCompressedFrame(frame);
  if (!compressed) {
    return null;
  }
  const { payloadKind, inflatedByteLength, gzipped } = compressed;
  const maxBytes = payloadKind === "text" ? REMOTE_RUNTIME_MAX_OUTBOUND_JSON_BYTES : REMOTE_RUNTIME_MAX_OUTBOUND_BINARY_FRAME_BYTES;
  if (inflatedByteLength > maxBytes) {
    throw new Error(`Compressed frame claims ${inflatedByteLength} bytes`);
  }
  const bytes = codec.gunzip(gzipped, inflatedByteLength + 1);
  if (bytes.byteLength !== inflatedByteLength) {
    throw new Error("Compressed frame inflated to an unexpected length");
  }
  return payloadKind === "binary" ? { kind: "binary", bytes } : { kind: "text", text: codec.decodeUtf8(bytes) };
}

// src/shared/remote-runtime/remote-runtime-client-capabilities.ts
function remoteRuntimeClientCapabilities(additionalCapabilities = []) {
  return Array.from(
    /* @__PURE__ */ new Set([
      AGENT_SESSION_BACKGROUND_TASK_STOP_CAPABILITY,
      AGENT_SESSION_BACKGROUND_TASK_ROW_STOP_CAPABILITY,
      // Reads Gmail and Calendar automation rules without crashing.
      GOOGLE_TRIGGERS_RUNTIME_CAPABILITY,
      AGENT_SESSION_BACKGROUND_TASK_CHILD_VIEWS_CAPABILITY,
      AGENT_SESSION_TURN_ITEM_CAPABILITY,
      SESSION_TAB_CLOSE_INTENT_RUNTIME_CAPABILITY,
      SESSION_TABS_AUTHORITATIVE_INVENTORY_RUNTIME_CAPABILITY,
      AGENT_SESSION_BOUNDARY_RUNTIME_CAPABILITY,
      SKILL_INSTALL_RESULT_V2_CAPABILITY,
      WORKTREE_GITHUB_PR_SUPPRESSION_RUNTIME_CAPABILITY,
      WORKTREE_VISIBILITY_DEFAULTS_RUNTIME_CAPABILITY,
      WORKTREE_VISIBILITY_SOURCE_DEFAULTS_RUNTIME_CAPABILITY,
      AUTOMATION_OWNER_FENCING_RUNTIME_CAPABILITY,
      REPO_SEARCH_QUALIFIED_REFS_RUNTIME_CAPABILITY,
      REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY,
      TERMINAL_QUICK_COMMAND_LONG_PROMPTS_RUNTIME_CAPABILITY,
      TERMINAL_QUICK_COMMAND_LARGE_LISTS_RUNTIME_CAPABILITY,
      // Reads Waiting items; without it the host shows them as In progress.
      BOTS_ITEM_WAITING_CAPABILITY,
      BOTS_PERSISTENT_NEEDS_YOU_CAPABILITY,
      // Draws items' wait_ended events; without it the host leaves them out.
      ITEM_WAIT_ENDED_CAPABILITY,
      // Draws items' reassigned events on paired desktop/CLI; mobile gates separately until supported.
      BOTS_ITEM_REASSIGN_CAPABILITY,
      // Switch point: every desktop socket, browser hosting's included, leaves the unread flag to
      // a host that raises it.
      ...ORCA_SIDEBAR_INPUTS_IS_MAIN ? [WORKSPACE_UNREAD_HOST_RAISES_CAPABILITY] : [],
      // Every client sending this list inflates (desktop/CLI: remote-runtime-sealed-frame; mobile: its channel).
      ...compressedFramesDisabled() ? [] : [COMPRESSED_FRAMES_CLIENT_CAPABILITY],
      ...additionalCapabilities
    ])
  );
}

// src/shared/remote-runtime/remote-runtime-client-handshake.ts
function formatRemoteRuntimeCloseMessage(code, reason) {
  const suffixParts = [];
  if (code !== 1005 && code !== 1006) {
    suffixParts.push(String(code));
  }
  const reasonText = reason.toString().trim();
  if (reasonText) {
    suffixParts.push(reasonText);
  }
  return suffixParts.length > 0 ? `Remote Orca runtime closed the connection (${suffixParts.join(": ")}).` : "Remote Orca runtime closed the connection.";
}
function ignoreSettledRemoteRuntimeSocketError() {
}

// src/shared/remote-runtime/pairing/device-key-proof.ts
import nacl from "tweetnacl";
var DOMAIN = "orca-device-proof/v1";
var TRANSCRIPT_HASH_BYTES = 32;
function encodeDeviceProofMessage(purpose, transcriptHash) {
  if (transcriptHash.length !== TRANSCRIPT_HASH_BYTES) {
    throw new Error("device proof needs a 32-byte transcript hash");
  }
  const prefix = new TextEncoder().encode(`${DOMAIN}\0${purpose}\0`);
  const message = new Uint8Array(prefix.length + transcriptHash.length);
  message.set(prefix);
  message.set(transcriptHash, prefix.length);
  return message;
}

// src/shared/remote-runtime/e2ee/mobile-e2ee-v2-contract.ts
var MOBILE_E2EE_V2_PROTOCOL = "orca-mobile-e2ee";
var MOBILE_E2EE_V2_TRANSCRIPT_DOMAIN = "orca-mobile-e2ee/v2/transcript";
var BASE64URL_16_PATTERN2 = /^[A-Za-z0-9_-]{16}$/;
function validateMobileE2EEV2Handshake(helloValue, readyValue) {
  if (!isExactRecord(helloValue, [
    "type",
    "v",
    "clientPublicKeyB64",
    "clientNonceB64",
    "capabilities",
    "context"
  ]) || !isExactRecord(readyValue, [
    "type",
    "v",
    "desktopPublicKeyB64",
    "clientNonceB64",
    "desktopNonceB64",
    "selection",
    "context"
  ]) || helloValue.type !== "e2ee_hello" || helloValue.v !== 2 || readyValue.type !== "e2ee_ready" || readyValue.v !== 2 || !hasExactCapabilities(helloValue.capabilities) || !hasMatchingSelection(helloValue.capabilities, readyValue.selection) || readyValue.clientNonceB64 !== helloValue.clientNonceB64) {
    return null;
  }
  const helloContext = parseContext(helloValue.context);
  const readyContext = parseContext(readyValue.context);
  if (!helloContext || !readyContext || !contextsEqual(helloContext, readyContext)) {
    return null;
  }
  const clientPublicKey = decodeCanonicalBase64Bytes(helloValue.clientPublicKeyB64, 32);
  const desktopPublicKey = decodeCanonicalBase64Bytes(readyValue.desktopPublicKeyB64, 32);
  const clientNonce = decodeCanonicalBase64Bytes(helloValue.clientNonceB64, 32);
  const desktopNonce = decodeCanonicalBase64Bytes(readyValue.desktopNonceB64, 32);
  if (!clientPublicKey || !desktopPublicKey || !clientNonce || !desktopNonce) {
    return null;
  }
  return {
    hello: helloValue,
    ready: readyValue,
    clientPublicKey,
    desktopPublicKey,
    clientNonce,
    desktopNonce
  };
}
function encodeMobileE2EEV2Transcript(handshake) {
  const { hello, ready } = handshake;
  const contextFields = (prefix, ctx) => [
    [`${prefix}.context.protocol`, utf8(ctx.protocol)],
    [`${prefix}.context.initiator`, utf8(ctx.initiator)],
    [`${prefix}.context.responder`, utf8(ctx.responder)],
    [`${prefix}.context.transport`, utf8(ctx.transport)],
    [`${prefix}.context.relay-host-id`, utf8(ctx.relayHostId ?? "")]
  ];
  const fields = [
    ["domain", utf8(MOBILE_E2EE_V2_TRANSCRIPT_DOMAIN)],
    ["mobile-to-desktop.type", utf8(hello.type)],
    ["mobile-to-desktop.version", uint32(hello.v)],
    ["mobile-to-desktop.client-public-key", handshake.clientPublicKey],
    ["mobile-to-desktop.client-nonce", handshake.clientNonce],
    ["mobile-to-desktop.capabilities.framing", encodeNumberList(hello.capabilities.framing)],
    [
      "mobile-to-desktop.capabilities.payload-kinds",
      encodeStringList(hello.capabilities.payloadKinds)
    ]
  ];
  if (hello.capabilities.ciphers) {
    fields.push([
      "mobile-to-desktop.capabilities.ciphers",
      encodeStringList(hello.capabilities.ciphers)
    ]);
  }
  fields.push(
    ...contextFields("mobile-to-desktop", hello.context),
    ["desktop-to-mobile.type", utf8(ready.type)],
    ["desktop-to-mobile.version", uint32(ready.v)],
    ["desktop-to-mobile.desktop-public-key", handshake.desktopPublicKey],
    ["desktop-to-mobile.client-nonce-echo", handshake.clientNonce],
    ["desktop-to-mobile.desktop-nonce", handshake.desktopNonce],
    ["desktop-to-mobile.selection.framing", uint32(ready.selection.framing)],
    ["desktop-to-mobile.selection.payload-kinds", encodeStringList(ready.selection.payloadKinds)]
  );
  if (ready.selection.cipher) {
    fields.push(["desktop-to-mobile.selection.cipher", utf8(ready.selection.cipher)]);
  }
  fields.push(...contextFields("desktop-to-mobile", ready.context));
  return concatBytes(
    fields.map(
      ([name, value]) => concatBytes([uint32(utf8(name).length), utf8(name), uint32(value.length), value])
    )
  );
}
function parseContext(value) {
  if (!isRecord(value)) {
    return null;
  }
  const transport = value.transport;
  const keys = transport === "relay" ? ["protocol", "initiator", "responder", "transport", "relayHostId"] : ["protocol", "initiator", "responder", "transport"];
  if (!isExactRecord(value, keys)) {
    return null;
  }
  if (value.protocol !== MOBILE_E2EE_V2_PROTOCOL || value.initiator !== "mobile" || value.responder !== "desktop" || transport !== "direct" && transport !== "relay") {
    return null;
  }
  if (transport === "relay" && (typeof value.relayHostId !== "string" || !BASE64URL_16_PATTERN2.test(value.relayHostId))) {
    return null;
  }
  return value;
}
function isValidCipher(value) {
  return value === "xsalsa20-poly1305" || value === "aes-256-gcm";
}
function hasValidCiphers(value) {
  return Array.isArray(value) && value.length > 0 && value.length <= 2 && value.every(isValidCipher) && new Set(value).size === value.length;
}
function isTextBinaryPayloadKinds(value) {
  return Array.isArray(value) && value.length === 2 && value[0] === "text" && value[1] === "binary";
}
function hasExactCapabilities(value) {
  if (!isRecord(value)) {
    return false;
  }
  const hasCiphers = "ciphers" in value;
  return isExactRecord(
    value,
    hasCiphers ? ["framing", "payloadKinds", "ciphers"] : ["framing", "payloadKinds"]
  ) && Array.isArray(value.framing) && value.framing.length === 1 && value.framing[0] === 2 && isTextBinaryPayloadKinds(value.payloadKinds) && (!hasCiphers || hasValidCiphers(value.ciphers));
}
function hasMatchingSelection(capabilities, value) {
  const hasCiphers = capabilities.ciphers !== void 0;
  return isExactRecord(
    value,
    hasCiphers ? ["framing", "payloadKinds", "cipher"] : ["framing", "payloadKinds"]
  ) && value.framing === 2 && isTextBinaryPayloadKinds(value.payloadKinds) && (!hasCiphers || isValidCipher(value.cipher) && capabilities.ciphers.includes(value.cipher));
}
function contextsEqual(left, right) {
  return left.protocol === right.protocol && left.initiator === right.initiator && left.responder === right.responder && left.transport === right.transport && left.relayHostId === right.relayHostId;
}
function decodeCanonicalBase64Bytes(value, length) {
  if (typeof value !== "string" || value.length !== Math.ceil(length / 3) * 4 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    return null;
  }
  try {
    const binary = atob(value);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return bytes.length === length && encodeBase64(bytes) === value ? bytes : null;
  } catch {
    return null;
  }
}
function encodeBase64(bytes) {
  return btoa(String.fromCharCode(...bytes));
}
function encodeNumberList(values) {
  return concatBytes([uint32(values.length), ...values.map(uint32)]);
}
function encodeStringList(values) {
  return concatBytes([
    uint32(values.length),
    ...values.map((value) => {
      const bytes = utf8(value);
      return concatBytes([uint32(bytes.length), bytes]);
    })
  ]);
}
function uint32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, false);
  return bytes;
}
var TEXT_ENCODER = new TextEncoder();
var utf8 = (value) => TEXT_ENCODER.encode(value);
function concatBytes(parts) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
var isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
function isExactRecord(value, keys) {
  if (!isRecord(value)) {
    return false;
  }
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

// src/shared/remote-runtime/e2ee/mobile-e2ee-v2-framing.ts
import nacl2 from "tweetnacl";
var NONCE_LENGTH = 24;
var AES_GCM_IV_LENGTH = 12;
var AES_GCM_TAG_LENGTH = 16;
var SESSION_ID_LENGTH = 32;
var HEADER_LENGTH = SESSION_ID_LENGTH + 1 + 1 + 8;
var FRAME_VERSION = 2;
var MAX_COUNTER = (1n << 64n) - 1n;
function sealMobileE2EEV2Frame(args) {
  validateFrameInputs(args.key, args.sessionId, args.counter);
  if (args.cipher === "aes-256-gcm") {
    if (!args.sealAes256Gcm) {
      throw new Error("AES-256-GCM seal primitive is unavailable");
    }
    const iv = encodeAesGcmIv(args);
    const aad = encodeHeader(args);
    return args.sealAes256Gcm(args.payload, iv, args.key, aad);
  }
  const nonce = encodeNonce(args);
  const plaintext = new Uint8Array(HEADER_LENGTH + args.payload.length);
  writeHeader(plaintext, args);
  plaintext.set(args.payload, HEADER_LENGTH);
  const ciphertext = (args.sealSecretbox ?? nacl2.secretbox)(plaintext, nonce, args.key);
  const out = new Uint8Array(NONCE_LENGTH + ciphertext.length);
  out.set(nonce, 0);
  out.set(ciphertext, NONCE_LENGTH);
  return out;
}
function openMobileE2EEV2Frame(args) {
  validateFrameInputs(args.key, args.sessionId, args.expectedCounter);
  const expected = {
    sessionId: args.sessionId,
    direction: args.direction,
    payloadKind: args.payloadKind,
    counter: args.expectedCounter
  };
  if (args.cipher === "aes-256-gcm") {
    if (!args.openAes256Gcm || args.frame.length < AES_GCM_IV_LENGTH + AES_GCM_TAG_LENGTH) {
      return null;
    }
    const iv = encodeAesGcmIv(expected);
    if (!equalBytes(args.frame.subarray(0, AES_GCM_IV_LENGTH), iv)) {
      return null;
    }
    return args.openAes256Gcm(args.frame, iv, args.key, encodeHeader(expected));
  }
  if (args.frame.length < NONCE_LENGTH + nacl2.secretbox.overheadLength + HEADER_LENGTH) {
    return null;
  }
  const nonce = encodeNonce(expected);
  if (!equalBytes(args.frame.subarray(0, NONCE_LENGTH), nonce)) {
    return null;
  }
  const openSecretbox = args.openSecretbox ?? nacl2.secretbox.open;
  const plaintext = openSecretbox(args.frame.subarray(NONCE_LENGTH), nonce, args.key);
  if (!plaintext) {
    return null;
  }
  const header = encodeHeader(expected);
  if (!equalBytes(plaintext.subarray(0, HEADER_LENGTH), header)) {
    return null;
  }
  return plaintext.subarray(HEADER_LENGTH);
}
function writeHeader(target, args) {
  target.set(args.sessionId, 0);
  target[SESSION_ID_LENGTH] = directionByte(args.direction);
  target[SESSION_ID_LENGTH + 1] = payloadKindByte(args.payloadKind);
  writeUint64(target, SESSION_ID_LENGTH + 2, args.counter);
}
function encodeHeader(args) {
  const header = new Uint8Array(HEADER_LENGTH);
  writeHeader(header, args);
  return header;
}
function encodeNonce(args) {
  const nonce = new Uint8Array(NONCE_LENGTH);
  nonce.set(args.sessionId.subarray(0, 12), 0);
  nonce[12] = FRAME_VERSION;
  nonce[13] = directionByte(args.direction);
  nonce[14] = payloadKindByte(args.payloadKind);
  nonce[15] = 0;
  writeUint64(nonce, 16, args.counter);
  return nonce;
}
function encodeAesGcmIv(args) {
  const iv = new Uint8Array(AES_GCM_IV_LENGTH);
  iv[0] = args.sessionId[0];
  iv[1] = args.sessionId[1];
  iv[2] = FRAME_VERSION;
  iv[3] = directionByte(args.direction) << 1 | payloadKindByte(args.payloadKind);
  writeUint64(iv, 4, args.counter);
  return iv;
}
function directionByte(direction) {
  return direction === "mobile-to-desktop" ? 0 : 1;
}
function payloadKindByte(kind) {
  return kind === "text" ? 0 : 1;
}
function validateFrameInputs(key, sessionId, counter) {
  if (key.length !== nacl2.secretbox.keyLength) {
    throw new Error(`Invalid E2EE v2 key length: ${key.length}`);
  }
  if (sessionId.length !== SESSION_ID_LENGTH) {
    throw new Error(`Invalid E2EE v2 session ID length: ${sessionId.length}`);
  }
  if (counter < 0n || counter > MAX_COUNTER) {
    throw new Error(`Invalid E2EE v2 counter: ${counter}`);
  }
}
function writeUint64(target, offset, value) {
  let remaining = value;
  for (let index = 7; index >= 0; index--) {
    target[offset + index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
}
function equalBytes(left, right) {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

// src/shared/remote-runtime/e2ee/paired-e2ee-v2-client-session.ts
var TEXT_ENCODER2 = new TextEncoder();
var TEXT_DECODER = new TextDecoder();
var PairedE2EEV2ClientSession = class _PairedE2EEV2ClientSession {
  constructor(primitives, clientSecretKey, pinnedDesktopPublicKey, hello) {
    this.primitives = primitives;
    this.clientSecretKey = clientSecretKey;
    this.pinnedDesktopPublicKey = pinnedDesktopPublicKey;
    this.hello = hello;
  }
  primitives;
  clientSecretKey;
  pinnedDesktopPublicKey;
  hello;
  inboundCounter = 0n;
  outboundCounter = 0n;
  schedule = null;
  precomputedSharedSecret = null;
  cipher = "xsalsa20-poly1305";
  transcriptHashB64Value = null;
  static create(args) {
    const { primitives } = args;
    const keyPair = args.clientKeyPair ?? primitives.generateKeyPair();
    const clientNonce = args.clientNonce ?? primitives.randomBytes(32);
    if (clientNonce.length !== 32) {
      throw new Error(`Invalid client nonce length: ${clientNonce.length}`);
    }
    const offeredCiphers = args.ciphers && args.ciphers.length > 0 ? args.ciphers.filter(
      (cipher) => cipher !== "aes-256-gcm" || primitives.sealAes256Gcm !== void 0 && primitives.openAes256Gcm !== void 0
    ) : void 0;
    return new _PairedE2EEV2ClientSession(
      primitives,
      keyPair.secretKey,
      primitives.publicKeyFromBase64(args.desktopPublicKeyB64),
      {
        type: "e2ee_hello",
        v: 2,
        clientPublicKeyB64: primitives.publicKeyToBase64(keyPair.publicKey),
        clientNonceB64: primitives.encodeBase64(clientNonce),
        capabilities: {
          framing: [2],
          payloadKinds: ["text", "binary"],
          ...offeredCiphers && offeredCiphers.length > 0 ? { ciphers: offeredCiphers } : {}
        },
        context: {
          protocol: "orca-mobile-e2ee",
          initiator: "mobile",
          responder: "desktop",
          transport: args.transport,
          ...args.relayHostId ? { relayHostId: args.relayHostId } : {}
        }
      }
    );
  }
  // Precompute Curve25519 DH during the idle TCP/TLS/relay wait so acceptReady() only runs HKDF.
  precomputeSharedSecret() {
    this.precomputedSharedSecret ??= this.primitives.deriveSharedKey(
      this.clientSecretKey,
      this.pinnedDesktopPublicKey
    );
  }
  acceptReady(ready) {
    const handshake = validateMobileE2EEV2Handshake(this.hello, ready);
    if (!handshake || !equalBytes2(handshake.desktopPublicKey, this.pinnedDesktopPublicKey)) {
      return false;
    }
    const selectedCipher = handshake.ready.selection.cipher ?? "xsalsa20-poly1305";
    if (selectedCipher === "aes-256-gcm" && (!this.primitives.sealAes256Gcm || !this.primitives.openAes256Gcm)) {
      return false;
    }
    this.cipher = selectedCipher;
    const sharedSecret = this.precomputedSharedSecret ?? this.primitives.deriveSharedKey(this.clientSecretKey, this.pinnedDesktopPublicKey);
    this.precomputedSharedSecret = null;
    this.schedule = this.primitives.deriveV2KeySchedule({
      sharedSecret,
      transcript: encodeMobileE2EEV2Transcript(handshake),
      clientNonce: handshake.clientNonce,
      desktopNonce: handshake.desktopNonce
    });
    this.transcriptHashB64Value = this.primitives.encodeBase64(this.schedule.transcriptHash);
    return true;
  }
  get isReady() {
    return this.transcriptHashB64Value !== null;
  }
  get transcriptHashB64() {
    if (!this.transcriptHashB64Value) {
      throw new Error("E2EE v2 ready has not been accepted");
    }
    return this.transcriptHashB64Value;
  }
  openText(frameB64) {
    const frame = this.decodeCanonicalBase64(frameB64);
    if (!frame) {
      return null;
    }
    const plaintext = this.open(frame, "text");
    if (!plaintext) {
      return null;
    }
    return this.primitives.decodeUtf8 ? this.primitives.decodeUtf8(plaintext) : TEXT_DECODER.decode(plaintext);
  }
  openBinary(frame) {
    return this.open(frame, "binary");
  }
  sealText(plaintext) {
    return this.primitives.encodeBase64(this.seal(TEXT_ENCODER2.encode(plaintext), "text"));
  }
  sealBinary(plaintext) {
    return this.seal(plaintext, "binary");
  }
  open(frame, payloadKind) {
    if (!this.schedule) {
      return null;
    }
    const plaintext = openMobileE2EEV2Frame({
      frame,
      key: this.schedule.desktopToMobileKey,
      sessionId: this.schedule.sessionId,
      direction: "desktop-to-mobile",
      payloadKind,
      expectedCounter: this.inboundCounter,
      cipher: this.cipher,
      openSecretbox: this.primitives.openSecretbox,
      openAes256Gcm: this.primitives.openAes256Gcm
    });
    if (plaintext) {
      this.inboundCounter++;
    }
    return plaintext;
  }
  seal(plaintext, payloadKind) {
    if (!this.schedule) {
      throw new Error("E2EE v2 ready has not been accepted");
    }
    const frame = sealMobileE2EEV2Frame({
      payload: plaintext,
      key: this.schedule.mobileToDesktopKey,
      sessionId: this.schedule.sessionId,
      direction: "mobile-to-desktop",
      payloadKind,
      counter: this.outboundCounter,
      cipher: this.cipher,
      sealSecretbox: this.primitives.sealSecretbox,
      sealAes256Gcm: this.primitives.sealAes256Gcm
    });
    this.outboundCounter++;
    return frame;
  }
  decodeCanonicalBase64(value) {
    if (this.primitives.decodeCanonicalBase64) {
      return this.primitives.decodeCanonicalBase64(value);
    }
    try {
      const bytes = this.primitives.decodeBase64(value);
      return this.primitives.encodeBase64(bytes) === value ? bytes : null;
    } catch {
      return null;
    }
  }
};
function equalBytes2(left, right) {
  if (left.length !== right.length) {
    return false;
  }
  let difference = 0;
  for (let index = 0; index < left.length; index++) {
    difference |= left[index] ^ right[index];
  }
  return difference === 0;
}

// src/shared/remote-runtime/e2ee/paired-e2ee-client-handshake.ts
var PairedE2EEDowngradeError = class extends Error {
  constructor(stage) {
    super(`host is latched to E2EE v2; refusing legacy ${stage}`);
  }
};
function createPairedE2EEClientHandshake(args) {
  return args.framing === "v2" ? createV2Handshake(args) : createLegacyHandshake(args);
}
function createLegacyHandshake(args) {
  const { primitives } = args;
  const parseJson = args.parseJson ?? JSON.parse;
  const serializeJson = args.serializeJson ?? JSON.stringify;
  const mayUseLegacy = () => args.legacyGate?.mayUseLegacy() ?? true;
  const keyPair = args.clientKeyPair ?? primitives.generateKeyPair();
  const channel = createPairedE2EELegacyChannel(
    primitives,
    primitives.deriveSharedKey(
      keyPair.secretKey,
      primitives.publicKeyFromBase64(args.hostPublicKeyB64)
    )
  );
  return {
    framing: "legacy",
    channel,
    helloText: () => {
      if (!mayUseLegacy()) {
        throw new PairedE2EEDowngradeError("hello");
      }
      return JSON.stringify({
        type: "e2ee_hello",
        publicKeyB64: primitives.publicKeyToBase64(keyPair.publicKey)
      });
    },
    acceptReadyText: (frame) => {
      const ready = parseJsonOrUndefined(frame, parseJson);
      if (ready === void 0) {
        return "invalid";
      }
      if (readStringField(ready, "type") !== "e2ee_ready") {
        return "unexpected";
      }
      return mayUseLegacy() ? "accepted" : "downgrade_refused";
    },
    transcriptHashB64: () => null,
    sealAuth: async (credential, options) => {
      if (credential.kind !== "token" || credential.teammateView) {
        throw new Error("device-key credentials need E2EE v2");
      }
      if (!mayUseLegacy()) {
        throw new PairedE2EEDowngradeError("auth");
      }
      return channel.sealText(
        serializeJson({
          type: "e2ee_auth",
          deviceToken: credential.deviceToken,
          ...options?.clientCapabilities ? { clientCapabilities: options.clientCapabilities } : {}
        })
      );
    },
    classifyAuthReply: (plaintext) => {
      const reply = parseJsonOrUndefined(plaintext, parseJson);
      if (reply === void 0) {
        return { kind: "invalid" };
      }
      const type = readStringField(reply, "type");
      return type === "e2ee_authenticated" ? { kind: "authenticated" } : rejectedReply(reply);
    }
  };
}
function createPairedE2EELegacyChannel(primitives, sharedKey) {
  return {
    sealText: (plaintext) => primitives.sealLegacyText(plaintext, sharedKey),
    openText: (frame) => primitives.openLegacyText(frame, sharedKey),
    sealBinary: (plaintext) => primitives.sealLegacyBinary(plaintext, sharedKey),
    openBinary: (frame) => primitives.openLegacyBinary(frame, sharedKey)
  };
}
function createV2Handshake(args) {
  const parseJson = args.parseJson ?? JSON.parse;
  const serializeJson = args.serializeJson ?? JSON.stringify;
  if (!args.transport) {
    throw new Error("E2EE v2 handshake requires a transport context");
  }
  const session = PairedE2EEV2ClientSession.create({
    primitives: args.primitives,
    desktopPublicKeyB64: args.hostPublicKeyB64,
    transport: args.transport,
    relayHostId: args.relayHostId,
    ciphers: args.ciphers,
    clientKeyPair: args.clientKeyPair,
    clientNonce: args.clientNonce
  });
  const sealTokenAuth = (credential, options) => {
    const transcriptHashB64 = session.transcriptHashB64;
    const capabilities = args.v2TokenCapabilities ? options?.clientCapabilities : void 0;
    return session.sealText(
      serializeJson({
        ...pairedE2EEV2TokenAuth(transcriptHashB64, credential.deviceToken),
        ...capabilities && { clientCapabilities: capabilities },
        ...credential.teammateView && { teammateView: credential.teammateView }
      })
    );
  };
  const sealDeviceKeyAuth = (credential, deviceProofB64, options) => session.sealText(
    serializeJson({
      ...pairedE2EEV2DeviceKeyAuth(
        session.transcriptHashB64,
        credential.deviceId,
        deviceProofB64
      ),
      ...options?.clientCapabilities && { clientCapabilities: options.clientCapabilities },
      ...credential.teammateView && { teammateView: credential.teammateView }
    })
  );
  const sealSyncAuth = (credential, options) => credential.kind === "token" ? sealTokenAuth(credential, options) : "signProof" in credential ? sealDeviceKeyAuth(credential, credential.signProof(session.transcriptHashB64), options) : null;
  return {
    framing: "v2",
    channel: session,
    helloText: () => JSON.stringify(session.hello),
    precomputeSharedSecret: () => session.precomputeSharedSecret(),
    acceptReadyText: (frame) => {
      const ready = parseJsonOrUndefined(frame, parseJson);
      return ready === void 0 ? "invalid" : session.acceptReady(ready) ? "accepted" : "unexpected";
    },
    transcriptHashB64: () => session.isReady ? session.transcriptHashB64 : null,
    sealAuthSync: sealSyncAuth,
    sealAuth: async (credential, options) => {
      const syncFrame = sealSyncAuth(credential, options);
      if (syncFrame !== null) {
        return syncFrame;
      }
      if (credential.kind !== "device-key" || !("sign" in credential)) {
        throw new Error("Unsupported E2EE v2 credential");
      }
      const sig = await credential.sign(
        encodeDeviceProofMessage("auth", args.primitives.decodeBase64(session.transcriptHashB64))
      );
      return sealDeviceKeyAuth(credential, args.primitives.encodeBase64(sig), options);
    },
    classifyAuthReply: (plaintext) => {
      const reply = parseJsonOrUndefined(plaintext, parseJson);
      return reply === void 0 ? { kind: "invalid" } : classifyPairedE2EEV2AuthReply(reply, session.transcriptHashB64);
    }
  };
}
function pairedE2EEV2TokenAuth(transcriptHashB64, deviceToken) {
  return { type: "e2ee_auth", v: 2, transcriptHashB64, deviceToken };
}
function pairedE2EEV2DeviceKeyAuth(transcriptHashB64, deviceId, deviceProofB64) {
  return { type: "e2ee_auth", v: 2, transcriptHashB64, deviceId, deviceProofB64 };
}
function classifyPairedE2EEV2AuthReply(reply, transcriptHashB64) {
  const authenticated = isRecord2(reply) && Object.keys(reply).sort().join(",") === "transcriptHashB64,type,v" && reply.type === "e2ee_authenticated" && reply.v === 2 && reply.transcriptHashB64 === transcriptHashB64;
  return authenticated ? { kind: "authenticated" } : rejectedReply(reply);
}
function parseJsonOrUndefined(text, parseJson) {
  try {
    return parseJson(text);
  } catch {
    return void 0;
  }
}
function isRecord2(value) {
  return typeof value === "object" && value !== null;
}
function readStringField(value, field) {
  return isRecord2(value) && typeof value[field] === "string" ? value[field] : null;
}
function rejectedReply(reply) {
  const error = isRecord2(reply) ? reply.error : void 0;
  const errorDeviceId = readStringField(error, "deviceId");
  return {
    kind: "rejected",
    type: readStringField(reply, "type"),
    errorCode: readStringField(error, "code"),
    ...errorDeviceId ? { errorDeviceId } : {}
  };
}

// src/shared/remote-runtime/e2ee/paired-e2ee-framing-policy.ts
function createPairedE2EEFramingPolicy(hostPublicKeyB64, store) {
  void store.hydrate();
  let helloRefused = false;
  const mayUseLegacy = () => store.isLatched(hostPublicKeyB64) === false;
  return {
    // Legacy fallback is allowed only for never-v2 hosts refusing direct v2; otherwise it is a downgrade.
    framingForNextDial: () => helloRefused && mayUseLegacy() ? "legacy" : "v2",
    mayUseLegacy,
    helloRefusalIsAuthFailure: () => store.isLatched(hostPublicKeyB64) === true,
    noteV2Authenticated: () => {
      helloRefused = false;
      store.latch(hostPublicKeyB64);
    },
    noteV2HelloRefused: () => {
      helloRefused = true;
      void store.hydrate();
    }
  };
}

// src/shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives.ts
import { createCipheriv, createDecipheriv } from "node:crypto";
import nacl4 from "tweetnacl";

// src/shared/remote-runtime/e2ee/node/e2ee-crypto.ts
import nacl3 from "tweetnacl";
var MAX_E2EE_TEXT_PLAINTEXT_BYTES = 4 * 1024 * 1024;
var LEGACY_E2EE_FRAME_OVERHEAD_BYTES = nacl3.box.nonceLength + nacl3.box.overheadLength;
var MAX_E2EE_ENCRYPTED_BASE64_CHARACTERS = Math.ceil((MAX_E2EE_TEXT_PLAINTEXT_BYTES + LEGACY_E2EE_FRAME_OVERHEAD_BYTES) / 3) * 4;
function generateKeyPair() {
  return nacl3.box.keyPair();
}
function deriveSharedKey(ourSecretKey, peerPublicKey) {
  return nacl3.box.before(peerPublicKey, ourSecretKey);
}
function publicKeyFromBase64(b64) {
  if (b64.length > 44) {
    throw new Error("Invalid public key: encoded value is too large");
  }
  const key = Uint8Array.from(Buffer.from(b64, "base64"));
  if (key.length !== 32) {
    throw new Error(`Invalid public key: expected 32 bytes, got ${key.length}`);
  }
  return key;
}
function publicKeyToBase64(key) {
  return Buffer.from(key).toString("base64");
}
function encrypt(plaintext, sharedKey) {
  const messageBytes = new TextEncoder().encode(plaintext);
  return Buffer.from(encryptBytes(messageBytes, sharedKey)).toString("base64");
}
function decrypt(encrypted, sharedKey) {
  if (encrypted.length > MAX_E2EE_ENCRYPTED_BASE64_CHARACTERS) {
    return null;
  }
  const bundle = Uint8Array.from(Buffer.from(encrypted, "base64"));
  const plaintext = decryptBytes(bundle, sharedKey);
  return plaintext ? new TextDecoder().decode(plaintext) : null;
}
function encryptBytes(plaintext, sharedKey) {
  const nonce = nacl3.randomBytes(nacl3.box.nonceLength);
  const ciphertext = nacl3.box.after(plaintext, nonce, sharedKey);
  const bundle = new Uint8Array(nonce.length + ciphertext.length);
  bundle.set(nonce);
  bundle.set(ciphertext, nonce.length);
  return bundle;
}
function decryptBytes(bundle, sharedKey) {
  if (bundle.length < nacl3.box.nonceLength + nacl3.box.overheadLength) {
    return null;
  }
  const nonce = bundle.slice(0, nacl3.box.nonceLength);
  const ciphertext = bundle.slice(nacl3.box.nonceLength);
  const plaintext = nacl3.box.open.after(ciphertext, nonce, sharedKey);
  if (!plaintext) {
    return null;
  }
  return plaintext;
}

// src/shared/remote-runtime/e2ee/node/mobile-e2ee-v2-node-key-schedule.ts
import { createHash, hkdfSync } from "node:crypto";
var SALT_LABEL = new TextEncoder().encode("orca-mobile-e2ee/v2/salt\0");
var INFO_LABEL = new TextEncoder().encode("orca-mobile-e2ee/v2/session\0");
function deriveMobileE2EEV2KeySchedule(args) {
  requireLength(args.sharedSecret, 32, "shared secret");
  requireLength(args.clientNonce, 32, "client nonce");
  requireLength(args.desktopNonce, 32, "desktop nonce");
  const transcriptHash = sha256(args.transcript);
  const salt = sha256(concatBytes2([SALT_LABEL, args.clientNonce, args.desktopNonce]));
  const info = concatBytes2([INFO_LABEL, transcriptHash]);
  const expanded = new Uint8Array(hkdfSync("sha256", args.sharedSecret, salt, info, 96));
  return {
    mobileToDesktopKey: expanded.slice(0, 32),
    desktopToMobileKey: expanded.slice(32, 64),
    sessionId: expanded.slice(64, 96),
    transcriptHash
  };
}
function sha256(bytes) {
  return new Uint8Array(createHash("sha256").update(bytes).digest());
}
function concatBytes2(parts) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}
function requireLength(bytes, expected, label) {
  if (bytes.length !== expected) {
    throw new Error(`Invalid ${label}: expected ${expected} bytes, got ${bytes.length}`);
  }
}

// src/shared/remote-runtime/e2ee/node/paired-e2ee-node-primitives.ts
var TEXT_DECODER2 = new TextDecoder();
var BASE64_DECODE_TABLE = new Int8Array(128).fill(-1);
{
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let index = 0; index < alphabet.length; index++) {
    BASE64_DECODE_TABLE[alphabet.charCodeAt(index)] = index;
  }
}
function decodeNodeCanonicalBase64(value, maxEncodedCharacters) {
  const len = value.length;
  if (maxEncodedCharacters !== void 0 && len > maxEncodedCharacters || (len & 3) !== 0) {
    return null;
  }
  if (len === 0) {
    return new Uint8Array(0);
  }
  const padding = value.charCodeAt(len - 1) === 61 ? value.charCodeAt(len - 2) === 61 ? 2 : 1 : 0;
  const dataLen = len - padding;
  for (let index = 0; index < dataLen; index++) {
    const code = value.charCodeAt(index);
    if (code >= 128 || BASE64_DECODE_TABLE[code] < 0) {
      return null;
    }
  }
  if (padding > 0) {
    const lastSextet = BASE64_DECODE_TABLE[value.charCodeAt(dataLen - 1)];
    if ((lastSextet & (padding === 2 ? 15 : 3)) !== 0) {
      return null;
    }
  }
  const bytes = Buffer.from(value, "base64");
  return bytes.byteLength === (len >> 2) * 3 - padding ? bytes : null;
}
var AES_GCM_IV_LENGTH2 = 12;
var AES_GCM_TAG_LENGTH2 = 16;
function sealNodeAes256Gcm(plaintext, iv, key, aad) {
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const ciphertext = cipher.update(plaintext);
  cipher.final();
  const tag = cipher.getAuthTag();
  const out = new Uint8Array(AES_GCM_IV_LENGTH2 + AES_GCM_TAG_LENGTH2 + ciphertext.byteLength);
  out.set(iv, 0);
  out.set(tag, AES_GCM_IV_LENGTH2);
  out.set(ciphertext, AES_GCM_IV_LENGTH2 + AES_GCM_TAG_LENGTH2);
  return out;
}
function openNodeAes256Gcm(frame, iv, key, aad) {
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(frame.subarray(AES_GCM_IV_LENGTH2, AES_GCM_IV_LENGTH2 + AES_GCM_TAG_LENGTH2));
    const plaintext = decipher.update(frame.subarray(AES_GCM_IV_LENGTH2 + AES_GCM_TAG_LENGTH2));
    decipher.final();
    return new Uint8Array(plaintext.buffer, plaintext.byteOffset, plaintext.byteLength);
  } catch {
    return null;
  }
}
var NODE_PAIRED_E2EE_PRIMITIVES = {
  generateKeyPair,
  deriveSharedKey,
  randomBytes: (length) => nacl4.randomBytes(length),
  encodeBase64: (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64"),
  decodeBase64: (value) => {
    const buf = Buffer.from(value, "base64");
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  },
  decodeCanonicalBase64: decodeNodeCanonicalBase64,
  decodeUtf8: (bytes) => TEXT_DECODER2.decode(bytes),
  publicKeyFromBase64,
  publicKeyToBase64,
  sealLegacyText: encrypt,
  openLegacyText: decrypt,
  sealLegacyBinary: encryptBytes,
  openLegacyBinary: decryptBytes,
  sealAes256Gcm: sealNodeAes256Gcm,
  openAes256Gcm: openNodeAes256Gcm,
  deriveV2KeySchedule: deriveMobileE2EEV2KeySchedule
};

// src/shared/remote-runtime/remote-runtime-client-framing.ts
var V2_REFUSAL_MEMORY_MS = 30 * 6e4;
var UNSUPPORTED_HELLO_CLOSE_CODE = 4001;
var policies = /* @__PURE__ */ new Map();
var aes256GcmHosts = /* @__PURE__ */ new Set();
function observeRemoteRuntimeHostStatusCapabilities(hostPublicKeyB64, statusResult) {
  if (!hostPublicKeyB64 || !statusResult || typeof statusResult !== "object" || !("runtimeId" in statusResult) || typeof statusResult.runtimeId !== "string" || !("capabilities" in statusResult) || !Array.isArray(statusResult.capabilities)) {
    return;
  }
  if (statusResult.capabilities.includes(E2EE_V2_AES256GCM_RUNTIME_CAPABILITY)) {
    aes256GcmHosts.add(hostPublicKeyB64);
  } else {
    aes256GcmHosts.delete(hostPublicKeyB64);
  }
}
function framingPolicyFor(hostPublicKeyB64, store) {
  const now = Date.now();
  const existing = policies.get(hostPublicKeyB64);
  if (existing?.store === store && now - existing.createdAt < V2_REFUSAL_MEMORY_MS) {
    return existing.policy;
  }
  const policy = createPairedE2EEFramingPolicy(hostPublicKeyB64, store);
  policies.set(hostPublicKeyB64, { policy, store, createdAt: now });
  return policy;
}
function createRemoteRuntimeClientHandshake(hostPublicKeyB64, options = {}) {
  const store = remoteRuntimeE2EEV2HostLatchStore();
  const policy = framingPolicyFor(hostPublicKeyB64, store);
  const latched = store.isLatched(hostPublicKeyB64) === true;
  const framing = options.latchedHostCheck ? "legacy" : latched ? "v2" : options.probeV2 ? policy.framingForNextDial() : "legacy";
  const offeredAes256Gcm = framing === "v2" && aes256GcmHosts.has(hostPublicKeyB64);
  const handshake = createPairedE2EEClientHandshake({
    primitives: NODE_PAIRED_E2EE_PRIMITIVES,
    hostPublicKeyB64,
    framing,
    transport: "direct",
    ...offeredAes256Gcm ? { ciphers: ["aes-256-gcm", "xsalsa20-poly1305"] } : {},
    ...options.latchedHostCheck ? {} : { legacyGate: policy },
    v2TokenCapabilities: true,
    parseJson: parseRemoteRuntimeJsonText,
    serializeJson: serializeRemoteRuntimePayload
  });
  let readyAccepted = false;
  let authShapeRefused = false;
  return {
    ...handshake,
    observeStatusResult: (result) => observeRemoteRuntimeHostStatusCapabilities(hostPublicKeyB64, result),
    acceptReadyText: (frame) => {
      const verdict = handshake.acceptReadyText(frame);
      readyAccepted ||= verdict === "accepted";
      return verdict;
    },
    classifyAuthReply: (plaintext) => {
      const reply = handshake.classifyAuthReply(plaintext);
      if (handshake.framing === "v2" && reply.kind === "authenticated") {
        policy.noteV2Authenticated();
      }
      authShapeRefused ||= reply.kind === "rejected" && reply.errorCode === "bad_auth";
      return reply;
    },
    v2Refusal: (error) => {
      const helloRefused = !readyAccepted && error instanceof RemoteRuntimeClientError && error.closeCode === UNSUPPORTED_HELLO_CLOSE_CODE;
      if (handshake.framing !== "v2" || !helloRefused && !authShapeRefused) {
        return null;
      }
      if (offeredAes256Gcm && helloRefused) {
        aes256GcmHosts.delete(hostPublicKeyB64);
        return "cipher-fallback";
      }
      if (policy.helloRefusalIsAuthFailure()) {
        return "latched-host";
      }
      policy.noteV2HelloRefused();
      return policy.framingForNextDial() === "legacy" ? "older-host" : null;
    }
  };
}
async function withRemoteRuntimeFramingFallback(hostPublicKeyB64, dial) {
  const first = createRemoteRuntimeClientHandshake(hostPublicKeyB64, { probeV2: true });
  try {
    return await dial.attempt(first);
  } catch (error) {
    const refusal = dial.signal?.aborted ? null : first.v2Refusal(error);
    if (!refusal) {
      throw error;
    }
    if (refusal === "latched-host" && !await latchedHostPredatesV2Token(hostPublicKeyB64, dial)) {
      throw latchedHostRefusalError(error);
    }
  }
  return await dial.attempt(createRemoteRuntimeClientHandshake(hostPublicKeyB64, { probeV2: true }));
}
async function latchedHostPredatesV2Token(hostPublicKeyB64, dial) {
  let status;
  try {
    status = await dial.readStatus(
      createRemoteRuntimeClientHandshake(hostPublicKeyB64, { latchedHostCheck: true })
    );
  } catch (error) {
    if (isCredentialRefusal(error)) {
      throw error;
    }
    return false;
  }
  const capabilities = status.ok ? status.result.capabilities ?? [] : null;
  if (!capabilities || capabilities.includes(E2EE_V2_TOKEN_CAPABILITIES_RUNTIME_CAPABILITY)) {
    return false;
  }
  const store = remoteRuntimeE2EEV2HostLatchStore();
  store.unlatch(hostPublicKeyB64);
  framingPolicyFor(hostPublicKeyB64, store).noteV2HelloRefused();
  return true;
}
function latchedHostRefusalError(error) {
  const message = "This remote Orca runtime used newer encryption (E2EE v2) before and now refuses it. Update Orca on that host. If it is already up to date, something between this computer and the host is interfering with the connection.";
  return error instanceof RemoteRuntimeClientError ? new RemoteRuntimeClientError(error.code, message, {
    data: error.data,
    pairingStage: error.pairingStage,
    closeCode: error.closeCode
  }) : new Error(message);
}
function isCredentialRefusal(error) {
  return error instanceof RemoteRuntimeClientError && error.code === "unauthorized" && error.pairingStage === "access-grant";
}

// src/shared/remote-runtime/remote-runtime-connect-bound.ts
var REMOTE_RUNTIME_CONNECT_TIMEOUT_MS = 12e3;
var WS_HANDSHAKE_TIMEOUT_MESSAGE = "Opening handshake has timed out";
var REMOTE_RUNTIME_CONNECT_FAILURE_PHRASE = "Could not connect to the remote Orca runtime";
function remoteRuntimeConnectOptions(options, connectTimeoutMs) {
  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the empty default stands in for an absent TOptions; every property it could carry is optional, and the spread below is the only use.
    ...options ?? {},
    // Both ws and net treat zero as unbounded; reject invalid overrides.
    handshakeTimeout: typeof connectTimeoutMs === "number" && Number.isFinite(connectTimeoutMs) && connectTimeoutMs > 0 ? connectTimeoutMs : REMOTE_RUNTIME_CONNECT_TIMEOUT_MS
  };
}
var DISPLAYABLE_ENDPOINT_HOST_RE = /^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i;
function endpointForDisplay(endpoint) {
  try {
    const { protocol, host } = new URL(endpoint);
    return DISPLAYABLE_ENDPOINT_HOST_RE.test(host) ? `${protocol}//${host}` : "the paired endpoint";
  } catch {
    return "the paired endpoint";
  }
}
function isRemoteRuntimeConnectTimeout(error) {
  return error instanceof Error && error.message === WS_HANDSHAKE_TIMEOUT_MESSAGE;
}
function remoteRuntimeConnectFailureMessage(error, endpoint) {
  if (!isRemoteRuntimeConnectTimeout(error)) {
    return `${REMOTE_RUNTIME_CONNECT_FAILURE_PHRASE}.`;
  }
  return `${REMOTE_RUNTIME_CONNECT_FAILURE_PHRASE} at ${endpointForDisplay(endpoint)}: the host did not answer, so anything running on it is unverifiable.`;
}

// src/shared/remote-runtime/requests/remote-runtime-prepared-request-admission.ts
var processRequestAdmissions = /* @__PURE__ */ new Set();
function prepareRemoteRuntimeRequest(pendingRequests, serialize) {
  if (pendingRequests.size >= REMOTE_RUNTIME_MAX_PENDING_REQUESTS || processRequestAdmissions.size >= REMOTE_RUNTIME_MAX_PROCESS_PENDING_REQUESTS) {
    throw remoteRuntimeRequestBusyError();
  }
  const serializedRequest = serialize();
  const retainedBytes = retainedRemoteRuntimeJsonStringBytes(serializedRequest);
  let alreadyRetainedBytes = 0;
  for (const pending of pendingRequests.values()) {
    alreadyRetainedBytes += pending.preparedRequest?.retainedBytes ?? 0;
  }
  if (retainedBytes > REMOTE_RUNTIME_MAX_PENDING_RPC_BYTES - alreadyRetainedBytes) {
    throw remoteRuntimeRequestBusyError();
  }
  const releaseProcessAdmission = reserveProcessRequestAdmission(retainedBytes);
  if (!releaseProcessAdmission) {
    throw remoteRuntimeRequestBusyError();
  }
  return { retainedBytes, serializedRequest, releaseProcessAdmission };
}
function takeRemoteRuntimePreparedRequest(pending) {
  const prepared = pending.preparedRequest;
  if (!prepared || prepared.serializedRequest === null) {
    return null;
  }
  const serializedRequest = prepared.serializedRequest;
  prepared.serializedRequest = null;
  return serializedRequest;
}
function releaseRemoteRuntimePreparedRequest(pending) {
  const prepared = pending.preparedRequest;
  if (!prepared) {
    return;
  }
  prepared.serializedRequest = null;
  prepared.releaseProcessAdmission();
  prepared.retainedBytes = 0;
  pending.preparedRequest = null;
}
function remoteRuntimeRequestBusyError() {
  return new RemoteRuntimeClientError(
    "remote_runtime_busy",
    "Remote runtime request limit reached; retry after pending requests finish."
  );
}
function reserveProcessRequestAdmission(retainedBytes) {
  let alreadyRetainedBytes = 0;
  for (const admission2 of processRequestAdmissions) {
    alreadyRetainedBytes += admission2.retainedBytes;
  }
  if (processRequestAdmissions.size >= REMOTE_RUNTIME_MAX_PROCESS_PENDING_REQUESTS || retainedBytes > REMOTE_RUNTIME_MAX_PROCESS_PENDING_RPC_BYTES - alreadyRetainedBytes) {
    return null;
  }
  const admission = { retainedBytes };
  processRequestAdmissions.add(admission);
  return () => {
    admission.retainedBytes = 0;
    processRequestAdmissions.delete(admission);
  };
}

// src/shared/remote-runtime/e2ee/node/paired-e2ee-node-compressed-frame.ts
import { gunzipSync } from "node:zlib";
var utf82 = new TextDecoder();
var NODE_COMPRESSED_FRAME_CODEC = {
  // Why sync: frames must reach consumers in arrival order, and a level-1 member inflates in microseconds.
  gunzip: (gzipped, outputLimit) => {
    const bytes = gunzipSync(gzipped, { maxOutputLength: outputLimit });
    return bytes.byteLength === bytes.buffer.byteLength ? bytes : new Uint8Array(bytes);
  },
  decodeUtf8: (bytes) => utf82.decode(bytes)
};

// src/shared/remote-runtime/remote-runtime-sealed-frame.ts
function readSealedFrame(data, isBinary) {
  if (!isBinary) {
    return data.toString();
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return data instanceof ArrayBuffer ? new Uint8Array(data) : data;
}
function acceptSealedReady(handshake, frame) {
  return typeof frame === "string" ? handshake.acceptReadyText(frame) : "invalid";
}
var SEALED_FRAME_FAILURE_MESSAGES = {
  undecryptable: "Remote Orca runtime returned an undecryptable frame.",
  corrupt_compressed: "Remote Orca runtime returned a corrupt compressed frame.",
  unexpected_binary: "Remote Orca runtime returned an unexpected binary frame."
};
function openSealedFrame(handshake, frame) {
  if (typeof frame === "string") {
    const text = handshake.channel.openText(frame);
    return text === null ? failed("undecryptable") : { kind: "text", text };
  }
  const bytes = handshake.channel.openBinary(frame);
  if (!bytes) {
    return failed("undecryptable");
  }
  if (handshake.framing !== "v2") {
    return { kind: "binary", bytes };
  }
  try {
    return inflateCompressedFrame(bytes, NODE_COMPRESSED_FRAME_CODEC) ?? { kind: "binary", bytes };
  } catch {
    return failed("corrupt_compressed");
  }
}
function openSealedText(handshake, frame) {
  const opened = openSealedFrame(handshake, frame);
  if (opened.kind === "text") {
    return opened;
  }
  const failure = opened.kind === "binary" ? "unexpected_binary" : opened.failure;
  return { kind: "failed", message: SEALED_FRAME_FAILURE_MESSAGES[failure] };
}
function failed(failure) {
  return { kind: "failed", failure };
}

// counted-request-frames:router-frames
import { countedRequestFrameParse } from "../socket/counted-request-frames.js";
var parseRemoteRuntimeJsonText2 = countedRequestFrameParse(parseRemoteRuntimeJsonText);

// src/shared/remote-runtime/requests/remote-runtime-request-response-router.ts
var RemoteRuntimeRequestResponseRouter = class {
  constructor(options) {
    this.options = options;
    this.awaitingRequestId = options.statusRequestId ?? options.requestId;
    this.awaitingStatus = options.statusRequestId !== null;
  }
  options;
  state = "awaiting_ready";
  awaitingRequestId;
  awaitingStatus;
  get pairingStage() {
    return this.state === "awaiting_ready" ? "connect" : this.state === "awaiting_authenticated" ? "host-identity" : "runtime";
  }
  handleFrame(frame) {
    if (this.state === "awaiting_ready") {
      this.handleReadyFrame(frame);
      return;
    }
    const opened = openSealedText(this.options.handshake, frame);
    if (opened.kind === "failed") {
      this.options.finishError(
        new RemoteRuntimeClientError("invalid_runtime_response", opened.message, {
          pairingStage: this.state === "awaiting_authenticated" ? "host-identity" : this.pairingStage
        })
      );
      return;
    }
    const plaintext = opened.text;
    if (this.state === "awaiting_authenticated") {
      this.handleAuthenticatedFrame(plaintext);
      return;
    }
    this.handleRpcFrame(plaintext);
  }
  handleReadyFrame(frame) {
    const readyFrame = acceptSealedReady(this.options.handshake, frame);
    if (readyFrame !== "accepted") {
      this.options.finishError(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          readyFrame === "invalid" ? "Remote Orca runtime returned an invalid E2EE handshake frame." : "Remote Orca runtime returned an unexpected E2EE handshake frame.",
          { pairingStage: "host-identity" }
        )
      );
      return;
    }
    this.state = "awaiting_authenticated";
    void this.sendAuth();
  }
  async sendAuth() {
    let frame;
    try {
      frame = await this.options.sealAuth();
    } catch (error) {
      this.options.finishError(
        error instanceof Error ? error : new RemoteRuntimeClientError("runtime_error", String(error))
      );
      return;
    }
    if (!this.options.isSettled()) {
      this.options.send(frame);
    }
  }
  handleAuthenticatedFrame(plaintext) {
    const authenticated = this.options.handshake.classifyAuthReply(plaintext);
    if (authenticated.kind === "invalid") {
      this.options.finishError(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          "Remote Orca runtime returned an invalid E2EE auth frame.",
          { pairingStage: "host-identity" }
        )
      );
      return;
    }
    if (authenticated.kind !== "authenticated") {
      const code = authenticated.errorCode === "unauthorized" ? "unauthorized" : "invalid_runtime_response";
      this.options.finishError(
        new RemoteRuntimeClientError(code, "Remote Orca runtime rejected the pairing token.", {
          pairingStage: code === "unauthorized" ? "access-grant" : "host-identity"
        })
      );
      return;
    }
    this.state = "ready";
    if (this.options.serializedStatusRequest) {
      this.options.send(
        this.options.handshake.channel.sealText(this.options.serializedStatusRequest)
      );
      return;
    }
    this.options.sendRequestedRpc();
  }
  handleRpcFrame(plaintext) {
    let raw;
    try {
      raw = parseRemoteRuntimeJsonText2(plaintext);
    } catch {
      this.invalidResponse("Remote Orca runtime returned an invalid response frame.");
      return;
    }
    if (isKeepaliveFrame(raw)) {
      this.options.refreshTimeout();
      return;
    }
    const parsed = RuntimeRpcEnvelopeSchema.safeParse(raw);
    if (!parsed.success || "_keepalive" in parsed.data) {
      this.invalidResponse("Remote Orca runtime returned an invalid response frame.");
      return;
    }
    if (parsed.data.id !== this.awaitingRequestId) {
      this.invalidResponse("Remote Orca runtime returned a mismatched response id.");
      return;
    }
    if (this.awaitingStatus && this.options.validateStatus) {
      try {
        this.options.validateStatus(parsed.data);
      } catch (error) {
        this.options.finishError(
          error instanceof Error ? error : new RemoteRuntimeClientError("runtime_error", String(error))
        );
        return;
      }
      this.awaitingStatus = false;
      this.awaitingRequestId = this.options.requestId;
      this.options.refreshTimeout();
      if (parsed.data.ok) {
        this.options.handshake.observeStatusResult?.(parsed.data.result);
      }
      this.options.sendRequestedRpc(parsed.data.ok ? parsed.data.result : void 0);
      return;
    }
    this.options.finishResponse(parsed.data);
  }
  invalidResponse(message) {
    this.options.finishError(
      new RemoteRuntimeClientError("invalid_runtime_response", message, {
        pairingStage: "runtime"
      })
    );
  }
};

// src/shared/remote-runtime/requests/remote-runtime-request-preparation.ts
import { randomUUID } from "node:crypto";
function serializePreparedRemoteRuntimeRequest(serialize, params, envelope, prepareRequest) {
  if (!prepareRequest) {
    return serialize(params, envelope);
  }
  let measured;
  const selected = prepareRequest({
    params,
    envelope,
    measure: (candidateParams, candidateEnvelope) => {
      const serialized = serialize(candidateParams, candidateEnvelope);
      measured = { params: candidateParams, envelope: candidateEnvelope, serialized };
      return Buffer.byteLength(serialized, "utf8");
    }
  });
  return measured && measured.params === selected.params && measured.envelope === selected.envelope ? measured.serialized : serialize(selected.params, selected.envelope);
}
async function prepareCurrentRuntimeRequest(args) {
  for (; ; ) {
    const commit = await args.guard?.(args.connection);
    if (!args.current()) {
      return;
    }
    if (performance.now() >= args.deadline) {
      args.expire();
      return;
    }
    if (commit?.() !== false) {
      args.consume();
      return;
    }
  }
}
function prepareRuntimeSocketRequest(connection, method, params, envelope, prepareRequest, validateStatus, selectAfterStatus) {
  const requestId = randomUUID();
  const statusRequestId = validateStatus ? randomUUID() : null;
  const serializedStatusRequest = statusRequestId ? serializeRemoteRuntimePayload({
    id: statusRequestId,
    deviceToken: pairedRuntimeConnectionToken(connection),
    method: "status.get"
  }) : null;
  const prepare2 = (selectedParams) => prepareRemoteRuntimeRequest(
    /* @__PURE__ */ new Map(),
    () => serializePreparedRemoteRuntimeRequest(
      (selected, selectedEnvelope) => serializeRemoteRuntimeRpcRequest({
        requestId,
        deviceToken: pairedRuntimeConnectionToken(connection),
        method,
        params: selected,
        envelope: selectedEnvelope
      }),
      selectedParams,
      envelope,
      prepareRequest
    )
  );
  const pendingRequest = {
    preparedRequest: selectAfterStatus && serializedStatusRequest ? prepareRemoteRuntimeRequest(/* @__PURE__ */ new Map(), () => serializedStatusRequest) : prepare2(params)
  };
  return { requestId, statusRequestId, serializedStatusRequest, prepare: prepare2, pendingRequest };
}

// src/shared/concurrency/timer-delay.ts
var MAX_TIMER_DELAY_MS = 2147483647;
function isSafeTimerDelayMs(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIMER_DELAY_MS;
}

// src/shared/remote-runtime/requests/remote-runtime-request-own-socket.ts
async function sendRemoteRuntimeRequestOnOwnSocket(connection, method, params, timeoutMs, envelope, validateStatus, signal, clientCapabilities = [], requestSelection, prepareRequest, latchedHostCheck, prepareGuard, responseTimeoutMs) {
  throwIfSignalAborted(signal);
  if (!isSafeTimerDelayMs(timeoutMs) || !isSafeTimerDelayMs(responseTimeoutMs ?? timeoutMs)) {
    throw new RemoteRuntimeClientError(
      "invalid_argument",
      `Runtime request timeout must be an integer between 0 and ${MAX_TIMER_DELAY_MS}ms.`
    );
  }
  const { requestId, statusRequestId, serializedStatusRequest, prepare: prepare2, pendingRequest } = prepareRuntimeSocketRequest(
    connection,
    method,
    params,
    envelope,
    prepareRequest,
    Boolean(validateStatus),
    Boolean(requestSelection)
  );
  const attempt = (handshake) => new Promise((resolve, reject) => {
    let settled = false;
    let ws = null;
    let router;
    let keyedRequestUnsent = Boolean(envelope?.orchestrationRequestId);
    const cleanupSocketListeners = () => {
      signal?.removeEventListener("abort", onAbort);
      const socket = ws;
      if (!socket) {
        return;
      }
      socket.off("open", onOpen);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.off("message", onMessage);
      if (socket.readyState !== WebSocket.CLOSED) {
        socket.on("error", ignoreSettledRemoteRuntimeSocketError);
      }
    };
    let phaseTimeoutMs = timeoutMs;
    let deadline = performance.now() + timeoutMs;
    let timeout = setTimeout(onTimeout, timeoutMs);
    function onTimeout() {
      finishError(
        new RemoteRuntimeClientError(
          "runtime_timeout",
          "Timed out waiting for the remote Orca runtime to respond.",
          {
            pairingStage: router.pairingStage,
            data: keyedRequestUnsent ? { requestSent: false } : void 0
          }
        )
      );
    }
    function onAbort() {
      finishError(abortSignalReason(signal));
    }
    function refreshTimeout() {
      deadline = performance.now() + phaseTimeoutMs;
      const refreshableTimeout = timeout;
      if (typeof refreshableTimeout.refresh === "function") {
        refreshableTimeout.refresh();
        return;
      }
      clearTimeout(timeout);
      timeout = setTimeout(onTimeout, phaseTimeoutMs);
    }
    function startResponseWait() {
      if (responseTimeoutMs !== void 0) {
        phaseTimeoutMs = responseTimeoutMs;
        deadline = performance.now() + phaseTimeoutMs;
        clearTimeout(timeout);
        timeout = setTimeout(onTimeout, phaseTimeoutMs);
      }
    }
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      try {
        cleanupSocketListeners();
        void (result.ok ? ws?.close() : ws?.terminate());
      } catch {
      }
      if (result.ok === false) {
        reject(result.error);
      } else {
        resolve(result.response);
      }
    };
    const finishError = (error) => finish({ ok: false, error });
    const finishResponse = (response) => finish({ ok: true, response });
    let preparingSend = false;
    function sendRequestedRpc(status) {
      if (settled || preparingSend) {
        return;
      }
      preparingSend = true;
      startResponseWait();
      void sendPreparedRpc(status);
    }
    async function sendPreparedRpc(status) {
      try {
        if (requestSelection) {
          const selectedParams = requestSelection.paramsForStatus(status);
          releaseRemoteRuntimePreparedRequest(pendingRequest);
          pendingRequest.preparedRequest = prepare2(selectedParams);
        }
        await prepareCurrentRuntimeRequest({
          connection,
          guard: prepareGuard,
          current: () => !settled && !signal?.aborted && ws?.readyState === WebSocket.OPEN,
          deadline,
          expire: onTimeout,
          consume: () => {
            const request = takeRemoteRuntimePreparedRequest(pendingRequest);
            if (request === null) {
              throw new RemoteRuntimeClientError(
                "remote_runtime_unavailable",
                "Remote Orca runtime request was released before it could be sent."
              );
            }
            const frame = handshake.channel.sealText(request);
            requestSelection?.onDispatch?.();
            keyedRequestUnsent = false;
            ws?.send(frame);
          }
        });
      } catch (error) {
        finishError(error instanceof Error ? error : new Error(String(error)));
      }
    }
    router = new RemoteRuntimeRequestResponseRouter({
      handshake,
      sealAuth: () => handshake.sealAuth(connection.credential, {
        clientCapabilities: remoteRuntimeClientCapabilities(clientCapabilities)
      }),
      isSettled: () => settled,
      serializedStatusRequest,
      requestId,
      statusRequestId,
      validateStatus,
      send: (frame) => ws?.send(frame),
      sendRequestedRpc,
      refreshTimeout,
      finishError,
      finishResponse
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    const dial = () => {
      if (settled || signal?.aborted) {
        return;
      }
      try {
        ws = new WebSocket(
          connection.endpoint,
          remoteRuntimeConnectOptions({ maxPayload: REMOTE_RUNTIME_MAX_WEBSOCKET_FRAME_BYTES })
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return finishError(
          new RemoteRuntimeClientError("invalid_argument", `Invalid remote endpoint: ${message}`)
        );
      }
      ws.once("open", onOpen);
      ws.once("error", onError);
      ws.on("close", onClose);
      ws.on("message", onMessage);
    };
    if (prepareGuard) {
      const prepareDial = () => prepareCurrentRuntimeRequest({
        connection,
        guard: prepareGuard,
        current: () => !settled && !signal?.aborted,
        deadline,
        expire: onTimeout,
        consume: dial
      });
      void prepareDial().catch(
        (error) => finishError(error instanceof Error ? error : new Error(String(error)))
      );
    } else {
      dial();
    }
    function onOpen() {
      ws?.send(handshake.helloText());
    }
    function onError(error) {
      finishError(
        new RemoteRuntimeClientError(
          "remote_runtime_unavailable",
          remoteRuntimeConnectFailureMessage(error, connection.endpoint),
          { pairingStage: router.pairingStage }
        )
      );
    }
    function onClose(code, reason) {
      if (!settled) {
        finishError(
          new RemoteRuntimeClientError(
            "remote_runtime_unavailable",
            formatRemoteRuntimeCloseMessage(code, reason),
            { pairingStage: router.pairingStage, closeCode: code }
          )
        );
      }
    }
    function onMessage(data, isBinary) {
      if (settled) {
        return;
      }
      router.handleFrame(readSealedFrame(data, isBinary));
    }
  });
  const dialed = latchedHostCheck ? attempt(latchedHostCheck) : withRemoteRuntimeFramingFallback(connection.hostPublicKeyB64, {
    attempt,
    signal,
    readStatus: (handshake) => sendRemoteRuntimeRequestOnOwnSocket(
      connection,
      "status.get",
      void 0,
      timeoutMs,
      void 0,
      void 0,
      signal,
      clientCapabilities,
      void 0,
      void 0,
      handshake
    )
  });
  return await dialed.finally(() => releaseRemoteRuntimePreparedRequest(pendingRequest));
}

// src/shared/remote-runtime/requests/remote-runtime-request-socket.ts
async function sendRemoteRuntimeRequestOnSocket(connection, method, params, timeoutMs, envelope, validateStatus, signal, clientCapabilities = [], requestSelection, prepareRequest, latchedHostCheck, prepareGuard, responseTimeoutMs) {
  const oneLink = latchedHostCheck ? null : remoteRuntimeOneLinkFor(connection);
  if (oneLink) {
    signal?.throwIfAborted();
    return await sendRemoteRuntimeRequestOnOneLink(oneLink, {
      method,
      params,
      timeoutMs,
      envelope,
      validateStatus,
      signal,
      requestSelection,
      prepareRequest,
      prepareGuard,
      responseTimeoutMs
    });
  }
  refuseRelayOnlyHostWithoutLink(connection);
  return await sendRemoteRuntimeRequestOnOwnSocket(
    connection,
    method,
    params,
    timeoutMs,
    envelope,
    validateStatus,
    signal,
    clientCapabilities,
    requestSelection,
    prepareRequest,
    latchedHostCheck,
    prepareGuard,
    responseTimeoutMs
  );
}

// src/shared/remote-runtime/rpc/runtime-rpc-staged-reply.ts
import * as z13 from "zod";
var RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY = "rpc.staged-reply.v1";
var RUNTIME_RPC_REPLY_STAGED_CODE = "reply_staged";
var RUNTIME_RPC_REPLY_TOO_LARGE_CODE = "reply_too_large";
var RUNTIME_RPC_READ_STAGED_REPLY_METHOD = "rpc.readStagedReply";
var RUNTIME_RPC_MAX_STAGED_REPLY_BYTES = 64 * 1024 * 1024;
var RUNTIME_RPC_STAGED_REPLY_PART_CHARS = 1024 * 1024;
var RuntimeRpcStagedReplyHandleSchema = lazyZodSchema(
  () => z13.object({
    replyId: z13.string().min(1),
    length: z13.number().int().positive().max(RUNTIME_RPC_MAX_STAGED_REPLY_BYTES),
    // Surrogate-safe part offsets allow new clients to fetch non-final parts in parallel; older clients ignore it.
    partOffsets: z13.array(z13.number().int().nonnegative().max(RUNTIME_RPC_MAX_STAGED_REPLY_BYTES)).max(Math.ceil(RUNTIME_RPC_MAX_STAGED_REPLY_BYTES / RUNTIME_RPC_STAGED_REPLY_PART_CHARS) + 2).optional()
  })
);
var RuntimeRpcCallInPartsParamsSchema = lazyZodSchema(
  () => z13.object({
    method: z13.string().min(1),
    params: z13.unknown().optional()
  })
);
var RuntimeRpcReadStagedReplyParamsSchema = lazyZodSchema(
  () => z13.object({
    replyId: z13.string(),
    offset: z13.number().int().nonnegative()
  })
);

// src/shared/remote-runtime/requests/runtime-rpc-staged-reply-read.ts
var MAX_PARALLEL_STAGED_PARTS = 2;
var SLOW_STAGED_PART_BATCH_MS = 2e3;
async function readRuntimeRpcStagedReply(response, readPart, options = {}) {
  if (response.ok || response.error.code !== (options.code ?? RUNTIME_RPC_REPLY_STAGED_CODE)) {
    return response;
  }
  const parsedHandle = RuntimeRpcStagedReplyHandleSchema.safeParse(response.error.data);
  if (!parsedHandle.success) {
    throw invalidStagedReply();
  }
  const handle = parsedHandle.data;
  if (options.maxLength !== void 0 && handle.length > options.maxLength) {
    return {
      id: response.id,
      ok: false,
      error: {
        code: RUNTIME_RPC_REPLY_TOO_LARGE_CODE,
        message: "The result is larger than this client reads."
      },
      ...response._meta ? { _meta: response._meta } : {}
    };
  }
  const parts = [];
  let offset = 0;
  const knownOffsets = validatePartOffsets(handle.partOffsets, handle.length);
  if (knownOffsets && knownOffsets.length > 1) {
    const nonFinal = knownOffsets.slice(0, -1);
    let batchSize = 1;
    let cursor = 0;
    let shifted = false;
    while (cursor < nonFinal.length && !shifted) {
      const batch = nonFinal.slice(cursor, cursor + batchSize);
      cursor += batch.length;
      const startedAt = performance.now();
      const responses = await Promise.all(
        batch.map((partOffset) => readPart({ replyId: handle.replyId, offset: partOffset }))
      );
      const elapsedMs = performance.now() - startedAt;
      for (let index = 0; index < responses.length; index++) {
        const part = responses[index];
        const requestedOffset = batch[index];
        if (!part.ok) {
          return part;
        }
        if (requestedOffset !== offset) {
          shifted = true;
          break;
        }
        const text = part.result?.text;
        if (typeof text !== "string" || text.length === 0 || offset + text.length > handle.length) {
          throw invalidStagedReply();
        }
        parts.push(text);
        offset += text.length;
      }
      batchSize = elapsedMs >= SLOW_STAGED_PART_BATCH_MS ? 1 : MAX_PARALLEL_STAGED_PARTS;
    }
  }
  while (offset < handle.length) {
    const part = await readPart({ replyId: handle.replyId, offset });
    if (!part.ok) {
      return part;
    }
    const text = part.result?.text;
    if (typeof text !== "string" || text.length === 0 || offset + text.length > handle.length) {
      throw invalidStagedReply();
    }
    parts.push(text);
    offset += text.length;
  }
  let raw;
  try {
    raw = (options.parse ?? parseRemoteRuntimeJsonText)(parts.join(""));
  } catch {
    throw invalidStagedReply();
  }
  const parsed = RuntimeRpcEnvelopeSchema.safeParse(raw);
  if (!parsed.success || "_keepalive" in parsed.data || parsed.data.id !== response.id) {
    throw invalidStagedReply();
  }
  return parsed.data;
}
function validatePartOffsets(offsets, length) {
  if (!offsets || offsets.length === 0 || offsets[0] !== 0) {
    return null;
  }
  for (let index = 1; index < offsets.length; index++) {
    const prev = offsets[index - 1];
    const current = offsets[index];
    if (current <= prev || current >= length) {
      return null;
    }
  }
  return offsets;
}
function invalidStagedReply() {
  return new RemoteRuntimeClientError(
    "invalid_runtime_response",
    "Remote Orca runtime returned an invalid staged reply."
  );
}

// src/shared/remote-runtime/requests/remote-runtime-subscription-transport.ts
import { randomUUID as randomUUID3 } from "node:crypto";

// src/shared/remote-runtime/requests/remote-runtime-subscription-dial.ts
import WebSocket3 from "../socket/deferred-web-socket.js";

// src/shared/remote-runtime/remote-runtime-socket-close.ts
function closeRemoteRuntimeSocket(socket) {
  try {
    socket?.close();
  } catch {
  }
}

// src/shared/remote-runtime/requests/remote-runtime-subscription-frame-router.ts
var RemoteRuntimeSubscriptionFrameRouter = class {
  constructor(options) {
    this.options = options;
  }
  options;
  state = "awaiting_ready";
  handleFrame(data, isBinary) {
    const frame = readSealedFrame(data, isBinary);
    if (typeof frame !== "string") {
      this.handleBinaryFrame(frame);
      return;
    }
    if (this.state === "awaiting_ready") {
      this.handleReadyFrame(frame);
      return;
    }
    const plaintext = this.options.handshake.channel.openText(frame);
    if (plaintext === null) {
      this.options.fail(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          "Remote Orca runtime returned an undecryptable frame."
        )
      );
      return;
    }
    if (this.state === "awaiting_authenticated") {
      this.handleAuthenticatedFrame(plaintext);
      return;
    }
    this.handleRpcFrame(plaintext);
  }
  handleReadyFrame(frame) {
    const readyFrame = this.options.handshake.acceptReadyText(frame);
    if (readyFrame !== "accepted") {
      this.options.fail(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          readyFrame === "invalid" ? "Remote Orca runtime returned an invalid E2EE handshake frame." : "Remote Orca runtime returned an unexpected E2EE handshake frame."
        )
      );
      return;
    }
    this.state = "awaiting_authenticated";
    void this.sendAuth();
  }
  async sendAuth() {
    let frame;
    try {
      frame = await this.options.sealAuth();
    } catch (error) {
      this.options.fail(
        error instanceof RemoteRuntimeClientError ? error : new RemoteRuntimeClientError("invalid_argument", String(error))
      );
      return;
    }
    if (!this.options.isSettled() && this.state === "awaiting_authenticated") {
      this.options.send(frame);
    }
  }
  handleAuthenticatedFrame(plaintext) {
    const authenticated = this.options.handshake.classifyAuthReply(plaintext);
    if (authenticated.kind === "invalid") {
      this.options.fail(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          "Remote Orca runtime returned an invalid E2EE auth frame."
        )
      );
      return;
    }
    if (authenticated.kind !== "authenticated") {
      const code = authenticated.errorCode === "unauthorized" ? "unauthorized" : "invalid_runtime_response";
      this.options.fail(
        new RemoteRuntimeClientError(code, "Remote Orca runtime rejected the pairing token.")
      );
      return;
    }
    this.state = "ready";
    this.options.send(this.options.handshake.channel.sealText(this.options.serializedRequest));
    this.options.onAuthenticated();
  }
  handleRpcFrame(plaintext) {
    let raw;
    try {
      raw = parseRemoteRuntimeJsonText(plaintext);
    } catch {
      this.options.fail(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          "Remote Orca runtime returned an invalid response frame."
        )
      );
      return;
    }
    const parsed = RuntimeRpcEnvelopeSchema.safeParse(raw);
    if (!parsed.success || "_keepalive" in parsed.data) {
      return;
    }
    const response = parsed.data;
    if (response.id === this.options.requestId) {
      this.deliver(() => this.options.callbacks.onResponse(response));
      return;
    }
    if (this.options.resolvePendingRequest?.(response)) {
      return;
    }
    this.options.fail(
      new RemoteRuntimeClientError(
        "invalid_runtime_response",
        "Remote Orca runtime returned a mismatched response id."
      )
    );
  }
  handleBinaryFrame(frame) {
    if (this.state !== "ready") {
      this.options.fail(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          "Remote Orca runtime returned binary data before authentication."
        )
      );
      return;
    }
    const opened = openSealedFrame(this.options.handshake, frame);
    if (opened.kind === "failed") {
      this.options.fail(
        new RemoteRuntimeClientError(
          "invalid_runtime_response",
          opened.failure === "undecryptable" ? "Remote Orca runtime returned an undecryptable binary frame." : SEALED_FRAME_FAILURE_MESSAGES[opened.failure]
        )
      );
      return;
    }
    if (opened.kind === "text") {
      this.handleRpcFrame(opened.text);
      return;
    }
    this.deliver(() => this.options.callbacks.onBinary?.(opened.bytes));
  }
  // ws invokes this directly; route consumer throws to finishError instead of crashing the process.
  deliver(emit) {
    try {
      emit();
    } catch (error) {
      this.options.fail(
        error instanceof RemoteRuntimeClientError ? error : new RemoteRuntimeClientError(
          "runtime_error",
          error instanceof Error ? error.message : String(error)
        )
      );
    }
  }
};

// src/shared/remote-runtime/requests/remote-runtime-subscription-outbound.ts
import WebSocket2 from "../socket/deferred-web-socket.js";

// src/shared/network/websocket/ws-outbound-priority-lanes.ts
var LANE_COMPACTION_HEAD_THRESHOLD = 64;
function createWsOutboundPriorityLanes() {
  const high = { entries: [], head: 0, count: 0 };
  const normal = { entries: [], head: 0, count: 0 };
  const laneFor = (priority) => priority === "high" ? high : normal;
  const advanceHead = (lane) => {
    while (lane.head < lane.entries.length && !lane.entries[lane.head]?.retained) {
      lane.head += 1;
    }
  };
  const resetLane = (lane) => {
    lane.entries.length = 0;
    lane.head = 0;
    lane.count = 0;
  };
  const compactLane = (lane) => {
    advanceHead(lane);
    if (lane.count === 0) {
      resetLane(lane);
    } else if (lane.head >= LANE_COMPACTION_HEAD_THRESHOLD) {
      lane.entries.splice(0, lane.head);
      lane.head = 0;
    }
  };
  const activeLane = () => {
    if (high.count > 0) {
      advanceHead(high);
      if (high.head < high.entries.length) {
        return high;
      }
    }
    if (normal.count > 0) {
      advanceHead(normal);
      if (normal.head < normal.entries.length) {
        return normal;
      }
    }
    return null;
  };
  const dropLane = (lane) => {
    while (lane.head < lane.entries.length) {
      const entry = lane.entries[lane.head++];
      if (entry?.retained) {
        entry.retained = false;
        entry.frame = null;
        entry.releaseQueuedBytes();
      }
    }
    resetLane(lane);
  };
  return {
    highCount: () => high.count,
    storageSlots: () => high.entries.length + normal.entries.length,
    push(entry) {
      const lane = laneFor(entry.priority);
      lane.entries.push(entry);
      lane.count += 1;
    },
    popNextIf(predicate) {
      const lane = activeLane();
      if (!lane) {
        return null;
      }
      const entry = lane.entries[lane.head];
      if (!entry || !predicate(entry)) {
        return null;
      }
      lane.entries[lane.head++] = void 0;
      lane.count -= 1;
      compactLane(lane);
      return entry;
    },
    removeCanceled(entry) {
      const lane = laneFor(entry.priority);
      lane.count -= 1;
      const index = lane.entries.indexOf(entry, lane.head);
      if (index !== -1) {
        lane.entries[index] = void 0;
      }
      compactLane(lane);
    },
    dropAll() {
      dropLane(high);
      dropLane(normal);
    },
    resetAll() {
      resetLane(high);
      resetLane(normal);
    }
  };
}

// src/shared/network/websocket/ws-outbound-backpressure-queue.ts
var DEFAULT_SOFT_CAP_BYTES = 8 * 1024 * 1024;
var DEFAULT_MAX_QUEUED_BYTES = 64 * 1024 * 1024;
var DEFAULT_MAX_QUEUED_FRAMES = 4096;
var DEFAULT_DRAIN_POLL_MS = 25;
function createWsOutboundBackpressureQueue(options) {
  const softCapBytes = options.softCapBytes ?? DEFAULT_SOFT_CAP_BYTES;
  const maxQueuedBytes = options.maxQueuedBytes ?? DEFAULT_MAX_QUEUED_BYTES;
  const maxFrameBytes = options.maxFrameBytes ?? maxQueuedBytes;
  const maxQueuedFrames = options.maxQueuedFrames ?? DEFAULT_MAX_QUEUED_FRAMES;
  const drainPollMs = options.drainPollMs ?? DEFAULT_DRAIN_POLL_MS;
  const configuredDrainFramesPerTurn = options.maxDrainFramesPerTurn;
  const maxDrainFramesPerTurn = typeof configuredDrainFramesPerTurn === "number" && Number.isSafeInteger(configuredDrainFramesPerTurn) && configuredDrainFramesPerTurn > 0 ? configuredDrainFramesPerTurn : Number.POSITIVE_INFINITY;
  const setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = options.clearTimer ?? ((timer2) => clearTimeout(timer2));
  const bufferedAmount = () => {
    const value = options.getBufferedAmount();
    return Number.isFinite(value) ? value : 0;
  };
  const lanes = createWsOutboundPriorityLanes();
  let queued = 0;
  let queuedFrames = 0;
  let timer = null;
  let overflowed = false;
  let disposed = false;
  const stopTimer = () => {
    if (timer !== null) {
      clearTimer(timer);
      timer = null;
    }
  };
  const dropBacklog = () => {
    lanes.dropAll();
    queued = 0;
    queuedFrames = 0;
    stopTimer();
  };
  const failOverflow = (cap) => {
    if (disposed || overflowed) {
      return;
    }
    overflowed = true;
    const evidence = {
      cap,
      queuedBytes: queued,
      queuedFrames,
      maxQueuedBytes,
      maxQueuedFrames,
      maxFrameBytes
    };
    dropBacklog();
    options.onOverflow(evidence);
  };
  const sendFrame = (frame) => {
    try {
      options.send(frame);
      return true;
    } catch {
      failOverflow("sendFailed");
      return false;
    }
  };
  const releaseEntry = (entry) => {
    if (!entry.retained) {
      return false;
    }
    entry.retained = false;
    entry.frame = null;
    queued -= entry.bytes;
    queuedFrames -= 1;
    entry.releaseQueuedBytes();
    return true;
  };
  const cancelEntry = (entry) => {
    if (!releaseEntry(entry)) {
      return false;
    }
    lanes.removeCanceled(entry);
    if (queuedFrames === 0) {
      lanes.resetAll();
      stopTimer();
    }
    return true;
  };
  const drain = () => {
    timer = null;
    if (disposed || overflowed) {
      return;
    }
    if (!options.isWritable()) {
      dropBacklog();
      return;
    }
    let drainedFrames = 0;
    while (!disposed && !overflowed && queuedFrames > 0 && drainedFrames < maxDrainFramesPerTurn) {
      if (bufferedAmount() > softCapBytes) {
        break;
      }
      const entry = lanes.popNextIf((next) => options.canSend?.(next.bytes, true) ?? true);
      if (!entry) {
        break;
      }
      const frame = entry.frame;
      releaseEntry(entry);
      if (!sendFrame(frame)) {
        return;
      }
      drainedFrames += 1;
    }
    if (disposed || overflowed) {
      return;
    }
    if (queuedFrames > 0) {
      const nextDrainDelay = drainedFrames >= maxDrainFramesPerTurn ? 0 : drainPollMs;
      timer = setTimer(drain, nextDrainDelay);
    } else {
      lanes.resetAll();
      stopTimer();
    }
  };
  const isIdle = (bytes) => queuedFrames === 0 && options.isWritable() && bufferedAmount() <= softCapBytes && (options.canSend?.(bytes, false) ?? true);
  const canSendHighImmediately = (bytes) => lanes.highCount() === 0 && options.isWritable() && bufferedAmount() <= softCapBytes && (options.canSend?.(bytes, false) ?? true);
  const enqueueCancelable = (frame, enqueueOptions) => {
    if (disposed || overflowed) {
      return { accepted: false, queued: false, cancel: () => false };
    }
    const bytes = options.byteLengthOf(frame);
    if (!Number.isFinite(bytes) || bytes < 0 || bytes > maxFrameBytes) {
      failOverflow("maxFrameBytes");
      return { accepted: false, queued: false, cancel: () => false };
    }
    const priority = enqueueOptions?.priority ?? "normal";
    if (priority === "high" ? canSendHighImmediately(bytes) : isIdle(bytes)) {
      return {
        accepted: sendFrame(frame),
        queued: false,
        cancel: () => false
      };
    }
    const queuedBytesClaim = options.claimQueuedBytes?.(bytes);
    if (options.claimQueuedBytes && !queuedBytesClaim) {
      failOverflow("claimQueuedBytes");
      return { accepted: false, queued: false, cancel: () => false };
    }
    const entry = {
      frame,
      bytes,
      releaseQueuedBytes: queuedBytesClaim ?? (() => void 0),
      retained: true,
      priority
    };
    lanes.push(entry);
    queued += bytes;
    queuedFrames += 1;
    if (queued > maxQueuedBytes || queuedFrames > maxQueuedFrames) {
      failOverflow(queued > maxQueuedBytes ? "maxQueuedBytes" : "maxQueuedFrames");
      return { accepted: false, queued: false, cancel: () => false };
    }
    if (timer === null) {
      timer = setTimer(drain, drainPollMs);
    }
    return {
      accepted: true,
      queued: true,
      cancel: () => cancelEntry(entry)
    };
  };
  return {
    enqueue(frame, enqueueOptions) {
      return enqueueCancelable(frame, enqueueOptions).accepted;
    },
    enqueueCancelable,
    isIdle,
    queuedBytes: () => queued,
    evidence: () => ({
      queuedBytes: queued,
      queuedFrames,
      storageSlots: lanes.storageSlots()
    }),
    dispose() {
      disposed = true;
      dropBacklog();
    }
  };
}

// src/shared/remote-runtime/requests/remote-runtime-subscription-outbound.ts
var SUBSCRIPTION_REQUEST_SOFT_CAP_BYTES = 1024 * 1024;
var SUBSCRIPTION_REQUEST_MAX_QUEUED_BYTES = 16 * 1024 * 1024;
var SUBSCRIPTION_REQUEST_MAX_QUEUED_FRAMES = 64;
var RemoteRuntimeSubscriptionOutbound = class {
  constructor(options) {
    this.options = options;
  }
  options;
  socketMemory = null;
  socketMemoryCloseSource = null;
  binaryQueue = null;
  requestQueue = null;
  get hasRetainedCloseSource() {
    return this.socketMemoryCloseSource !== null;
  }
  enqueueBinary(socket, frame) {
    return this.ensureBinaryQueue(socket)?.enqueue(frame) ?? false;
  }
  enqueueRequest(socket, frame) {
    return this.ensureRequestQueue(socket)?.enqueue(frame) ?? false;
  }
  releaseQueues() {
    this.binaryQueue?.dispose();
    this.binaryQueue = null;
    this.requestQueue?.dispose();
    this.requestQueue = null;
  }
  releaseSocketMemory() {
    this.socketMemory?.release();
    this.socketMemory = null;
    this.socketMemoryCloseSource = null;
  }
  // Why not release on detach: queued bytes stay charged until the socket really closes.
  retainSocketMemoryUntilClose(socket) {
    if (socket.readyState === WebSocket2.CLOSED) {
      this.releaseSocketMemory();
      return;
    }
    if (this.socketMemoryCloseSource === socket) {
      return;
    }
    this.socketMemoryCloseSource = socket;
    socket.once("close", () => this.releaseSocketMemory());
  }
  releaseOrRetainSocketMemory(socket) {
    if (socket) {
      this.retainSocketMemoryUntilClose(socket);
    } else if (!this.hasRetainedCloseSource) {
      this.releaseSocketMemory();
    }
  }
  ensureSocketMemory(socket) {
    const memoryBudget = this.options.memoryBudget;
    if (!memoryBudget || this.socketMemory) {
      return true;
    }
    this.socketMemory = memoryBudget.registerBufferedAmount(() => socket.bufferedAmount);
    if (this.socketMemory) {
      return true;
    }
    this.options.fail(
      new RemoteRuntimeClientError(
        "remote_runtime_unavailable",
        "Remote Orca runtime outbound memory admission failed; reconnecting."
      )
    );
    return false;
  }
  memoryAdmission() {
    const memoryBudget = this.options.memoryBudget;
    return {
      canSend: (bytes, alreadyRetained) => this.socketMemory?.canSend(bytes, alreadyRetained) ?? true,
      ...memoryBudget ? { claimQueuedBytes: (bytes) => memoryBudget.claimQueuedBytes(bytes) } : {}
    };
  }
  ensureBinaryQueue(socket) {
    if (!this.binaryQueue) {
      if (!this.ensureSocketMemory(socket)) {
        return null;
      }
      this.binaryQueue = createWsOutboundBackpressureQueue({
        send: (frame) => socket.send(frame, { binary: true }),
        byteLengthOf: (frame) => frame.byteLength,
        getBufferedAmount: () => socket.bufferedAmount,
        isWritable: () => socket.readyState === WebSocket2.OPEN,
        onOverflow: () => this.options.fail(
          new RemoteRuntimeClientError(
            "remote_runtime_unavailable",
            "Remote Orca runtime send buffer overflow; reconnecting."
          )
        ),
        ...this.options.binaryQueue,
        ...this.memoryAdmission()
      });
    }
    return this.binaryQueue;
  }
  ensureRequestQueue(socket) {
    if (!this.requestQueue) {
      if (!this.ensureSocketMemory(socket)) {
        return null;
      }
      this.requestQueue = createWsOutboundBackpressureQueue({
        send: (frame) => socket.send(frame),
        byteLengthOf: (frame) => Buffer.byteLength(frame),
        getBufferedAmount: () => socket.bufferedAmount,
        isWritable: () => socket.readyState === WebSocket2.OPEN,
        onOverflow: () => this.options.fail(
          new RemoteRuntimeClientError(
            "remote_runtime_unavailable",
            "Remote runtime subscription request buffer overflow; reconnecting."
          )
        ),
        softCapBytes: SUBSCRIPTION_REQUEST_SOFT_CAP_BYTES,
        maxQueuedBytes: SUBSCRIPTION_REQUEST_MAX_QUEUED_BYTES,
        maxQueuedFrames: SUBSCRIPTION_REQUEST_MAX_QUEUED_FRAMES,
        ...this.memoryAdmission()
      });
    }
    return this.requestQueue;
  }
};

// src/shared/remote-runtime/requests/remote-runtime-subscription-request-channel.ts
import { randomUUID as randomUUID2 } from "node:crypto";
var MAX_PENDING_SUBSCRIPTION_REQUESTS = 32;
var RemoteRuntimeSubscriptionRequestChannel = class {
  constructor(options) {
    this.options = options;
  }
  options;
  pending = /* @__PURE__ */ new Map();
  // An arrow property so callers can hand the bare function to a subscription handle.
  send = (method, params, timeoutMs) => {
    if (!isSafeTimerDelayMs(timeoutMs)) {
      return Promise.reject(
        new RemoteRuntimeClientError(
          "invalid_argument",
          `Runtime request timeout must be an integer between 0 and ${MAX_TIMER_DELAY_MS}ms.`
        )
      );
    }
    const socket = this.options.resolveWritableSocket();
    if (!socket) {
      return Promise.reject(
        new RemoteRuntimeClientError(
          "remote_runtime_unavailable",
          "Remote runtime subscription is not writable."
        )
      );
    }
    if (this.pending.size >= MAX_PENDING_SUBSCRIPTION_REQUESTS) {
      return Promise.reject(
        new RemoteRuntimeClientError(
          "runtime_busy",
          "Remote runtime subscription request capacity reached."
        )
      );
    }
    const requestId = randomUUID2();
    let serialized;
    try {
      serialized = serializeRemoteRuntimeRpcRequest({
        requestId,
        deviceToken: pairedRuntimeConnectionToken(this.options.connection),
        method,
        params,
        // Why: the host closes the shared socket on an oversized frame, ending the subscription too.
        maxBytes: REMOTE_RUNTIME_MAX_INBOUND_REQUEST_JSON_BYTES
      });
    } catch (error) {
      return Promise.reject(
        error instanceof RemoteRuntimeClientError ? error : new RemoteRuntimeClientError("invalid_argument", String(error))
      );
    }
    const encrypted = this.options.channel.sealText(serialized);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.options.fail(
          new RemoteRuntimeClientError(
            "runtime_timeout",
            "Timed out waiting for a remote runtime subscription request."
          )
        );
      }, timeoutMs);
      this.pending.set(requestId, { resolve, reject, timeout });
      if (!this.options.enqueue(socket, encrypted)) {
        this.options.fail(
          new RemoteRuntimeClientError(
            "remote_runtime_unavailable",
            "Remote runtime subscription request could not be queued."
          )
        );
      }
    });
  };
  resolveResponse(response) {
    const pending = this.pending.get(response.id);
    if (!pending) {
      return false;
    }
    this.pending.delete(response.id);
    clearTimeout(pending.timeout);
    pending.resolve(response);
    return true;
  }
  rejectAll(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }
};

// src/shared/remote-runtime/remote-runtime-socket-liveness.ts
var REMOTE_RUNTIME_SOCKET_PING_INTERVAL_MS = 1e4;
var REMOTE_RUNTIME_SOCKET_LIVENESS_TIMEOUT_MS = 25e3;
var REMOTE_RUNTIME_SOCKET_RESUME_PROBE_DEADLINE_MS = 8e3;
var REMOTE_RUNTIME_SOCKET_RESUME_PROBE_RECENT_ACTIVITY_MS = 3e3;
var activeMonitors = /* @__PURE__ */ new Set();
function startRemoteRuntimeSocketLiveness(args) {
  const now = args.now ?? Date.now;
  const pingIntervalMs = args.options?.pingIntervalMs ?? REMOTE_RUNTIME_SOCKET_PING_INTERVAL_MS;
  const livenessTimeoutMs = args.options?.livenessTimeoutMs ?? REMOTE_RUNTIME_SOCKET_LIVENESS_TIMEOUT_MS;
  let lastTickAt = now();
  let probeSentAt = null;
  let activitySinceResumeProbe = false;
  let lastActivityAt = null;
  let unansweredPingAt = null;
  let resumeProbeTimer = null;
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) {
      return;
    }
    const tickAt = now();
    const tickElapsedMs = tickAt - lastTickAt;
    lastTickAt = tickAt;
    if (tickElapsedMs < 0 || tickElapsedMs > pingIntervalMs * 1.5) {
      probeSentAt = tickAt;
      unansweredPingAt = null;
      tryPing();
      return;
    }
    if (probeSentAt !== null && tickAt - probeSentAt > livenessTimeoutMs) {
      stop();
      args.onDead("keepalive_timeout");
      return;
    }
    if (probeSentAt === null) {
      probeSentAt = tickAt;
      tryPing();
    }
  }, pingIntervalMs);
  const unrefable = timer;
  if (typeof unrefable.unref === "function") {
    unrefable.unref();
  }
  function stop() {
    if (stopped) {
      return;
    }
    stopped = true;
    clearInterval(timer);
    if (resumeProbeTimer !== null) {
      clearTimeout(resumeProbeTimer);
      resumeProbeTimer = null;
    }
    activeMonitors.delete(monitor);
  }
  function probeNow(deadlineMs = REMOTE_RUNTIME_SOCKET_RESUME_PROBE_DEADLINE_MS) {
    if (stopped || resumeProbeTimer !== null) {
      return;
    }
    const probedAt = now();
    const sinceActivityMs = lastActivityAt === null ? null : probedAt - lastActivityAt;
    if (sinceActivityMs !== null && sinceActivityMs >= 0 && sinceActivityMs < REMOTE_RUNTIME_SOCKET_RESUME_PROBE_RECENT_ACTIVITY_MS) {
      return;
    }
    activitySinceResumeProbe = false;
    unansweredPingAt = null;
    if (!tryPing()) {
      return;
    }
    probeSentAt = probedAt;
    const deathDelayMs = Math.max(livenessTimeoutMs - deadlineMs, deadlineMs);
    armResumeProbeTimer(probedAt, deadlineMs, deadlineMs, () => {
      tryPing();
      armResumeProbeTimer(now(), deathDelayMs, deadlineMs, () => {
        stop();
        args.onDead("wake_probe_timeout");
      });
    });
  }
  function armResumeProbeTimer(armedAt, delayMs, probeDeadlineMs, onSilent) {
    resumeProbeTimer = setTimeout(() => {
      resumeProbeTimer = null;
      if (stopped || activitySinceResumeProbe) {
        return;
      }
      const elapsedMs = now() - armedAt;
      if (elapsedMs < 0 || elapsedMs > delayMs * 1.5) {
        probeNow(probeDeadlineMs);
        return;
      }
      onSilent();
    }, delayMs);
    const timer2 = resumeProbeTimer;
    if (typeof timer2 === "object" && timer2 !== null && "unref" in timer2 && typeof timer2.unref === "function") {
      timer2.unref();
    }
  }
  function tryPing() {
    try {
      const sent = args.ping();
      if (sent && unansweredPingAt === null) {
        unansweredPingAt = now();
      }
      return sent;
    } catch {
      return true;
    }
  }
  function noteActivity() {
    probeSentAt = null;
    activitySinceResumeProbe = true;
    lastActivityAt = now();
  }
  const monitor = {
    noteActivity,
    notePong: () => {
      noteActivity();
      const rttMs = unansweredPingAt === null ? null : now() - unansweredPingAt;
      unansweredPingAt = null;
      if (rttMs !== null && rttMs >= 0) {
        args.onRoundTrip?.(rttMs);
      }
    },
    probeNow,
    stop
  };
  activeMonitors.add(monitor);
  return monitor;
}

// src/shared/remote-runtime/requests/remote-runtime-subscription-dial.ts
function dialRemoteRuntimeSubscription({
  connection,
  handshake,
  method,
  requestId,
  serializedRequest,
  timeoutMs,
  callbacks,
  options
}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let closing = false;
    let terminalFailure = false;
    let ws = null;
    let liveness = null;
    const outbound = new RemoteRuntimeSubscriptionOutbound({
      memoryBudget: options?.outboundMemoryBudget,
      binaryQueue: options?.outboundQueue,
      fail: (error) => fail(error)
    });
    const requestChannel = new RemoteRuntimeSubscriptionRequestChannel({
      connection,
      channel: handshake.channel,
      resolveWritableSocket: () => frameRouter.state === "ready" && ws && ws.readyState === WebSocket3.OPEN ? ws : null,
      enqueue: (socket, frame) => outbound.enqueueRequest(socket, frame),
      fail: (error) => fail(error)
    });
    const frameRouter = new RemoteRuntimeSubscriptionFrameRouter({
      handshake,
      sealAuth: () => handshake.sealAuth(connection.credential, {
        clientCapabilities: remoteRuntimeClientCapabilities(options?.clientCapabilities)
      }),
      isSettled: () => terminalFailure || closing,
      serializedRequest,
      requestId,
      send: (frame) => ws?.send(frame),
      fail: (error) => fail(error),
      onAuthenticated: () => succeed(),
      resolvePendingRequest: (response) => requestChannel.resolveResponse(response),
      callbacks
    });
    const cleanupSocketListeners = () => {
      options?.signal?.removeEventListener("abort", onAbort);
      liveness?.stop();
      liveness = null;
      outbound.releaseQueues();
      const socket = ws;
      if (!socket) {
        outbound.releaseOrRetainSocketMemory(null);
        return null;
      }
      socket.off("open", onOpen);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.off("message", onMessage);
      socket.off("pong", onLivenessSignal);
      socket.off("ping", onLivenessSignal);
      ws = null;
      outbound.releaseOrRetainSocketMemory(socket);
      if (socket.readyState !== WebSocket3.CLOSED) {
        socket.on("error", ignoreSettledRemoteRuntimeSocketError);
      }
      return socket;
    };
    const closeSocketAfterCleanup = () => {
      closeRemoteRuntimeSocket(cleanupSocketListeners());
    };
    const timeout = setTimeout(() => {
      fail(
        new RemoteRuntimeClientError(
          "runtime_timeout",
          "Timed out waiting for the remote Orca runtime subscription to start."
        )
      );
    }, timeoutMs);
    const close = () => {
      if (closing) {
        return;
      }
      options?.signal?.removeEventListener("abort", onAbort);
      closing = true;
      requestChannel.rejectAll(
        new RemoteRuntimeClientError(
          "remote_runtime_unavailable",
          "Remote runtime subscription closed before its request completed."
        )
      );
      outbound.releaseQueues();
      outbound.releaseOrRetainSocketMemory(ws);
      closeRemoteRuntimeSocket(ws);
    };
    const sendBinary = (bytes) => {
      if (!isRemoteRuntimeBinaryFrameWithinLimit(bytes) || frameRouter.state !== "ready" || !ws || ws.readyState !== WebSocket3.OPEN) {
        return false;
      }
      const sealed = handshake.channel.sealBinary(bytes);
      return outbound.enqueueBinary(
        ws,
        Buffer.from(sealed.buffer, sealed.byteOffset, sealed.byteLength)
      );
    };
    const succeed = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      resolve({ requestId, close, sendBinary, sendRequest: requestChannel.send });
    };
    const fail = (error) => {
      if (terminalFailure || closing) {
        return;
      }
      terminalFailure = true;
      requestChannel.rejectAll(error);
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        closeSocketAfterCleanup();
        reject(error);
        return;
      }
      callbacks.onError(error);
      closeSocketAfterCleanup();
      callbacks.onClose?.();
    };
    const onAbort = () => {
      if (settled) {
        close();
      } else {
        settled = true;
        clearTimeout(timeout);
        closeSocketAfterCleanup();
        reject(abortSignalReason(options.signal));
      }
    };
    options?.signal?.addEventListener("abort", onAbort, { once: true });
    if (options?.signal?.aborted) {
      onAbort();
      return;
    }
    const disableDeflate = options?.perMessageDeflate === false || method === "browser.screencast";
    const connectOptions = remoteRuntimeConnectOptions(
      {
        maxPayload: REMOTE_RUNTIME_MAX_WEBSOCKET_FRAME_BYTES,
        ...disableDeflate ? { perMessageDeflate: false } : {}
      },
      options?.connectTimeoutMs
    );
    try {
      ws = new WebSocket3(connection.endpoint, connectOptions);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      fail(new RemoteRuntimeClientError("invalid_argument", `Invalid remote endpoint: ${message}`));
      return;
    }
    function onOpen() {
      ws?.send(handshake.helloText());
    }
    function onError(error) {
      fail(
        new RemoteRuntimeClientError(
          "remote_runtime_unavailable",
          remoteRuntimeConnectFailureMessage(error, connection.endpoint)
        )
      );
    }
    function onClose(code, reason) {
      clearTimeout(timeout);
      cleanupSocketListeners();
      const closeError = new RemoteRuntimeClientError(
        "remote_runtime_unavailable",
        formatRemoteRuntimeCloseMessage(code, reason),
        { closeCode: code }
      );
      requestChannel.rejectAll(closeError);
      if (!settled) {
        settled = true;
        reject(closeError);
        return;
      }
      callbacks.onClose?.();
    }
    function onMessage(data, isBinary) {
      if (closing) {
        return;
      }
      liveness?.noteActivity();
      frameRouter.handleFrame(data, isBinary);
    }
    function onLivenessSignal() {
      liveness?.noteActivity();
    }
    ws.once("open", onOpen);
    ws.once("error", onError);
    ws.on("close", onClose);
    ws.on("message", onMessage);
    ws.on("pong", onLivenessSignal);
    ws.on("ping", onLivenessSignal);
    const monitoredWs = ws;
    liveness = startRemoteRuntimeSocketLiveness({
      ping: () => {
        if (monitoredWs.readyState !== WebSocket3.OPEN) {
          return false;
        }
        monitoredWs.ping();
        return true;
      },
      onDead: () => {
        fail(
          new RemoteRuntimeClientError(
            "remote_runtime_unavailable",
            "Remote Orca runtime stopped responding; the stream connection was reset."
          )
        );
        try {
          monitoredWs.terminate();
        } catch {
        }
      },
      options
    });
  });
}

// src/shared/remote-runtime/requests/remote-runtime-subscription-transport.ts
async function subscribeRemoteRuntimeTransport(connection, method, params, timeoutMs, callbacks, options) {
  throwIfSignalAborted(options?.signal);
  const oneLink = remoteRuntimeOneLinkFor(connection);
  if (oneLink) {
    return await oneLink.subscribe(method, params, timeoutMs, callbacks, options?.signal, {
      binaryChannel: true,
      channelCapabilities: remoteRuntimeClientCapabilities(options?.clientCapabilities),
      idlePassive: options?.idlePassive
    });
  }
  refuseRelayOnlyHostWithoutLink(connection);
  const requestId = randomUUID3();
  const serializedRequest = serializeRemoteRuntimeRpcRequest({
    requestId,
    deviceToken: pairedRuntimeConnectionToken(connection),
    method,
    params,
    idlePassive: options?.idlePassive
  });
  const deadline = performance.now() + timeoutMs;
  for (let retried = false; ; retried = true) {
    const handshake = createRemoteRuntimeClientHandshake(connection.hostPublicKeyB64);
    const attemptTimeoutMs = retried ? Math.ceil(deadline - performance.now()) : timeoutMs;
    try {
      return await dialRemoteRuntimeSubscription({
        connection,
        handshake,
        method,
        requestId,
        serializedRequest,
        timeoutMs: attemptTimeoutMs,
        callbacks,
        options
      });
    } catch (error) {
      if (retried || options?.signal?.aborted || handshake.v2Refusal(error) !== "cipher-fallback" || deadline - performance.now() <= 0) {
        throw error;
      }
    }
  }
}

// src/shared/remote-runtime/control/remote-runtime-shared-control-protocol.ts
function isEndResult(result) {
  return typeof result === "object" && result !== null && result.type === "end";
}

// src/shared/remote-runtime/protocol/protocol-compat.ts
function evaluateRuntimeCompat(input) {
  const serverProtocolVersion = input.serverProtocolVersion ?? 0;
  const requiredClientProtocolVersion = input.serverMinCompatibleClientProtocolVersion ?? 0;
  if (input.clientProtocolVersion < requiredClientProtocolVersion) {
    return {
      kind: "blocked",
      reason: "client-too-old",
      clientProtocolVersion: input.clientProtocolVersion,
      serverProtocolVersion,
      requiredClientProtocolVersion
    };
  }
  if (serverProtocolVersion < input.minCompatibleServerProtocolVersion) {
    return {
      kind: "blocked",
      reason: "server-too-old",
      clientProtocolVersion: input.clientProtocolVersion,
      serverProtocolVersion,
      requiredServerProtocolVersion: input.minCompatibleServerProtocolVersion
    };
  }
  return {
    kind: "ok",
    clientProtocolVersion: input.clientProtocolVersion,
    serverProtocolVersion
  };
}
function describeRuntimeCompatBlock(verdict) {
  if (verdict.kind === "ok") {
    return "Runtime client and server are compatible.";
  }
  if (verdict.reason === "client-too-old") {
    return `This Orca client is too old for the selected server. Update Orca on this machine. Client protocol ${verdict.clientProtocolVersion}, server requires client protocol ${verdict.requiredClientProtocolVersion}.`;
  }
  return `The selected Orca server is too old for this client. Update Orca on the server. Server protocol ${verdict.serverProtocolVersion}, client requires server protocol ${verdict.requiredServerProtocolVersion}.`;
}

// src/shared/remote-runtime/cli-agent-caller-capability.ts
var CLI_AGENT_CALLER_CLIENT_CAPABILITY = "caller.orca-cli.v1";

// src/shared/orchestration/orchestration-compatibility-evidence.ts
var ORCHESTRATION_COMPATIBILITY_HOST_INCARNATION_ENV = "ORCA_ORCHESTRATION_COMPATIBILITY_HOST_INCARNATION";
var ORCHESTRATION_COMPATIBILITY_ATTACHMENT_ENV = "ORCA_ORCHESTRATION_COMPATIBILITY_ATTACHMENT";
var SECRET_KEYS = /* @__PURE__ */ new Set([
  "launchToken",
  "connectionIncarnation",
  "attachmentId",
  "compatibilityEvidence",
  "orchestrationCompatibilityEvidence",
  "ORCA_AGENT_LAUNCH_TOKEN",
  ORCHESTRATION_COMPATIBILITY_HOST_INCARNATION_ENV,
  ORCHESTRATION_COMPATIBILITY_ATTACHMENT_ENV
]);
function redactOrchestrationCompatibilitySecrets(value) {
  return redactValue(value, /* @__PURE__ */ new WeakSet());
}
function redactValue(value, seen) {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (seen.has(value)) {
    return "[circular]";
  }
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) => redactValue(entry, seen));
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      SECRET_KEYS.has(key) ? "[redacted]" : redactValue(entry, seen)
    ])
  );
}

// src/cli/runtime/connection/transport.ts
import { createConnection } from "node:net";
import { randomUUID as randomUUID4 } from "node:crypto";

// src/shared/remote-runtime/bootstrap/runtime-bootstrap.ts
import { join as join4 } from "node:path";
function findTransport(metadata, ...kinds) {
  const transports = metadata.transports;
  if (transports && Array.isArray(transports)) {
    return transports.find((t) => kinds.includes(t.kind)) ?? null;
  }
  const legacy = metadata.transport;
  if (legacy && kinds.includes(legacy.kind)) {
    return legacy;
  }
  return null;
}
var PRIMARY_RUNTIME_METADATA_FILE = "orca-runtime.json";
function getRuntimeMetadataPath(userDataPath) {
  return join4(userDataPath, PRIMARY_RUNTIME_METADATA_FILE);
}

// src/cli/runtime/connection/types.ts
var RuntimeClientError = class extends Error {
  code;
  // Structured recovery data is exposed in both human and JSON errors.
  data;
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = redactOrchestrationCompatibilitySecrets(data);
  }
};
var RuntimeRpcFailureError = class extends RuntimeClientError {
  response;
  constructor(response) {
    super(response.error.code, response.error.message, response.error.data);
    this.response = {
      ...response,
      error: {
        ...response.error,
        ...response.error.data === void 0 ? {} : { data: this.data }
      }
    };
  }
};

// src/cli/runtime/connection/runtime-access-denied.ts
function runtimeAccessDeniedError(error, metadataPath) {
  const systemCode = "code" in error ? error.code : void 0;
  if (systemCode !== "EPERM" && systemCode !== "EACCES") {
    return null;
  }
  const codexSandbox = Boolean(process.env.CODEX_SANDBOX);
  const [blocked, target] = metadataPath ? [`reading Orca runtime metadata at ${metadataPath}`, "read"] : ["connecting to Orca", "connection"];
  const message = codexSandbox ? `The Codex sandbox blocked this command from ${blocked} (${systemCode}). Orca may be running normally.` : `Permission denied ${blocked} (${systemCode}). Orca may be running normally; this command's sandbox or OS permissions block the ${target}.`;
  const retryStep = codexSandbox ? "Retry through Codex's existing escalation when the session permits it; otherwise run the same command from a terminal outside the sandbox." : "Re-run this command outside its sandbox, or as a user allowed to reach the Orca runtime.";
  return new RuntimeClientError("runtime_access_denied", message, {
    systemCode,
    nextSteps: [
      retryStep,
      "Do not restart Orca or run 'orca open'; a restart cannot grant this command access."
    ]
  });
}

// src/shared/remote-runtime/rpc/local-runtime-rpc-limits.ts
var MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES = 1024 * 1024;

// src/main/daemon/endpoint/publication/daemon-socket-endpoint-path.ts
import { lstatSync, mkdirSync as mkdirSync2 } from "node:fs";
import { posix } from "node:path";

// src/main/daemon/endpoint/publication/daemon-private-file-modes.ts
var PRIVATE_DIR_MODE = 448;

// src/main/daemon/endpoint/publication/daemon-socket-endpoint-path.ts
var SHORT_DAEMON_SOCKET_DIR_PREFIX = "/tmp/.orca-daemon-";
function ensureOwnedPrivateDir(dir, uid) {
  try {
    mkdirSync2(dir, { mode: PRIVATE_DIR_MODE });
  } catch (error) {
    if (errnoCodeOrUnknown(error) !== "EEXIST") {
      throw error;
    }
  }
  const entry = lstatSync(dir);
  if (!entry.isDirectory() || entry.uid !== uid || (entry.mode & 63) !== 0) {
    throw new Error(`${dir} is not a private directory owned by this user`);
  }
}
function ensureDaemonSocketDir(socketPath, uid = process.getuid?.()) {
  if (uid === void 0 || !socketPath.startsWith(`${SHORT_DAEMON_SOCKET_DIR_PREFIX}${uid}/`)) {
    return;
  }
  const runtimeDir = posix.dirname(socketPath);
  ensureOwnedPrivateDir(posix.dirname(runtimeDir), uid);
  ensureOwnedPrivateDir(runtimeDir, uid);
}
function daemonSocketDirIsTrusted(socketPath) {
  try {
    ensureDaemonSocketDir(socketPath);
    return true;
  } catch {
    return false;
  }
}

// src/cli/runtime/connection/transport.ts
var TRANSIENT_DISCONNECT_NEXT_STEPS = [
  "Orca is usually busy or restarting: wait a few seconds, then retry. If the command changes something, first check whether it already took effect, and retry with the request ID this error names, if any.",
  "Do not run 'orca open' to recover. Run it only if the user asks, or if 'orca status --json' reports Orca is not running or still cannot connect after about 30 seconds of retries."
];
async function sendRequest(metadata, method, params, timeoutMs, envelope, expectedRuntimeSource, options = {}) {
  const { classifySocketError = runtimeAccessDeniedError, requestSelection } = options;
  if (!isSafeTimerDelayMs(timeoutMs)) {
    throw new RuntimeClientError(
      "invalid_argument",
      `Runtime request timeout must be an integer between 0 and ${MAX_TIMER_DELAY_MS}ms.`
    );
  }
  return await new Promise((resolve, reject) => {
    const transport = findTransport(metadata, "unix", "named-pipe");
    if (!transport) {
      reject(
        new RuntimeClientError(
          "runtime_unavailable",
          "No compatible transport found in Orca runtime metadata."
        )
      );
      return;
    }
    if (transport.kind === "unix" && !daemonSocketDirIsTrusted(transport.endpoint)) {
      reject(
        new RuntimeClientError(
          "runtime_unavailable",
          "Orca runtime socket directory is not private to this user."
        )
      );
      return;
    }
    const socket = createConnection(transport.endpoint);
    let lineSegments = [];
    let settled = false;
    const requestId = randomUUID4();
    const statusRequestId = requestSelection ? randomUUID4() : null;
    let awaitingStatus = statusRequestId !== null;
    let selectedParams = params;
    let requestWritten = false;
    const timeout = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      lineSegments = [];
      socket.destroy();
      reject(
        new RuntimeClientError(
          "runtime_timeout",
          "Timed out waiting for the Orca runtime to respond.",
          requestWritten ? void 0 : { requestSent: false }
        )
      );
    }, timeoutMs);
    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      lineSegments = [];
      clearTimeout(timeout);
      socket.end();
      if (result.ok === false) {
        reject(result.error);
      } else {
        resolve(result.response);
      }
    };
    socket.setEncoding("utf8");
    socket.once("error", (error) => {
      finish({
        ok: false,
        // Access denial does not establish that the app is dead.
        error: classifySocketError(error) ?? new RuntimeClientError(
          "runtime_unavailable",
          "This terminal could not connect to Orca.",
          { nextSteps: TRANSIENT_DISCONNECT_NEXT_STEPS }
        )
      });
    });
    socket.once("close", () => {
      finish({
        ok: false,
        error: new RuntimeClientError(
          "runtime_unavailable",
          "Orca closed the connection before responding.",
          { nextSteps: TRANSIENT_DISCONNECT_NEXT_STEPS }
        )
      });
    });
    socket.on("data", (chunk) => {
      let cursor = 0;
      while (cursor < chunk.length && !settled) {
        const newlineIndex = chunk.indexOf("\n", cursor);
        if (newlineIndex === -1) {
          lineSegments.push(chunk.slice(cursor));
          return;
        }
        const segment = chunk.slice(cursor, newlineIndex);
        let line = segment;
        if (lineSegments.length > 0) {
          lineSegments.push(segment);
          line = lineSegments.join("");
          lineSegments = [];
        }
        cursor = newlineIndex + 1;
        if (line.trim().length === 0) {
          continue;
        }
        let raw;
        try {
          raw = JSON.parse(line);
        } catch {
          finish({
            ok: false,
            error: new RuntimeClientError(
              "invalid_runtime_response",
              "The Orca runtime returned an invalid response frame."
            )
          });
          return;
        }
        if (isKeepaliveFrame(raw)) {
          timeout.refresh();
          continue;
        }
        const parsed = RuntimeRpcEnvelopeSchema.safeParse(raw);
        if (!parsed.success) {
          finish({
            ok: false,
            error: new RuntimeClientError(
              "invalid_runtime_response",
              "The Orca runtime returned an invalid response frame."
            )
          });
          return;
        }
        const frame = parsed.data;
        if ("_keepalive" in frame) {
          timeout.refresh();
          continue;
        }
        const response = frame;
        if (response.id !== (awaitingStatus ? statusRequestId : requestId)) {
          finish({
            ok: false,
            error: new RuntimeClientError(
              "invalid_runtime_response",
              "The Orca runtime returned a mismatched response id."
            )
          });
          return;
        }
        if (response._meta?.runtimeId && response._meta.runtimeId !== metadata.runtimeId) {
          finish({
            ok: false,
            error: new RuntimeClientError(
              "runtime_unavailable",
              "The Orca runtime changed while the request was in flight.",
              { nextSteps: ["Retry the command."] }
            )
          });
          return;
        }
        if (awaitingStatus) {
          try {
            if (frame.ok === false) {
              throw new RuntimeRpcFailureError(frame);
            }
            selectedParams = requestSelection?.paramsForStatus(frame.result);
          } catch (error) {
            finish({ ok: false, error: error instanceof Error ? error : new Error(String(error)) });
            return;
          }
          awaitingStatus = false;
          send(requestId, method, selectedParams);
          continue;
        }
        finish({ ok: true, response });
        return;
      }
    });
    const send = (id, requestedMethod, requestedParams) => {
      try {
        const orchestration = id === requestId ? envelope : void 0;
        const serialized = `${JSON.stringify({
          id,
          authToken: metadata.authToken,
          method: requestedMethod,
          params: requestedParams,
          orchestrationCapability: orchestration?.orchestrationCapability,
          orchestrationContractVersion: orchestration?.orchestrationContractVersion,
          orchestrationRequestId: orchestration?.orchestrationRequestId,
          compatibilityInvocationId: orchestration?.compatibilityInvocationId,
          orchestrationCompatibilityEvidence: orchestration?.orchestrationCompatibilityEvidence,
          expectedRuntimeSource
        })}
`;
        if (Buffer.byteLength(serialized, "utf8") > MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES) {
          throw new RuntimeClientError(
            "invalid_argument",
            `The serialized runtime request exceeds the ${MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES}-byte local transport limit. Shorten the request before retrying.`,
            { effectsApplied: false, requestSent: false }
          );
        }
        if (id === requestId) {
          requestSelection?.onDispatch?.();
          requestWritten = true;
        }
        socket.write(serialized);
      } catch (error) {
        finish({ ok: false, error: error instanceof Error ? error : new Error(String(error)) });
      }
    };
    socket.on("connect", () => {
      send(
        statusRequestId ?? requestId,
        statusRequestId ? "status.get" : method,
        statusRequestId ? void 0 : params
      );
    });
  });
}

// src/cli/runtime/profile/metadata.ts
import { readFileSync, statSync as statSync3 } from "node:fs";
function readMetadata(userDataPath) {
  const metadataPath = getRuntimeMetadataPath(userDataPath);
  try {
    const metadata = JSON.parse(readFileSync(metadataPath, "utf8"));
    if (!metadata || !findTransport(metadata, "unix", "named-pipe") || !metadata.authToken) {
      throw new RuntimeClientError(
        "runtime_unavailable",
        `Orca runtime metadata is incomplete at ${metadataPath}`
      );
    }
    return metadata;
  } catch (error) {
    if (error instanceof RuntimeClientError) {
      throw error;
    }
    const denied = error instanceof Error ? runtimeAccessDeniedError(error, metadataPath) : null;
    throw denied ?? new RuntimeClientError(
      "runtime_unavailable",
      `Could not read Orca runtime metadata at ${metadataPath}.`
    );
  }
}

// src/shared/hashing/sha256.ts
var K = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
function rotateRight(value, bits) {
  return value >>> bits | value << 32 - bits;
}
function sha256Js(message) {
  const hash = new Uint32Array([
    1779033703,
    3144134277,
    1013904242,
    2773480762,
    1359893119,
    2600822924,
    528734635,
    1541459225
  ]);
  const bitLength = message.length * 8;
  const paddedLength = (message.length + 8 >> 6) * 64 + 64;
  const bytes = new Uint8Array(paddedLength);
  bytes.set(message);
  bytes[message.length] = 128;
  const view = new DataView(bytes.buffer);
  view.setUint32(paddedLength - 4, bitLength >>> 0, false);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 4294967296), false);
  const words = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      words[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 64; index += 1) {
      const s0 = rotateRight(words[index - 15], 7) ^ rotateRight(words[index - 15], 18) ^ words[index - 15] >>> 3;
      const s1 = rotateRight(words[index - 2], 17) ^ rotateRight(words[index - 2], 19) ^ words[index - 2] >>> 10;
      words[index] = words[index - 16] + s0 + words[index - 7] + s1 | 0;
    }
    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];
    for (let index = 0; index < 64; index += 1) {
      const sigma1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = e & f ^ ~e & g;
      const first = h + sigma1 + choice + K[index] + words[index] | 0;
      const sigma0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = a & b ^ a & c ^ b & c;
      const second = sigma0 + majority | 0;
      h = g;
      g = f;
      f = e;
      e = d + first | 0;
      d = c;
      c = b;
      b = a;
      a = first + second | 0;
    }
    hash[0] = hash[0] + a | 0;
    hash[1] = hash[1] + b | 0;
    hash[2] = hash[2] + c | 0;
    hash[3] = hash[3] + d | 0;
    hash[4] = hash[4] + e | 0;
    hash[5] = hash[5] + f | 0;
    hash[6] = hash[6] + g | 0;
    hash[7] = hash[7] + h | 0;
  }
  const digest = new Uint8Array(32);
  const digestView = new DataView(digest.buffer);
  for (let index = 0; index < 8; index += 1) {
    digestView.setUint32(index * 4, hash[index], false);
  }
  return digest;
}
var sha256Digest = sha256Js;
function sha2562(message) {
  return sha256Digest(message);
}

// src/shared/agent-session/lifecycle/operations/structured-agent-session-mutation.ts
function canonicalize(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value ?? null);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  const entries = Object.entries(value).filter(([, entry]) => entry !== void 0).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalize(entry)}`).join(",")}}`;
}
function structuredAgentSessionPayloadFingerprint(input) {
  const bytes = sha2562(
    new TextEncoder().encode(
      canonicalize({ method: input.method, sessionId: input.sessionId, fields: input.fields })
    )
  );
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function createStructuredAgentSessionOperationId(randomUuid, now = Date.now()) {
  const timestamp = Math.trunc(now).toString();
  const entropy = randomUuid().replaceAll("-", "").toLowerCase();
  if (!/^\d{13}$/.test(timestamp) || !/^[0-9a-f]{32}$/.test(entropy)) {
    throw new Error("Unable to create a durable operation id");
  }
  return `${timestamp}-${entropy}`;
}
export {
  AGENT_LAUNCH_RUNTIME_CAPABILITY,
  CLI_AGENT_CALLER_CLIENT_CAPABILITY,
  MAX_LOCAL_RUNTIME_RPC_MESSAGE_BYTES,
  MAX_TIMER_DELAY_MS,
  MIN_COMPATIBLE_RUNTIME_SERVER_VERSION,
  RUNTIME_PROTOCOL_VERSION,
  RUNTIME_RPC_READ_STAGED_REPLY_METHOD,
  RUNTIME_RPC_STAGED_REPLY_CLIENT_CAPABILITY,
  RemoteRuntimeClientError,
  RuntimeClientError,
  RuntimeEnvironmentStoreError,
  RuntimeRpcEnvelopeSchema,
  configureRemoteRuntimeE2EEV2HostLatch,
  createStructuredAgentSessionOperationId,
  daemonSocketDirIsTrusted,
  describeRuntimeCompatBlock,
  evaluateRuntimeCompat,
  findTransport,
  getPreferredPairedRuntimeConnection,
  isEndResult,
  isKeepaliveFrame,
  isSafeTimerDelayMs,
  readMetadata,
  readPersistedEnvironmentStore,
  readRuntimeRpcStagedReply,
  redactOrchestrationCompatibilitySecrets,
  resolveEnvironmentFromStore,
  runtimeAccessDeniedError,
  sendRemoteRuntimeRequestOnSocket,
  sendRequest,
  setEnvironmentStoreWarningSink,
  structuredAgentSessionPayloadFingerprint,
  subscribeRemoteRuntimeTransport
};
