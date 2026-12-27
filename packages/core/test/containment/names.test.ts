// CSR-WO-3006 L2 (CNT-15): the cage's listing skips an entry gone before Node could type it, and fails on anything
// else. The stand-in reads as Node's `Dir` does (node 24's internal/fs/dir.js, read from the binary): a read takes a
// batch of `bufferSize` entries from the kernel and types each; an entry of unknown type is typed by lstatSync of
// `<path>/<name>`, and when that throws the read rejects and the rest of the batch is lost with it.

import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";
import { listNames, type NameSource } from "../../src/containment/names.ts";

const FROM = join("/proc", "self", "fd", "21");

/** Node's Dir over `entries`, where a name in `goneNames` is of unknown type and gone when Node types it, failing with
 *  `failure` (Node's ENOENT on `<from>/<name>` unless given). Records the options it was opened with. */
function nodeDir(entries: string[], goneNames: Set<string>, failure?: (name: string) => Error): { open: (path: string, options: { bufferSize: number }) => Promise<NameSource>; opened: { bufferSize: number }[]; closed: () => number } {
  const opened: { bufferSize: number }[] = [];
  let closes = 0;
  const open = (path: string, options: { bufferSize: number }): Promise<NameSource> => {
    opened.push(options);
    let next = 0;
    const buffered: string[] = [];
    return Promise.resolve({
      read: (): Promise<{ name: string } | null> => {
        if (buffered.length > 0) return Promise.resolve({ name: buffered.shift() ?? "" });
        if (next >= entries.length) return Promise.resolve(null);
        const batch = entries.slice(next, next + options.bufferSize);
        next += batch.length;
        for (const name of batch) {
          if (goneNames.has(name)) {
            buffered.length = 0;
            const err = failure?.(name) ?? Object.assign(new Error(`ENOENT: no such file or directory, lstat '${join(path, name)}'`), { code: "ENOENT", syscall: "lstat", path: join(path, name) });
            return Promise.reject(err);
          }
          buffered.push(name);
        }
        return Promise.resolve({ name: buffered.shift() ?? "" });
      },
      close: () => { closes += 1; return Promise.resolve(); },
    });
  };
  return { open, opened, closed: () => closes };
}

const pids = Array.from({ length: 100 }, (_, i) => String(1000 + i));
const tooMany = (): Error => new Error("too many");

void describe("CSR-WO-3006 L2: the cage's listing and an entry that went before Node typed it", () => {
  void it("red-proof: entries gone mid-listing are skipped and every other name is listed, read one entry a read", async () => {
    const dir = nodeDir(pids, new Set(["1003", "1040", "1099"]));
    const names = await listNames(dir.open, FROM, 4096, tooMany, true).catch((e: unknown) => `the listing failed: ${String(e)}`);
    assert.deepEqual(names, pids.filter((p) => !["1003", "1040", "1099"].includes(p)));
    assert.deepEqual(dir.opened, [{ bufferSize: 1 }]);
    assert.equal(dir.closed(), 1);
  });

  void it("any other failure still fails the listing: another code, an entry below the directory, another directory, a thrown non-error", async () => {
    const cases: [string, (name: string) => unknown][] = [
      ["EACCES", (name) => Object.assign(new Error("EACCES"), { code: "EACCES", path: join(FROM, name) })],
      ["below", (name) => Object.assign(new Error("ENOENT"), { code: "ENOENT", path: join(FROM, name, "stat") })],
      ["beside", (name) => Object.assign(new Error("ENOENT"), { code: "ENOENT", path: join("/proc", "self", "fd", "22", name) })],
      ["the directory", () => Object.assign(new Error("ENOENT"), { code: "ENOENT", path: FROM })],
      ["the directory, with a separator", () => Object.assign(new Error("ENOENT"), { code: "ENOENT", path: join(FROM, "x").slice(0, -1) })],
      ["no path", () => Object.assign(new Error("ENOENT"), { code: "ENOENT" })],
      ["a getter", (name) => Object.defineProperty(Object.assign(new Error("ENOENT"), { path: join(FROM, name) }), "code", { get: () => "ENOENT" })],
    ];
    for (const [label, make] of cases) {
      const dir = nodeDir(pids, new Set(["1050"]), make as (name: string) => Error);
      await assert.rejects(() => listNames(dir.open, FROM, 4096, tooMany, true), (e) => e !== null && typeof e === "object" && !("message" in e && e.message === "too many"), label);
      assert.equal(dir.closed(), 1, label);
    }
  });

  void it("the bound holds: one name more than the bound fails the listing, and skipped entries count toward it, so skipping never reads without end", async () => {
    await assert.rejects(() => listNames(nodeDir(pids, new Set()).open, FROM, 99, tooMany, true), /too many/);
    await assert.rejects(() => listNames(nodeDir(pids, new Set(["1000"])).open, FROM, 99, tooMany, true), /too many/);
    assert.equal((await listNames(nodeDir(pids, new Set(["1000"])).open, FROM, 100, tooMany, true)).length, 99);
    // A source of gone entries only, more than the bound (one serving them without end would read forever were they
    // not counted), stops at the bound rather than answering an empty listing.
    let served = 0;
    const goneOnly = { read: (): Promise<{ name: string } | null> => (served++ < 200 ? Promise.reject(Object.assign(new Error("ENOENT"), { code: "ENOENT", path: join(FROM, String(served)) })) : Promise.resolve(null)), close: () => Promise.resolve() };
    await assert.rejects(() => listNames(() => Promise.resolve(goneOnly), FROM, 99, tooMany, true), /too many/);
    assert.ok(served <= 100, `stopped at the bound, after ${String(served)} reads`);
  });

  void it("off procfs a gone entry fails the listing, as before: a file system that names entries without their type could name a file that is there", async () => {
    const dir = nodeDir(pids, new Set(["1050"]));
    await assert.rejects(() => listNames(dir.open, FROM, 4096, tooMany, false), /ENOENT/);
    assert.equal(dir.closed(), 1);
  });
});
