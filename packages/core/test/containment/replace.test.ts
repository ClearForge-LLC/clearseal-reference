// CSR-WO-2013 §1.1 (containment/RULES.md CNT-4…CNT-10): the cage's replace writes a whole file atomically,
// or not at all. Each race is staged inside CageEffects (open, or the rename seam), so every case is
// deterministic. The two-process and concurrent-reader cases run real child processes. Measured on Linux
// and Windows, the platforms this reference claims.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { type FileHandle, open as openFile, rename as renameFile } from "node:fs/promises";
import { after, describe, it } from "node:test";
import process from "node:process";

import { type CageEffects, cagePolicy, ContainmentRefusal, type Reach, RecordingCage, REPLACE_PREFIX } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { scratchBase } from "../fixtures/tmp.ts";

const LINUX = process.platform === "linux";
const CAGE_URL = new URL("../../src/containment/cage.ts", import.meta.url).href;
const DOMAIN_URL = new URL("../../src/containment/domain.ts", import.meta.url).href;
const BASE = mkdtempSync(`${scratchBase()}/clearseal-replace-`);
after(() => {
  rmSync(BASE, { recursive: true, force: true });
});

let next = 0;
/** A fresh root, and a directory outside it, for one case. */
function fixture(): { root: string; outside: string } {
  next += 1;
  const root = `${BASE}/case-${String(next)}/root`;
  const outside = `${BASE}/case-${String(next)}/outside`;
  mkdirSync(root, { recursive: true });
  mkdirSync(outside, { recursive: true });
  return { root, outside };
}

/** A state_change cage over `root`, with Node's effects unless some are given. */
function cageOver(root: string, effects?: Partial<CageEffects>, capabilityClass = "state_change"): RecordingCage {
  const base: CageEffects = {
    open: (path, flags) => openFile(path, flags),
    connect: () => Promise.reject(new Error("no network in this test")),
    service: () => Promise.reject(new Error("no service in this test")),
  };
  return new RecordingCage(parseDomain([`fs:${root}`]), { ...base, ...effects }, undefined, undefined, cagePolicy(capabilityClass));
}

/** Runs replace: "replaced", or the refused reach. Any other error fails the test. */
async function attempt(cage: RecordingCage, path: string, text: string): Promise<"replaced" | Reach> {
  try {
    await cage.replace(path, Buffer.from(text));
    return "replaced";
  } catch (err) {
    if (!(err instanceof ContainmentRefusal)) throw err;
    return err.reach;
  }
}

const temporaries = (dir: string): string[] => readdirSync(dir).filter((f) => f.startsWith(REPLACE_PREFIX));

/** A child process running `code` as a module with `args`; resolves with its exit code and output. */
function child(code: string, args: string[]): Promise<{ status: number | null; out: string }> {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ["--input-type=module", "-e", code, ...args], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    c.stdout.on("data", (d: Buffer) => (out += d.toString()));
    c.on("close", (status) => {
      resolve({ status, out });
    });
  });
}

// A writer: `n` replaces of `path` through a cage over `root`, each with its own whole bytes. It counts how
// each ended: replaced, refused (by which rule's record), or another error by code.
const WRITER = `
const [cageUrl, domainUrl, root, path, fill, len, n] = process.argv.slice(1);
const { RecordingCage, ContainmentRefusal, cagePolicy } = await import(cageUrl);
const { parseDomain } = await import(domainUrl);
const cage = new RecordingCage(parseDomain(["fs:" + root]), undefined, undefined, undefined, cagePolicy("state_change"));
const bytes = Buffer.alloc(Number(len), fill);
const ended = {};
for (let i = 0; i < Number(n); i++) {
  let how = "replaced";
  try { await cage.replace(path, bytes); } catch (e) { how = e instanceof ContainmentRefusal ? "refused" : String(e.code); }
  ended[how] = (ended[how] ?? 0) + 1;
}
process.stdout.write(JSON.stringify(ended));
`;

// A reader: reads `path` until `stop` exists; counts reads, contents that are not one of the allowed whole
// contents (fill:length), and errors by code.
const READER = `
import { readFileSync, existsSync } from "node:fs";
const [path, stop, ...allowed] = process.argv.slice(1);
let reads = 0, torn = 0; const errors = {};
while (!existsSync(stop)) {
  try { const s = readFileSync(path, "latin1"); reads++; if (!allowed.some((a) => { const [c, l] = a.split(":"); return s === c.repeat(Number(l)); })) torn++; }
  catch (e) { errors[e.code] = (errors[e.code] ?? 0) + 1; }
}
process.stdout.write(JSON.stringify({ reads, torn, errors }));
`;

