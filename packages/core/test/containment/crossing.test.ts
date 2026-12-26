// CSR-WO-3004a (R13): nothing a handler owns crosses into the cage's native work, and nothing live crosses back
// (containment/RULES.md SYS-20, SYS-21). The cage's own layers, alone: this process is not locked down, so every
// ArrayBuffer method that detaches is still there and no prototype is frozen. The lockdown's layers are proven alone in
// node/lockdown.test.ts (NODE-13, NODE-3).

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, Stats, writeFileSync } from "node:fs";
import { open as openFile, type FileHandle } from "node:fs/promises";
import { type AddressInfo, connect as netConnect, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path/posix";
import process from "node:process";
import { after, before, describe, it } from "node:test";
import { isUint8Array } from "node:util/types";

import { CAGE_ERRORS, CAGE_METHODS, type Cage, type CageEffects, type CageFile, CageForeign, type CageSocket, cagePolicy, CageRevoked, ContainmentRefusal, ListTooLarge, RecordingCage, withService } from "../../src/containment/cage.ts";
import { parseDomain } from "../../src/containment/domain.ts";
import { cageFacade } from "../../src/containment/facade.ts";
import { handedError, handedSignalOwn } from "../../src/containment/own.ts";
import { ServiceRefusal } from "../../src/containment/systemd.ts";
import { ROUTES } from "../fixtures/crossing-tools.ts";
import { unlinked } from "../fixtures/child-output.ts";
import { cleanEnv } from "../node/process.ts";
import { scratchBase } from "../fixtures/tmp.ts";

// A domain root is a POSIX path, on Windows too (the current drive), as the other containment suites make it.
const DIR = mkdtempSync(`${scratchBase()}/clearseal-crossing-`);
const ROOT = join(DIR, "root");
mkdirSync(join(ROOT, "sub"), { recursive: true });
const HOST = "peer.example.invalid";

/** Every buffer a native step of the cage was given, by operation. */
interface Seen {
  op: string;
  memory: ArrayBufferLike;
  /** The length the step asked for: a read's or a write's third argument. */
  length: number;
}

/** A FileHandle whose read, write and writeFile record the buffer each is given, then run Node's own. `hold`, when given,
 *  is awaited before each read runs, so a test can act while the read waits, as a full thread pool makes it wait. */
function spied(handle: FileHandle, seen: Seen[], hold?: () => Promise<void>): FileHandle {
  for (const op of ["read", "write", "writeFile"] as const) {
    const real = (handle[op] as (...a: unknown[]) => Promise<unknown>).bind(handle);
    Object.defineProperty(handle, op, {
      value: async (...a: unknown[]) => {
        if (isUint8Array(a[0])) seen.push({ op, memory: a[0].buffer, length: typeof a[2] === "number" ? a[2] : a[0].byteLength });
        if (op === "read" && hold !== undefined) await hold();
        return real(...a);
      },
    });
  }
  return handle;
}

let peer: Server;
let peerPort = 0;
/** What the loopback peer received on each connection, and when it may read. */
const received: Buffer[][] = [];
let readingNow = Promise.resolve();

function effects(seen: Seen[], hold?: () => Promise<void>): CageEffects {
  return {
    ...withService(() => Promise.reject(new Error("no services here"))),
    open: async (path, flags) => spied(await openFile(path, flags), seen, hold),
    connect: () =>
      new Promise((resolve, reject) => {
        const s = netConnect(peerPort, "127.0.0.1");
        s.once("connect", () => resolve(s));
        s.once("error", reject);
      }),
  };
}

const cageFor = (seen: Seen[], hold?: () => Promise<void>): RecordingCage => new RecordingCage(parseDomain([`fs:${ROOT}`, `host:${HOST}`]), effects(seen, hold), undefined, undefined, cagePolicy("state_change"));

/** The ArrayBuffers a handler handed in: none of them may be under a native step. */
const mine = (seen: Seen[], views: readonly Uint8Array[]): string[] => seen.filter((s) => views.some((v) => v.buffer === s.memory)).map((s) => s.op);

before(async () => {
  peer = createServer((socket: Socket) => {
    const chunks: Buffer[] = [];
    received.push(chunks);
    socket.pause();
    void readingNow.then(() => {
      socket.on("data", (c: Buffer) => chunks.push(c));
      socket.resume();
    });
  });
  await new Promise<void>((resolve) => peer.listen(0, "127.0.0.1", resolve));
  peerPort = (peer.address() as AddressInfo).port;
});

after(async () => {
  await new Promise<void>((resolve) => peer.close(() => resolve()));
  rmSync(DIR, { recursive: true, force: true });
});

void describe("CSR-WO-3004a R13-1 (SYS-20): every cage method gives native work only the cage's own bytes", () => {
  /** Every method a handler can call, and what crosses: a new method fails the first test until it is named here. */
  const CROSSING = {
    cage: { open: "a file facade out", replace: "bytes in", list: "names out", connect: "a socket facade out", service: "a unit handle out", reached: "records out" },
    file: { read: "bytes out, into the handler's view", write: "bytes in", readFile: "bytes out", writeFile: "bytes in", stat: "a record out", truncate: "a count in", sync: "nothing", close: "nothing" },
    socket: { write: "bytes in", read: "bytes out", end: "nothing", close: "nothing" },
  } as const;

  void it("structural: the methods of the cage, of a file and of a connection are exactly the ones named, so none hands bytes unexamined", async () => {
    const cage = cageFor([]);
    const file = await cage.open(join(ROOT, "names.bin"), "w+");
    const socket = await cage.connect(HOST, 1);
    try {
      assert.deepEqual(Object.keys(CROSSING.cage).sort(), [...CAGE_METHODS].sort());
      assert.deepEqual(Reflect.ownKeys(file).map(String).sort(), Object.keys(CROSSING.file).sort());
      assert.deepEqual(Reflect.ownKeys(socket).map(String).sort(), Object.keys(CROSSING.socket).sort());
    } finally {
      await file.close();
      await socket.close();
    }
  });

  void it("a write, a writeFile and a replace give Node a copy made as they are called: the handler's view is never under the step, and bytes it changes afterwards are not written", async () => {
    const seen: Seen[] = [];
    const cage = cageFor(seen);
    const views = [new Uint8Array(200_000).fill(0x61), new Uint8Array(70_000).fill(0x62), new Uint8Array(1000).fill(0x63)];
    const [a, b, c] = views as [Uint8Array, Uint8Array, Uint8Array];
    const file = await cage.open(join(ROOT, "write.bin"), "w+");
    const writing = file.write(a, 0, a.length, 0);
    a.fill(0x21);
    await writing;
    const whole = await cage.open(join(ROOT, "whole.bin"), "w");
    const filing = whole.writeFile(b);
    b.fill(0x21);
    await filing;
    await whole.close();
    const replacing = cage.replace(join(ROOT, "replaced.bin"), c);
    c.fill(0x21);
    await replacing;
    await file.close();
    console.log(`CROSSING native writes given: ${seen.map((s) => s.op).join(",")}; of the handler's own buffers: ${JSON.stringify(mine(seen, views))}`);
    assert.ok(seen.filter((s) => s.op === "write").length >= 4 && seen.some((s) => s.op === "writeFile"), "every step was seen (else this proves nothing)");
    assert.deepEqual(mine(seen, views), [], "no native step was given a handler's buffer");
    assert.ok(readFileSync(join(ROOT, "write.bin")).every((x) => x === 0x61), "the write holds the bytes as the call found them");
    assert.ok(readFileSync(join(ROOT, "whole.bin")).every((x) => x === 0x62));
    assert.ok(readFileSync(join(ROOT, "replaced.bin")).every((x) => x === 0x63));
  });

  void it("a read and a readFile read into the cage's own buffer, in steps of at most 64 KiB, and copy out once the step has settled; readFile hands a buffer no step wrote into", async () => {
    writeFileSync(join(ROOT, "read.bin"), Buffer.alloc(150_000, 0x64));
    const seen: Seen[] = [];
    const cage = cageFor(seen);
    const into = new Uint8Array(150_000);
    const file = await cage.open(join(ROOT, "read.bin"), "r");
    const read = await file.read(into, 0, into.length, 0);
    const { bytesRead } = read;
    const whole = await file.readFile();
    await file.close();
    console.log(`CROSSING native reads given: ${String(seen.length)}; of the handler's own buffers: ${JSON.stringify(mine(seen, [into]))}`);
    assert.equal(bytesRead, 150_000);
    assert.deepEqual(Object.keys(read), ["bytesRead"], "the record holds the count alone, never the handler's view back (SYS-22)");
    assert.ok(into.every((x) => x === 0x64), "the bytes arrived in the handler's view");
    assert.ok(seen.length >= 3);
    assert.deepEqual(seen.filter((x) => x.length > 65536).map((x) => `${x.op} ${String(x.length)}`), [], "each read step asks for at most 64 KiB (SYS-14)");
    assert.deepEqual(mine(seen, [into]), [], "no native read was given the handler's view");
    assert.ok(!seen.some((s) => s.memory === whole.buffer), "readFile's answer is a copy, not a step's buffer");
  });

  void it("a read whose view is detached, transferred or shrunk while its step waits is refused when the step settles, and writes nothing into memory the view no longer has", async () => {
    writeFileSync(join(ROOT, "held.bin"), Buffer.alloc(4096, 0x65));
    const outcomes: string[] = [];
    const shrink = (v: Uint8Array): void => void (v.buffer as ArrayBuffer).resize(16);
    const routes: [string, () => Uint8Array, (v: Uint8Array) => void][] = [
      ["transfer(0)", () => new Uint8Array(4096), (v) => void (v.buffer as ArrayBuffer).transfer(0)],
      ["transferToFixedLength(0)", () => new Uint8Array(4096), (v) => void (v.buffer as ArrayBuffer).transferToFixedLength(0)],
      ["structuredClone with transfer", () => new Uint8Array(4096), (v) => void structuredClone(v.buffer, { transfer: [v.buffer as ArrayBuffer] })],
      ["a resizable buffer shrunk", () => new Uint8Array(new ArrayBuffer(4096, { maxByteLength: 4096 })), shrink],
    ];
    for (const [name, make, detach] of routes) {
      let release = (): void => undefined;
      const held = new Promise<void>((resolve) => (release = resolve));
      const cage = cageFor([], () => held);
      const file = await cage.open(join(ROOT, "held.bin"), "r");
      const view = make();
      const reading = file.read(view, 0, 4096, 0).then(
        (r) => `read ${String(r.bytesRead)}`,
        (err: unknown) => `${(err as Error).name} frozen=${String(Object.isFrozen(err))}: ${(err as Error).message}`,
      );
      await new Promise((resolve) => setImmediate(resolve));
      detach(view);
      release();
      outcomes.push(`${name} → ${await reading}`);
      await file.close();
    }
    console.log(`CROSSING ${outcomes.join("; ")}`);
    for (const o of outcomes) assert.match(o, /→ RangeError frozen=true: the buffer read into was detached or shrunk while the read ran$/);
  });

  void it("a connection's write hands the socket a copy made as it is called, and its read hands a copy of what arrived, never Node's chunk", async () => {
    let let_ = (): void => undefined;
    readingNow = new Promise<void>((resolve) => (let_ = resolve));
    const cage = cageFor([]);
    const socket: CageSocket = await cage.connect(HOST, 1);
    // Eight MiB to a peer that is not reading: the kernel takes a part, and the socket holds the rest until it can.
    const view = new Uint8Array(8 * 1024 * 1024).fill(0x66);
    const writing = socket.write(view);
    view.fill(0x21);
    let_();
    await writing;
    await socket.end();
    const chunks = received.at(-1) ?? [];
    for (let i = 0; i < 100 && chunks.reduce((n, c) => n + c.length, 0) < view.length; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    const got = Buffer.concat(chunks);
    await socket.close();
    console.log(`CROSSING the peer received ${String(got.length)} bytes, of them changed after the call: ${String(got.filter((x) => x !== 0x66).length)}`);
    assert.equal(got.length, view.length);
    assert.ok(got.every((x) => x === 0x66), "the bytes written are the view's as the call found them");
  });

  void it("a connection's read answers a Buffer of the cage's own, as readFile does (round 3, F119), never Node's chunk", async () => {
    // A peer that sends nothing: the one chunk is the test's own, put back on the socket before the cage reads it, so the
    // test holds Node's chunk and can tell a copy from it.
    const quiet = createServer(() => undefined);
    await new Promise<void>((resolve) => quiet.listen(0, "127.0.0.1", resolve));
    const port = (quiet.address() as AddressInfo).port;
    const nodes = Buffer.from("hello");
    const cage = new RecordingCage(parseDomain([`host:${HOST}`]), { ...effects([]), connect: () => new Promise((resolve) => { const s = netConnect(port, "127.0.0.1"); s.once("connect", () => { s.unshift(nodes); resolve(s); }); }) }, undefined, undefined, cagePolicy("read_only"));
    const socket = await cage.connect(HOST, 1);
    const chunk = await socket.read();
    await socket.close();
    nodes.fill(0x21);
    await new Promise<void>((resolve) => quiet.close(() => resolve()));
    assert.ok(Buffer.isBuffer(chunk), "a Buffer, as readFile answers");
    assert.ok(chunk !== nodes && chunk.buffer !== nodes.buffer, "not Node's chunk, nor a view of its memory");
    assert.equal(chunk.toString("utf8"), "hello", "the bytes as read, whatever happens to Node's chunk after");
  });

  void it("red-proof (RT12-1): the red team's tools, served by a node of the core's over HTTP with every pool thread busy, write and read only their own bytes on every detaching route", async () => {
    const root = join(DIR, "attack");
    mkdirSync(root, { recursive: true });
    const calls = ROUTES.flatMap((route) => [["leak_write", { route }], ["leak_read", { route }]]);
    const child = spawn(process.execPath, ["--expose-gc", join(import.meta.dirname, "crossing-child.ts"), root, JSON.stringify(calls)], { env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (c: Buffer) => (output += c.toString()));
    child.stderr.on("data", (c: Buffer) => (output += c.toString()));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    const results = output.split("\n").filter((l) => l.startsWith("RESULT "));
    console.log(`CROSSING the attack through dispatch, exit ${String(code)}:\n${results.join("\n")}`);
    assert.equal(code, 0, `the child ended as it should (an abort is a use of freed memory): ${unlinked(output.slice(-400))}`);
    assert.equal(results.length, calls.length, unlinked(output.slice(-400)));
    for (const r of results.filter((l) => l.startsWith("RESULT leak_write"))) assert.equal(r, "RESULT leak_write 200 only its own dots");
    for (const r of results.filter((l) => l.startsWith("RESULT leak_read"))) assert.equal(r, "RESULT leak_read 200 read refused: the buffer read into was detached or shrunk while the read ran; zeroed buffers that now hold file bytes: 0");
  });
});

void describe("CSR-WO-3004a R13-2 (SYS-21): every value and error the cage hands a handler is frozen plain data", () => {
  void it("stat answers a frozen record with no prototype, of numbers and the file's type; nothing in it leads to Node's Stats", async () => {
    writeFileSync(join(ROOT, "a.txt"), "a regular file\n");
    const file = await cageFor([]).open(join(ROOT, "a.txt"), "r");
    const st = await file.stat();
    await file.close();
    assert.equal(Object.getPrototypeOf(st), null);
    assert.ok(Object.isFrozen(st));
    assert.equal(st.type, "regular-file");
    assert.equal(st.nlink, 1);
    assert.equal(st.size, 15);
    assert.ok(Object.values(st).every((v) => typeof v === "number" || typeof v === "string"), "numbers and the type, nothing else");
  });

  void it("red-proof (RT12-2): the cage's type checks read the mode's bits, so a forged Stats prototype in the process admits no directory and refuses no file or directory as a link", async () => {
    writeFileSync(join(ROOT, "file.txt"), "x");
    const base = Object.getPrototypeOf(Stats.prototype) as Record<string, unknown>;
    const kept = { isFile: base["isFile"], isDirectory: base["isDirectory"], isSymbolicLink: base["isSymbolicLink"] };
    const cage = cageFor([]);
    let opened: string;
    let listed: string;
    let asLinks: string;
    try {
      // The red team's write, made here directly: what any holder of a Stats could do in a process not locked down.
      base["isFile"] = () => true;
      base["isDirectory"] = () => false;
      base["isSymbolicLink"] = () => false;
      opened = await cage.open(join(ROOT, "sub"), "r").then(() => "opened", (e: unknown) => (e instanceof ContainmentRefusal ? `refused ${String(e.reach.fileType)}` : String(e)));
      listed = await cage.list(join(ROOT, "file.txt")).then(() => "listed", (e: unknown) => (e instanceof ContainmentRefusal ? `refused ${String(e.reach.fileType)}` : String(e)));
      // And the other way: everything named a link, nothing a file.
      base["isFile"] = () => false;
      base["isSymbolicLink"] = () => true;
      const read = await cage.open(join(ROOT, "file.txt"), "r").then(async (f) => (await f.close(), "opened"), (e: unknown) => String(e));
      const subListed = await cage.list(join(ROOT, "sub")).then(() => "listed", (e: unknown) => String(e));
      // An exclusive create that meets the file: the kernel's EEXIST counts as an escape only when a link sits there.
      const refusedBefore = cage.reached().filter((r) => !r.allowed).length;
      const exclusive = await cage.open(join(ROOT, "file.txt"), "wx").then(async (f) => (await f.close(), "opened"), (e: unknown) => (e as { code?: string }).code ?? String(e));
      asLinks = `${read}, ${subListed}, ${exclusive} with ${String(cage.reached().filter((r) => !r.allowed).length - refusedBefore)} refused`;
    } finally {
      Object.assign(base, kept);
    }
    console.log(`CROSSING with isFile forged: a directory opened → ${opened}; a file listed → ${listed}; with every entry forged a link, a file and a directory → ${asLinks}`);
    assert.equal(opened, "refused directory");
    assert.equal(listed, "refused regular-file");
    assert.equal(asLinks, "opened, listed, EEXIST with 0 refused", "a link check reads the mode's bits too");
  });

  void it("red-proof (RT12-2): served by a node of the core's over HTTP, the red team's taint reaches no prototype, and the cage still refuses a directory open after it", async () => {
    const root = join(DIR, "stats");
    mkdirSync(root, { recursive: true });
    const calls = [["stats_open_dir", {}], ["stats_taint", {}], ["stats_open_dir", {}]];
    const child = spawn(process.execPath, [join(import.meta.dirname, "crossing-child.ts"), root, JSON.stringify(calls)], { env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (c: Buffer) => (output += c.toString()));
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    const results = output.split("\n").filter((l) => l.startsWith("RESULT "));
    console.log(`CROSSING the taint through dispatch:\n${results.join("\n")}`);
    assert.equal(code, 0);
    // A refusal fails the call even when its handler caught it (N4).
    assert.deepEqual(results.map((r) => r.split(" ").slice(1, 3).join(" ")), ["stats_open_dir 500", "stats_taint 500", "stats_open_dir 500"]);
    assert.match(results[2] ?? "", /The tool reached outside its containment domain \(file system\)/, "the directory open is refused after the taint as before it");
    assert.match(results[1] ?? "", /The tool call failed/, "the taint itself failed: the record it reached has no prototype");
  });

  void it("an error the cage hands is frozen: its own refusals as instances of its frozen classes, each frozen as it is made and handed as made, anything else (Node's, a revocation hook's) as a copy with only the message and primitive fields; a host, a port, a name or a mode no primitive runs nothing", async () => {
    const cage = cageFor([]);
    const notThere = await cage.open(join(ROOT, "missing.txt"), "r").catch((e: unknown) => e as Error);
    const outside = await cage.open(join(DIR, "outside.txt"), "w").catch((e: unknown) => e as Error);
    const file = await cage.open(join(ROOT, "a.txt"), "r");
    const badArg = await file.read("not a view" as unknown as Uint8Array).catch((e: unknown) => e as Error);
    await file.close();
    const afterClose = await file.stat().catch((e: unknown) => e as Error);
    const port = await cage.connect(HOST, { valueOf: () => 1 } as unknown as number).catch((e: unknown) => e as Error);
    const svc = await cage.service({ toString: () => "x" } as unknown as string).catch((e: unknown) => e as Error);
    let ran = 0;
    const host = await cage.connect({ toString: () => (ran++, HOST) } as unknown as string, 1).catch((e: unknown) => e as Error);
    const moded = await cage.open(join(DIR, "outside.txt"), { toString: () => (ran++, "w") } as unknown as string).catch((e: unknown) => e as Error);
    RecordingCage.revoke(cage);
    const revoked = await cage.list(ROOT).catch((e: unknown) => e as Error);
    // The cage's own hook that hears a revoked use, throwing: what reaches the handler is still a frozen copy.
    const hooked = new RecordingCage(parseDomain([`fs:${ROOT}`]), effects([]), undefined, undefined, cagePolicy("state_change"), undefined, () => {
      throw new Error("the hook threw");
    });
    RecordingCage.revoke(hooked);
    const hookThrew = await hooked.list(ROOT).catch((e: unknown) => e as Error);
    const all = { notThere, outside, badArg, afterClose, port, svc, host, moded, revoked, hookThrew } as Record<string, Error>;
    console.log(`CROSSING errors: ${Object.entries(all).map(([k, e]) => `${k} ${e.name} frozen=${String(Object.isFrozen(e))}`).join("; ")}`);
    for (const [k, e] of Object.entries(all)) assert.ok(Object.isFrozen(e) && Object.isFrozen(Object.getPrototypeOf(e)) === (e instanceof ContainmentRefusal || e instanceof CageRevoked), k);
    assert.equal(Object.getPrototypeOf(notThere), Error.prototype, "Node's error is copied, not handed");
    assert.equal((notThere as Error & { code?: string }).code, "ENOENT");
    assert.ok(outside instanceof ContainmentRefusal && Object.isFrozen(outside.reach));
    assert.equal(Object.getPrototypeOf(badArg), TypeError.prototype);
    assert.equal((afterClose as Error & { code?: string }).code, "EBADF");
    assert.ok(port instanceof ContainmentRefusal && port.reach.sink === `${HOST}:NaN`, "a port that is no number is refused by the cage, without calling it");
    assert.equal(Object.getPrototypeOf(svc), TypeError.prototype, "a service named by no string is refused before anything reads it");
    assert.equal((svc as Error).message, "a service is named by a string");
    assert.ok(revoked instanceof CageRevoked);
    assert.equal(Object.getPrototypeOf(host), TypeError.prototype, "a host that is no string is refused before anything reads it");
    assert.equal((host as Error).message, "a host is named by a string");
    assert.ok(moded instanceof ContainmentRefusal && moded.reach.mode === null, "a mode that is an object is recorded as null");
    assert.equal(ran, 0, "no code of the handler's ran in the cage");
    // Each of the core's error classes, made directly: frozen as it is made, whatever made it.
    const use = { kind: "fs", op: "x" } as const;
    const made = [new CageRevoked(use), new CageForeign(use), new ContainmentRefusal({ kind: "fs", sink: "x", allowed: false }), new ListTooLarge("x"), new ServiceRefusal("show", "x.service", "not-pinned", "x")];
    assert.deepEqual(made.filter((e) => !Object.isFrozen(e)).map((e) => e.name), []);
    assert.ok(Object.isFrozen((made[2] as ContainmentRefusal).reach), "a refusal's reach is frozen with it, whoever made it");
    assert.deepEqual(made.filter((e) => handedError(e) !== e).map((e) => e.name), [], "the core's own refusals are handed as made");
    // F107, F108: what the facade's revocation hook throws, a frozen error of a frozen class not the core's, or a plain
    // one, reaches the handler as a copy, from the promise and from reached() alike.
    class Foreign extends Error {}
    Object.freeze(Foreign.prototype);
    const foreign = Object.freeze(new Foreign("frozen, not the core's"));
    // An instance of a core class that no constructor made, so not frozen: copied too.
    const unfrozen = Object.create(CageRevoked.prototype, { message: { value: "the core's class, not frozen" } }) as Error;
    for (const thrown of [foreign, new Error("plain"), unfrozen] as Error[]) {
      const f = cageFacade(cageFor([]), () => {
        throw thrown;
      }, {});
      f.revoke();
      const fromOpen = await f.cage.open(join(ROOT, "a.txt"), "r").catch((e: unknown) => e);
      let fromReached: unknown;
      try {
        f.cage.reached();
      } catch (e) {
        fromReached = e;
      }
      for (const got of [fromOpen, fromReached]) assert.ok(got !== thrown && got instanceof Error && Object.isFrozen(got) && Object.getPrototypeOf(got) === Error.prototype && got.message === thrown.message, thrown.message);
    }
    const signal = handedSignalOwn();
    signal.abort(new Error("handler timeout"));
    assert.ok(Object.isFrozen(signal.signal.reason), "the reason a handler's signal carries is frozen too (SYS-18)");
    for (const c of [...CAGE_ERRORS, ServiceRefusal]) {
      assert.ok(Object.isFrozen(c) && Object.isFrozen(c.prototype), c.name);
      assert.throws(() => Object.defineProperty(c, Symbol.hasInstance, { value: () => true }), TypeError);
    }
  });

  void it("walk: what the cage, its facades, its results and its errors give a handler is frozen or a byte copy of its own, and reaches no prototype but the language's and the core's frozen classes", async () => {
    const seen: Seen[] = [];
    writeFileSync(join(ROOT, "walk.bin"), "walk");
    const cage = cageFor(seen);
    const facade = cageFacade(cage, () => undefined, {});
    const inputs: Uint8Array[] = [];
    const handed = await facade.run(async () => {
      const out: unknown[] = [facade.cage];
      const keep = <T>(v: T): T => (out.push(v), v);
      const fail = (p: Promise<unknown>): Promise<unknown> => p.then(keep, keep);
      const c: Cage = facade.cage;
      const file: CageFile = keep(await c.open(join(ROOT, "walk.bin"), "r+"));
      const into = new Uint8Array(4);
      inputs.push(into);
      keep(await file.read(into, 0, 4, 0));
      const data = new Uint8Array([1, 2, 3]);
      inputs.push(data);
      keep(await file.write(data, 0, 3, 0));
      keep(await file.readFile());
      keep(await file.readFile("utf8"));
      keep(await file.stat());
      await fail(file.read(null as unknown as Uint8Array));
      await file.close();
      await fail(file.stat());
      keep(await c.list(ROOT));
      await fail(c.open(join(DIR, "nowhere.txt"), "r"));
      await fail(c.open(join(ROOT, "missing.txt"), "r"));
      await fail(c.list(join(ROOT, "walk.bin")));
      await fail(c.service("web.service"));
      const socket: CageSocket = keep(await c.connect(HOST, 1));
      await socket.write("x");
      await socket.close();
      keep(c.reached());
      return out;
    });
    const asyncPrototype = Object.getPrototypeOf(async () => {
      await Promise.resolve();
    }) as unknown;
    const intrinsic = new Set<unknown>([null, Error, TypeError, RangeError, Object.prototype, Array.prototype, Function.prototype, asyncPrototype, Error.prototype, TypeError.prototype, RangeError.prototype, Uint8Array.prototype, Buffer.prototype, Object.getPrototypeOf(Uint8Array.prototype)]);
    // The accessor every error's `stack` shares: the language's, reached from any error a handler makes itself.
    const stack = Object.getOwnPropertyDescriptor(new Error("x"), "stack") as PropertyDescriptor;
    const shared = new Set<unknown>([Reflect.get(stack, "get"), Reflect.get(stack, "set")]);
    const allowedPrototypes = new Set<unknown>([...intrinsic, ...[...CAGE_ERRORS, ServiceRefusal].map((c) => c.prototype as unknown)]);
    const problems: string[] = [];
    const visited = new Set<object>();
    const walk = (v: unknown, path: string): void => {
      if ((typeof v !== "object" && typeof v !== "function") || v === null || visited.has(v) || intrinsic.has(v) || shared.has(v)) return;
      visited.add(v);
      const proto = Object.getPrototypeOf(v) as unknown;
      if (!allowedPrototypes.has(proto)) problems.push(`${path}: a prototype that is neither the language's nor the core's (${String((proto as { constructor?: { name?: string } } | null)?.constructor?.name)})`);
      if (isUint8Array(v)) {
        if (inputs.includes(v)) return;
        if (seen.some((s) => s.memory === v.buffer) || inputs.some((i) => i.buffer === v.buffer)) problems.push(`${path}: bytes over memory a step or the handler holds`);
        return;
      }
      if (!Object.isFrozen(v)) problems.push(`${path}: not frozen`);
      walk(proto, `${path}.__proto__`);
      for (const key of Reflect.ownKeys(v)) {
        const d = Object.getOwnPropertyDescriptor(v, key) as PropertyDescriptor;
        walk(d.value, `${path}.${String(key)}`);
        walk(Reflect.get(d, "get"), `${path}.get ${String(key)}`);
        walk(Reflect.get(d, "set"), `${path}.set ${String(key)}`);
      }
    };
    handed.forEach((v, i) => walk(v, `handed[${String(i)}]`));
    console.log(`CROSSING walked ${String(visited.size)} objects handed by the cage; problems: ${JSON.stringify(problems)}`);
    assert.ok(visited.size > 20, "the walk reached what was handed (else this proves nothing)");
    assert.deepEqual(problems, []);
  });
});
