// CSR-WO-3000 §2 and FEEDBACK §0.4: the edition reads kernel text with no withheld global. Each parser on text in the
// kernel's own form, and each refusal of text that is not: a tool never answers a number it did not read.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mountOf } from "../src/disk.ts";
import { parseLoadavg, parseMeminfo, parseUptime } from "../src/host.ts";
import { addressOf, parseNetDev, socketOf } from "../src/network.ts";
import { parseStatus, pidsOf, processList } from "../src/processes.ts";
import { bounded, counter, decimal, hexValue, readKernelText, wholeNumber } from "../src/read.ts";

/** A socket table's sockets in `state`, line by line past its header, as network.summary reads it. */
const socketsOf = (text: string, proto: string, state: string): unknown[] =>
  text.split("\n").slice(1).filter((l) => l !== "").map((l) => socketOf(l, proto, state)).filter((s) => s !== undefined);

void describe("FEEDBACK §0.4: numbers from kernel text", () => {
  void it("a decimal is read only in the kernel's form; anything else fails, naming the field", () => {
    assert.equal(decimal("0", "f"), 0);
    assert.equal(decimal("12345.67", "f"), 12345.67);
    assert.equal(decimal("999999999999999", "f"), 999999999999999);
    for (const bad of ["", "1e3", "-1", "+1", "01", "1.", ".5", "0x10", " 1", "1 ", "Infinity", "NaN", "1234567890123456", "1.2.3", undefined]) assert.throws(() => decimal(bad, "the field"), /the field: not a decimal number/, String(bad));
  });

  void it("a counter past 2^53 is answered exact, as its decimal string", () => {
    assert.equal(counter("18446744073709551615", "c"), "18446744073709551615");
    for (const bad of ["", "-1", "01", "1.5", "123456789012345678901", undefined]) assert.throws(() => counter(bad, "c"), /c: not a counter/, String(bad));
  });

  void it("a hexadecimal field is read digit by digit, upper case, at most 8 digits", () => {
    assert.equal(hexValue("0050", "p"), 80);
    assert.equal(hexValue("FFFFFFFF", "p"), 4294967295);
    for (const bad of ["", "ff", "0x50", "123456789", "G", undefined]) assert.throws(() => hexValue(bad, "p"), /p: not a hexadecimal field/, String(bad));
  });

  void it("a whole number from a call is checked again: absent is the default, anything outside the bounds fails", () => {
    assert.equal(wholeNumber(undefined, 1, 10, 5, "n"), 5);
    assert.equal(wholeNumber(10, 1, 10, 5, "n"), 10);
    for (const bad of [0, 11, 1.5, "3", Number.NaN, Number.POSITIVE_INFINITY, null]) assert.throws(() => wholeNumber(bad, 1, 10, 5, "n"), /n: a whole number from 1 to 10/, String(bad));
  });

  void it("a kernel file larger than its bound fails the call, never answers part of it; the file is closed either way", async () => {
    /** A cage whose one file holds `size` bytes, handed out in reads of at most 4 KiB, as /proc hands them out. */
    const cageOf = (size: number) => {
      const state = { closed: 0 };
      const file = { offset: 0, read: (buf: Buffer, at: number, length: number) => {
        const n = Math.min(length, 4096, size - file.offset);
        buf.fill(0x61, at, at + n);
        file.offset += n;
        return Promise.resolve({ bytesRead: n });
      }, close: () => ((state.closed += 1), Promise.resolve()) };
      return { state, cage: { open: () => Promise.resolve(file) } as never };
    };
    const exact = cageOf(10_000);
    assert.equal((await readKernelText(exact.cage, "/proc/x", 10_000)).length, 10_000);
    const over = cageOf(10_001);
    await assert.rejects(readKernelText(over.cage, "/proc/x", 10_000), /\/proc\/x is larger than 10000 bytes/);
    assert.deepEqual([exact.state.closed, over.state.closed], [1, 1]);
  });

  void it("a bounded list keeps the first items and says how many there were", () => {
    assert.deepEqual(bounded([1, 2, 3], 2), { total: 3, shown: 2, items: [1, 2] });
    assert.deepEqual(bounded([1], 2), { total: 1, shown: 1, items: [1] });
  });
});