void describe("CNT-4: replace judges its path as a write-mode open does", () => {
  void it("a path outside every root is refused, recorded as a w reach, and nothing is created there", async () => {
    const { root, outside } = fixture();
    const cage = cageOver(root);
    const result = await attempt(cage, `${outside}/note.md`, "escaped");
    assert.deepEqual(result, { kind: "fs", sink: `${outside}/note.md`, mode: "w", allowed: false });
    assert.deepEqual(readdirSync(outside), []);
    assert.deepEqual(cage.reached(), [{ kind: "fs", sink: `${outside}/note.md`, mode: "w", allowed: false }]);
  });

  void it("a symbolic link at the path is refused and its target is unchanged", async (t) => {
    const { root, outside } = fixture();
    writeFileSync(`${outside}/target.md`, "target");
    try {
      symlinkSync(`${outside}/target.md`, `${root}/note.md`);
    } catch (err) {
      t.diagnostic(`symlink not creatable here (${String((err as { code?: unknown }).code)}); the leaf check is proven where it is`);
      assert.equal(process.platform, "win32");
      return;
    }
    assert.deepEqual(await attempt(cageOver(root), `${root}/note.md`, "through the link"), { kind: "fs", sink: `${root}/note.md`, mode: "w", allowed: false });
    assert.equal(readFileSync(`${outside}/target.md`, "utf8"), "target");
  });

  void it("a read_only tool's cage refuses replace, even under its root", async () => {
    const { root } = fixture();
    writeFileSync(`${root}/note.md`, "old");
    assert.deepEqual(await attempt(cageOver(root, undefined, "read_only"), `${root}/note.md`, "new"), { kind: "fs", sink: `${root}/note.md`, mode: "w", allowed: false });
    assert.equal(readFileSync(`${root}/note.md`, "utf8"), "old");
  });

  void it("a directory at the path is refused, naming its type", async () => {
    const { root } = fixture();
    mkdirSync(`${root}/note.md`);
    assert.deepEqual(await attempt(cageOver(root), `${root}/note.md`, "new"), { kind: "fs", sink: `${root}/note.md`, mode: "w", allowed: false, fileType: "directory" });
  });

  void it("CNT-9 (CSR-WO-2013a R7): a root that is a single file is refused at the start, naming the caller's path, and nothing is created", async () => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    const cage = cageOver(path);
    assert.deepEqual(await attempt(cage, path, "new bytes"), { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.deepEqual(cage.reached(), [{ kind: "fs", sink: path, mode: "w", allowed: false }], "only the refusal is recorded, never an allowed reach first (CSR-WO-2013c item 5, N7); no temporary file was opened");
    assert.equal(readFileSync(path, "utf8"), "old bytes");
    assert.deepEqual(readdirSync(root), ["note.md"]);
  });

  void it("an admitted replace records the path as w and its temporary file as wx, and writes the whole bytes", async () => {
    const { root } = fixture();
    writeFileSync(`${root}/note.md`, "old");
    const cage = cageOver(root);
    assert.equal(await attempt(cage, `${root}/note.md`, "new text"), "replaced");
    assert.equal(readFileSync(`${root}/note.md`, "utf8"), "new text");
    const [first, second, ...rest] = cage.reached();
    assert.deepEqual(first, { kind: "fs", sink: `${root}/note.md`, mode: "w", allowed: true });
    assert.equal(second?.mode, "wx");
    assert.match(second?.sink ?? "", new RegExp(`^${root}/\\${REPLACE_PREFIX}[0-9a-f]{24}$`));
    assert.deepEqual(rest, []);
    assert.deepEqual(temporaries(root), []);
  });
});

void describe("what a temporary file renamed over the path closes (§1.1)", () => {
  void it("a hard link planted at the path before the call: the other name's file is byte for byte unchanged", async () => {
    const { root, outside } = fixture();
    writeFileSync(`${outside}/secret.md`, "outside bytes");
    linkSync(`${outside}/secret.md`, `${root}/note.md`);
    assert.equal(await attempt(cageOver(root), `${root}/note.md`, "new note"), "replaced");
    assert.equal(readFileSync(`${outside}/secret.md`, "utf8"), "outside bytes");
    assert.equal(statSync(`${outside}/secret.md`).nlink, 1);
    assert.equal(readFileSync(`${root}/note.md`, "utf8"), "new note");
  });

  void it("a hard link whose name in the root is removed after the check (-2005 D2): the other name's file is unchanged", async () => {
    const { root, outside } = fixture();
    writeFileSync(`${outside}/secret.md`, "outside bytes");
    linkSync(`${outside}/secret.md`, `${root}/note.md`);
    const rename = async (from: string, to: string): Promise<void> => {
      unlinkSync(to);
      await renameFile(from, to);
    };
    assert.equal(await attempt(cageOver(root, { rename }), `${root}/note.md`, "new note"), "replaced");
    assert.equal(readFileSync(`${outside}/secret.md`, "utf8"), "outside bytes");
    assert.equal(readFileSync(`${root}/note.md`, "utf8"), "new note");
  });

  void it("a reader in another process over 300 replaces sees the old file or the new one, never a part", async (t) => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "a".repeat(100_000));
    const reader = child(READER, [path, `${root}/../stop`, "a:100000", "b:10"]);
    const cage = cageOver(root);
    const ended: Record<string, number> = {};
    for (let i = 0; i < 300; i++) {
      let how = "replaced";
      try {
        await cage.replace(path, Buffer.from(i % 2 === 0 ? "b".repeat(10) : "a".repeat(100_000)));
      } catch (err) {
        how = err instanceof ContainmentRefusal ? "refused" : String((err as { code?: unknown }).code);
      }
      ended[how] = (ended[how] ?? 0) + 1;
    }
    writeFileSync(`${root}/../stop`, "");
    const seen = JSON.parse((await reader).out) as { reads: number; torn: number; errors: Record<string, number> };
    t.diagnostic(`REPLACE-MEASURE platform=${process.platform} cage.replace x300 with a reader: ${JSON.stringify(ended)}; reader ${String(seen.reads)} reads, ${String(seen.torn)} torn, errors ${JSON.stringify(seen.errors)}`);
    assert.equal(seen.torn, 0);
    assert.ok(seen.reads > 0);
    assert.ok((ended["replaced"] ?? 0) > 0);
    if (process.platform === "win32") {
      // CNT-7 (CSR-WO-2013b item 5): a rename over the file the reader holds open fails with EPERM, and the
      // caller sees the cage's refusal, never a raw error.
      assert.deepEqual(Object.keys(ended).filter((k) => k !== "replaced" && k !== "refused"), [], JSON.stringify(ended));
    } else assert.equal(ended["refused"] ?? 0, 0, "a reader never makes a replace record a refusal");
    assert.deepEqual(temporaries(root), []);
  });

  void it("two writer processes on one path: every read and the final file are one writer's whole bytes", async (t) => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "x".repeat(10));
    const reader = child(READER, [path, `${root}/../stop`, "x:10", "p:65536", "q:7"]);
    const [p, q] = await Promise.all([child(WRITER, [CAGE_URL, DOMAIN_URL, root, path, "p", "65536", "200"]), child(WRITER, [CAGE_URL, DOMAIN_URL, root, path, "q", "7", "200"])]);
    writeFileSync(`${root}/../stop`, "");
    const seen = JSON.parse((await reader).out) as { reads: number; torn: number; errors: Record<string, number> };
    const final = readFileSync(path, "latin1");
    t.diagnostic(`REPLACE-MEASURE platform=${process.platform} two cage writers x200: p ${p.out}, q ${q.out}; reader ${String(seen.reads)} reads, ${String(seen.torn)} torn; final ${final === "p".repeat(65536) ? "p" : final === "q".repeat(7) ? "q" : "TORN"}`);
    assert.equal(p.status, 0);
    assert.equal(q.status, 0);
    assert.ok(final === "p".repeat(65536) || final === "q".repeat(7));
    assert.equal(seen.torn, 0);
    assert.deepEqual(temporaries(root), []);
  });

  void it("a writer killed between its write and its rename leaves the old file whole, and one temporary file behind (CNT-9)", async () => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    const crash = `
      const [cageUrl, domainUrl, root, path] = process.argv.slice(1);
      const { RecordingCage, cagePolicy } = await import(cageUrl);
      const { parseDomain } = await import(domainUrl);
      const { open } = await import("node:fs/promises");
      const effects = { open: (p, f) => open(p, f), connect: () => Promise.reject(new Error("no")), service: () => Promise.reject(new Error("no")), rename: () => { process.kill(process.pid, "SIGKILL"); return new Promise(() => {}); } };
      await new RecordingCage(parseDomain(["fs:" + root]), effects, undefined, undefined, cagePolicy("state_change")).replace(path, Buffer.from("new bytes"));
    `;
    await child(crash, [CAGE_URL, DOMAIN_URL, root, path]);
    assert.equal(readFileSync(path, "utf8"), "old bytes");
    assert.equal(temporaries(root).length, 1);
  });
});

