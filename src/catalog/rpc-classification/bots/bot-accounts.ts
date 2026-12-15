import { rpcSource } from "../../_shared/rpc-source.js";
import { type ClassificationEntry, entry } from "../../classification-row.js";

/** Classification of the bots' connected accounts: Slack, Discord, GitHub and Linear apps, linked people and account connects (`bots`). */
export const RPC_BOT_ACCOUNT_ROWS: readonly ClassificationEntry[] = [
  entry("rpc:bots.connect.cancel", "write", {
    reason: "Cancels an account connect.",
    source: rpcSource("bots-connect.ts:61"),
  }),
  entry("rpc:bots.connect.redeem", "admin", {
    reason: "Redeems a connect link's code at the Orca cloud.",
    source: rpcSource("bots-connect.ts:72"),
  }),
  entry("rpc:bots.connect.start", "admin", {
    reason:
      "Starts connecting an account (Slack, GitHub and others) to the Orca cloud for the bots, returning the sign-in link.",
    source: rpcSource("bots-connect.ts:37"),
  }),
  entry("rpc:bots.connect.wait", "admin", {
    reason: "Waits for an account connect to finish; needs accounts-admin.",
    source: rpcSource("bots-connect.ts:54"),
  }),
  entry("rpc:bots.discord.disconnect", "destructive", {
    reason: "Disconnects the bots' app from a Discord server.",
    source: rpcSource("bots-discord.ts:68"),
  }),
  entry("rpc:bots.discord.guilds", "admin", {
    reason: "Lists the Discord servers the bots' app is in; needs accounts-admin.",
    source: rpcSource("bots-discord.ts:34"),
  }),
  entry("rpc:bots.discord.install", "admin", {
    reason: "Starts installing the bots' Discord app in a server, returning the install link.",
    source: rpcSource("bots-discord.ts:26"),
  }),
  entry("rpc:bots.discord.join", "admin", {
    reason: "Has the bots' app join a Discord server.",
    source: rpcSource("bots-discord.ts:42"),
  }),
  entry("rpc:bots.discord.people", "admin", {
    reason: "Lists a Discord server's people; needs accounts-admin.",
    source: rpcSource("bots-discord.ts:50"),
  }),
  entry("rpc:bots.discord.setDefaultBot", "admin", {
    reason: "Sets which bot answers a Discord server or person.",
    source: rpcSource("bots-discord.ts:58"),
  }),
  entry("rpc:bots.discord.state", "admin", {
    reason: "Reads the Orca cloud's Discord connection for the bots; needs accounts-admin.",
    source: rpcSource("bots-discord.ts:15"),
  }),
  entry("rpc:bots.discord.unlink", "destructive", {
    reason: "Unlinks a person's Discord account from the bots.",
    source: rpcSource("bots-discord.ts:76"),
  }),
  entry("rpc:bots.github.setDefaultBot", "admin", {
    reason: "Sets which bot answers a GitHub person.",
    source: rpcSource("bots-github.ts:54"),
  }),
  entry("rpc:bots.github.state", "admin", {
    reason: "Reads the Orca cloud's GitHub connection for the bots; needs accounts-admin.",
    source: rpcSource("bots-github.ts:16"),
  }),
  entry("rpc:bots.github.unlink", "destructive", {
    reason: "Unlinks a person's GitHub account from the bots.",
    source: rpcSource("bots-github.ts:46"),
  }),
  entry("rpc:bots.github.users", "admin", {
    reason: "Lists GitHub users linked to the bots; needs accounts-admin.",
    source: rpcSource("bots-github.ts:38"),
  }),
  entry("rpc:bots.linear.members", "admin", {
    reason: "Lists a Linear workspace's members; needs accounts-admin.",
    source: rpcSource("bots-linear.ts:42"),
  }),
  entry("rpc:bots.linear.setDefaultBot", "admin", {
    reason: "Sets which bot answers a Linear workspace.",
    source: rpcSource("bots-linear.ts:50"),
  }),
  entry("rpc:bots.linear.state", "admin", {
    reason: "Reads the Orca cloud's Linear connection for the bots; needs accounts-admin.",
    source: rpcSource("bots-linear.ts:16"),
  }),
  entry("rpc:bots.linear.unlink", "destructive", {
    reason: "Unlinks a Linear workspace from the bots.",
    source: rpcSource("bots-linear.ts:27"),
  }),
  entry("rpc:bots.links.list", "admin", {
    reason: "Lists the people linked to the bots at the Orca cloud; needs accounts-admin.",
    source: rpcSource("bots-links.ts:24"),
  }),
  entry("rpc:bots.links.unlink", "destructive", {
    reason: "Unlinks a person's account from the bots at the Orca cloud.",
    source: rpcSource("bots-links.ts:35"),
  }),
  entry("rpc:bots.slack.adoptApp", "admin", {
    reason: "Records an existing Slack app as the bot's.",
    source: rpcSource("bots-slack.ts:216"),
  }),
  entry("rpc:bots.slack.forgetGrant", "destructive", {
    reason:
      "Forgets a Slack team's saved grant at the Orca cloud; only a person can grant it again.",
    source: rpcSource("bots-slack.ts:166"),
  }),
  entry("rpc:bots.slack.handOff", "admin", {
    reason: "Hands the bot's Slack app off through the Orca cloud.",
    source: rpcSource("bots-slack.ts:203"),
  }),
  entry("rpc:bots.slack.members", "admin", {
    reason: "Lists a Slack team's members through the bot's app; needs accounts-admin.",
    source: rpcSource("bots-slack.ts:297"),
  }),
  entry("rpc:bots.slack.remove", "destructive", {
    reason: "Removes the bot's Slack app from a team and its record.",
    source: rpcSource("bots-slack.ts:236"),
  }),
  entry("rpc:bots.slack.saveGrant", "admin", {
    reason:
      "Saves a Slack refresh token with the Orca cloud for the bots' Slack apps; needs Orca's accounts-admin permission.",
    source: rpcSource("bots-slack.ts:158"),
  }),
  entry("rpc:bots.slack.setPostAs", "admin", {
    reason: "Sets how the bot posts to Slack.",
    source: rpcSource("bots-slack.ts:289"),
  }),
  entry("rpc:bots.slack.setUpApp", "admin", {
    reason: "Creates the bot's Slack app in a team through the Orca cloud and records it.",
    source: rpcSource("bots-slack.ts:185"),
  }),
  entry("rpc:bots.slack.setUpAppForAccount", "admin", {
    reason: "As setUpApp, only while the named cloud account is signed in.",
    source: rpcSource("bots-slack.ts:193"),
  }),
  entry("rpc:bots.slack.state", "admin", {
    reason: "Reads a bot's Slack app state from the Orca cloud; needs accounts-admin.",
    source: rpcSource("bots-slack.ts:174"),
  }),
];
