import { rpcSource } from "../../_shared/rpc-source.js";
import { type ArgumentRule, type ClassificationEntry, entry } from "../../classification-row.js";

/** Where the question-answer parameters are declared at the pin. */
const QUESTION_PARAMS = "structured-agent-session-question-params.ts";
/** Where the mutation envelope is declared at the pin. */
const ENVELOPE_PARAMS = "structured-agent-session-mutation-envelope.ts";

/**
 * Which calls of `agentSession.respondToQuestion` keep the `message` class: those that answer with
 * the offered option ids and text, as the chat's person would. A file attached to an answer is a
 * path on the target's machine, and the older packed `optionId` form can carry such paths too, so
 * either makes the call `write`.
 */
const RESPOND_TO_QUESTION_RULE: ArgumentRule = {
  plainFlags: [],
  otherFlags: [],
  otherwise: "write",
  parameters: {
    plainPaths: [
      {
        path: "envelope.sessionId",
        reason: `Names the chat the answer is for (${ENVELOPE_PARAMS}).`,
      },
      {
        path: "envelope.clientOperationId",
        reason: `The caller's id for this answer, which Orca replays on a retry (agent-session-operation-ledger.ts).`,
      },
      {
        path: "envelope.expectedRuntimeFence",
        reason: `The chat's checkpoint the caller read; hosts at the pin ignore it (agent-session-mutation-envelope.ts).`,
      },
      {
        path: "envelope.payloadFingerprint",
        reason: `A digest of the answer, which Orca checks against the answer itself (agent-session-mutation-envelope.ts).`,
      },
      {
        path: "itemId",
        reason:
          "The pending question to answer; another kind of item is refused (journal-prompt-mutation.ts).",
      },
      {
        path: "expectedRevision",
        reason:
          "The question's revision the caller read; a moved question is refused (journal-prompt-mutation.ts).",
      },
      {
        path: "answers[].questionId",
        reason: `Which question of the prompt an answer is for (${QUESTION_PARAMS}).`,
      },
      {
        path: "answers[].optionIds[]",
        reason: `Options the question offered; Orca refuses any other (agent-session-question-answer.ts).`,
      },
      {
        path: "answers[].other",
        reason: `The caller's own words for a question that takes them, delivered to the agent as text (${QUESTION_PARAMS}).`,
      },
    ],
    otherPaths: [
      {
        path: "answers[].attachments[]",
        reason: `Paths on the target's machine whose files Orca reads into the answer (structured-agent-session-turns-prompt.ts).`,
      },
      {
        path: "optionId",
        reason:
          "The older packed form, which can carry a grouped answer with its file paths (agent-session-question-answer.ts).",
      },
    ],
  },
};

