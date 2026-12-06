// CSR-WO-2013 §1.2 (containment/RULES.md CNT-1…CNT-3): on Linux the post-open check judges the file the
// descriptor holds, not the name it was opened under. A racer stands inside CageEffects.open, after the
// real open, so every case is deterministic. On macOS and Windows there is no /proc and today's behaviour
// is kept: each case asserts that the open succeeds there.

import assert from "node:assert/strict";
import { linkSync, mkdirSync, mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { type FileHandle, open as openFile, stat as statFile } from "node:fs/promises";
import { after, describe, it } from "node:test";

import { type CageEffects, ContainmentRefusal, type Reach, RecordingCage } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";

const LINUX = process.platform === "linux";
mkdirSync("/tmp", { recursive: true });
const BASE = mkdtempSync("/tmp/clearseal-post-open-");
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
        Object.defineProperty(handle, "stat", { value: (opts?: { bigint?: boolean }) => statFile(other, opts) });
      }),
      path,
    );
    if (!LINUX) {
      assert.equal(result, "opened", "CNT-3: no post-open check on this platform");
      return;
    }
    refusedAfterOpen(result, path);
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
