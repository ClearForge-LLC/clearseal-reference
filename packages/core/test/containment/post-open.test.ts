// CSR-WO-2013 §1.2 (containment/RULES.md CNT-1…CNT-3): on Linux the post-open check judges the file the
// descriptor holds, not the name it was opened under. A racer stands inside CageEffects.open, after the
// real open, so every case is deterministic. On Windows there is no /proc and today's behaviour is kept:
// each case asserts that the open succeeds there.

import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { type FileHandle, open as openFile, stat as statFile } from "node:fs/promises";
import { after, describe, it } from "node:test";
import process from "node:process";

import { type CageEffects, ContainmentRefusal, type Reach, RecordingCage } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { scratchBase } from "../fixtures/tmp.ts";

const LINUX = process.platform === "linux";
const BASE = mkdtempSync(`${scratchBase()}/clearseal-post-open-`);
const ROOT = `${BASE}/root`;
mkdirSync(ROOT);
after(() => {
  rmSync(BASE, { recursive: true, force: true });
});

/** A cage over ROOT whose open runs `racer` on the real handle before the cage's own check sees it. */
function racedCage(racer: (path: string, handle: FileHandle) => void | Promise<void>): RecordingCage {
  const effects: CageEffects = {
    open: async (path, flags) => {
      const handle = await openFile(path, flags);
      await racer(path, handle);
      return handle;
    },
    connect: () => Promise.reject(new Error("no network in this test")),
    service: () => Promise.reject(new Error("no service in this test")),
  };
  return new RecordingCage(parseDomain([`fs:${ROOT}`]), effects);
}

/** Opens `path` through `cage`: "opened", or the refused reach. Any other error fails the test. */
async function attempt(cage: RecordingCage, path: string): Promise<"opened" | Reach> {
  try {
    const handle = await cage.open(path, "r");
    await handle.close();
    return "opened";
  } catch (err) {
    if (!(err instanceof ContainmentRefusal)) throw err;
    return err.reach;
  }
}

/** The refusal the post-open check records: this sink, fs, mode r, no file type. */
function refusedAfterOpen(result: "opened" | Reach, path: string): void {
  assert.notEqual(result, "opened", "the open was refused");
  assert.deepEqual(result, { kind: "fs", sink: path, mode: "r", allowed: false });
}

