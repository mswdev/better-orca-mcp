/**
 * `orca.search` and `orca.describe`: answered from the pinned catalog with the same functions the
 * catalog's tools and resources use (`catalog/search`, `catalog/describe`). Neither reaches Orca
 * or the policy gate: they read checked-in data, the same for every caller.
 */
import { describeMethod } from "../../catalog/describe/method-description.js";
import { describeOperation } from "../../catalog/describe/operation-description.js";
import { type OperationAddress, parseOperationAddress } from "../../catalog/operation.js";
import { searchCommands, toCommandListing } from "../../catalog/search/command-search.js";
import type { DescribeRequest, HostAnswer, SearchRequest } from "../../sandbox/host.js";
import { readSearchOptions } from "./call-arguments.js";
import {
  INVALID_OPERATION_WORDS,
  INVALID_SEARCH_OPTIONS_WORDS,
  refusal,
  UNKNOWN_OPERATION_WORDS,
} from "./failure-words.js";

/**
 * Finds operations for a request in words.
 *
 * @param request - The keywords and the options the script passed.
 * @returns The matches, best first, each listed as `orca_search` lists it (`toCommandListing`),
 *   or a refusal of options it does not accept.
 */
export function answerSearch(request: SearchRequest): HostAnswer {
  const options = readSearchOptions(request.options);
  if (options === undefined) {
    return refusal("invalid_arguments", INVALID_SEARCH_OPTIONS_WORDS);
  }
  const value = searchCommands(request.query, options).map(toCommandListing);
  return { status: "succeeded", value };
}

/**
 * Describes one operation in full: its class and why, which flags keep that class, its usage,
 * flags, positionals, notes and examples, and how this server treats it; for a runtime method, its
 * parameters and what the server does with each.
 *
 * @param request - The operation as the script named it; an alias resolves to its command.
 * @returns The description, or a refusal of an address that does not parse or a name the catalog
 *   does not have.
 */
export function answerDescribe(request: DescribeRequest): HostAnswer {
  const address = tryParseOperation(request.operation);
  if (address === undefined) {
    return refusal("invalid_operation", INVALID_OPERATION_WORDS);
  }
  const description =
    address.surface === "rpc" ? describeMethod(address.name) : describeOperation(address);
  if (description === undefined) {
    return refusal("unknown_operation", UNKNOWN_OPERATION_WORDS);
  }
  return { status: "succeeded", value: description, note: { operation: description.address } };
}

/**
 * An operation address as a script wrote it.
 *
 * @param value - The text, such as `cli:worktree list`.
 * @returns The address, or `undefined` when it does not parse.
 */
export function tryParseOperation(value: string): OperationAddress | undefined {
  try {
    return parseOperationAddress(value);
  } catch {
    return undefined;
  }
}
