import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of Google (`google`): Gmail, Calendar, Contacts, Drive, Docs and Sheets, called as an account signed in on the host with its stored OAuth tokens. `account` only picks a connected account. A `botToken` only narrows a call to that bot's accounts; without one, or from a paired device, the caller acts as the owner (`src/main/bots/bot-of-caller.ts:42`). Mail, files and events are what those accounts hold; a read hands out no token or signed link. Writes that reach other people cannot be recalled, so they are destructive: sending mail, invitations, sharing, and putting a file in a folder, where it takes the folder's sharing. Editing a file others can already see keeps its audience, so it stays write. */
export const RPC_GOOGLE_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:google.bot.connected", "write", {
    reason:
      "Answers a bot's Google setup card in the owner's Orca, telling the bot its account is connected. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google.ts:263"),
  }),
  entry("rpc:google.bot.set", "admin", {
    reason:
      "Turns a bot's access to Google on or off and sets which connected accounts it may use. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google.ts:222"),
  }),
  entry("rpc:google.calendar.calendars", "read", {
    reason:
      "Lists the account's calendars. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-read.ts:56"),
  }),
  entry("rpc:google.calendar.create", "destructive", {
    reason:
      "Creates a calendar event and sends invitations to its guests, which cannot be recalled. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:54"),
  }),
  entry("rpc:google.calendar.delete", "destructive", {
    reason:
      "Deletes a calendar event, or a whole series, and can notify its guests. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:77"),
  }),
  entry("rpc:google.calendar.get", "read", {
    reason:
      "Shows one calendar event, with its meeting link. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-read.ts:64"),
  }),
  entry("rpc:google.calendar.list", "read", {
    reason:
      "Lists calendar events in a time range. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-read.ts:48"),
  }),
  entry("rpc:google.calendar.respond", "destructive", {
    reason:
      "Answers an invitation, which the organiser is told of. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:85"),
  }),
  entry("rpc:google.calendar.suggestTime", "read", {
    reason:
      "Finds free times across calendars; books nothing. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:96"),
  }),
  entry("rpc:google.calendar.update", "destructive", {
    reason:
      "Changes a calendar event and can notify its guests. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:69"),
  }),
  entry("rpc:google.client.export", "admin", {
    reason:
      "Returns the host's Google OAuth client, its secret included. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google.ts:144", "src/main/google/google-connect.ts:158"),
  }),
  entry("rpc:google.client.import", "admin", {
    reason:
      "Stores a Google OAuth client, sent as its file's text with its secret, as the client Orca signs in with. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google.ts:134", "src/main/google/google-connect.ts:140"),
  }),
  entry("rpc:google.contacts.find", "read", {
    reason:
      "Looks a person's email address up by name in the account's contacts. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-read.ts:72"),
  }),
  entry("rpc:google.default.set", "admin", {
    reason:
      "Chooses which connected Google account Orca uses by default. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google.ts:206"),
  }),
  entry("rpc:google.disconnect", "destructive", {
    reason:
      "Disconnects a Google account and deletes its stored tokens; with `revoke`, Google ends the grant too. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google.ts:195"),
  }),
  entry("rpc:google.docs.append", "write", {
    reason:
      "Appends text to a Google Doc. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:139"),
  }),
  entry("rpc:google.docs.comment", "write", {
    reason:
      "Comments on a Google Doc as the account. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:154"),
  }),
  entry("rpc:google.docs.create", "destructive", {
    reason:
      "Creates a Google Doc; in a `folder` it takes that folder's sharing, so the folder's people can see it, which cannot be taken back. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:128", "src/main/google/google-docs.ts:101"),
  }),
  entry("rpc:google.docs.read", "read", {
    reason:
      "Reads a Google Doc's text. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:121"),
  }),
  entry("rpc:google.docs.replace", "write", {
    reason:
      "Replaces text in a Google Doc, or suggests the change. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:146"),
  }),
  entry("rpc:google.drive.download", "read", {
    reason:
      "Returns a Drive file's bytes in the answer; nothing is written on the host. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:73", "src/main/google/google-drive-read.ts:136"),
  }),
  entry("rpc:google.drive.list", "read", {
    reason:
      "Lists a Drive folder. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:58"),
  }),
  entry("rpc:google.drive.mkdir", "destructive", {
    reason:
      "Makes a Drive folder; made `in` another folder it takes that folder's sharing, so the folder's people can see it, which cannot be taken back. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:92", "src/main/google/google-drive.ts:148"),
  }),
  entry("rpc:google.drive.move", "destructive", {
    reason:
      "Moves a Drive file into another folder; the file takes that folder's sharing, so moving it into a shared folder lets the folder's people see it, which cannot be taken back. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:103"),
  }),
  entry("rpc:google.drive.read", "read", {
    reason:
      "Reads a Drive file's text. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:66"),
  }),
  entry("rpc:google.drive.search", "read", {
    reason:
      "Searches Drive. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:50"),
  }),
  entry("rpc:google.drive.share", "destructive", {
    reason:
      "Grants people access to a Drive file and can notify them; what they saw cannot be taken back. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:110"),
  }),
  entry("rpc:google.drive.upload", "destructive", {
    reason:
      "Uploads data the caller sends as a Drive file; in a `folder` it takes that folder's sharing, so the folder's people can see it, which cannot be taken back. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:81", "src/main/google/google-drive.ts:112"),
  }),
  entry("rpc:google.finishSignIn", "admin", {
    reason:
      "Finishes connecting a Google account the same caller started, storing its tokens on the host.",
    source: rpcSource("google.ts:180"),
  }),
  entry("rpc:google.gmail.attachment", "read", {
    reason:
      "Returns a mail attachment's bytes in the answer; nothing is written on the host. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-read.ts:40", "src/main/google/google-gmail-read.ts:234"),
  }),
  entry("rpc:google.gmail.draft", "write", {
    reason:
      "Creates or updates a Gmail draft. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:27"),
  }),
  entry("rpc:google.gmail.modify", "write", {
    reason:
      "Adds or removes Gmail labels, which archives, marks read or moves mail; it can be undone. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:46"),
  }),
  entry("rpc:google.gmail.read", "read", {
    reason:
      "Reads a mail message or thread. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-read.ts:32"),
  }),
  entry("rpc:google.gmail.search", "read", {
    reason:
      "Searches mail. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-read.ts:24"),
  }),
  entry("rpc:google.gmail.send", "destructive", {
    reason:
      "Sends a Gmail draft, which cannot be recalled. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-write.ts:38"),
  }),
  entry("rpc:google.sheets.append", "write", {
    reason:
      "Appends rows to a Google Sheet. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:188"),
  }),
  entry("rpc:google.sheets.create", "write", {
    reason:
      "Creates a Google Sheet. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:165"),
  }),
  entry("rpc:google.sheets.read", "read", {
    reason:
      "Reads Google Sheet cells. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:173"),
  }),
  entry("rpc:google.sheets.upsert", "write", {
    reason:
      "Updates or adds a row in a Google Sheet by a key column. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:196"),
  }),
  entry("rpc:google.sheets.write", "write", {
    reason:
      "Writes Google Sheet cells, replacing what is there. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google-files.ts:180"),
  }),
  entry("rpc:google.signIn.cancel", "write", {
    reason: "Cancels a Google sign-in the same caller started.",
    source: rpcSource("google.ts:188"),
  }),
  entry("rpc:google.signIn.start", "admin", {
    reason:
      "Starts connecting a Google account: an OAuth sign-in that can open a browser on the host. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource("google.ts:154"),
  }),
  entry("rpc:google.signIn.wait", "admin", {
    reason:
      "Waits for progress on a Google sign-in the same caller started; part of connecting an account.",
    source: rpcSource("google.ts:172"),
  }),
  entry("rpc:google.status", "write", {
    reason:
      "Shows the connected Google accounts, their services and the OAuth client's state; with `check` it probes each account and saves what it finds, so it is not read. `callerSessionId` can name any bot chat, which only narrows a bot's own call.",
    source: rpcSource(
      "google.ts:109",
      "src/main/runtime/rpc/methods/google-status-read.ts:43",
      "src/main/google/google-connect.ts:190",
    ),
  }),
];
