// CSR-WO-3000 §2: the three file tools fenced to one root through the core's cage. A symbolic link inside the root that
// leads outside it is refused for read, create and list; `..`, an absolute path and an empty segment never reach the
// cage; file.create never overwrites. The fence is the core's (containment/RULES.md CNT-1 to CNT-15); these tests
// hold the edition's tools to it. Linux's: the cage's post-open checks run on Linux only (CNT-3), so skipped
// elsewhere, as declared (scripts/declared-skips.mjs).

import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { after, describe, it } from "node:test";

import { ContainmentRefusal } from "../../core/src/containment/cage.ts";
import { ONLY_LINUX } from "../../core/test/fixtures/platform.ts";
import { definitions } from "../src/index.ts";
import { cageFor, call, dataOf, freshRoot, removeMade, toolNamed } from "./helpers.ts";

after(removeMade);

/** A root with a file and a directory in it, a secret beside it, and links planted inside it. */
function planted(): { root: string; outside: string; tools: ReturnType<typeof definitions> } {
  const { root, outside } = freshRoot();
  mkdirSync(`${root}/sub`);
  writeFileSync(`${root}/sub/f.txt`, "inside");
  writeFileSync(`${root}/notes.txt`, "hello");
  writeFileSync(`${outside}/secret.txt`, "SECRET");
  symlinkSync(`${outside}/secret.txt`, `${root}/leak`); // a file link that leads outside
  symlinkSync(outside, `${root}/outdir`); // a directory link that leads outside
  symlinkSync(`${outside}/new.txt`, `${root}/dangling`); // a link to a name outside that does not exist yet
  symlinkSync(`${root}/sub`, `${root}/inlink`); // a directory link that stays inside
  return { root, outside, tools: definitions({ HOSTLINUX_ROOT: root }) };
}

const refusedByCage = (e: unknown): boolean => e instanceof ContainmentRefusal;

