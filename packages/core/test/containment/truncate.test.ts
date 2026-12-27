// CSR-WO-2016 §1.1 (containment/RULES.md CNT-11): the cage destroys nothing until every check has passed. A mode
// that truncates is opened without O_TRUNC, its descriptor is checked, and only then truncated. A racer stands
// inside CageEffects.open, after the real open, so every refusal is deterministic. The regular-file check runs on
// every platform, so the red-proof runs on Linux and on Windows; the /proc checks (CNT-1, CNT-2) add Linux cases.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { type FileHandle, open as openFile, stat as statFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, describe, it } from "node:test";
import process from "node:process";

import { type CageEffects, ContainmentRefusal, type Reach, RecordingCage } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { ONLY_WINDOWS } from "../fixtures/platform.ts";
import { scratchBase } from "../fixtures/tmp.ts";

const LINUX = process.platform === "linux";
const BASE = mkdtempSync(`${scratchBase()}/clearseal-truncate-`);
const ROOT = `${BASE}/root`;
const OUTSIDE = `${BASE}/outside`;
mkdirSync(ROOT);
mkdirSync(OUTSIDE);
after(() => {
  rmSync(BASE, { recursive: true, force: true });
});

const CONTENT = "the note's contents, which a refused open must not destroy";

/** The flags each real open was given, in order. */
type Opens = number[];

/** A cage over ROOT whose effects open for real with the flags the cage passes (or those flags changed by `flags`),
 *  then run `racer` on the handle before the cage's own checks see it. */
function racedCage(racer: (path: string, handle: FileHandle) => void | Promise<void>, opens: Opens = [], flags: (f: number) => number = (f) => f, truncate?: CageEffects["truncate"]): RecordingCage {
  const effects: CageEffects = {
    ...(truncate === undefined ? {} : { truncate }),
    open: async (path, f) => {
      opens.push(f);
      const handle = await openFile(path, flags(f));
      await racer(path, handle);
      return handle;
    },
    connect: () => Promise.reject(new Error("no network in this test")),
    service: () => Promise.reject(new Error("no service in this test")),
  };
  return new RecordingCage(parseDomain([`fs:${ROOT}`]), effects);
}

/** The racer that makes the descriptor's regular-file check refuse, on every platform: the handle's fstat
 *  reports a directory (ROOT), as a file swapped for one between the lstat and the open would. */
const notRegular = (_p: string, handle: FileHandle): void => {
  Object.defineProperty(handle, "stat", { value: (opts?: { bigint?: boolean }) => statFile(ROOT, opts) });
};

/** Opens through `cage` in `mode`: "opened" (and closes it), or the refused reach. Any other error fails the test. */
async function attempt(cage: RecordingCage, path: string, mode: string): Promise<"opened" | Reach> {
  try {
    const handle = await cage.open(path, mode);
    await handle.close();
    return "opened";
  } catch (err) {
    if (!(err instanceof ContainmentRefusal)) throw err;
    return err.reach;
  }
}

