import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the host's speech methods (`speech`): its voice settings, the speech models it downloads, its OpenAI speech key, and dictation a client streams to it. */
export const RPC_SPEECH_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:speech.dictation.cancel", "write", {
    reason:
      "Cancels the calling client's dictation and discards its audio. Through this server every client shares one connection per target, so it can reach any client's dictation.",
    source: rpcSource(
      "speech/speech.ts:76",
      "src/main/runtime/speech/runtime-mobile-dictation-controller.ts:186-196",
    ),
  }),
  entry("rpc:speech.dictation.chunk", "write", {
    reason:
      "Feeds caller audio into the calling client's dictation, to be transcribed by the chosen speech model: a local model on the host, or a cloud service with the key saved on the host. Through this server every client shares one connection per target, so it can reach any client's dictation.",
    source: rpcSource(
      "speech/speech.ts:61",
      "src/main/runtime/speech/runtime-mobile-dictation-controller.ts:125-160",
    ),
  }),
  entry("rpc:speech.dictation.finish", "exec", {
    reason:
      "Ends the calling client's dictation and returns its text. With dictation cleanup on in settings, it first runs the configured text-generation agent on the transcribed text, which comes from the caller's audio, in a folder Orca keeps for it. Through this server every client shares one connection per target, so it can reach any client's dictation.",
    source: rpcSource(
      "speech/speech.ts:68",
      "src/main/runtime/speech/runtime-mobile-dictation-controller.ts:161-185",
      "src/main/speech/dictation-cleanup-service.ts:37-80",
    ),
  }),
  entry("rpc:speech.dictation.setup", "admin", {
    reason:
      "Changes the host's voice settings: whether dictation is on, its speech model and its record mode.",
    source: rpcSource(
      "speech/speech.ts:37",
      "src/main/runtime/speech/runtime-mobile-speech-catalog.ts:137-167",
    ),
  }),
  entry("rpc:speech.dictation.start", "write", {
    reason:
      "Starts a dictation for the calling client with a ready speech model, ending that client's earlier dictation; dictation must be on in settings. Through this server every client shares one connection per target, so it can reach any client's dictation.",
    source: rpcSource(
      "speech/speech.ts:53",
      "src/main/runtime/speech/runtime-mobile-dictation-controller.ts:49-123",
    ),
  }),
  entry("rpc:speech.models.delete", "destructive", {
    reason:
      "Deletes a downloaded speech model's files, which only a new download restores, and clears it as the selected model if it was.",
    source: rpcSource(
      "speech/speech.ts:29",
      "src/main/runtime/speech/runtime-mobile-speech-catalog.ts:119-135",
      "src/main/speech/speech-model-deletion.ts:50-79",
    ),
  }),
  entry("rpc:speech.models.download", "write", {
    reason:
      "Downloads a speech model Orca lists into its own model folder. (1) Orca chooses the folder from the model's catalog id. (2) Nothing is unpacked: each file is written under a fixed name that cannot hold a path separator or `..`. (3) The caller names only a catalog id: Orca builds each address from the catalog's fixed repository and revision, and checks each file's SHA-256 against the catalog.",
    source: rpcSource(
      "speech/speech.ts:22",
      "src/main/runtime/speech/runtime-mobile-speech-catalog.ts:105-117",
      "src/main/speech/model-manager.ts:140-175,295-326",
      "src/main/speech/model-download-catalog.ts:3-14",
    ),
  }),
  entry("rpc:speech.models.list", "read", {
    reason:
      "Returns the host's voice settings, its dictation terms (with the repository's, for `worktreeId`) and the speech models it offers with their download state; for a cloud model it checks only that a key file exists, never reading the key. The first speech call in a process creates Orca's own model folder and, on Windows, may copy an older cache into it; nothing a later read sees changes.",
    source: rpcSource(
      "speech/speech.ts:15",
      "src/main/runtime/speech/runtime-mobile-speech-catalog.ts:60-103",
      "src/main/speech/model-manager.ts:43-53,84-121",
      "src/main/speech/cloud-transcription-target.ts:30-34",
    ),
  }),
  entry("rpc:speech.openAiKey.clear", "destructive", {
    reason: "Deletes the saved OpenAI speech key; only a person can enter it again.",
    source: rpcSource("speech/speech.ts:98", "src/main/speech/openai-api-key-store.ts:153-158"),
  }),
  entry("rpc:speech.openAiKey.set", "admin", {
    reason:
      "Saves an OpenAI speech key, a credential, after checking it against OpenAI's transcription endpoint.",
    source: rpcSource(
      "speech/speech.ts:91",
      "src/main/speech/openai-api-key-verification.ts:18-24",
    ),
  }),
  entry("rpc:speech.openAiKey.status", "read", {
    reason:
      "Says whether an OpenAI speech key is saved and how it is protected at rest; it checks the file's presence and shape and never decrypts the key.",
    source: rpcSource("speech/speech.ts:84", "src/main/speech/openai-api-key-store.ts:54-83"),
  }),
];
