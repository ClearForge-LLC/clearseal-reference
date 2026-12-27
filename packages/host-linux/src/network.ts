// network.summary: interfaces and bound sockets, from the kernel's /proc/net files (CSR-WO-3000 "The tools", FEEDBACK
// §0.1).
//
// ClearSeal clauses it serves:
// - Capability class `read_only` (N7), one `fs:` root per file it reads (the 2026-12-17 amendment).
// - The amendment's "no opt-in modes": a socket's local address and port only. The peer's address is in the same
//   line and is never read into an answer, and no tool adds it.
// - `/proc/net` is the node's own network namespace (a link to `/proc/self/net`): the summary is what the node's
//   process sees, stated in the README.

import type { PinnableTool } from "@clearseal/core";

import { bounded, codeOf, counter, decimal, eachLine, fieldsOf, fitting, hexValue, linesOf, MAX_TABLE_BYTES, readKernelText } from "./read.ts";

export const NET_DEV = "/proc/net/dev";
/** The socket tables, each with the state that means bound and waiting: TCP's LISTEN (0A), and for UDP an
 *  unconnected socket (07, whose peer is all zeros). */
export const SOCKET_TABLES = [
  { proto: "tcp", path: "/proc/net/tcp", state: "0A" },
  { proto: "tcp6", path: "/proc/net/tcp6", state: "0A" },
  { proto: "udp", path: "/proc/net/udp", state: "07" },
  { proto: "udp6", path: "/proc/net/udp6", state: "07" },
] as const;

/** At most this many interfaces and this many sockets are answered; each list says how many there were. */
export const MAX_INTERFACES = 256;
export const MAX_SOCKETS = 1000;

export interface Interface {
  name: string;
  rx_bytes: string;
  rx_packets: string;
  tx_bytes: string;
  tx_packets: string;
}

/** `/proc/net/dev`: each interface's received and sent bytes and packets, as exact decimal strings (they can pass
 *  2^53). */
export function parseNetDev(text: string): Interface[] {
  const interfaces: Interface[] = [];
  for (const line of linesOf(text).slice(2)) {
    const colon = line.indexOf(":");
    if (colon < 0) throw new Error("/proc/net/dev: a line with no interface name");
    const name = line.slice(0, colon).trim();
    const f = fieldsOf(line.slice(colon + 1));
    interfaces.push({ name, rx_bytes: counter(f[0], `${name} rx_bytes`), rx_packets: counter(f[1], `${name} rx_packets`), tx_bytes: counter(f[8], `${name} tx_bytes`), tx_packets: counter(f[9], `${name} tx_packets`) });
  }
  return interfaces;
}

/** Four little-endian bytes of a hexadecimal word, in memory order. */
function bytesOf(word: string): string[] {
  return [word.slice(6, 8), word.slice(4, 6), word.slice(2, 4), word.slice(0, 2)];
}

/** An address as `/proc/net/tcp*` writes it: 8 hex digits for IPv4, 32 for IPv6 (four 32-bit words, each in the
 *  host's byte order; this edition reads a little-endian host's). */
export function addressOf(hex: string): string {
  if (/^[0-9A-F]{8}$/.test(hex)) return bytesOf(hex).map((b) => String(hexValue(b, "an address byte"))).join(".");
  if (!/^[0-9A-F]{32}$/.test(hex)) throw new Error("not an address as /proc/net writes one");
  const bytes: string[] = [];
  for (let i = 0; i < 32; i += 8) bytes.push(...bytesOf(hex.slice(i, i + 8)));
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(`${bytes[i] ?? ""}${bytes[i + 1] ?? ""}`.toLowerCase().replace(/^0{1,3}/, ""));
  // RFC 5952: the longest run of two or more zero groups, the first if tied, becomes "::".
  let start = -1;
  let length = 0;
  for (let i = 0; i < 8; ) {
    let j = i;
    while (j < 8 && groups[j] === "0") j++;
    if (j - i > length && j - i >= 2) {
      start = i;
      length = j - i;
    }
    i = j === i ? i + 1 : j;
  }
  if (start < 0) return groups.join(":");
  return `${groups.slice(0, start).join(":")}::${groups.slice(start + length).join(":")}`;
}