void describe("CNT-6: the temporary file's descriptor is checked again before the rename", () => {
  void it("a temporary file swapped for a hard link to an outside file after its open: refused before the rename, nothing moved", async () => {
    const { root, outside } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    writeFileSync(`${outside}/secret.md`, "outside bytes");
    let planted = "not planted";
    const open = async (p: string, flags: number): Promise<FileHandle> => {
      const handle = await openFile(p, flags);
      if (!p.includes(REPLACE_PREFIX)) return handle;
      // After the cage's post-open check has passed, the racer removes the temporary file's name and puts
      // a hard link to an outside file there, so a rename by name would move the outside file in.
      const sync = handle.sync.bind(handle);
      Object.defineProperty(handle, "sync", {
        value: async () => {
          await sync();
          try {
            unlinkSync(p);
            linkSync(`${outside}/secret.md`, p);
            planted = "planted";
          } catch (err) {
            planted = String((err as { code?: unknown }).code);
          }
        },
      });
      return handle;
    };
    const result = await attempt(cageOver(root, { open }), path, "new bytes");
    if (!LINUX) {
      // No /proc: CNT-6's descriptor check is Linux-only (CNT-3). What the platform does instead is
      // measured, and the outside file is never changed.
      assert.equal(readFileSync(`${outside}/secret.md`, "utf8"), "outside bytes");
      return;
    }
    assert.equal(planted, "planted");
    assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.equal(readFileSync(path, "utf8"), "old bytes", "nothing was renamed over the note");
    assert.equal(readFileSync(`${outside}/secret.md`, "utf8"), "outside bytes");
  });
});

