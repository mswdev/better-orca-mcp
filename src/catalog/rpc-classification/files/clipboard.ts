import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** The methods' handlers. */
const CLIPBOARD_METHODS = "clipboard/clipboard.ts";

/** Where a pasted image is saved, and refused for an SSH host. */
const SAVE = "src/main/window/clipboard/clipboard-image-temp-file.ts:38-66";

/** Says who can touch an upload by its id. */
const UPLOAD_OWNER =
  "Orca checks the upload's owner only for a phone; any other caller can name any upload by its id.";

/** Classification of pasted images (`clipboard`): images a client pastes, saved as files on this host for terminals and agents to use. */
export const RPC_CLIPBOARD_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:clipboard.abortImageUpload", "write", {
    reason: `Drops an image upload in progress and its received pieces. ${UPLOAD_OWNER}`,
    source: rpcSource(`${CLIPBOARD_METHODS}:80-93,198-212`),
  }),
  entry("rpc:clipboard.appendImageUploadChunk", "write", {
    reason: `Adds the next piece of image data to an upload in progress, up to the size it was started with. ${UPLOAD_OWNER}`,
    source: rpcSource(`${CLIPBOARD_METHODS}:80-93,149-168`),
  }),
  entry("rpc:clipboard.commitImageUpload", "write", {
    reason: `Saves a finished image upload as a new file in this host's temporary folder and returns its path. ${UPLOAD_OWNER}`,
    source: rpcSource(`${CLIPBOARD_METHODS}:80-93,169-197`, SAVE),
  }),
  entry("rpc:clipboard.saveImageAsTempFile", "write", {
    reason:
      "Saves the caller's image data, up to Orca's image size limit, as a new file in this host's temporary folder and returns its path. A `connectionId` is refused.",
    source: rpcSource(`${CLIPBOARD_METHODS}:105-124`, SAVE),
  }),
  entry("rpc:clipboard.startImageUpload", "write", {
    reason:
      "Starts an image upload held in memory for five minutes, with `fileName` as the saved file's name; at most eight run at once, so a caller can keep others from starting.",
    source: rpcSource(`${CLIPBOARD_METHODS}:13-14,125-148`),
  }),
];