void describe("CSR-WO-3000: each read's parser", () => {
  void it("host: uptime, load and memory", () => {
    assert.deepEqual(parseUptime("350735.47 234388.90\n"), { uptime_seconds: 350735.47, idle_seconds: 234388.9 });
    assert.deepEqual(parseLoadavg("0.75 0.35 0.25 1/25 1747\n"), { load_1m: 0.75, load_5m: 0.35, load_15m: 0.25, runnable: 1, entities: 25 });
    const memory = parseMeminfo("MemTotal:       16318036 kB\nMemFree:         1234567 kB\nMemAvailable:    7654321 kB\nBuffers:          102400 kB\nCached:          2048000 kB\nSwapCached:            0 kB\nSwapTotal:       4194300 kB\nSwapFree:        4194300 kB\nHugePages_Total:       0\n");
    assert.deepEqual(memory, { MemTotal_kib: 16318036, MemFree_kib: 1234567, MemAvailable_kib: 7654321, Buffers_kib: 102400, Cached_kib: 2048000, SwapTotal_kib: 4194300, SwapFree_kib: 4194300 });
    assert.equal(parseMeminfo("MemTotal: 1 kB\n")["MemAvailable_kib"], null, "a field the kernel does not write is null");
    assert.throws(() => parseMeminfo("MemTotal: 1 MB\n"), /MemTotal: not in kB/);
    assert.throws(() => parseLoadavg("0.75 0.35\n"), /load_15m: not a decimal number/);
  });

  void it("network: interfaces with exact counters; bound sockets by local address and port, never a peer", () => {
    const dev = "Inter-|   Receive                                                |  Transmit\n face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n    lo:  123456     789    0    0    0     0          0         0   123456     789    0    0    0     0       0          0\n  eth0: 18446744073709551615 42 0 0 0 0 0 0 9007199254740993 43 0 0 0 0 0 0\n";
    assert.deepEqual(parseNetDev(dev), [
      { name: "lo", rx_bytes: "123456", rx_packets: "789", tx_bytes: "123456", tx_packets: "789" },
      { name: "eth0", rx_bytes: "18446744073709551615", rx_packets: "42", tx_bytes: "9007199254740993", tx_packets: "43" },
    ]);
    const tcp = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:0CEA 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 11 1 0 100 0 0 10 0\n   1: 0100007F:0CEA 0200000A:D431 01 00000000:00000000 00:00000000 00000000  1000        0 12 1 0 20 4 30 10 -1\n   2: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 13 1 0 100 0 0 10 0\n";
    assert.deepEqual(socketsOf(tcp, "tcp", "0A"), [{ proto: "tcp", address: "127.0.0.1", port: 3306, uid: 1000 }, { proto: "tcp", address: "0.0.0.0", port: 22, uid: 0 }]);
    assert.doesNotMatch(JSON.stringify(socketsOf(tcp, "tcp", "0A")), /10\.0\.0\.2|54321/, "the established connection's peer is never read");
    const udp6 = "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode ref pointer drops\n  1: 00000000000000000000000001000000:0035 00000000000000000000000000000000:0000 07 00000000:00000000 00:00000000 00000000   101        0 14 2 0 0\n";
    assert.deepEqual(socketsOf(udp6, "udp6", "07"), [{ proto: "udp6", address: "::1", port: 53, uid: 101 }]);
  });

  void it("an IPv6 address is written as RFC 5952 writes it: the longest zero run, the first if tied, as ::", () => {
    assert.equal(addressOf("00000000000000000000000000000000"), "::");
    assert.equal(addressOf("00000000000000000000000001000000"), "::1");
    assert.equal(addressOf("B80D0120000000000000000001000000"), "2001:db8::1");
    // Groups 2001 db8 0 0 0 1 0 1: the run of three zeros, not the single one.
    assert.equal(addressOf("B80D0120000000000100000001000000"), "2001:db8::1:0:1");
    assert.equal(addressOf("B80D012000000000010000000000FFFF"), "2001:db8::1:ffff:0");
    // Groups 1 0 0 1 0 0 1 1: two runs of two, the first becomes ::.
    assert.equal(addressOf("00000100010000000000000001000100"), "1::1:0:0:1:1");
    // Groups 1 1 0 1 1 1 1 1: no run of two, so the single zero group stays.
    assert.equal(addressOf("01000100010000000100010001000100"), "1:1:0:1:1:1:1:1");
    assert.throws(() => addressOf("0100007"), /not an address/);
  });

  void it("disk: mount point with the kernel's escapes kept, type, source, read-only", () => {
    const text = "22 1 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw\n35 22 0:31 / /media/my\\040disk ro,nosuid master:2 - fuse.sshfs remote:/x rw\n";
    assert.deepEqual(text.split("\n").filter((l) => l !== "").map(mountOf), [
      { mount_point: "/", fs_type: "ext4", source: "/dev/sda1", read_only: false },
      { mount_point: "/media/my\\040disk", fs_type: "fuse.sshfs", source: "remote:/x", read_only: true },
    ]);
    assert.throws(() => mountOf("22 1 8:1 / / rw"), /not in the kernel's form/);
    // R2 Info I2: an empty source stays empty; the super options are not taken for it.
    assert.deepEqual(mountOf("36 35 0:44 / /run/user rw,nosuid master:7 - tmpfs  rw,size=812k"), { mount_point: "/run/user", fs_type: "tmpfs", source: "", read_only: false });
  });

  void it("processes: pids only, in numeric order; a status read for its fields, never a command line", () => {
    assert.deepEqual(pidsOf(["self", "10", "2", "cpuinfo", "1", "100", "thread-self", "0", "01", "9"]), ["1", "2", "9", "10", "100"]);
    const status = "Name:\tbash\nUmask:\t0022\nState:\tS (sleeping)\nTgid:\t4242\nPid:\t4242\nPPid:\t1\nUid:\t1000\t1000\t1000\t1000\nVmRSS:\t    5120 kB\nThreads:\t1\n";
    assert.deepEqual(parseStatus(status), { pid: 4242, ppid: 1, name: "bash", state: "S", uid: 1000, threads: 1, rss_kib: 5120 });
    assert.equal(parseStatus("Name:\tkthreadd\nState:\tS (sleeping)\nPid:\t2\nPPid:\t0\nUid:\t0\t0\t0\t0\nThreads:\t1\n").rss_kib, null, "a kernel thread has no VmRSS");
    assert.throws(() => parseStatus("Name:\tx\n"), /Pid: not a decimal number/);
  });

  void it("processes: where /proc lists a pid whose status this user may not read (hidepid=1), it is counted, not listed; red-proof (CSR-WO-3006 L2): one that ended after the listing, by ENOENT or ESRCH, is counted as vanished and the call answers", async () => {
    const STATUS = "Name:\tmine\nState:\tS (sleeping)\nPid:\t2\nPPid:\t1\nUid:\t1000\t1000\t1000\t1000\nThreads:\t1\n";
    const failing = (code: string) => Promise.reject(Object.assign(new Error(code), { code }));
    const cage = {
      list: () => Promise.resolve(["1", "2", "3", "4", "self"]),
      open: (path: string) => {
        if (path === "/proc/1/status") return failing("EACCES");
        if (path === "/proc/3/status") return failing("ENOENT");
        if (path === "/proc/4/status") return failing("ESRCH");
        let done = false;
        return Promise.resolve({ read: (buf: Buffer, at: number) => {
          const n = done ? 0 : buf.write(STATUS, at);
          done = true;
          return Promise.resolve({ bytesRead: n });
        }, close: () => Promise.resolve() });
      },
    };
    const r = (await processList().handler({}, { cage } as never)) as unknown as { content: { text: string }[] };
    assert.deepEqual(JSON.parse(r.content[0]?.text ?? ""), { visible: 4, unreadable: 1, vanished: 2, shown: 1, processes: [{ pid: 2, ppid: 1, name: "mine", state: "S", uid: 1000, threads: 1, rss_kib: null }] });
    const other = { ...cage, open: () => failing("EIO") };
    await assert.rejects(processList().handler({}, { cage: other } as never), /EIO/, "any other failure fails the call");
  });
});
