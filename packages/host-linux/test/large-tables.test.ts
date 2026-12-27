// CSR-WO-3000 R1-6: a summary that takes no argument answers a host of any size within its bound, with the total. The
// socket tables are read line by line, only the sockets reported kept, so a table larger than one read (4 MiB) is
// counted, not a failed call; the mount table keeps the most whole mounts that fit in a result and says how many
// there were, rather than refuse with "ask for less" to a tool that takes no argument. A table past every bound is
// refused, saying so. The tables here come from a fake cage serving made-up text at each pinned path, on every platform.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Cage } from "@clearseal/core";

import { definitions } from "../src/index.ts";
import { MAX_SOCKETS, NET_DEV, networkSummary } from "../src/network.ts";
import { eachLine, MAX_PROC_BYTES, MAX_TABLE_BYTES, MAX_TEXT_BYTES, TableTooLarge } from "../src/read.ts";
import { call, dataOf, toolNamed } from "./helpers.ts";

const TOOLS = definitions({});

/** A cage that serves `files` by path, as a handle reading through a cursor, and refuses any other path. */
function fakeCage(files: Readonly<Record<string, string | Buffer>>): Cage {
  return {
    open: (path: string) => {
      const content = files[path];
      if (content === undefined) return Promise.reject(Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" }));
      const bytes = typeof content === "string" ? Buffer.from(content) : content;
      let at = 0;
      return Promise.resolve({
        read: (buf: Buffer, offset: number, length: number) => {
          const n = bytes.copy(buf, offset, at, Math.min(at + length, bytes.length));
          at += n;
          return Promise.resolve({ bytesRead: n, buffer: buf });
        },
        close: () => Promise.resolve(),
      });
    },
    reached: () => [],
  } as unknown as Cage;
}

const DEV = "Inter-|   Receive                            |  Transmit\n face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n    lo: 100 2 0 0 0 0 0 0 100 2 0 0 0 0 0 0\n";
const TABLE_HEAD = "   sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n";
/** One socket-table line in `state`, padded as the kernel pads udp lines (about 128 bytes). */
const socketLine = (i: number, state: string): string =>
  `${String(i).padStart(5)}: 0100007F:${(1024 + (i % 60000)).toString(16).toUpperCase().padStart(4, "0")} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${String(10000 + i)} 2 0000000000000000 0`.padEnd(127) + "\n";

void describe("CSR-WO-3000 R1-6: the summaries answer a host of any size within their bound", () => {
  void it("network.summary counts a udp table larger than one read (4 MiB), keeping the first sockets it reports", async () => {
    const lines = 40_000;
    const udp = TABLE_HEAD + Array.from({ length: lines }, (_, i) => socketLine(i, i % 4 === 0 ? "01" : "07")).join("");
    assert.ok(Buffer.byteLength(udp) > MAX_PROC_BYTES, "the table is larger than one read");
    const tcp = TABLE_HEAD + socketLine(0, "0A") + socketLine(1, "01");
    const r = await call(toolNamed(TOOLS, "network.summary"), {}, fakeCage({ [NET_DEV]: DEV, "/proc/net/tcp": tcp, "/proc/net/udp": udp }));
    assert.equal(r.isError, false, r.text.slice(0, 300));
    const data = dataOf<{ sockets: { total: number; shown: number; list: { proto: string }[] }; unavailable: string[] }>(r);
    assert.equal(data.sockets.total, 1 + (lines * 3) / 4, "every socket in its reported state, counted");
    assert.equal(data.sockets.shown, data.sockets.list.length);
    assert.ok(data.sockets.shown <= MAX_SOCKETS && data.sockets.shown > 0);
    assert.deepEqual([data.sockets.list[0]?.proto, data.sockets.list[1]?.proto], ["tcp", "udp"]);
    assert.deepEqual(data.unavailable, ["tcp6", "udp6"]);
    assert.ok(Buffer.byteLength(JSON.stringify(r.text)) <= MAX_TEXT_BYTES);
  });

  void it("disk.mounts with long mount points answers the most whole mounts that fit, and the total, never 'ask for less'", async () => {
    const mounts = 1000;
    const long = "x".repeat(400);
    const info = Array.from({ length: mounts }, (_, i) => `${String(100 + i)} 1 0:${String(i)} / /mnt/${long}${String(i)} rw,relatime shared:1 - tmpfs tmpfs rw\n`).join("");
    const r = await call(toolNamed(TOOLS, "disk.mounts"), {}, fakeCage({ "/proc/self/mountinfo": info }));
    assert.equal(r.isError, false, r.text.slice(0, 300));
    const data = dataOf<{ total: number; shown: number; mounts: { mount_point: string }[] }>(r);
    assert.equal(data.total, mounts);
    assert.equal(data.shown, data.mounts.length);
    assert.ok(data.shown > 0 && data.shown < mounts, `shown ${String(data.shown)}`);
    assert.equal(data.mounts[0]?.mount_point, `/mnt/${long}0`, "from the first, whole");
    assert.ok(Buffer.byteLength(JSON.stringify(r.text)) <= MAX_TEXT_BYTES);
    // One more mount would not have fitted: the answer is the most that fit.
    const more = JSON.stringify({ total: mounts, shown: data.shown + 1, mounts: [...data.mounts, { mount_point: `/mnt/${long}${String(data.shown)}`, fs_type: "tmpfs", source: "tmpfs", read_only: false }] });
    assert.ok(Buffer.byteLength(JSON.stringify(more)) > MAX_TEXT_BYTES);
  });

  void it("a table past every bound is refused by name, and lines split across reads are whole", async () => {
    const seen: string[] = [];
    const text = `${"a".repeat(70_000)}\nb\n\nc`;
    await eachLine(fakeCage({ "/t": text }), "/t", (l) => seen.push(l));
    assert.deepEqual(seen.map((l) => l.length), [70_000, 1, 1]);
    await assert.rejects(eachLine(fakeCage({ "/t": text }), "/t", () => undefined, 1000), TableTooLarge);
    const r = await call(toolNamed(TOOLS, "disk.mounts"), {}, fakeCage({ "/proc/self/mountinfo": Buffer.alloc(16 * 1024 * 1024 + 1, 0x20) }));
    assert.equal(r.isError, true);
    assert.match(r.text, /^The mount table is larger than this tool reads \(\/proc\/self\/mountinfo is larger than 16777216 bytes\): the host has more mounts than disk\.mounts can count\.$/);
  });
});

void describe("CSR-WO-3000 R2-5: network.summary reads its socket tables within one budget a call", () => {
  void it("past the budget it answers the sockets it counted, complete: false, never a refusal and never the call's limit", async () => {
    const lines = 40_000;
    const udp = TABLE_HEAD + Array.from({ length: lines }, (_, i) => socketLine(i, "07")).join("");
    const tcp = TABLE_HEAD + socketLine(0, "0A");
    // A clock that has passed every budget once the tables have been read from a few times.
    let reads = 0;
    const clock = (): number => (reads++ < 8 ? 0 : 60_000);
    const r = await call(networkSummary(clock), {}, fakeCage({ [NET_DEV]: DEV, "/proc/net/tcp": tcp, "/proc/net/udp": udp }));
    assert.equal(r.isError, false, r.text.slice(0, 300));
    const data = dataOf<{ sockets: { total: number; shown: number; complete?: boolean; note?: string } }>(r);
    assert.equal(data.sockets.complete, false, JSON.stringify(data.sockets).slice(0, 300));
    assert.match(data.sockets.note ?? "", /this call's budget, and not to their end/);
    assert.ok(data.sockets.total > 0 && data.sockets.total < 1 + lines, `${String(data.sockets.total)} counted before the stop`);
    // With time to spare the same tables are read whole, and nothing says otherwise.
    const whole = dataOf<{ sockets: { total: number; complete?: boolean } }>(await call(networkSummary(() => 0), {}, fakeCage({ [NET_DEV]: DEV, "/proc/net/tcp": tcp, "/proc/net/udp": udp })));
    assert.deepEqual([whole.sockets.total, whole.sockets.complete], [1 + lines, undefined]);
  });
});

void describe("CSR-WO-3006 I2: network.summary at the byte bound", () => {
  void it("red-proof: a socket table past the byte bound is counted as far as the bound, marked complete: false with the reason, never refused; the other tables are still read", async () => {
    const line = socketLine(0, "0A").length;
    const lines = Math.ceil(MAX_TABLE_BYTES / line) + 1000;
    const tcp = TABLE_HEAD + Array.from({ length: lines }, (_, i) => socketLine(i, "0A")).join("");
    const udp = TABLE_HEAD + socketLine(0, "07") + socketLine(1, "07");
    // A failure of the call is asserted on, never thrown past the test.
    const r = await call(networkSummary(() => 0), {}, fakeCage({ [NET_DEV]: DEV, "/proc/net/tcp": tcp, "/proc/net/udp": udp })).catch((err: unknown) => ({ isError: true, text: String(err) }));
    assert.equal(r.isError, false, r.text.slice(0, 300));
    const data = dataOf<{ sockets: { total: number; complete?: boolean; note?: string } }>(r);
    assert.equal(data.sockets.complete, false);
    assert.equal(data.sockets.note, `the tcp table was read to ${String(MAX_TABLE_BYTES)} bytes, this tool's bound, and not to the end: total counts the sockets read`);
    const tcpCounted = data.sockets.total - 2;
    assert.ok(tcpCounted > 0 && tcpCounted * line <= MAX_TABLE_BYTES, `${String(tcpCounted)} tcp sockets counted, within the bound`);
  });
});