void describe("CNT-6, each check alone (-2013 adversarial 4)", () => {
  void it("the temporary file's directory moved outside the root and linked back after its open: refused before the rename, the note unchanged, and the temporary file not unlinked through the name that now leads outside (CNT-8, CSR-WO-2013a R8)", async (t) => {
    const { root, outside } = fixture();
    mkdirSync(`${root}/sub`);
    const path = `${root}/sub/note.md`;
    writeFileSync(path, "old bytes");
    let swapped = "no";
    const open = async (p: string, flags: number): Promise<FileHandle> => {
      const handle = await openFile(p, flags);
      if (!p.includes(REPLACE_PREFIX)) return handle;
      const sync = handle.sync.bind(handle);
      // The name still reaches the file through the link; only the descriptor shows it is outside.
      Object.defineProperty(handle, "sync", {
        value: async () => {
          await sync();
          try {
            renameSync(`${root}/sub`, `${outside}/sub`);
            symlinkSync(`${outside}/sub`, `${root}/sub`, "dir");
            swapped = "yes";
          } catch (err) {
            swapped = String((err as { code?: unknown }).code);
          }
        },
      });
      return handle;
    };
    const result = await attempt(cageOver(root, { open }), path, "new bytes");
    if (!LINUX) {
      t.diagnostic(`swap ${swapped}; no descriptor check on ${process.platform} (CNT-3): CNT-7 refuses after the fact`);
      if (swapped === "yes") assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
      return;
    }
    assert.equal(swapped, "yes");
    assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.equal(readFileSync(`${outside}/sub/note.md`, "utf8"), "old bytes", "nothing was renamed over the note, wherever it now lies");
    assert.equal(temporaries(`${outside}/sub`).length, 1, "the temporary file is left where it lies");
  });

  void it("the temporary file renamed away inside the root and an outside file's hard link put at its name: refused before the rename, the note unchanged", async (t) => {
    const { root, outside } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    writeFileSync(`${outside}/secret.md`, "outside bytes");
    let planted = "no";
    const open = async (p: string, flags: number): Promise<FileHandle> => {
      const handle = await openFile(p, flags);
      if (!p.includes(REPLACE_PREFIX)) return handle;
      const sync = handle.sync.bind(handle);
      // The descriptor's own name stays inside the root, so only the name check can see the swap.
      Object.defineProperty(handle, "sync", {
        value: async () => {
          await sync();
          try {
            renameSync(p, `${root}/moved-away`);
            linkSync(`${outside}/secret.md`, p);
            planted = "yes";
          } catch (err) {
            planted = String((err as { code?: unknown }).code);
          }
        },
      });
      return handle;
    };
    const result = await attempt(cageOver(root, { open }), path, "new bytes");
    if (planted !== "yes") {
      t.diagnostic(`the swap could not be staged here (${planted})`);
      assert.equal(process.platform, "win32");
      return;
    }
    assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.equal(readFileSync(path, "utf8"), "old bytes", "the outside file's link was not renamed over the note");
    assert.notEqual(statSync(path).ino, statSync(`${outside}/secret.md`).ino);
  });
});