export interface Socket {
  proto: string;
  address: string;
  port: number;
  uid: number;
}

/** One line of a socket table: the socket, where it is in `state`, by its local address, port and owner, never its
 *  peer. */
export function socketOf(line: string, proto: string, state: string): Socket | undefined {
  // sl, local_address, rem_address, st, tx_queue:rx_queue, tr:tm->when, retrnsmt, uid, ...
  const f = fieldsOf(line);
  if (f[3] !== state) return undefined;
  const [address, port] = (f[1] ?? "").split(":");
  return { proto, address: addressOf(address ?? ""), port: hexValue(port, "a port"), uid: decimal(f[7], "a uid") };
}

/** R2-5: the most one network.summary call spends reading its socket tables, all four together; past it the call answers
 *  what it counted, `complete: false`. The kernel's table reads grow worse than linearly with sockets, so a byte bound
 *  alone could let four full tables outlast the call's own limit (30 s). */
const NETWORK_BUDGET_MS = 10_000;

/** The network.summary definition. */
export function networkSummary(clock: () => number = Date.now): PinnableTool {
  return {
    name: "network.summary",
    description: "Reports the host's network interfaces with their byte and packet counts, and the TCP and UDP sockets bound and waiting, by local address and port only (never a peer's address), as the node's own network namespace sees them. A host with very many sockets is answered as far as one call's time budget reads, marked complete: false. It changes nothing.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    capability: {
      capability_class: "read_only",
      untrusted_input_facing: false,
      scope: "network",
      privacy_sensitive: false,
      recoverability_basis: null,
      elevated: false,
      containment_domain: [`fs:${NET_DEV}`, ...SOCKET_TABLES.map((t) => `fs:${t.path}`)],
    },
    handler: async (_args, ctx) => {
      const interfaces = bounded(parseNetDev(await readKernelText(ctx.cage, NET_DEV)), MAX_INTERFACES);
      // R1-6: each table read line by line, only the sockets in the reported state kept, the rest counted, so a host with
      // many sockets answers its total, never a failed read.
      const kept: Socket[] = [];
      let total = 0;
      const unavailable: string[] = [];
      const began = clock();
      const expired = (): boolean => clock() - began > NETWORK_BUDGET_MS;
      let expiredAt = false;
      // CSR-WO-3006 I2: a table past the byte bound is read to the bound and counted as far as that, never refused; the
      // other tables are still read, each to its own bound.
      const cut: string[] = [];
      for (const table of SOCKET_TABLES) {
        let header = true;
        try {
          const ended = await eachLine(ctx.cage, table.path, (line) => {
            if (header) {
              header = false;
              return;
            }
            const socket = socketOf(line, table.proto, table.state);
            if (socket === undefined) return;
            total += 1;
            if (kept.length < MAX_SOCKETS) kept.push(socket);
          }, undefined, expired, true);
          if (ended === "bound") cut.push(table.proto);
          if (ended === "expired") {
            expiredAt = true;
            break;
          }
        } catch (err) {
          // A kernel without IPv6 writes no tcp6 or udp6 table: said, never mistaken for no sockets.
          if (codeOf(err) === "ENOENT") {
            unavailable.push(table.proto);
            continue;
          }
          throw err;
        }
      }
      const incomplete = [
        ...(cut.length === 0 ? [] : [`the ${cut.join(", ")} table${cut.length === 1 ? " was" : "s were"} read to ${String(MAX_TABLE_BYTES)} bytes, this tool's bound, and not to the end`]),
        ...(expiredAt ? [`the tables were read for ${String(NETWORK_BUDGET_MS / 1000)} s, this call's budget, and not to their end`] : []),
      ];
      return fitting(kept, MAX_SOCKETS, (shown) => ({ interfaces: { total: interfaces.total, shown: interfaces.shown, list: interfaces.items }, sockets: { total, shown: shown.length, list: shown, ...(incomplete.length === 0 ? {} : { complete: false, note: `${incomplete.join("; ")}: total counts the sockets read` }) }, unavailable }));
    },
  };
}