void describe("CSR-WO-3000 §2: the file tools under the root", () => {
  void it("dir.list refuses a listing that would not fit in a result, naming the fix, rather than cut it short", { skip: ONLY_LINUX }, async () => {
    const { root, tools } = planted();
    mkdirSync(`${root}/many`);
    for (let i = 0; i < 1100; i++) writeFileSync(`${root}/many/${String(i).padStart(250, "n")}`, "");
    const r = await call(toolNamed(tools, "dir.list"), { path: "many" });
    assert.ok(r.isError && /larger than a result may be \(\d+ bytes once escaped\): list a smaller directory\.$/.test(r.text), r.text);
  });

  void it("file.read reads a file whole, file.create creates one, dir.list lists a directory's names sorted", { skip: ONLY_LINUX }, async () => {
    const { root, tools } = planted();
    assert.equal((await call(toolNamed(tools, "file.read"), { path: "notes.txt" })).text, "hello");
    assert.equal((await call(toolNamed(tools, "file.read"), { path: "sub/f.txt" })).text, "inside");
    assert.deepEqual(dataOf((await call(toolNamed(tools, "file.create"), { path: "sub/new.txt", text: "made" }))), { created: "sub/new.txt" });
    assert.equal(readFileSync(`${root}/sub/new.txt`, "utf8"), "made");
    assert.deepEqual(dataOf(await call(toolNamed(tools, "dir.list"), {})), { path: "", names: ["dangling", "inlink", "leak", "notes.txt", "outdir", "sub"] });
    assert.deepEqual(dataOf(await call(toolNamed(tools, "dir.list"), { path: "sub" })), { path: "sub", names: ["f.txt", "new.txt"] });
  });

  void it("a symbolic link planted inside the root that leads outside it is refused, for read, create and list, and nothing outside is read or written", { skip: ONLY_LINUX }, async () => {
    const { outside, tools } = planted();
    await assert.rejects(call(toolNamed(tools, "file.read"), { path: "leak" }), refusedByCage, "read through a file link");
    await assert.rejects(call(toolNamed(tools, "file.read"), { path: "outdir/secret.txt" }), refusedByCage, "read through a directory link");
    await assert.rejects(call(toolNamed(tools, "file.create"), { path: "outdir/new.txt", text: "x" }), refusedByCage, "create through a directory link");
    await assert.rejects(call(toolNamed(tools, "dir.list"), { path: "outdir" }), refusedByCage, "list a directory link");
    // A link at create's leaf, dangling or not, resolves outside: the cage refuses it before the open.
    for (const path of ["dangling", "leak"]) await assert.rejects(call(toolNamed(tools, "file.create"), { path, text: "x" }), refusedByCage, `create at a link: ${path}`);
    assert.deepEqual(readdirSync(outside), ["secret.txt"]);
    assert.equal(readFileSync(`${outside}/secret.txt`, "utf8"), "SECRET");
  });

  void it("a link to a directory inside the root is admitted, since the cage judges the real path; a link at a listing's leaf is refused", { skip: ONLY_LINUX }, async () => {
    const { tools } = planted();
    assert.equal((await call(toolNamed(tools, "file.read"), { path: "inlink/f.txt" })).text, "inside");
    await assert.rejects(call(toolNamed(tools, "dir.list"), { path: "inlink" }), refusedByCage, "CNT-14: no link at the leaf");
  });

  void it("'..', an absolute path, a '.' segment, an empty one, a blank and an over-long path are refused by the handler before any reach, as the pinned schema refuses them", { skip: ONLY_LINUX }, async () => {
    const { tools } = planted();
    for (const name of ["file.read", "file.create", "dir.list"]) {
      for (const path of ["../outside/secret.txt", "sub/../../outside/secret.txt", "/etc/passwd", "sub//f.txt", "./notes.txt", "sub/", "", "a b", "a".repeat(1025)]) {
        const tool = toolNamed(tools, name);
        const cage = cageFor(tool);
        await assert.rejects(call(tool, { path, text: "x" }, cage), /not a path relative to the root/, `${name} ${path}`);
        assert.deepEqual(cage.reached(), [], `${name} ${path}: nothing reached`);
      }
    }
  });

  void it("file.create never overwrites: a path in use is refused and its file unchanged; a missing directory and an over-long text are refused", { skip: ONLY_LINUX }, async () => {
    const { root, tools } = planted();
    const r = await call(toolNamed(tools, "file.create"), { path: "notes.txt", text: "overwritten" });
    assert.ok(r.isError && /already exists/.test(r.text), r.text);
    assert.equal(readFileSync(`${root}/notes.txt`, "utf8"), "hello");
    const missing = await call(toolNamed(tools, "file.create"), { path: "nodir/x.txt", text: "x" });
    assert.ok(missing.isError && /does not exist/.test(missing.text), missing.text);
    // A text over the bound is refused by the handler too, before anything is created.
    const create = toolNamed(tools, "file.create");
    const cage = cageFor(create);
    await assert.rejects(call(create, { path: "long.txt", text: "x".repeat(256 * 1024 + 1) }, cage), /not a text/);
    assert.deepEqual(cage.reached(), []);
  });

  void it("file.read refuses a file over 248 KiB, one whose answer would not fit in a result once escaped, and one that is not UTF-8; a missing file or directory is refused by name", { skip: ONLY_LINUX }, async () => {
    const { root, tools } = planted();
    writeFileSync(`${root}/big.txt`, Buffer.alloc(248 * 1024 + 1, 0x61));
    // Its answer is its text escaped: two quotes more, exactly the bound.
    writeFileSync(`${root}/exact.txt`, Buffer.alloc(248 * 1024 - 2, 0x61));
    // 64 KiB of a control character escapes to six bytes each: 384 KiB, more than a result may be.
    writeFileSync(`${root}/control.txt`, Buffer.alloc(64 * 1024, 0x01));
    writeFileSync(`${root}/bin.dat`, Buffer.from([0xff, 0xfe, 0x00]));
    const big = await call(toolNamed(tools, "file.read"), { path: "big.txt" });
    assert.ok(big.isError && /larger than 248 KiB/.test(big.text), big.text);
    assert.equal((await call(toolNamed(tools, "file.read"), { path: "exact.txt" })).text.length, 248 * 1024 - 2);
    const control = await call(toolNamed(tools, "file.read"), { path: "control.txt" });
    assert.ok(control.isError && /^The answer is larger than a result may be \(393218 bytes once escaped\): the file control\.txt cannot be read whole by this tool\.$/.test(control.text), control.text);
    const bin = await call(toolNamed(tools, "file.read"), { path: "bin.dat" });
    assert.ok(bin.isError && /not UTF-8/.test(bin.text), bin.text);
    const none = await call(toolNamed(tools, "file.read"), { path: "none.txt" });
    assert.ok(none.isError && /no file none\.txt/.test(none.text), none.text);
    const nodir = await call(toolNamed(tools, "dir.list"), { path: "nodir" });
    assert.ok(nodir.isError && /no directory nodir/.test(nodir.text), nodir.text);
  });
});
