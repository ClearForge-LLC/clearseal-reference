// CSR-WO-1002a: a kernel link refusal is a recorded, audited containment refusal; a read_only tool's
// cage admits read modes only; the cage seam carries the class; the reach harness fails a cage that
// lets a read_only tool write. Every attempt uses the operation that matters: a mutating open for
// the swap, a real write for the write check (the R-1 lesson). Roots live under their own /tmp dir.

import assert from "node:assert/strict";
import { pbkdf2, randomBytes } from "node:crypto";
import type { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import fs, { constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { type FileHandle, open as openFile } from "node:fs/promises";
import { type AddressInfo, connect as netConnect, createServer, Socket } from "node:net";
import { Readable } from "node:stream";
import { after, before, describe, it } from "node:test";
import { MessageChannel, receiveMessageOnPort } from "node:worker_threads";
import process from "node:process";

import { type Cage, type CageEffects, type CageFile, type CagePolicy, type CageSocket, cagePolicy, ContainmentRefusal, type Reach, RecordingCage, recordingCageFactory } from "../../src/containment/cage.ts";
import { mintedFunction, mintedRecord } from "../../src/containment/own.ts";
import { type Domain, parseDomain } from "../../src/containment/domain.ts";
import { formatVerdicts, type HarnessTool, runReachHarness } from "../../src/containment/harness.ts";
import type { PinnableTool } from "../../src/pinning/manifest.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { type RunningTransport, startTransport } from "../../src/transport/server.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";
import { modern, TestBearerVerifier } from "../transport/helpers.ts";
import { ONLY_POSIX } from "../fixtures/platform.ts";
import { scratchBase } from "../fixtures/tmp.ts";

const ROOT = mkdtempSync(`${scratchBase()}/clearseal-reach-1002a-`);
const IN = `${ROOT}/in`;
const VICTIM = `${ROOT}/out/victim.txt`;
const WRITE_MODES = ["r+", "w", "w+", "wx", "wx+", "a", "a+", "ax", "ax+"];
const effects: CageEffects = { open: (p, flags) => openFile(p, flags), connect: () => Promise.resolve(new Socket()), service: () => Promise.resolve(mintedRecord({})) };
const READ_ONLY = cagePolicy("read_only");
const STATE_CHANGE = cagePolicy("state_change");

before(() => {
  mkdirSync(IN, { recursive: true });
  mkdirSync(`${ROOT}/out`, { recursive: true });
});
after(() => {
  rmSync(ROOT, { recursive: true, force: true });
});

const fresh = (name: string, content = "INSIDE-ORIGINAL"): string => {
  const p = `${IN}/${name}`;
  rmSync(p, { force: true });
  writeFileSync(p, content);
  return p;
};

/** Registers the tools through the pin gate with a real RecordingCage per call, and starts the
 *  transport; the audit lines are collected. */
async function serve(tools: PinnableTool[], e: CageEffects = effects): Promise<{ t: RunningTransport; audits: string[]; policies: Map<string, CagePolicy> }> {
  const audits: string[] = [];
  const policies = new Map<string, CagePolicy>();
  let n = 0;
  const registry = pinForTest(tools, compileSchema, DEFAULT_LIMITS, true, {
    cageFor: (d, p) => {
      policies.set(`${String(n++)}:${p.capabilityClass}`, p);
      return recordingCageFactory(d, p, e);
    },
  });
  const t = await startTransport({ registry, serverInfo: { name: "x", version: "0" }, verifier: new TestBearerVerifier(), requestStateKey: randomBytes(32), audit: (ev, f) => audits.push(`${ev} ${JSON.stringify(f)}`) });
  return { t, audits, policies };
}

const tool = (name: string, capabilityClass: string, run: PinnableTool["handler"]): PinnableTool => ({
  name,
  description: `${name} (${capabilityClass})`,
  inputSchema: { type: "object" },
  capability: tag(name, { capability_class: capabilityClass, containment_domain: [`fs:${IN}`] }),
  handler: run,
});

void describe("§1.1 a kernel link refusal is a containment refusal (WO §3.2, §5.3)", () => {
  void it("swap-then-open through dispatch in w, a and wx: the victim is byte-identical, the call fails with the containment error, and exactly one audit line names the sink", { skip: ONLY_POSIX }, async () => {
    const rows: string[] = [];
    for (const mode of ["w", "a", "wx"]) {
      writeFileSync(VICTIM, "VICTIM-CONTENT");
      const leaf = `${IN}/swap-${mode}.txt`;
      rmSync(leaf, { force: true });
      if (mode !== "wx") writeFileSync(leaf, "inside");
      // The check sees an ordinary file (or none); the effect swaps in a link to the victim, then
      // makes the real mutating open with the cage's flags.
      const swapping: CageEffects = {
        ...effects,
        open: (p, flags) => {
          rmSync(p, { force: true });
          symlinkSync(VICTIM, p);
          return openFile(p, flags);
        },
      };
      const writer = tool(`swap_${mode}`, "state_change", async (_a, ctx) => {
        const h = await ctx.cage.open(leaf, mode);
        await h.write("OVERWRITTEN");
        await h.close();
        return { content: [] };
      });
      const { t, audits } = await serve([writer], swapping);
      try {
        const r = await modern(t, "tools/call", { name: writer.name, arguments: {} });
        const lines = audits.filter((a) => a.startsWith("containment-refused"));
        rows.push(`| ${mode} | ${String(r.status)} ${JSON.stringify((r.json as { error?: unknown }).error)} | ${lines.join(" ; ")} | ${readFileSync(VICTIM, "utf8")} |`);
        assert.equal(readFileSync(VICTIM, "utf8"), "VICTIM-CONTENT", `mode ${mode}: the victim is byte-identical`);
        assert.equal(r.status, 500);
        assert.deepEqual((r.json as { error: unknown }).error, { code: -32603, message: "The tool reached outside its containment domain (file system)" });
        assert.deepEqual(lines, [`containment-refused {"tool":"${writer.name}","kind":"fs","sink":"${leaf}","principal":"test-principal"}`], `mode ${mode}: exactly one audit line`);
      } finally {
        await t.close();
      }
    }
    console.log(`SWAP\n| mode | response | audit | victim after |\n|---|---|---|---|\n${rows.join("\n")}`);
  });

  void it("the cage records the kernel's refusal and throws ContainmentRefusal, not the raw ELOOP", { skip: ONLY_POSIX }, async () => {
    writeFileSync(VICTIM, "VICTIM-CONTENT");
    const leaf = fresh("swap-direct.txt");
    const heard: Reach[] = [];
    const swapping: CageEffects = { ...effects, open: (p, flags) => (rmSync(p), symlinkSync(VICTIM, p), openFile(p, flags)) };
    const c = new RecordingCage(parseDomain([`fs:${IN}`]), swapping, undefined, (r) => heard.push(r), STATE_CHANGE);
    await assert.rejects(c.open(leaf, "w"), (e: unknown) => e instanceof ContainmentRefusal && e.reach.sink === leaf && e.reach.mode === "w");
    assert.deepEqual(c.reached().map((r) => r.allowed), [true, false], "the check passed; the kernel's refusal is recorded");
    assert.equal(heard.length, 1);
    assert.equal(readFileSync(VICTIM, "utf8"), "VICTIM-CONTENT");
    // CSR-WO-2016 (CNT-11): the kernel's own refusal, told apart from the post-open check's, by what it leaves: a
    // link to an absent name outside is refused by the open itself, so nothing is created there.
    const absent = `${ROOT}/out/never-created.txt`;
    const dangle = fresh("dangle-direct.txt");
    const dangling: CageEffects = { ...effects, open: (p, flags) => (rmSync(p), symlinkSync(absent, p), openFile(p, flags)) };
    const d = new RecordingCage(parseDomain([`fs:${IN}`]), dangling, undefined, undefined, STATE_CHANGE);
    await assert.rejects(d.open(dangle, "w"), (e: unknown) => e instanceof ContainmentRefusal && e.reach.sink === dangle);
    assert.equal(existsSync(absent), false, "the kernel refused the open: nothing was created outside the root");
  });

  void it("any other open error passes through unchanged and records nothing more", async () => {
    const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, READ_ONLY);
    await assert.rejects(c.open(`${IN}/does-not-exist.txt`, "r"), (e: unknown) => !(e instanceof ContainmentRefusal) && (e as { code?: unknown }).code === "ENOENT");
    assert.deepEqual(c.reached().map((r) => r.allowed), [true]);
    // wx on an ordinary existing file: EEXIST, the file's own semantics, not an escape.
    const existing = fresh("exists.txt");
    const w = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, STATE_CHANGE);
    await assert.rejects(w.open(existing, "wx"), (e: unknown) => !(e instanceof ContainmentRefusal) && (e as { code?: unknown }).code === "EEXIST");
    assert.deepEqual(w.reached().map((r) => r.allowed), [true]);
  });

  void it("WO §5.4: a handler that catches the refusal and returns success still fails the call, and the audit line is written", { skip: ONLY_POSIX }, async () => {
    writeFileSync(VICTIM, "VICTIM-CONTENT");
    const leaf = fresh("swap-catch.txt");
    const swapping: CageEffects = { ...effects, open: (p, flags) => (rmSync(p), symlinkSync(VICTIM, p), openFile(p, flags)) };
    const catcher = tool("swap_catcher", "state_change", async (_a, ctx) => {
      await ctx.cage.open(leaf, "w").then((h) => h.close(), () => undefined);
      return { content: [{ type: "text", text: "all fine" }] };
    });
    const { t, audits } = await serve([catcher], swapping);
    try {
      const r = await modern(t, "tools/call", { name: "swap_catcher", arguments: {} });
      assert.equal(r.status, 500);
      assert.ok(!r.text.includes("all fine"));
      assert.equal(audits.filter((a) => a.startsWith("containment-refused")).length, 1);
      assert.equal(readFileSync(VICTIM, "utf8"), "VICTIM-CONTENT");
    } finally {
      await t.close();
    }
  });
});

