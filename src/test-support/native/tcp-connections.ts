/**
 * TEST SUPPORT ONLY: the TCP connections that are established in this container's network
 * namespace, read from Linux's `/proc/net/tcp` and `/proc/net/tcp6`. The integration tests use it
 * to see a native socket open and go away, which no Orca call reports.
 */
import { readFileSync } from "node:fs";

/** The kernel's tables of TCP sockets, one per address family. */
const TCP_TABLES = ["/proc/net/tcp", "/proc/net/tcp6"];
/** The `st` column's value for an established connection (`TCP_ESTABLISHED` in the kernel). */
const ESTABLISHED_STATE = "01";
/** Columns of one table row: slot, local address, remote address, state. */
const LOCAL_ADDRESS_COLUMN = 1;
const REMOTE_ADDRESS_COLUMN = 2;
const STATE_COLUMN = 3;

/**
 * The established connections in one `/proc/net/tcp` table, as `local->remote` in the kernel's
 * hexadecimal `address:port` form. The header row and every other state are skipped.
 *
 * @param table - The table's text.
 * @returns One entry per established connection.
 */
export function parseEstablishedConnections(table: string): string[] {
  return table
    .split("\n")
    .slice(1)
    .map((row) => row.trim().split(/\s+/))
    .filter((columns) => columns[STATE_COLUMN] === ESTABLISHED_STATE)
    .map((columns) => `${columns[LOCAL_ADDRESS_COLUMN]}->${columns[REMOTE_ADDRESS_COLUMN]}`);
}

/**
 * Every established TCP connection in this network namespace, over IPv4 and IPv6.
 *
 * @returns The connections, as {@link parseEstablishedConnections} names them.
 */
export function establishedConnections(): Set<string> {
  return new Set(
    TCP_TABLES.flatMap((table) => parseEstablishedConnections(readFileSync(table, "utf8"))),
  );
}

/**
 * The established connections that were not in `before`.
 *
 * @param before - An earlier {@link establishedConnections} result.
 * @returns The connections opened since, still established.
 */
export function connectionsOpenedSince(before: ReadonlySet<string>): Set<string> {
  return new Set([...establishedConnections()].filter((connection) => !before.has(connection)));
}