void describe("CNT-10: an existing file keeps its permission bits, and one the process may not write is refused", () => {
  void it("a 0600 note is still 0600 after the replace", async (t) => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes", { mode: 0o600 });
    chmodSync(path, 0o600);
    assert.equal(await attempt(cageOver(root), path, "new bytes"), "replaced");
    if (process.platform === "win32") t.diagnostic("Windows keeps no permission bits to copy (CNT-10)");
    else assert.equal(statSync(path).mode & 0o777, 0o600);
  });

  void it("a note this process may not write is refused as open(w) would be, unchanged, with no temporary file left", async () => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    chmodSync(path, 0o444);
    try {
      // Root may write a 0444 file, so open(w) would succeed, and replace must too (CSR-WO-2013a R6). The test
      // asserts root's own behaviour rather than failing or skipping.
      if (process.getuid?.() === 0) {
        assert.equal(await attempt(cageOver(root), path, "new bytes"), "replaced", "as root, open(w) of a 0444 file succeeds, and so does replace");
        assert.equal(readFileSync(path, "utf8"), "new bytes");
        assert.equal(statSync(path).mode & 0o777, 0o444, "its permission bits are kept (CNT-10)");
        assert.deepEqual(temporaries(root), []);
        return;
      }
      await assert.rejects(cageOver(root).replace(path, Buffer.from("new bytes")), (err: unknown) => ["EACCES", "EPERM"].includes(String((err as { code?: unknown }).code)));
      assert.equal(readFileSync(path, "utf8"), "old bytes");
      assert.deepEqual(temporaries(root), []);
    } finally {
      chmodSync(path, 0o644);
    }
  });
});

void describe("CNT-7: after the rename the path must name the file written, inside a root", () => {
  void it("the file written hard-linked outside the root after the rename: refused (-2013 adversarial 5)", async () => {
    const { root, outside } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    const rename = async (from: string, to: string): Promise<void> => {
      await renameFile(from, to);
      linkSync(to, `${outside}/second-name.md`);
    };
    assert.deepEqual(await attempt(cageOver(root, { rename }), path, "new bytes"), { kind: "fs", sink: path, mode: "w", allowed: false });
  });

  void it("a rename that lands somewhere else: a refusal naming the path is recorded and thrown", async () => {
    const { root, outside } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    const refusals: Reach[] = [];
    const rename = (from: string): Promise<void> => renameFile(from, `${outside}/landed.md`);
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), { open: (p, f) => openFile(p, f), connect: () => Promise.reject(new Error("no")), service: () => Promise.reject(new Error("no")), rename }, undefined, (r) => refusals.push(r), cagePolicy("state_change"));
    assert.deepEqual(await attempt(cage, path, "new bytes"), { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.deepEqual(refusals, [{ kind: "fs", sink: path, mode: "w", allowed: false }], "the audit seam heard it");
    assert.equal(readFileSync(`${outside}/landed.md`, "utf8"), "new bytes", "detection after the fact: the write is not undone");
  });

  void it("a directory component swapped for a symbolic link to outside between the check and the rename: the write lands outside, and is refused", async (t) => {
    const { root, outside } = fixture();
    mkdirSync(`${root}/sub`);
    const path = `${root}/sub/note.md`;
    writeFileSync(path, "old bytes");
    let swapped = true;
    const rename = async (from: string, to: string): Promise<void> => {
      try {
        renameSync(`${root}/sub`, `${outside}/sub`);
        symlinkSync(`${outside}/sub`, `${root}/sub`, "dir");
      } catch (err) {
        swapped = false;
        t.diagnostic(`directory swap not possible here (${String((err as { code?: unknown }).code)})`);
      }
      await renameFile(from.replace(`${root}/sub`, swapped ? `${outside}/sub` : `${root}/sub`), to);
    };
    const result = await attempt(cageOver(root, { rename }), path, "new bytes");
    if (!swapped) {
      assert.equal(process.platform, "win32");
      return;
    }
    assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.equal(readFileSync(`${outside}/sub/note.md`, "utf8"), "new bytes", "the stated limit: the write landed outside, detected after the fact");
  });
});