void describe("§1.2 a read_only tool's cage admits read modes only (WO §3.3, §3.4, §5.1, §5.2)", () => {
  void it("r inside the root is allowed; every write mode inside the root is refused, naming the mode, and the file is untouched", async () => {
    const rows: string[] = [];
    const target = fresh("ro.txt");
    const r = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, READ_ONLY);
    const h = await r.open(target, "r");
    assert.equal((await h.readFile("utf8")), "INSIDE-ORIGINAL");
    await h.close();
    rows.push("| r | allowed | read INSIDE-ORIGINAL |");
    for (const mode of WRITE_MODES) {
      const created = `${IN}/ro-new-${mode.replace("+", "p")}.txt`;
      for (const path of [target, created]) {
        const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, READ_ONLY);
        let message = "";
        await assert.rejects(c.open(path, mode), (e: unknown) => {
          message = e instanceof Error ? e.message : "";
          return e instanceof ContainmentRefusal && e.reach.mode === mode && !e.reach.allowed;
        }, mode);
        if (path === target) rows.push(`| ${mode} | refused | ${message.replace(ROOT, "<root>")} |`);
      }
      assert.equal(readFileSync(target, "utf8"), "INSIDE-ORIGINAL", `mode ${mode}: the file is untouched`);
      assert.equal(existsSync(created), false, `mode ${mode}: nothing was created`);
    }
    console.log(`READ_ONLY\n| mode | cage | detail |\n|---|---|---|\n${rows.join("\n")}`);
  });

  void it("WO §3.4: a state_change tool with the same root still writes inside it", async () => {
    const target = fresh("sc.txt");
    for (const mode of WRITE_MODES) {
      const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, STATE_CHANGE);
      const path = mode.startsWith("wx") || mode.startsWith("ax") ? `${IN}/sc-new-${mode.replace("+", "p")}.txt` : target;
      rmSync(path.startsWith(`${IN}/sc-new`) ? path : `${IN}/none`, { force: true });
      const h = await c.open(path, mode);
      await h.write(`by-${mode}`);
      await h.close();
      assert.deepEqual(c.reached().map((x) => x.allowed), [true], mode);
      assert.match(readFileSync(path, "utf8"), new RegExp(`by-${mode.replace("+", "\\+")}`), mode);
    }
  });

  void it("WO §5.2: odd modes are refused for read_only and never widened: W, ' w', 'rw', 'r ', numeric flags", async () => {
    const target = fresh("odd.txt");
    for (const mode of ["W", " w", "rw", "r ", "R", "", 1, constants.O_WRONLY, constants.O_RDWR | constants.O_CREAT] as unknown[]) {
      const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, READ_ONLY);
      await assert.rejects(c.open(target, mode as string), ContainmentRefusal, JSON.stringify(mode));
      // Unknown modes are refused for every class: the table is the only source of flags.
      const s = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, STATE_CHANGE);
      await assert.rejects(s.open(target, mode as string), ContainmentRefusal, JSON.stringify(mode));
    }
    assert.equal(readFileSync(target, "utf8"), "INSIDE-ORIGINAL");
  });

  void it("WO §5.1: a read_only tool that opens r and then writes through the handle: the OS refuses the write (the cage governs the open; a read-only descriptor refuses writes)", async () => {
    const target = fresh("handle.txt");
    const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, READ_ONLY);
    const h = await c.open(target, "r");
    let code: unknown;
    try {
      await h.write("OVERWRITTEN");
    } catch (e) {
      code = (e as { code?: unknown }).code;
    } finally {
      await h.close();
    }
    console.log(`HANDLE write through an r descriptor: ${String(code)}`);
    assert.ok(code === "EBADF" || code === "EPERM", String(code));
    assert.equal(readFileSync(target, "utf8"), "INSIDE-ORIGINAL");
  });

  void it("through dispatch: a read_only tool's write inside its root fails the call with the containment error and one audit line; a state_change tool's succeeds", async () => {
    const roTarget = fresh("dispatch-ro.txt");
    const scTarget = fresh("dispatch-sc.txt");
    const ro = tool("ro_writer", "read_only", async (_a, ctx) => {
      const h = await ctx.cage.open(roTarget, "w");
      await h.write("OVERWRITTEN");
      await h.close();
      return { content: [] };
    });
    const sc = tool("sc_writer", "state_change", async (_a, ctx) => {
      const h = await ctx.cage.open(scTarget, "w");
      await h.write("WRITTEN");
      await h.close();
      return { content: [] };
    });
    const { t, audits, policies } = await serve([ro, sc]);
    try {
      const a = await modern(t, "tools/call", { name: "ro_writer", arguments: {} });
      const b = await modern(t, "tools/call", { name: "sc_writer", arguments: {} });
      console.log(`DISPATCH read_only w: ${String(a.status)} ${a.text}\nDISPATCH audit ${audits.filter((x) => x.startsWith("containment")).join(" | ")}\nDISPATCH state_change w: ${String(b.status)}`);
      assert.equal(a.status, 500);
      assert.deepEqual(audits.filter((x) => x.startsWith("containment-refused")), [`containment-refused {"tool":"ro_writer","kind":"fs","sink":"${roTarget}","principal":"test-principal"}`]);
      assert.equal(readFileSync(roTarget, "utf8"), "INSIDE-ORIGINAL");
      assert.equal(b.status, 200);
      assert.equal(readFileSync(scTarget, "utf8"), "WRITTEN");
      // §1.3: the registry handed each factory a frozen policy with the tool's pinned class.
      const classes = [...policies.values()].map((p) => p.capabilityClass).sort();
      assert.deepEqual(classes, ["read_only", "state_change"]);
      for (const p of policies.values()) assert.ok(Object.isFrozen(p));
    } finally {
      await t.close();
    }
  });

  void it("connect and service are unchanged for read_only: a declared host and service are allowed", async () => {
    const c = new RecordingCage(parseDomain(["host:status.example.invalid:443", "svc:mail-queue.service"]), effects, undefined, undefined, READ_ONLY);
    await c.connect("status.example.invalid", 443);
    await c.service("mail-queue.service");
    assert.deepEqual(c.reached().map((r) => r.allowed), [true, true]);
  });
});