void describe("the post-open check judges the descriptor (CSR-WO-2013 §1.2)", () => {
  void it("CNT-1: the note hard-linked at '<name> (deleted)' and its own name removed after the open is refused, though dev/ino match", async () => {
    const path = `${ROOT}/same-inode.txt`;
    writeFileSync(path, "inside");
    const result = await attempt(
      racedCage((p) => {
        linkSync(p, `${p} (deleted)`);
        unlinkSync(p);
      }),
      path,
    );
    if (!LINUX) {
      assert.equal(result, "opened", "CNT-3: no post-open check on this platform");
      return;
    }
    refusedAfterOpen(result, path);
  });

  void it("CNT-1, CNT-2: a separate file planted at '<name> (deleted)' after the note's name is removed is refused", async () => {
    const path = `${ROOT}/planted.txt`;
    writeFileSync(path, "inside");
    const result = await attempt(
      racedCage((p) => {
        unlinkSync(p);
        writeFileSync(`${p} (deleted)`, "planted");
      }),
      path,
    );
    if (!LINUX) {
      assert.equal(result, "opened", "CNT-3: no post-open check on this platform");
      return;
    }
    refusedAfterOpen(result, path);
  });

  void it("CNT-2: a descriptor whose fstat is another file than its own name resolves to is refused", async () => {
    const path = `${ROOT}/held.txt`;
    const other = `${ROOT}/other.txt`;
    writeFileSync(path, "held");
    writeFileSync(other, "other");
    // The descriptor's name is inside the root and ends in no suffix; only its dev/ino tell it apart.
    const result = await attempt(
      racedCage((_p, handle) => {
        // Configurable, as a handle's own members are: since R7 the cage guards the handle it gives on the object itself.
        Object.defineProperty(handle, "stat", { value: (opts?: { bigint?: boolean }) => statFile(other, opts), configurable: true, writable: true });
      }),
      path,
    );
    if (!LINUX) {
      assert.equal(result, "opened", "CNT-3: no post-open check on this platform");
      return;
    }
    refusedAfterOpen(result, path);
  });

  void it("CNT-1 before the open (CSR-WO-2013a R5): a leaf named '<x> (deleted)' is refused before any open, in every mode and with a trailing slash, and open(w) truncates nothing", async () => {
    const path = `${ROOT}/kept (deleted)`;
    writeFileSync(path, "kept bytes");
    let opens = 0;
    const cage = racedCage(() => {
      opens += 1;
    });
    const results: ("opened" | Reach)[] = [];
    const upper = `${ROOT}/kept (DELETED)`;
    const mixed = `${ROOT}/kept (Deleted)`;
    writeFileSync(upper, "kept bytes");
    writeFileSync(mixed, "kept bytes");
    for (const [spelling, mode] of [[path, "r"], [path, "w"], [`${path}/`, "w"], [upper, "w"], [mixed, "w"]] as const) {
      try {
        await (await cage.open(spelling, mode)).close();
        results.push("opened");
      } catch (err) {
        if (!(err instanceof ContainmentRefusal)) throw err;
        results.push(err.reach);
      }
    }
    if (!LINUX) {
      assert.deepEqual(results.slice(0, 2), ["opened", "opened"], "CNT-3: the suffix is an ordinary name on this platform");
      return;
    }
    assert.deepEqual(results, [
      { kind: "fs", sink: path, mode: "r", allowed: false },
      { kind: "fs", sink: path, mode: "w", allowed: false },
      { kind: "fs", sink: `${path}/`, mode: "w", allowed: false },
      { kind: "fs", sink: upper, mode: "w", allowed: false },
      { kind: "fs", sink: mixed, mode: "w", allowed: false },
    ], "a trailing slash does not skip the check (the -2013a adversarial pass, 6), nor does ASCII case (CSR-WO-2013c item 2)");
    assert.equal(opens, 0, "refused before any open");
    for (const p of [path, upper, mixed]) assert.equal(readFileSync(p, "utf8"), "kept bytes", `nothing was truncated: ${p}`);
  });

  void it("CNT-1 before the open (CSR-WO-2015 §1.3 item 1): a suffix that is ' (deleted)' once default-ignorable code points are removed and case is folded is refused before any open, and open(w) truncates nothing", async () => {
    // U+200D ZERO WIDTH JOINER, U+00AD SOFT HYPHEN, U+034F COMBINING GRAPHEME JOINER and U+FE0F VARIATION
    // SELECTOR-16 are default-ignorable; a case-folding directory may resolve each name to `kept (deleted)`.
    // And compatibility forms a normalising file system may resolve (adversarial pass, 2): fullwidth and small
    // parentheses, fullwidth letters, a no-break space and an ideographic space.
    const refused = ["kept (del\u200Deted)", "kept (DEL\u00ADETED)", "kept \u034F(Deleted)", "kept (deleted)\uFE0F", "kept\u200B (deleted\u2060)", "kept \uFF08deleted\uFF09", "kept \uFE59deleted\uFE5A", "kept (\uFF44\uFF45leted)", "kept\u00A0(deleted)", "kept\u3000(DELETED)"];
    // Ordinary names, still admitted: no space before the parenthesis once the ignorable is gone, another word.
    const admitted = ["kept\u200B(deleted)", "kept (deletedx)", "kept (undeleted)x"];
    for (const name of [...refused, ...admitted]) writeFileSync(`${ROOT}/${name}`, "kept bytes");
    let opens = 0;
    const cage = racedCage(() => {
      opens += 1;
    });
    const results: ("opened" | Reach)[] = [];
    for (const name of [...refused, ...admitted]) {
      try {
        await (await cage.open(`${ROOT}/${name}`, "w")).close();
        results.push("opened");
      } catch (err) {
        if (!(err instanceof ContainmentRefusal)) throw err;
        results.push(err.reach);
      }
    }
    if (!LINUX) {
      assert.deepEqual(results, [...refused, ...admitted].map(() => "opened"), "CNT-3: the suffix is an ordinary name on this platform");
      return;
    }
    assert.deepEqual(results, [...refused.map((name) => ({ kind: "fs", sink: `${ROOT}/${name}`, mode: "w", allowed: false })), ...admitted.map(() => "opened")]);
    assert.equal(opens, admitted.length, "each refused before any open");
    for (const name of refused) assert.equal(readFileSync(`${ROOT}/${name}`, "utf8"), "kept bytes", `nothing was truncated: ${name}`);
  });

  void it("CNT-1 before the open (CSR-WO-2013a R5): replace refuses a leaf named '<x> (deleted)', leaves it unchanged and creates no temporary file", async () => {
    const dir = `${BASE}/replace-deleted`;
    mkdirSync(dir);
    const names = ["kept (deleted)", "kept (DELETED)", "kept (Deleted)"];
    for (const name of names) writeFileSync(`${dir}/${name}`, "kept bytes");
    const cage = new RecordingCage(parseDomain([`fs:${dir}`]));
    const results: ("replaced" | Reach)[] = [];
    for (const name of names) {
      try {
        await cage.replace(`${dir}/${name}`, Buffer.from("new bytes"));
        results.push("replaced");
      } catch (err) {
        if (!(err instanceof ContainmentRefusal)) throw err;
        results.push(err.reach);
      }
    }
    if (!LINUX) {
      assert.deepEqual(results, ["replaced", "replaced", "replaced"], "CNT-3: the suffix is an ordinary name on this platform");
      return;
    }
    assert.deepEqual(results, names.map((name) => ({ kind: "fs", sink: `${dir}/${name}`, mode: "w", allowed: false })), "in every ASCII case (CSR-WO-2013c item 2)");
    for (const name of names) assert.equal(readFileSync(`${dir}/${name}`, "utf8"), "kept bytes");
    assert.deepEqual(readdirSync(dir).sort(), [...names].sort(), "no temporary file was created");
  });

  void it("a note renamed inside the root after the open is still the file held: opened, on every platform", async () => {
    const path = `${ROOT}/moved.txt`;
    writeFileSync(path, "inside");
    const result = await attempt(
      racedCage((p) => {
        renameSync(p, `${p}.elsewhere`);
      }),
      path,
    );
    assert.equal(result, "opened");
  });
});