void describe("CNT-7 (CSR-WO-2013b item 5): a rename the platform refuses with EPERM is the cage's refusal", () => {
  void it("a rename that fails with EPERM, as Windows fails one over a file another handle holds open: a refusal naming the path, heard by the audit seam; the note whole and no temporary file left", async () => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    const refusals: Reach[] = [];
    const rename = (): Promise<void> => Promise.reject(Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" }));
    const cage = new RecordingCage(parseDomain([`fs:${root}`]), { open: (p, f) => openFile(p, f), connect: () => Promise.reject(new Error("no")), service: () => Promise.reject(new Error("no")), rename }, undefined, (r) => refusals.push(r), cagePolicy("state_change"));
    let thrown: unknown;
    try {
      await cage.replace(path, Buffer.from("new bytes"));
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof ContainmentRefusal, `the cage's refusal, not ${String(thrown)}`);
    assert.deepEqual(thrown.reach, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.deepEqual(refusals, [{ kind: "fs", sink: path, mode: "w", allowed: false }]);
    assert.equal(readFileSync(path, "utf8"), "old bytes");
    assert.deepEqual(temporaries(root), []);
  });
});

void describe("CNT-8: a failure before the rename removes the temporary file", () => {
  void it("a write that fails part way (ENOSPC, simulated on the handle): the error passes through, the note is unchanged, no temporary file is left", async () => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    const open = async (p: string, flags: number): Promise<FileHandle> => {
      const handle = await openFile(p, flags);
      if (p.includes(REPLACE_PREFIX)) {
        Object.defineProperty(handle, "writeFile", {
          value: async () => {
            await handle.write(Buffer.from("new b"));
            throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
          },
        });
      }
      return handle;
    };
    await assert.rejects(cageOver(root, { open }).replace(path, Buffer.from("new bytes")), { code: "ENOSPC" });
    assert.equal(readFileSync(path, "utf8"), "old bytes");
    assert.deepEqual(temporaries(root), []);
  });

  void it("CNT-8: a link planted at the temporary file's name, to a file outside, is removed as a link and its target is unchanged (the -2013a adversarial pass, 5)", async (t) => {
    const { root, outside } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    writeFileSync(`${outside}/secret.md`, "outside bytes");
    let planted = "no";
    const open = async (p: string, flags: number): Promise<FileHandle> => {
      const handle = await openFile(p, flags);
      if (!p.includes(REPLACE_PREFIX)) return handle;
      const sync = handle.sync.bind(handle);
      Object.defineProperty(handle, "sync", {
        value: async () => {
          await sync();
          try {
            renameSync(p, `${root}/moved-away`);
            symlinkSync(`${outside}/secret.md`, p);
            planted = "yes";
          } catch (err) {
            planted = String((err as { code?: unknown }).code);
          }
        },
      });
      return handle;
    };
    const result = await attempt(cageOver(root, { open }), path, "new bytes");
    if (planted !== "yes") {
      t.diagnostic(`the link could not be planted here (${planted})`);
      assert.equal(process.platform, "win32");
      return;
    }
    assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.deepEqual(temporaries(root), [], "the planted link is gone");
    assert.equal(readFileSync(`${outside}/secret.md`, "utf8"), "outside bytes");
    assert.equal(readFileSync(path, "utf8"), "old bytes");
  });

  void it("the same failure with the close failing too: no temporary file is left (-2013 adversarial 6)", async () => {
    const { root } = fixture();
    const path = `${root}/note.md`;
    writeFileSync(path, "old bytes");
    const open = async (p: string, flags: number): Promise<FileHandle> => {
      const handle = await openFile(p, flags);
      if (p.includes(REPLACE_PREFIX)) {
        const close = handle.close.bind(handle);
        Object.defineProperty(handle, "writeFile", { value: () => Promise.reject(Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })) });
        Object.defineProperty(handle, "close", {
          value: async () => {
            await close();
            throw Object.assign(new Error("EIO: i/o error, close"), { code: "EIO" });
          },
        });
      }
      return handle;
    };
    await assert.rejects(cageOver(root, { open }).replace(path, Buffer.from("new bytes")));
    assert.equal(readFileSync(path, "utf8"), "old bytes");
    assert.deepEqual(temporaries(root), []);
  });
});