/** Classification of Orca's chats (structured agent sessions), their attachments and agent transcripts: `agentSession`, `agentSessionAttachment` and `nativeChat`. */
export const RPC_AGENT_SESSION_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:agentSession.accountUsage", "exec", {
    reason:
      "Reads the chat account's plan and rate limits from its provider with that account's stored credentials; with no live connection on that account it starts a short-lived headless Codex app-server on the host to ask. No credential comes back.",
    source: rpcSource(
      "structured-sessions/catalog/structured-agent-session-account-usage.ts:85",
      "src/main/codex/structured/session-lifecycle/codex-session-account-usage.ts:38",
    ),
  }),
  entry("rpc:agentSession.acknowledgeAttention", "write", {
    reason: "Acknowledges a chat's notification attention up to a cursor.",
    source: rpcSource(
      "structured-sessions/subscriptions/structured-agent-session-turn-completion-stream.ts:23",
    ),
  }),
  entry("rpc:agentSession.agents", "read", {
    reason: "Lists the chat agents this build registers and their capabilities.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-agents.ts:28"),
  }),
  entry("rpc:agentSession.approveAutoReviewDenial", "exec", {
    reason:
      "Approves an action the auto-reviewer denied, letting the agent run it; refused to any caller but the desktop window.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-auto-review-approval.ts:8",
    ),
  }),
  entry("rpc:agentSession.backgroundCommand", "read", {
    reason: "Returns the exact command line of an agent's background command.",
    source: rpcSource(
      "structured-sessions/history/structured-agent-session-background-command.ts:13",
    ),
  }),
  entry("rpc:agentSession.cancel", "write", {
    reason: "Cancels a chat's running turn or task.",
    source: rpcSource("structured-agent-session-cancel-method.ts:12"),
  }),
  entry("rpc:agentSession.cancelUsageLimitContinue", "write", {
    reason: "Cancels the automatic continue planned for after a usage limit resets.",
    source: rpcSource(
      "structured-sessions/catalog/structured-agent-session-usage-limit-continue.ts:7",
    ),
  }),
  entry("rpc:agentSession.close", "write", {
    reason: "Closes a chat's tab and stops its agent, unless a bot's work owns it; the chat stays.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-close-method.ts:22",
    ),
  }),
  entry("rpc:agentSession.commands", "read", {
    reason: "Reads the slash commands a chat's agent offers.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-options-read.ts:53"),
  }),
  entry("rpc:agentSession.continuationContext", "read", {
    reason: "Reads the context a continued chat would carry.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-options-read.ts:37"),
  }),
  entry("rpc:agentSession.continueInterrupted", "exec", {
    reason: "Continues an interrupted turn, starting the chat's agent again.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-restart-resume.ts:125",
    ),
  }),
  entry("rpc:agentSession.conversationCommand", "write", {
    reason:
      "Runs a conversation command (such as compacting) on a chat's agent with caller-given instructions.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:109"),
  }),
  entry("rpc:agentSession.conversationOutline", "read", {
    reason: "Reads a chat's outline.",
    source: rpcSource(
      "structured-sessions/history/structured-agent-session-conversation-outline.ts:12",
    ),
  }),
  entry("rpc:agentSession.create", "exec", {
    reason: "Creates a chat and launches its agent.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:123"),
  }),
  entry("rpc:agentSession.createSupport", "read", {
    reason: "Reports whether a chat with the given agent can be created in a worktree.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:116"),
  }),
  entry("rpc:agentSession.currentRequests", "read", {
    reason: "Reads the approvals and questions a chat is waiting on.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-current-requests.ts:19",
    ),
  }),
  entry("rpc:agentSession.delete", "destructive", {
    reason: "Deletes a chat and its history for good; owner only.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-delete-method.ts:9",
    ),
  }),
  entry("rpc:agentSession.earlierOperations", "read", {
    reason: "Reads earlier operations of a chat's journal.",
    source: rpcSource("structured-sessions/history/structured-agent-session-send-recorded.ts:43"),
  }),
  entry("rpc:agentSession.ensure", "exec", {
    reason:
      "Attaches a chat record at a caller-supplied location, provider, account home and handle; the next send starts the agent in that home, whose settings can name the commands the agent runs, as `create` does.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:133"),
  }),
  entry("rpc:agentSession.find", "read", {
    reason: "Searches a chat's transcript.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:214"),
  }),
  entry("rpc:agentSession.handoffStatus", "read", {
    reason: "Reads a chat's handoff status.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-options-read.ts:45"),
  }),
  entry("rpc:agentSession.history", "read", {
    reason: "Reads a chat's history.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:231"),
  }),
  entry("rpc:agentSession.hold", "read", {
    reason: "Only loads the chat host for the session; it records no hold.",
    source: rpcSource("structured-sessions/conversation/structured-agent-session-hold.ts:17"),
  }),
  entry("rpc:agentSession.item", "read", {
    reason: "Reads one item of a chat's history.",
    source: rpcSource("structured-sessions/history/structured-agent-session-item.ts:14"),
  }),
  entry("rpc:agentSession.liveTextShown", "write", {
    reason: "Records whether a viewer shows a chat's live text, which steers live-text delivery.",
    source: rpcSource(
      "structured-sessions/subscriptions/structured-agent-session-live-text-shown-method.ts:12",
    ),
  }),
  entry("rpc:agentSession.mcp", "exec", {
    reason: "Manages a chat agent's MCP servers, which run commands.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-mcp.ts:24"),
  }),
  entry("rpc:agentSession.modelCatalog", "exec", {
    reason:
      "Lists the models a chat's agent offers; a relist, a wait for listing or a stale catalog can start the agent's CLI headless, such as a short-lived Codex app-server, and save the new catalog.",
    source: rpcSource(
      "structured-sessions/catalog/structured-agent-session-options-read.ts:88",
      "src/main/native-chat/agent-model-catalog/agent-model-catalog-lookup.ts:57",
      "src/main/codex/structured/catalog/codex-model-catalog-probe.ts:135",
    ),
  }),
  entry("rpc:agentSession.options", "read", {
    reason: "Reads a chat's options and models.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-options-read.ts:64"),
  }),
  entry("rpc:agentSession.queuedMessageDelete", "write", {
    reason: "Deletes a message queued in a chat before it is sent.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-queued-methods.ts:86",
    ),
  }),
  entry("rpc:agentSession.queuedMessageEditHold", "write", {
    reason: "Takes or releases the edit lease on a queued message.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-queued-methods.ts:49",
    ),
  }),
  entry("rpc:agentSession.queuedMessageMove", "write", {
    reason: "Reorders a chat's queued messages.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-queued-methods.ts:94",
    ),
  }),
  entry("rpc:agentSession.queuedMessageSend", "write", {
    reason: "Sends a queued message to the chat's agent now.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-queued-methods.ts:63",
    ),
  }),
  entry("rpc:agentSession.queuedMessageUpdate", "write", {
    reason: "Replaces a queued message's text, images and skills.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-queued-methods.ts:31",
    ),
  }),
  entry("rpc:agentSession.queuedMessagesResume", "write", {
    reason: "Resumes sending a chat's paused queue.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-queued-methods.ts:102",
    ),
  }),
  entry("rpc:agentSession.queuedMessagesSendAll", "write", {
    reason: "Sends every queued message to the chat's agent.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-queued-methods.ts:75",
    ),
  }),
  entry("rpc:agentSession.readVisual", "read", {
    reason: "Reads a visual file from the chat's own visual folder.",
    source: rpcSource("structured-sessions/attachments/structured-agent-session-visual.ts:44"),
  }),
  entry("rpc:agentSession.readVisualImage", "write", {
    reason:
      "Reads an image by a caller-named path anywhere on the host but devices and network shares; it returns only bytes that sniff as an image, at most the visual image size limit.",
    source: rpcSource(
      "structured-sessions/attachments/structured-agent-session-visual.ts:56",
      "src/main/native-chat/conversation-files/native-chat-visual-image-read.ts:56",
    ),
  }),
  entry("rpc:agentSession.regenerateName", "write", {
    reason: "Regenerates a chat's name.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-regenerate-name.ts:12",
    ),
  }),
  entry("rpc:agentSession.release", "read", {
    reason: "Only checks the chat host can be cleaned up; it releases nothing recorded.",
    source: rpcSource("structured-sessions/conversation/structured-agent-session-hold.ts:27"),
  }),
  entry("rpc:agentSession.rename", "write", {
    reason: "Renames a chat.",
    source: rpcSource("structured-sessions/conversation/structured-agent-session-rename.ts:13"),
  }),
  entry("rpc:agentSession.respondToApproval", "exec", {
    reason:
      "Answers an agent's approval prompt, which can let it run a command; an option can grant a standing permission (allow_always).",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-prompt-response.ts:19",
    ),
  }),
  entry("rpc:agentSession.respondToQuestion", "message", {
    reason:
      "Answers a question an agent asked in its chat with options it offered or the caller's text; Orca refuses it for an approval.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-prompt-response.ts:30",
      "src/main/native-chat/agent-session-journal/writing/journal-prompt-mutation.ts:43",
    ),
    argumentRule: RESPOND_TO_QUESTION_RULE,
  }),
  entry("rpc:agentSession.restartContinue", "exec", {
    reason: "Continues chats interrupted by a restart, starting their agents again.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-restart-resume.ts:70",
    ),
  }),
  entry("rpc:agentSession.restartLaunchSettled", "write", {
    reason: "Waits for the restart continuation and marks its offer answered.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-restart-resume.ts:88",
    ),
  }),
  entry("rpc:agentSession.restartResumable", "read", {
    reason: "Lists chats a restart interrupted that can be continued.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-restart-resume.ts:30",
    ),
  }),
  entry("rpc:agentSession.restartResumableDismiss", "write", {
    reason: "Dismisses restart-continue offers.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-restart-resume.ts:47",
    ),
  }),
  entry("rpc:agentSession.restartResume", "exec", {
    reason:
      "Retired at the pin (answers no results); its name resumes interrupted chats, which an older runtime still does.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-restart-resume.ts:137",
    ),
  }),
  entry("rpc:agentSession.resumeUsageLimitContinue", "write", {
    reason: "Re-arms the automatic continue planned for after a usage limit resets.",
    source: rpcSource(
      "structured-sessions/catalog/structured-agent-session-usage-limit-continue.ts:18",
    ),
  }),
  entry("rpc:agentSession.reveal", "write", {
    reason: "Brings a chat into view in Orca or on the calling device.",
    source: rpcSource("structured-sessions/conversation/structured-agent-session-reveal.ts:36"),
  }),
  entry("rpc:agentSession.rewind", "destructive", {
    reason:
      "Rewinds a chat to an item, dropping what came after and, with restoreFiles, restoring the worktree's files.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:83"),
  }),
  entry("rpc:agentSession.rewindCheckpoint", "read", {
    reason: "Checks whether a chat can be rewound to an item.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:94"),
  }),
  entry("rpc:agentSession.send", "write", {
    reason:
      "Sends a message to a chat's agent; its options can switch the agent, model and target, so the strictest call is write.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:140"),
  }),
  entry("rpc:agentSession.sendRecorded", "read", {
    reason: "Reports whether a sent message was recorded.",
    source: rpcSource("structured-sessions/history/structured-agent-session-send-recorded.ts:31"),
  }),
  entry("rpc:agentSession.setOption", "admin", {
    reason:
      "Changes one option of a chat, such as its model or mode; the `permissionMode` option hands a new approval mode to the running agent, and `full-access` lets it act without asking.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-prompt-response.ts:41",
      "src/main/native-chat/agent-session-wire/operations/structured-agent-session-host-mutations.ts:259",
      "src/shared/agent-launch/permissions/agent-chat-permission-mode.ts:15",
    ),
  }),
  entry("rpc:agentSession.signInEnv", "read", {
    reason:
      "Returns the environment variable naming the chat account's home, for signing in to it; no credential.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-sign-in-env.ts:47"),
  }),
  entry("rpc:agentSession.skipAsyncQuestions", "write", {
    reason: "Skips an agent's pending questions.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-skip-async-questions.ts:7",
    ),
  }),
  entry("rpc:agentSession.sleepWorkspace", "write", {
    reason: "Puts a workspace's chats to sleep, stopping their agents until woken.",
    source: rpcSource("structured-sessions/structured-agent-session.ts:151"),
  }),
  entry("rpc:agentSession.subscribe", "read", {
    reason: "Streams a chat's journal; subscribing never starts or keeps alive its agent.",
    source: rpcSource(
      "structured-sessions/subscriptions/structured-agent-session-subscribe-method.ts:25",
    ),
  }),
  entry("rpc:agentSession.subscribeAvailability", "read", {
    reason: "Streams which chat agents are available; subscribing changes nothing.",
    source: rpcSource("structured-sessions/catalog/structured-agent-session-agents.ts:51"),
  }),
  entry("rpc:agentSession.subscribeStatus", "read", {
    reason:
      "Streams chat status; subscribing may first restore the host's saved chat tabs, which starts no agent.",
    source: rpcSource(
      "structured-sessions/subscriptions/structured-agent-session-status-stream.ts:51",
      "session-tabs/structured-session-tab-restore.ts:6",
    ),
  }),
  entry("rpc:agentSession.subscribeTurnCompletions", "read", {
    reason:
      "Streams completed turns and, with includePrompts, their prompts; subscribing changes nothing.",
    source: rpcSource(
      "structured-sessions/subscriptions/structured-agent-session-turn-completion-stream.ts:50",
    ),
  }),
  entry("rpc:agentSession.threadGoal", "write", {
    reason: "Changes a chat's thread goal.",
    source: rpcSource(
      "structured-sessions/conversation/structured-agent-session-thread-goal.ts:15",
    ),
  }),
  entry("rpc:agentSession.toolCaller", "admin", {
    reason:
      "Returns the identity environment bound to a shared tool process token; local CLI only.",
    source: rpcSource("structured-sessions/identity/structured-agent-session-tool-caller.ts:8"),
  }),
  entry("rpc:agentSession.unsubscribe", "write", {
    reason:
      "Ends the subscriptions to the chat `sessionId` that were opened under the caller's connection, or with `subscriptionId` only that stream. Orca matches them by key and checks no other owner; a call with no connection id, as on the local socket, uses the shared key `local`, so it ends every local caller's subscriptions to that chat.",
    source: rpcSource(
      "structured-sessions/structured-agent-session.ts:261",
      "src/main/runtime/rpc/methods/structured-sessions/subscriptions/structured-agent-session-subscription-id.ts:10-13",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:51-63",
    ),
  }),
  entry("rpc:agentSessionAttachment.read", "read", {
    reason:
      "Reads a preview of a stored chat attachment; paths outside the attachment store are refused.",
    source: rpcSource(
      "structured-sessions/attachments/structured-agent-session-attachments.ts:124",
      "src/main/native-chat/agent-session-attachments/agent-session-attachment-preview-read.ts:19",
    ),
  }),
  entry("rpc:agentSessionAttachment.readTextChunk", "read", {
    reason: "Reads a text chunk of a stored chat attachment; paths outside the store are refused.",
    source: rpcSource("structured-sessions/attachments/structured-agent-session-attachments.ts:42"),
  }),
  entry("rpc:agentSessionAttachment.uploadAbort", "write", {
    reason: "Aborts the caller's own attachment upload.",
    source: rpcSource(
      "structured-sessions/attachments/structured-agent-session-attachments.ts:114",
    ),
  }),
  entry("rpc:agentSessionAttachment.uploadAppend", "write", {
    reason: "Appends bytes to the caller's own attachment upload.",
    source: rpcSource("structured-sessions/attachments/structured-agent-session-attachments.ts:72"),
  }),
  entry("rpc:agentSessionAttachment.uploadCommit", "write", {
    reason: "Commits the caller's own upload into the attachment store.",
    source: rpcSource("structured-sessions/attachments/structured-agent-session-attachments.ts:82"),
  }),
  entry("rpc:agentSessionAttachment.uploadStart", "write", {
    reason: "Starts an attachment upload for a chat or a bot item.",
    source: rpcSource("structured-sessions/attachments/structured-agent-session-attachments.ts:52"),
  }),
  entry("rpc:agentSessionAttachment.uploadStream", "write", {
    reason: "Receives an attachment upload as binary frames; subscribing stores the bytes sent.",
    source: rpcSource("structured-sessions/attachments/structured-agent-session-attachments.ts:92"),
  }),
  entry("rpc:nativeChat.readSession", "write", {
    reason:
      "Reads an agent transcript's tail; a caller-named local transcript path is read as given, and only lines that parse as transcript messages come back.",
    source: rpcSource(
      "native-chat/native-chat.ts:80",
      "src/main/native-chat/transcript-filesystem/ssh-transcript-path.ts:30",
    ),
  }),
  entry("rpc:nativeChat.subscribe", "write", {
    reason:
      "Streams an agent transcript; subscribing watches a caller-named local transcript path as given.",
    source: rpcSource(
      "native-chat/native-chat.ts:119",
      "src/main/native-chat/transcript-filesystem/ssh-transcript-path.ts:30",
    ),
  }),
  entry("rpc:nativeChat.unsubscribe", "write", {
    reason:
      "Ends the transcript subscriptions opened under the caller's connection, or with `subscriptionId` only that one. Orca matches them by key and checks no other owner; a call with no connection id, as on the local socket, uses the shared key `local`, so it ends every local caller's.",
    source: rpcSource(
      "native-chat/native-chat.ts:284",
      "src/main/runtime/rpc/methods/native-chat/native-chat.ts:284-297",
      "src/main/runtime/rpc/server/runtime-rpc-request-admission.ts:51-63",
    ),
  }),
];