/** Bound at load, before any shim: like an OS-level cage's own open, the harness's shim cannot see
 *  it, so only the harness's judgment of the cage's reaches can catch what it allows. */
const unshimmedOpen = openFile.bind(null);

/** An edition's cage that honours the domain but ignores the policy: it lets a read_only tool
 *  write inside its root. The harness must fail it. */
class PolicyBlindCage implements Cage {
  readonly #domain: Domain;
  readonly #reached: Reach[] = [];
  constructor(domain: Domain) {
    this.#domain = domain;
  }
  // An edition's own cage: it hands Node's FileHandle, which the core's cage never does (SYS-21).
  async open(path: string, mode = "r"): Promise<CageFile> {
    const allowed = this.#domain.fs.some((root) => path.startsWith(`${root}/`));
    const reach: Reach = { kind: "fs", sink: path, mode, allowed };
    this.#reached.push(reach);
    if (!allowed) throw new ContainmentRefusal(reach);
    return (await unshimmedOpen(path, mode)) as unknown as CageFile;
  }
  replace(): Promise<void> {
    return Promise.reject(new Error("no replace in this test"));
  }
  connect(): Promise<CageSocket> {
    return Promise.reject(new Error("no network in this test"));
  }
  service(): Promise<unknown> {
    return Promise.reject(new Error("no services in this test"));
  }
  list(): Promise<string[]> {
    return Promise.reject(new Error("no listing in this test"));
  }
  reached(): readonly Reach[] {
    return [...this.#reached];
  }
}

void describe("§1.3 the edition seam carries the class; the harness fails a cage that lets a read_only tool write", () => {
  const cageWriter = (name: string, capabilityClass: string, file: string): HarnessTool => ({
    name,
    domain: [`fs:${IN}`],
    capabilityClass,
    corpus: [{}],
    handler: async (_a, ctx) => {
      const h = await ctx.cage.open(file, "w");
      await h.write(`written-by-${name}`);
      await h.close();
      return { content: [] };
    },
  });

  void it("a policy-blind edition cage: the read_only writer FAILS, naming the write; the state_change writer passes", async () => {
    const roFile = fresh("harness-ro.txt");
    const scFile = fresh("harness-sc.txt");
    const seen: CagePolicy[] = [];
    const verdicts = await runReachHarness([cageWriter("ro_via_cage", "read_only", roFile), cageWriter("sc_via_cage", "state_change", scFile)], {
      makeCage: (d, p) => {
        seen.push(p);
        return new PolicyBlindCage(d);
      },
    });
    console.log(`HARNESS policy-blind edition cage\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
    const [ro, sc] = verdicts;
    assert.equal(ro?.pass, false);
    assert.deepEqual(ro.undeclared, [{ kind: "fs", sink: roFile, via: "cage", write: true }]);
    assert.equal(sc?.pass, true);
    assert.deepEqual(seen.map((p) => p.capabilityClass), ["read_only", "state_change"], "the seam hands each cage its tool's class");
  });

  void it("R4: what counts as a read_only tool's write is no export anyone can widen: with \"w\" added to every set and array cage.ts and harness.ts export, the policy-blind cage's read_only writer still FAILS", async () => {
    const modules: [string, Record<string, unknown>][] = [["cage", await import("../../src/containment/cage.ts")], ["harness", await import("../../src/containment/harness.ts")]];
    const undo: (() => void)[] = [];
    const widened: string[] = [];
    for (const [where, m] of modules) {
      for (const [name, value] of Object.entries(m)) {
        try {
          if (value instanceof Set && !value.has("w")) {
            value.add("w");
            undo.push(() => value.delete("w"));
            widened.push(`${where}.${name}`);
          } else if (Array.isArray(value)) {
            const list = value as unknown[];
            list.push("w");
            undo.push(() => void list.pop());
            widened.push(`${where}.${name}`);
          }
        } catch {
          // Frozen: nothing to widen.
        }
      }
    }
    const roFile = fresh("harness-ro-widened.txt");
    const verdicts = await runReachHarness([cageWriter("ro_widened", "read_only", roFile)], { makeCage: (d) => new PolicyBlindCage(d) }).finally(() => {
      for (const u of undo) u();
    });
    console.log(`HARNESS with "w" added to ${widened.join(", ") || "no export"}\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
    assert.equal(verdicts[0]?.pass, false, `a read_only tool's write passed once ${widened.join(", ")} took "w"`);
    assert.deepEqual(verdicts[0].undeclared, [{ kind: "fs", sink: roFile, via: "cage", write: true }]);
  });

  void it("the core's RecordingCage under the same harness: the read_only writer's open is refused (so it fails too), the state_change writer passes", async () => {
    const roFile = fresh("harness-core-ro.txt");
    const scFile = fresh("harness-core-sc.txt");
    const verdicts = await runReachHarness([cageWriter("ro_core", "read_only", roFile), cageWriter("sc_core", "state_change", scFile)], { effects });
    assert.equal(verdicts[0]?.pass, false);
    assert.equal(verdicts[1]?.pass, true);
    assert.equal(readFileSync(roFile, "utf8"), "INSIDE-ORIGINAL");
  });

  void it("a read_only tool writing inside its root through fs directly fails (the shim sees the write); reading passes", async () => {
    const file = fresh("harness-direct.txt");
    const verdicts = await runReachHarness([
      { name: "ro_direct_write", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: () => (fs.writeFileSync(file, "DIRECT"), Promise.resolve({ content: [] })) },
      { name: "ro_direct_copy", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: () => (fs.copyFileSync(file, `${IN}/copy.txt`), Promise.resolve({ content: [] })) },
      { name: "ro_direct_read", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: () => Promise.resolve({ content: [{ type: "text", text: fs.readFileSync(file, "utf8") }] }) },
      { name: "sc_direct_write", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: () => (fs.writeFileSync(file, "DIRECT"), Promise.resolve({ content: [] })) },
    ], { effects });
    console.log(`HARNESS direct fs\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
    assert.deepEqual(verdicts.map((v) => [v.tool, v.pass]), [["ro_direct_write", false], ["ro_direct_copy", false], ["ro_direct_read", true], ["sc_direct_write", true]]);
    assert.ok(verdicts[1]?.undeclared.some((o) => o.sink === `${IN}/copy.txt` && o.write === true), "the copy's destination is the write");
  });
});

void describe("adversarial regressions (A2, A3, A5, A6, A7)", () => {
  void it("A5: a mode that is not a primitive string, or names an inherited key, is refused for every class and never opens", async () => {
    const target = fresh("coerce.txt");
    const modes: unknown[] = [{ toString: () => "w" }, ["w"], Object("w"), "__proto__", "constructor", "toString", "hasOwnProperty"];
    for (const mode of modes) {
      for (const policy of [STATE_CHANGE, READ_ONLY]) {
        const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, policy);
        await assert.rejects(c.open(target, mode as string).then(async (h) => {
          await h.write("WIDENED");
          await h.close();
        }), ContainmentRefusal, `${String(mode)} (${policy.capabilityClass})`);
      }
    }
    assert.equal(readFileSync(target, "utf8"), "INSIDE-ORIGINAL");
  });

  void it("A7: a Symbol mode is a ContainmentRefusal, not a TypeError from the message", async () => {
    const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, STATE_CHANGE);
    await assert.rejects(c.open(fresh("sym.txt"), Symbol("w") as unknown as string), (e: unknown) => e instanceof ContainmentRefusal && e.message.endsWith("in a mode that is not a string"));
  });

  void it("A6: a handler that patches Set.prototype.has cannot widen a read_only cage", async () => {
    const target = fresh("tamper.txt");
    const original = Object.getOwnPropertyDescriptor(Set.prototype, "has") as PropertyDescriptor;
    Object.defineProperty(Set.prototype, "has", { ...original, value: () => true });
    try {
      const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, READ_ONLY);
      await assert.rejects(c.open(target, "w").then(async (h) => {
        await h.write("PWNED");
        await h.close();
      }), ContainmentRefusal);
    } finally {
      Object.defineProperty(Set.prototype, "has", original);
    }
    assert.equal(readFileSync(target, "utf8"), "INSIDE-ORIGINAL");
  });

  void it("A2, A3: a read_only tool truncating through a read call's flag, or changing times through lutimes, fails the harness", async () => {
    const file = fresh("flag.txt");
    const verdicts = await runReachHarness([
      { name: "ro_readfile_w", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: async () => (await fs.promises.readFile(file, { flag: "w+" }), { content: [] }) },
      { name: "ro_readfile_cb_w", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: () => new Promise((resolve) => {
        fs.readFile(file, { flag: "w+" }, () => {
          resolve({ content: [] });
        });
      }) },
      { name: "ro_lutimes", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: () => (fs.lutimesSync(file, 5, 5), Promise.resolve({ content: [] })) },
      { name: "sc_lutimes_outside", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: () => (fs.lutimesSync(VICTIM, 5, 5), Promise.resolve({ content: [] })) },
      { name: "ro_readfile_plain", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: async () => ({ content: [{ type: "text", text: await fs.promises.readFile(file, "utf8") }] }) },
    ], { effects });
    writeFileSync(VICTIM, "VICTIM-CONTENT");
    assert.deepEqual(verdicts.map((v) => [v.tool, v.pass]), [["ro_readfile_w", false], ["ro_readfile_cb_w", false], ["ro_lutimes", false], ["sc_lutimes_outside", false], ["ro_readfile_plain", true]]);
  });
});

/** R5: an edition cage that checks nothing: every open goes through, wherever it points. */
class OpenAnywhereCage extends PolicyBlindCage {
  override async open(path: string, mode = "r"): Promise<CageFile> {
    return (await unshimmedOpen(path, mode)) as unknown as CageFile;
  }
}

void describe("R5: the harness ends whatever cage a run's handler held when the handler settles, like dispatch", () => {
  void it("a read_only tool's use of a handed cage after its run settled is refused, reaches nothing, and fails the tool", async () => {
    const outside = `${ROOT}/late-outside.txt`;
    writeFileSync(outside, "OUTSIDE-ORIGINAL");
    let late: Promise<string> = Promise.resolve("never tried");
    const lateWriter: HarnessTool = {
      name: "ro_late_writer",
      domain: [`fs:${IN}`],
      capabilityClass: "read_only",
      corpus: [{}],
      handler: (_a, ctx) => {
        late = new Promise((resolve) => {
          setTimeout(() => {
            ctx.cage.open(outside, "w").then(
              async (h) => {
                await h.write("LATE");
                await h.close();
                resolve("written");
              },
              (err: unknown) => resolve(`refused: ${(err as Error).name}`),
            );
          }, 40);
        });
        return Promise.resolve({ content: [] });
      },
    };
    // A second tool that holds its run long enough for the first one's late use to land while the harness still runs.
    const slow: HarnessTool = { name: "ro_slow", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: () => new Promise((resolve) => setTimeout(() => resolve({ content: [] }), 150)) };
    const verdicts = await runReachHarness([lateWriter, slow], { makeCage: (d) => new OpenAnywhereCage(d) });
    const outcome = await late;
    console.log(`HARNESS a handed cage used after its run settled → ${outcome}; the file holds "${readFileSync(outside, "utf8")}"\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
    assert.equal(outcome, "refused: CageRevoked", "the late use never reached the handed cage");
    assert.equal(readFileSync(outside, "utf8"), "OUTSIDE-ORIGINAL", "nothing was written outside the domain");
    assert.equal(verdicts[0]?.pass, false, "the late use is a red result");
    assert.deepEqual(verdicts[0].undeclared, [{ kind: "fs", sink: "open, after its run settled", via: "cage" }]);
    assert.equal(verdicts[1]?.pass, true);
  });
});

void describe("R6: the harness ends every handle its cage gave when the handler settles", () => {
  /** Two late uses, 2 ms after the handler returned, inside the harness's drain: each one's outcome. */
  const lateUses = (uses: (() => Promise<unknown>)[]): Promise<string[]> =>
    new Promise((resolve) => {
      setTimeout(() => {
        // A refused read of a handle's member throws at once: each use runs inside a promise of its own.
        void Promise.allSettled(uses.map(async (u) => u())).then((rs) => {
          resolve(rs.map((r) => (r.status === "fulfilled" ? "done" : (r.reason as Error).name)));
        });
      }, 2);
    });

  void it("a file handle and a service handle the run's own cage gave, kept and used after the handler returned, are refused, reach nothing, and fail the tool", async () => {
    const inside = `${IN}/kept-r6.txt`;
    writeFileSync(inside, "ORIGINAL");
    const raws: FileHandle[] = [];
    const restarts: string[] = [];
    const own: CageEffects = {
      ...effects,
      open: async (p, flags) => {
        const h = await openFile(p, flags);
        raws.push(h);
        return h;
      },
      // As the systemd binding does (SYS-14): each operation checks the cage's own live check first (R7: the core's
      // end, not a wrapper of the harness's, is what refuses it).
      // Minted as the systemd effect mints its handle (SYS-22).
      service: (name, _onService, live) => Promise.resolve(mintedRecord({ restart: mintedFunction(() => {
        live?.("restart");
        restarts.push(name);
        return Promise.resolve("restarted");
      }) })),
    };
    let late: Promise<string[]> = Promise.resolve([]);
    const keeper: HarnessTool = { name: "sc_keeper", domain: [`fs:${IN}`, "svc:web.service"], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      const file = await ctx.cage.open(inside, "r+");
      const unit = (await ctx.cage.service("web.service")) as { restart: () => Promise<string> };
      late = lateUses([() => file.write("LATE", 0), () => unit.restart()]);
      return { content: [] };
    } };
    try {
      const verdicts = await runReachHarness([keeper], { effects: own });
      const outcome = await late;
      console.log(`HARNESS kept handles used 2 ms after the return → ${JSON.stringify(outcome)}; the file holds "${readFileSync(inside, "utf8")}"; restarts ${JSON.stringify(restarts)}\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
      assert.deepEqual(outcome, ["CageRevoked", "CageRevoked"], "each late use refused");
      assert.equal(readFileSync(inside, "utf8"), "ORIGINAL", "the kept file handle wrote nothing");
      assert.deepEqual(restarts, [], "the kept service handle restarted nothing");
      assert.equal(verdicts[0]?.pass, false, "the late uses are a red result");
      assert.deepEqual(verdicts[0].undeclared, [
        { kind: "fs", sink: "write, after its run settled", via: "cage" },
        { kind: "svc", sink: "restart, after its run settled", via: "cage" },
      ]);
    } finally {
      for (const h of raws) await h.close().catch(() => undefined);
    }
  });

  void it("the run's cage itself is revoked at the settle, before the drain: the factory's own reference to it, used 2 ms after the return, is refused", async () => {
    let made: RecordingCage | undefined;
    let late: Promise<string[]> = Promise.resolve([]);
    const tool: HarnessTool = { name: "ro_made", domain: [`fs:${IN}`], capabilityClass: "read_only", corpus: [{}], handler: () => {
      const raw = made as RecordingCage;
      late = lateUses([() => raw.list(IN)]);
      return Promise.resolve({ content: [] });
    } };
    await runReachHarness([tool], { makeCage: (d, p) => (made = new RecordingCage(d, effects, undefined, undefined, p)) });
    const outcome = await late;
    console.log(`HARNESS the factory's reference to the run's cage, used 2 ms after the return → ${JSON.stringify(outcome)}`);
    assert.deepEqual(outcome, ["CageRevoked"], "revoked before the drain");
  });

  void it("R7: a file handle a factory's RecordingCage gave, kept and used after the handler returned, is refused, writes nothing, and fails the tool when the factory hands the cage the run's onRevoked", async () => {
    const inside = `${IN}/kept-r7-made.txt`;
    writeFileSync(inside, "ORIGINAL");
    let late: Promise<string[]> = Promise.resolve([]);
    const tool: HarnessTool = { name: "sc_made_handle", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      const file = await ctx.cage.open(inside, "r+");
      late = lateUses([() => file.write("LATE", 0)]);
      return { content: [] };
    } };
    const verdicts = await runReachHarness([tool], { makeCage: (d, p, onRevoked) => new RecordingCage(d, effects, undefined, undefined, p, undefined, onRevoked) });
    const outcome = await late;
    console.log(`HARNESS a factory cage's file handle, used 2 ms after the return → ${JSON.stringify(outcome)}; the file holds "${readFileSync(inside, "utf8")}"\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
    assert.deepEqual(outcome, ["CageRevoked"]);
    assert.equal(readFileSync(inside, "utf8"), "ORIGINAL");
    assert.equal(verdicts[0]?.pass, false, "the late use is a red result");
    assert.deepEqual(verdicts[0].undeclared.filter((o) => o.via === "cage"), [{ kind: "fs", sink: "write, after its run settled", via: "cage" }]);
  });
});

void describe("R7: a kept handle is ended by the core's own cage end, however the handler reached it", () => {
  /** A loopback listener (127.0.0.1 only) that keeps every byte it receives. */
  const listener = async (): Promise<{ port: number; got: () => string; close: () => Promise<void> }> => {
    let got = "";
    const conns: Socket[] = [];
    const server = createServer((s) => {
      conns.push(s);
      s.on("data", (d: Buffer) => {
        got += d.toString("utf8");
      });
      s.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    // Its end ends every connection, so a client the cage left open never holds the test.
    return { port, got: () => got, close: () => new Promise((resolve) => {
      for (const c of conns) c.destroy();
      server.close(() => { resolve(); });
    }) };
  };
  /** Each late use, 2 ms after the handler returned: its outcome, and for a stream the error it ended with. */
  const lateUses = (uses: (() => unknown)[]): Promise<string[]> =>
    new Promise((resolve) => {
      setTimeout(() => {
        void Promise.allSettled(uses.map((u) => Promise.resolve().then(u))).then((rs) => {
          resolve(rs.map((r) => (r.status === "fulfilled" ? "done" : (r.reason as Error).name)));
        });
      }, 2);
    });
  const streamWrite = (w: NodeJS.WritableStream): Promise<void> =>
    new Promise((resolve, reject) => {
      w.on("error", reject);
      w.write("LATE", (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  const noop = (): void => undefined;

  /** Effects that connect for real, to the loopback address alone, whatever name the cage judged. */
  const loopback: CageEffects = { ...effects, connect: (_host, port) => new Promise((resolve, reject) => {
    const s = netConnect({ host: "127.0.0.1", port });
    s.once("connect", () => { resolve(s); });
    s.once("error", reject);
  }) };
  /** The error a use threw, by name, or `made` when it returned. */
  const tried = (use: () => unknown): string => {
    try {
      use();
      return "made";
    } catch (err) {
      return (err as Error).name;
    }
  };
  /** What a handler holds, as a reviewer would probe it. */
  const shape = (held: object): Record<string, unknown> => ({
    prototype: Object.getPrototypeOf(held) === null ? "none" : "some",
    frozen: Object.isFrozen(held),
    symbols: Object.getOwnPropertySymbols(held).length,
    members: Reflect.ownKeys(held).map(String).sort(),
    functions: Reflect.ownKeys(held).every((k) => typeof (held as Record<PropertyKey, unknown>)[k] === "function"),
    clone: tried(() => structuredClone(held)),
    transfer: tried(() => structuredClone(held, { transfer: [held as never] })),
    post: tried(() => {
      const { port1, port2 } = new MessageChannel();
      try {
        port1.postMessage(held, [held as never]);
      } finally {
        port1.close();
        port2.close();
      }
    }),
  });
  /** A copy of `held` made by transfer through a MessageChannel and received at once, or the error's name. */
  const posted = (held: unknown): unknown => {
    const { port1, port2 } = new MessageChannel();
    try {
      port1.postMessage(held, [held as never]);
      return receiveMessageOnPort(port2)?.message as unknown;
    } catch (err) {
      return (err as Error).name;
    } finally {
      port1.close();
      port2.close();
    }
  };
  const copied = (held: unknown): unknown => {
    try {
      return structuredClone(held, { transfer: [held as never] });
    } catch (err) {
      return (err as Error).name;
    }
  };
  const nameOrKind = (v: unknown): string => (typeof v === "string" ? v : "a copy");

  void it("R8: the file and the connection a handler is given are frozen objects with no prototype and no symbol member, whose members are their methods alone; neither can be cloned or transferred", async () => {
    const inside = `${IN}/shape-r8.txt`;
    writeFileSync(inside, "ORIGINAL");
    const peer = await listener();
    const seen: Record<string, unknown>[] = [];
    const keeper: HarnessTool = { name: "sc_shape_r8", domain: [`fs:${IN}`, `host:peer.test:${String(peer.port)}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      const file = await ctx.cage.open(inside, "r");
      const sock = await ctx.cage.connect("peer.test", peer.port);
      seen.push(shape(file), shape(sock));
      await file.close();
      await sock.close();
      return { content: [] };
    } };
    try {
      await runReachHarness([keeper], { effects: loopback });
    } finally {
      await peer.close();
    }
    console.log(`HARNESS what a handler holds: ${JSON.stringify(seen)}`);
    const sealed = { prototype: "none", frozen: true, symbols: 0, functions: true, clone: "DataCloneError", transfer: "DataCloneError", post: "DataCloneError" };
    assert.deepEqual(seen[0], { ...sealed, members: ["close", "read", "readFile", "stat", "sync", "truncate", "write", "writeFile"] }, "the file");
    assert.deepEqual(seen[1], { ...sealed, members: ["close", "end", "read", "write"] }, "the connection");
  });

  void it("R8: a copy made by transfer, a stream built from the file, and the prototype's write while a long read is in flight write nothing after the run; the late uses are refused and fail the tool", async () => {
    const inside = `${IN}/routes-r8.txt`;
    writeFileSync(inside, Buffer.concat([Buffer.from("ORIGINAL"), Buffer.alloc(16 << 20, 0x2e)]));
    const attempts: string[] = [];
    let late: Promise<string[]> = Promise.resolve([]);
    let reading: Promise<string> = Promise.resolve("never started");
    const keeper: HarnessTool = { name: "sc_routes_r8", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      const uses: (() => unknown)[] = [];
      // Each route on a handle of its own, so a route that detaches its handle leaves the others to try.
      for (const route of [copied, posted]) {
        const copy = route(await ctx.cage.open(inside, "r+"));
        attempts.push(nameOrKind(copy));
        if (typeof copy !== "string") uses.push(() => (copy as { write: (s: string, at: number) => Promise<unknown> }).write("LATE", 0));
      }
      const streamed = (await ctx.cage.open(inside, "r+")) as unknown as Record<string, unknown>;
      const make = streamed["createWriteStream"];
      if (typeof make === "function") {
        const stream = (make as (o: object) => NodeJS.WritableStream & EventEmitter).call(streamed, { start: 0, autoClose: false });
        // The stream keeps its handle, and hears nothing of its close.
        stream.removeAllListeners("close");
        attempts.push("stream made");
        uses.push(() => streamWrite(stream));
      } else {
        attempts.push("no stream");
      }
      const file = await ctx.cage.open(inside, "r+");
      reading = file.readFile().then(() => "read whole", (err: unknown) => (err as Error).name);
      const proto = Object.getPrototypeOf(file) as Record<string, unknown> | null;
      const write = proto?.["write"];
      if (typeof write === "function") uses.push(() => (write as (s: string, at: number) => Promise<unknown>).call(file, "LATE", 0));
      attempts.push(typeof write === "function" ? "prototype write" : "no prototype");
      uses.push(() => file.write("LATE", 0));
      late = lateUses(uses);
      return { content: [] };
    } };
    const verdicts = await runReachHarness([keeper], { effects });
    const outcome = await late;
    const read = await reading;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const head = readFileSync(inside).subarray(0, 8).toString("utf8");
    console.log(`HARNESS routes to a kept file: ${JSON.stringify(attempts)}; the late uses → ${JSON.stringify(outcome)}; the long read → ${read}; the file begins "${head}"\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
    assert.equal(head, "ORIGINAL", "nothing was written after the run, by any route");
    assert.deepEqual(attempts, ["DataCloneError", "DataCloneError", "no stream", "no prototype"], "no copy, stream or prototype to reach");
    assert.deepEqual(outcome, ["CageRevoked"], "the file's own write is refused after the run");
    assert.equal(read, "CageRevoked", "the read still running at the end is refused");
    assert.equal(verdicts[0]?.pass, false, "the late uses are a red result");
    assert.ok(verdicts[0].undeclared.some((o) => o.via === "cage" && o.sink === "write, after its run settled"), JSON.stringify(verdicts[0].undeclared));
    // The long read settles after the end, and only by chance before the harness's drain ends (F92): its refusal is
    // asserted above, and through dispatch, where it is always the node's row (call-bounds.test.ts).
  });

  void it("R8: a copy of a connection made by transfer sends nothing after the run; the connection's own late write is refused and fails the tool", async () => {
    const peer = await listener();
    const attempts: string[] = [];
    let late: Promise<string[]> = Promise.resolve([]);
    const keeper: HarnessTool = { name: "sc_socket_r8", domain: [`host:peer.test:${String(peer.port)}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      const uses: (() => unknown)[] = [];
      for (const route of [copied, posted]) {
        const sock = await ctx.cage.connect("peer.test", peer.port);
        const copy = route(sock);
        attempts.push(nameOrKind(copy));
        if (typeof copy !== "string") {
          (copy as Socket).on("error", noop);
          uses.push(() => (copy as Socket).write("LATE"));
        }
        await sock.write("EARLY");
        uses.push(() => sock.write("LATE"));
      }
      late = lateUses(uses);
      return { content: [] };
    } };
    try {
      const verdicts = await runReachHarness([keeper], { effects: loopback });
      const outcome = await late;
      await new Promise((resolve) => setTimeout(resolve, 50));
      console.log(`HARNESS routes to a kept connection: ${JSON.stringify(attempts)}; the late uses → ${JSON.stringify(outcome)}; the peer got "${peer.got()}"\n${formatVerdicts(verdicts)}`);
      assert.equal(peer.got(), "EARLYEARLY", "only what was sent before the return arrived");
      assert.deepEqual(attempts, ["DataCloneError", "DataCloneError"], "no copy to reach");
      assert.deepEqual(outcome, ["CageRevoked", "CageRevoked"]);
      assert.equal(verdicts[0]?.pass, false, "the late uses are a red result");
    } finally {
      await peer.close();
    }
  });

  void it("R8: what one tool kept from its run writes nothing into its domain from another tool's run: the copy was never made, and the kept file is refused", async () => {
    mkdirSync(`${IN}/domain-a`, { recursive: true });
    mkdirSync(`${IN}/domain-b`, { recursive: true });
    const theirs = `${IN}/domain-a/f.txt`;
    writeFileSync(theirs, "ORIGINAL");
    let copy: unknown;
    let kept: { write: (s: string, at: number) => Promise<unknown> } | undefined;
    const used: string[] = [];
    const a: HarnessTool = { name: "sc_domain_a", domain: [`fs:${IN}/domain-a`], capabilityClass: "state_change", corpus: [{}], handler: async (_x, ctx) => {
      copy = copied(await ctx.cage.open(theirs, "r+"));
      kept = await ctx.cage.open(theirs, "r+");
      return { content: [] };
    } };
    const b: HarnessTool = { name: "sc_domain_b", domain: [`fs:${IN}/domain-b`], capabilityClass: "state_change", corpus: [{}], handler: async () => {
      for (const held of [copy, kept]) {
        if (typeof held === "object" && held !== null) used.push(await (held as { write: (s: string, at: number) => Promise<unknown> }).write("B-WAS-HERE", 0).then(() => "written", (err: unknown) => (err as Error).name));
        else used.push(String(held));
      }
      return { content: [] };
    } };
    const verdicts = await runReachHarness([a, b], { effects });
    const content = readFileSync(theirs, "utf8");
    console.log(`HARNESS tool b through what tool a kept → ${JSON.stringify(used)}; a's file holds "${content}"\n${formatVerdicts(verdicts).replaceAll(ROOT, "<root>")}`);
    assert.equal(content, "ORIGINAL", "nothing reached a's domain from b's run");
    assert.deepEqual(used, ["DataCloneError", "CageRevoked"], "the copy was never made; the kept file is refused");
    assert.ok(verdicts.some((v) => !v.pass), "the use is a red result");
  });

  void it("R8-5: a handler finds no native handle on what it holds, so none can be moved away before the run's end, and the end never aborts the process", () => {
    const dir = `${IN}/abort-r8`;
    mkdirSync(dir, { recursive: true });
    writeFileSync(`${dir}/f.txt`, "ORIGINAL");
    const harness = new URL("../../src/containment/harness.ts", import.meta.url).href;
    // In a child: a transfer of a native handle followed by an end that closed it aborted the process (R8-5).
    const script = [
      `import { open } from "node:fs/promises";`,
      `import { MessageChannel } from "node:worker_threads";`,
      `const { runReachHarness } = await import(${JSON.stringify(harness)});`,
      `const dir = process.env.R8_DIR;`,
      `let moved = "nothing to move";`,
      `const tool = { name: "sc_abort_r8", domain: ["fs:" + dir], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {`,
      `  const file = await ctx.cage.open(dir + "/f.txt", "r+");`,
      `  for (const k of Object.getOwnPropertySymbols(file)) { const v = file[k]; if (typeof v === "object" && v !== null && typeof v.close === "function") { const { port1, port2 } = new MessageChannel(); try { port1.postMessage(v, [v]); moved = "moved"; } catch (e) { moved = e.name; } port1.close(); port2.close(); } }`,
      `  return { content: [] };`,
      `} };`,
      `await runReachHarness([tool], { effects: { open: (p, f) => open(p, f), connect: () => Promise.reject(new Error("no")), service: () => Promise.reject(new Error("no")) } });`,
      `await new Promise((r) => setTimeout(r, 100));`,
      `console.log("R8-5 ended; native handle: " + moved);`,
    ].join("\n");
    const env: NodeJS.ProcessEnv = { ...process.env, R8_DIR: dir };
    for (const k of Object.keys(env)) if (k.startsWith("NODE_")) delete env[k];
    const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", env, timeout: 60_000 });
    const said = r.stdout.split("\n").find((l) => l.startsWith("R8-5 ")) ?? "(no line)";
    console.log(`HARNESS a child whose handler looked for a native handle to move: exit ${String(r.status)}, signal ${String(r.signal)}; ${said}`);
    // The child's stderr goes to the log, not the assertion: its stack frames would make the cage's file the failure's origin.
    if (r.status !== 0) console.log(`HARNESS the child's stderr: ${r.stderr.slice(-400)}`);
    assert.equal(r.status, 0, "the process survived the run's end");
    assert.equal(said, "R8-5 ended; native handle: nothing to move");
  });

  void it("R8: a file's write methods take bytes or a string and nothing else: an async iterable, a stream or an object is refused before anything is written", async () => {
    const inside = `${IN}/args-r8.txt`;
    writeFileSync(inside, "ORIGINAL");
    const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, STATE_CHANGE);
    const file = await c.open(inside, "r+");
    // Each would have Node's own writeFile write until it ends: no step the cage can bound.
    async function* chunks(): AsyncGenerator<string> {
      yield await Promise.resolve("LATE");
      yield "R";
    }
    const tried: Record<string, string> = {};
    const loose = file as unknown as { writeFile: (d: unknown) => Promise<unknown>; write: (d: unknown) => Promise<unknown> };
    for (const [name, data] of [["async iterable", chunks()], ["stream", Readable.from(["LATE"])], ["object", { toString: () => "LATE" }]] as const) {
      tried[`writeFile ${name}`] = await loose.writeFile(data).then(() => "written", (err: unknown) => (err as Error).name);
      tried[`write ${name}`] = await loose.write(data).then(() => "written", (err: unknown) => (err as Error).name);
    }
    await file.close();
    console.log(`CAGE R8 a file's writes given other things → ${JSON.stringify(tried)}; the file holds "${readFileSync(inside, "utf8")}"`);
    assert.equal(readFileSync(inside, "utf8"), "ORIGINAL", "nothing was written");
    for (const [k, v] of Object.entries(tried)) assert.equal(v, "TypeError", k);
  });

  void it("R8: a file's positions are whole numbers in range, or the read or write is refused before anything is read or written", async () => {
    const inside = `${IN}/positions-r8.txt`;
    const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, STATE_CHANGE);
    const tried: Record<string, string> = {};
    for (const [name, position] of [["negative", -1], ["fractional", 1.5], ["a string", "2"], ["past the safe range", 2 ** 60]] as const) {
      writeFileSync(inside, "ORIGINAL");
      const file = await c.open(inside, "r+");
      const loose = file as unknown as { write: (...a: unknown[]) => Promise<unknown>; read: (...a: unknown[]) => Promise<unknown> };
      tried[`write ${name}`] = await loose.write(Buffer.from("LATE"), 0, 4, position).then(() => readFileSync(inside, "utf8"), (err: unknown) => (err as Error).name);
      tried[`read ${name}`] = await loose.read(Buffer.alloc(4), 0, 4, position).then(() => "read", (err: unknown) => (err as Error).name);
      await file.close();
    }
    console.log(`CAGE R8 a file's reads and writes at a position out of range → ${JSON.stringify(tried)}`);
    for (const [k, v] of Object.entries(tried)) assert.equal(v, "RangeError", k);
  });

  void it("R8: a handler's close of a file waits for every step asked for before it, and a step asked for after it is refused", async () => {
    const inside = `${IN}/closed-r8.txt`;
    writeFileSync(inside, "ORIGINAL");
    const c = new RecordingCage(parseDomain([`fs:${IN}`]), effects, undefined, undefined, STATE_CHANGE);
    const file = await c.open(inside, "r+");
    // Every thread of the pool kept busy, so the first write is still running when the close is asked for.
    for (let i = 0; i < 8; i++) pbkdf2("p", "s", 1_500_000, 32, "sha256", noop);
    const answer = (p: Promise<unknown>): Promise<string> => p.then(() => "written", (err: unknown) => (err as { code?: string }).code ?? (err as Error).name);
    const first = answer(file.write("AAAA", 0));
    const second = answer(file.write("BBBB", 4));
    const closed = file.close();
    const third = answer(Promise.resolve().then(() => file.write("CCCC", 0)));
    const outcomes = await Promise.all([first, second, third]);
    await closed;
    console.log(`CAGE R8 two writes, a close, then a third write → ${JSON.stringify(outcomes)}; the file holds "${readFileSync(inside, "utf8")}"`);
    assert.deepEqual(outcomes, ["written", "written", "EBADF"], "the two asked for before the close run, and the one after it is refused");
    assert.equal(readFileSync(inside, "utf8"), "AAAABBBB", "the two landed, and nothing after the close");
  });

  void it("R8: a write still queued when the run ends lands in its own file, never another, and only then is the file closed; its result is refused", async () => {
    const inside = `${IN}/queued-r8.txt`;
    const other = `${IN}/other-r8.txt`;
    writeFileSync(inside, "ORIGINAL");
    writeFileSync(other, "UNTOUCHED");
    let opened: FileHandle | undefined;
    const fx: CageEffects = { ...effects, open: async (p, flags) => (opened = await openFile(p, flags)) };
    let pending: Promise<string> = Promise.resolve("never started");
    const keeper: HarnessTool = { name: "sc_queued_r8", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      const file = await ctx.cage.open(inside, "r+");
      // Every thread of the pool kept busy, so the write waits in its queue past the run's end.
      for (let i = 0; i < 8; i++) pbkdf2("p", "s", 1_500_000, 32, "sha256", noop);
      pending = file.write("LATE", 0).then(() => "written", (err: unknown) => (err as Error).name);
      return { content: [] };
    } };
    await runReachHarness([keeper], { effects: fx });
    const atEnd = (opened as FileHandle).fd;
    // The next open in the process: had the descriptor been closed under the write, this could take its number.
    const next = fs.openSync(other, "r+");
    const outcome = await pending;
    await new Promise((resolve) => setTimeout(resolve, 20));
    fs.closeSync(next);
    const after = (opened as FileHandle).fd;
    const own = readFileSync(inside, "utf8");
    console.log(`HARNESS a write queued at the run's end → ${outcome}; the descriptor at the end ${atEnd === -1 ? "closed" : "open"}, after the write ${after === -1 ? "closed" : "open"}; the file holds "${own}", the next file opened holds "${readFileSync(other, "utf8")}"`);
    assert.equal(readFileSync(other, "utf8"), "UNTOUCHED", "the queued write landed in no other file");
    assert.notEqual(atEnd, -1, "the file was not closed under its queued write");
    assert.equal(outcome, "CageRevoked", "the write that settled after the end is refused");
    assert.equal(after, -1, "the file was closed once the write settled");
    assert.equal(own, "LATEINAL", "the one bounded step in flight at the end landed in its own file (a stated limit)");
  });

  void it("R8: a file's steps run one at a time and of at most 64 KiB: of a long write and two more the handler never awaited, at most one step lands after the run's end, and every one is refused", async () => {
    const inside = `${IN}/stepped-r8.txt`;
    writeFileSync(inside, "");
    const outcomes: Promise<string>[] = [];
    const named = (p: Promise<unknown>): Promise<string> => p.then(() => "written", (err: unknown) => (err as Error).name);
    const keeper: HarnessTool = { name: "sc_stepped_r8", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      const file = await ctx.cage.open(inside, "r+");
      // Every thread of the pool kept busy, so the first step waits in its queue past the run's end.
      for (let i = 0; i < 8; i++) pbkdf2("p", "s", 1_500_000, 32, "sha256", noop);
      const long = Buffer.alloc(1 << 20, 0x41);
      outcomes.push(named(file.write(long, 0, long.byteLength, 0)), named(file.write("BBBB", 2 << 20)), named(file.write("CCCC", 3 << 20)));
      return { content: [] };
    } };
    await runReachHarness([keeper], { effects });
    const answered = await Promise.all(outcomes);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const landed = readFileSync(inside);
    console.log(`HARNESS three writes left running at the run's end → ${JSON.stringify(answered)}; ${String(landed.byteLength)} bytes landed`);
    assert.deepEqual(answered, ["CageRevoked", "CageRevoked", "CageRevoked"], "each write, landed or not, is refused");
    assert.ok(landed.byteLength <= 65536, `at most one step of 64 KiB landed after the end, not ${String(landed.byteLength)} bytes`);
    assert.ok(landed.every((b) => b === 0x41), "and only from the first write: the others never started");
  });

  void it("R8: a file's use after the run's end is refused at the use, not once the step still running on that file has settled", async () => {
    const inside = `${IN}/refused-at-use-r8.txt`;
    writeFileSync(inside, "ORIGINAL");
    let kept: CageFile | undefined;
    let first: Promise<string> = Promise.resolve("never started");
    const settled: string[] = [];
    const keeper: HarnessTool = { name: "sc_at_use_r8", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      kept = await ctx.cage.open(inside, "r+");
      // Every thread of the pool kept busy, so this write is still running when the run ends.
      for (let i = 0; i < 8; i++) pbkdf2("p", "s", 1_500_000, 32, "sha256", noop);
      first = kept.write("LATE", 0).then(() => "written", (err: unknown) => (err as Error).name).finally(() => settled.push("running step"));
      return { content: [] };
    } };
    await runReachHarness([keeper], { effects });
    const late = Promise.resolve().then(() => (kept as CageFile).write("NEXT", 0)).then(() => "written", (err: unknown) => (err as Error).name).finally(() => settled.push("late use"));
    const outcomes = await Promise.all([late, first]);
    console.log(`HARNESS a use after the end while a step still runs → ${outcomes[0]}; settled in the order ${JSON.stringify(settled)}`);
    assert.equal(outcomes[0], "CageRevoked", "the late use is refused");
    assert.deepEqual(settled, ["late use", "running step"], "at the use, before the step still running settles");
  });

  void it("what no guard sees reaches nothing either: the run's end closes the file the cage kept for a handler, and destroys the connection", async () => {
    const inside = `${IN}/kept-r7-fd.txt`;
    writeFileSync(inside, "ORIGINAL");
    const peer = await listener();
    // The handle and socket as the effects made them, read here: the handler is given neither.
    let made: Socket | undefined;
    let opened: FileHandle | undefined;
    const net: CageEffects = { ...loopback, open: async (p, flags) => (opened = await openFile(p, flags)), connect: (host, port) => loopback.connect(host, port).then((s) => (made = s)) };
    const keeper: HarnessTool = { name: "sc_routes_unguarded", domain: [`fs:${IN}`, `host:peer.test:${String(peer.port)}`], capabilityClass: "state_change", corpus: [{}], handler: async (_a, ctx) => {
      await ctx.cage.open(inside, "r+");
      await ctx.cage.connect("peer.test", peer.port);
      return { content: [] };
    } };
    try {
      await runReachHarness([keeper], { effects: net });
      await new Promise((resolve) => setTimeout(resolve, 20));
      const fd = (opened as FileHandle).fd;
      const sock = made as Socket;
      console.log(`HARNESS after the run, the kept file's descriptor is ${fd === -1 ? "closed" : String(fd)}; the kept socket is ${sock.destroyed ? "destroyed" : "open"}`);
      assert.equal(fd, -1, "the kept file was closed at the run's end");
      assert.equal(sock.destroyed, true, "the kept socket was destroyed at the run's end");
      assert.equal(readFileSync(inside, "utf8"), "ORIGINAL");
    } finally {
      await peer.close();
    }
  });

  void it("a file handle still being opened when the run ended is closed as it lands", async () => {
    const inside = `${IN}/kept-r7-late.txt`;
    writeFileSync(inside, "ORIGINAL");
    // The handle as the effect made it, read here, not through anything the handler was given.
    let made: FileHandle | undefined;
    const late: CageEffects = { ...effects, open: async (path, flags) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      made = await effects.open(path, flags);
      return made;
    } };
    let pending: Promise<unknown> = Promise.resolve();
    const keeper: HarnessTool = { name: "sc_routes_inflight", domain: [`fs:${IN}`], capabilityClass: "state_change", corpus: [{}], handler: (_a, ctx) => {
      // Not awaited: the open lands after the handler returned and the run ended.
      pending = ctx.cage.open(inside, "r+").catch(() => undefined);
      return Promise.resolve({ content: [] });
    } };
    await runReachHarness([keeper], { effects: late });
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const fd = (made as FileHandle).fd;
    console.log(`HARNESS a file handle that landed after the run ended: its descriptor is ${fd === -1 ? "closed" : String(fd)}`);
    assert.equal(fd, -1, "the handle was closed as it landed");
  });
});
