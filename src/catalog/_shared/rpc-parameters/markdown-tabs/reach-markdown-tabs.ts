import { type RpcParameterReach, selectorReach } from "../reach-row.js";

/** The methods' handlers, which use the resolved tab list and `tabId` only. */
const HANDLERS = "src/main/runtime/rpc/methods/session-tabs/session-tab-markdown-methods.ts:14-31";

/** Where Orca resolves whose tab list a call reads, from `worktree` and `person` alone. */
const TAB_LIST_TARGET = "src/main/runtime/rpc/methods/session-tabs/session-tab-target.ts:32-73";

/** The rows one markdown tab method has. */
function markdownTabRows(method: string): RpcParameterReach[] {
  return [
    selectorReach(method, "tabId", {
      selector: "record",
      detail: "a markdown tab in the tab list the call resolved",
      source: `${HANDLERS}; src/main/runtime/files/paths/runtime-markdown-tab-operations.ts:61-69`,
    }),
    selectorReach(method, "person.accountId", {
      selector: "record",
      detail:
        "the person whose tab list holds the tab, read as the host's records of that person's workspace; a bot-share caller that names one is refused",
      source: TAB_LIST_TARGET,
    }),
  ];
}

/** What the parameters of the runtime's markdown tab methods reach. */
export const RPC_MARKDOWN_TAB_PARAMETER_REACH: readonly RpcParameterReach[] = [
  "markdown.readTab",
  "markdown.saveTab",
].flatMap(markdownTabRows);