void describe("CNT-11: no truncation before the post-open checks pass (CSR-WO-2016 §1.1)", () => {
  void it("CNT-11: a w or w+ open that the post-open check refuses leaves the file's contents intact, on every platform", async () => {
    for (const mode of ["w", "w+"]) {
      const path = `${ROOT}/kept-${mode === "w" ? "w" : "wplus"}.txt`;
      writeFileSync(path, CONTENT);
      const result = await attempt(racedCage(notRegular), path, mode);
      assert.deepEqual(result, { kind: "fs", sink: path, mode, allowed: false, fileType: "directory" }, `mode ${mode}: refused after the open`);
      assert.equal(readFileSync(path, "utf8"), CONTENT, `mode ${mode}: the contents are intact after the refusal`);
    }
  });

  void it("the same refusal with O_TRUNC put back on the open destroys the contents: the case above discriminates, on every platform", async () => {
    const path = `${ROOT}/lost.txt`;
    writeFileSync(path, CONTENT);
    const result = await attempt(racedCage(notRegular, [], (f) => f | constants.O_TRUNC), path, "w");
    assert.notEqual(result, "opened");
    assert.equal(readFileSync(path, "utf8"), "", "with O_TRUNC in the open, the kernel truncated before the check refused");
  });

  void it("CNT-11: the flags reaching CageEffects.open never carry O_TRUNC, in any mode", async () => {
    for (const mode of ["r", "r+", "w", "w+", "wx", "wx+", "a", "a+", "ax", "ax+"]) {
      const opens: Opens = [];
      const path = `${ROOT}/flags-${mode.replace("+", "plus")}.txt`;
      if (!mode.includes("x")) writeFileSync(path, CONTENT);
      assert.equal(await attempt(racedCage(() => undefined, opens), path, mode), "opened", mode);
      assert.equal(opens.length, 1, mode);
      assert.equal((opens[0] ?? 0) & constants.O_TRUNC, 0, `mode ${mode}: no O_TRUNC in the open`);
    }
  });

  void it("CNT-11: an admitted w open is truncated before it is returned, through the handle (on Windows, a handle opened without truncation)", async () => {
    for (const mode of ["w", "w+", "wx", "wx+"]) {
      const path = `${ROOT}/admitted-${mode.replace("+", "plus")}.txt`;
      if (!mode.includes("x")) writeFileSync(path, CONTENT);
      const handle = await racedCage(() => undefined).open(path, mode);
      try {
        assert.equal((await handle.stat()).size, 0, `mode ${mode}: empty before any write`);
        await handle.write("ab");
      } finally {
        await handle.close();
      }
      assert.equal(readFileSync(path, "utf8"), "ab", `mode ${mode}: only what was written, no old bytes after it`);
    }
    // a and r+ never truncate.
    for (const mode of ["a", "r+"]) {
      const path = `${ROOT}/kept-${mode.replace("+", "plus")}.txt`;
      writeFileSync(path, CONTENT);
      await (await racedCage(() => undefined).open(path, mode)).close();
      assert.equal(readFileSync(path, "utf8"), CONTENT, `mode ${mode}: not truncated`);
    }
  });

  void it("CNT-11: a refused w open of a name that did not exist leaves the empty file the open created, and unlinks nothing", async () => {
    const path = `${ROOT}/created.txt`;
    assert.equal(existsSync(path), false);
    const result = await attempt(racedCage(notRegular), path, "w");
    assert.notEqual(result, "opened");
    assert.equal(statSync(path).size, 0, "the file the open created is left, empty");
  });

  void it("CNT-11: a truncate that fails closes the handle and passes its error through", async () => {
    const path = `${ROOT}/truncate-fails.txt`;
    writeFileSync(path, CONTENT);
    let held: FileHandle | undefined;
    // The truncate fails through the cage's truncate seam (since CSR-WO-3004 item 5 the cage truncates the descriptor
    // itself, synchronously, when no seam is given).
    const cage = racedCage((_p, handle) => {
      held = handle;
    }, [], (f) => f, () => Promise.reject(Object.assign(new Error("simulated EIO"), { code: "EIO" })));
    await assert.rejects(cage.open(path, "w"), { code: "EIO" });
    assert.equal(held?.fd, -1, "the handle was closed");
    assert.equal(readFileSync(path, "utf8"), CONTENT);
  });

  void it("CNT-11 with CNT-1 (Linux, the kernel's own refusal): the note hard-linked at '<name> (deleted)', its name removed after the open, is refused and its contents are intact", async () => {
    const path = `${ROOT}/linked.txt`;
    writeFileSync(path, CONTENT);
    const result = await attempt(
      racedCage((p) => {
        linkSync(p, `${p} (deleted)`);
        unlinkSync(p);
      }),
      path,
      "w",
    );
    if (!LINUX) {
      assert.equal(result, "opened", "CNT-3: no /proc check on this platform");
      return;
    }
    assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.equal(readFileSync(`${path} (deleted)`, "utf8"), CONTENT, "the file the refused open held is intact");
  });

  void it("CNT-11 with the real-path check (Linux): a file outside the root, swapped in under the name before the open, is refused and its contents are intact", async () => {
    const outside = `${OUTSIDE}/victim.txt`;
    writeFileSync(outside, CONTENT);
    const path = `${ROOT}/swapped.txt`;
    writeFileSync(path, "inside");
    const effects: CageEffects = {
      open: (_p, f) => openFile(outside, f),
      connect: () => Promise.reject(new Error("no network in this test")),
      service: () => Promise.reject(new Error("no service in this test")),
    };
    const result = await attempt(new RecordingCage(parseDomain([`fs:${ROOT}`]), effects), path, "w");
    if (!LINUX) {
      assert.equal(result, "opened", "CNT-3: no /proc check on this platform");
      writeFileSync(outside, CONTENT);
      return;
    }
    assert.deepEqual(result, { kind: "fs", sink: path, mode: "w", allowed: false });
    assert.equal(readFileSync(outside, "utf8"), CONTENT, "the outside file is intact");
  });

  void it("CNT-11 on Windows (D9, as measured on the CI runner): a w open of a hidden file is EPERM through Node's own open(w), from its CREATE_ALWAYS, and opens and is emptied through the cage", { skip: ONLY_WINDOWS }, () => {
    return (async () => {
      const outcome = async (f: () => Promise<{ close(): Promise<void> }>): Promise<string> => {
        try {
          await (await f()).close();
          return "opened";
        } catch (err) {
          return err instanceof ContainmentRefusal ? "ContainmentRefusal" : String((err as { code?: unknown }).code);
        }
      };
      const hidden = (name: string): string => {
        const p = `${ROOT}/${name}`;
        writeFileSync(p, CONTENT);
        assert.equal(spawnSync("attrib", ["+h", resolve(p)]).status, 0, "attrib +h");
        return p;
      };
      const nodeOwn = hidden("hidden-node.txt");
      const viaCage = hidden("hidden-cage.txt");
      assert.equal(await outcome(() => openFile(nodeOwn, "w")), "EPERM", "Node's own open(w): CREATE_ALWAYS refuses a hidden file");
      assert.equal(readFileSync(nodeOwn, "utf8"), CONTENT, "Node's refused open left the file whole");
      assert.equal(await outcome(() => racedCage(() => undefined).open(viaCage, "w")), "opened", "the cage's open(w): OPEN_ALWAYS, then the truncate");
      assert.equal(statSync(viaCage).size, 0, "the cage's open emptied the file");
    })();
  });
});
