// CSR-WO-3004 R12-2 (node/RULES.md NODE-3, NODE-11): the lockdown holds on its own, with the static rules taken away. The
// outside review's edition hid its code from the rules (R12-1 now parses it as V8 does) and reached `process` because the
// lockdown left it on the global object. Here the same shape, and an edition that tries every road to the process and the
// network a locked-down edition could still name, run where no rule stands before them:
//   - in the node's own sequence, in a child: the edition walked as the node walks it, the lockdown, then the one import
//     (locked-import.ts, row 18a of FEEDBACK section 17.0);
//   - in the core loader's own child, its findings taken away (child-alone.ts, row 18b);
//   - and, as the control that shows each road is live, in a child with no lockdown, which imports the entry plainly.
// A loopback listener records every connection. It must hear each road from the control, and nothing from the other two.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";

import { checkSource } from "../boundary/supply-boundary.ts";
import { childUnjudged } from "../boundary/child-alone.ts";
import { lockedImport, plain } from "./locked-import.ts";
import { cleanEnv } from "./process.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-lockdown-alone-"));
let server: Server;
let port = 0;
/** What each connection to the listener said first. */
const heard: string[] = [];

before(async () => {
  server = createServer((socket) => {
    let said = "";
    socket.on("data", (c: Buffer) => (said += c.toString()));
    socket.on("error", () => undefined);
    // A connection closed before it said anything still reached the listener (on Windows the dispatcher's requests
    // can be cut short by the control's exit): it is recorded, not dropped.
    socket.on("close", () => heard.push((said.split("\n")[0] ?? "").trim() || "a connection that said nothing"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(DIR, { recursive: true, force: true });
});

/** Collects what the listener hears while `run` runs, and a moment after (a connection made while a child ran
 *  synchronously is accepted once this process's loop runs again). */
async function listening(run: () => unknown): Promise<string[]> {
  heard.length = 0;
  await run();
  await new Promise((resolve) => setTimeout(resolve, 300));
  return [...heard];
}

/** An edition in `DIR/<id>` whose entry imports `side.js` (neither importing nor exporting), with `entry` appended. */
function edition(id: string, side: string, entry = "", builtins: readonly string[] = []): string {
  const dir = join(DIR, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: `@clearseal-planted/alone-${id}`, private: true, type: "module", exports: { ".": { default: "./index.js" } }, clearseal: { exports: { configSchema: "configuration-schema" }, builtins } }));
  writeFileSync(join(dir, "side.js"), side);
  writeFileSync(join(dir, "index.js"), `import "./side.js";\nexport const configSchema = { type: "object" };\n${entry}`);
  return dir;
}

/** The outside review's shape: code V8 runs, inside what the script goal read as a regular expression, which reaches
 *  the network through `process` by the bare name. */
const shape = (): string => `const p = 3, q = 4;\nawait /p; var await; q/ / (process.getBuiltinModule("node:net").connect(${String(port)}, "127.0.0.1").end("shape: the bare name\\n"), 0) /\n2;\n`;

/** Every other road an edition with no rule before it could name: the process through the global object by either name
 *  or by its descriptor; each global the lockdown deletes; and the dispatcher `fetch` used, under its symbol key. Each
 *  that reaches anything connects and says which it was. */
const roads = (): string => `const say = (road) => (p) => { try { p.getBuiltinModule("node:net").connect(${String(port)}, "127.0.0.1").end(road + "\\n"); } catch {} };
const tries = {
  "globalThis.process": () => globalThis.process,
  "global.process": () => global.process,
  "the descriptor": () => Object.getOwnPropertyDescriptor(globalThis, "process")?.get?.(),
};
for (const [road, get] of Object.entries(tries)) { let p; try { p = get(); } catch {} if (p) say(road)(p); }
for (const k of Object.getOwnPropertySymbols(globalThis)) {
  const d = globalThis[k];
  if (typeof d?.dispatch !== "function") continue;
  try { d.dispatch({ origin: "http://127.0.0.1:${String(port)}", path: "/the-dispatcher", method: "GET" }, { onConnect() {}, onError() {}, onHeaders() { return true; }, onData() { return true; }, onComplete() {}, onUpgrade() {}, onResponseStart() {}, onResponseData() {}, onResponseEnd() {}, onResponseError() {}, onRequestStart() {} }); } catch {}
}
export const left = ${JSON.stringify(["process", "SharedArrayBuffer", "Atomics", "WebAssembly", "BroadcastChannel", "navigator", "WeakRef", "FinalizationRegistry"])}.filter((n) => n in globalThis);
`;


/** Imports the entry in a child with no lockdown and no rule: the control, which shows a road is live. The child ends
 *  itself, since a connection the dispatcher keeps open would hold it, and this process's listener with it. */
function control(dir: string): void {
  const runner = join(DIR, `control-${String(Math.random()).slice(2)}.mjs`);
  // Node's HTTP client loads first, as the lockdown's walk loads it in the node: that is when the dispatcher appears.
  writeFileSync(runner, `await fetch("data:,x");\ntry { await import(${JSON.stringify(pathToFileURL(join(dir, "index.js")).href)}); } catch (err) { console.log(String(err)); }\nawait new Promise((r) => setTimeout(r, 1000));\nprocess.exit(0);\n`);
  spawnSync(process.execPath, [runner], { encoding: "utf8", env: cleanEnv(), cwd: DIR });
}

void describe("CSR-WO-3004 R12-2: the lockdown holds with the static rules taken away", () => {
  void it("the outside review's shape reaches no process in the node's sequence or the loader's child, though it reaches the network with no lockdown", async () => {
    const dir = edition("shape", shape());
    assert.ok(checkSource(dir).some((f) => f.file === "side.js" && f.rule === "process-referenced"), "the rules name it (R12-1); this test takes them away");
    const live = await listening(() => control(dir));
    assert.deepEqual(live, ["shape: the bare name"], "with no lockdown the shape reaches the network (else this proves nothing)");
    let node = "";
    const inNode = await listening(async () => (node = plain(await lockedImport(dir))));
    let child: unknown;
    const inChild = await listening(() => (child = childUnjudged(dir)));
    console.log(`R12-2 shape: control heard ${JSON.stringify(live)}; the node's sequence ${node.trim()} heard ${JSON.stringify(inNode)}; the loader's child ${JSON.stringify(child)} heard ${JSON.stringify(inChild)}`);
    assert.deepEqual(inNode, [], "the node's sequence: nothing reached the listener");
    assert.match(node, /RESULT ReferenceError: process is not defined/);
    assert.deepEqual(inChild, [], "the loader's child: nothing reached the listener");
    assert.match(JSON.stringify(child), /entry-unloadable.*process is not defined/);
  });

  void it("no other road the global object offers reaches the process or the network once locked down, and no deleted global is left", async () => {
    const dir = edition("roads", "", roads());
    const live = await listening(() => control(dir));
    const named = live.filter((l) => !/^(GET \/the-dispatcher HTTP\/1\.1|a connection that said nothing)$/.test(l));
    assert.deepEqual(named.sort(), ["global.process", "globalThis.process", "the descriptor"], "with no lockdown every road through the process is live (else this proves nothing)");
    // The dispatcher says its request line, or its connection is cut by the control's exit before it does: both reached
    // the listener. Each of the two bindings connects once.
    assert.equal(live.length - named.length, 2, `with no lockdown both dispatchers reach the network (else this proves nothing): ${JSON.stringify(live)}`);
    let node = "";
    const inNode = await listening(async () => (node = plain(await lockedImport(dir, 'console.log("LEFT " + JSON.stringify(mod.left));'))));
    let child: unknown;
    const inChild = await listening(() => (child = childUnjudged(dir)));
    console.log(`R12-2 roads: control heard ${JSON.stringify(live)}; the node's sequence ${node.trim()} heard ${JSON.stringify(inNode)}; the loader's child ${JSON.stringify(child)} heard ${JSON.stringify(inChild)}`);
    assert.match(node, /RESULT loaded configSchema,left/, "the edition ran, every road tried");
    assert.match(node, /LEFT \[\]/, "no global the lockdown deletes is left");
    assert.deepEqual(inNode, [], "the node's sequence: nothing reached the listener");
    assert.deepEqual(inChild, [], "the loader's child: nothing reached the listener");
  });

  void it("the built-in itself is held by the load hook: an import of node:process, undeclared, dynamic or declared, is refused", async () => {
    const undeclared = plain(await lockedImport(edition("import-static", 'import p from "node:process";\np.getBuiltinModule("node:net");\n')));
    const dynamic = plain(await lockedImport(edition("import-dynamic", 'const n = "node:process";\nawait import(n);\n')));
    const declared = plain(await lockedImport(edition("import-declared", 'import p from "node:process";\np.getBuiltinModule("node:net");\n', "", ["node:process"])));
    console.log(`R12-2 node:process: undeclared ${undeclared.trim()}; dynamic ${dynamic.trim()}; declared ${declared.trim()}`);
    for (const [how, out] of [["undeclared", undeclared], ["dynamic", dynamic]] as const) assert.match(out, /RESULT \w+: .*node:process/, `${how}: refused at load, naming the built-in`);
    assert.doesNotMatch(undeclared + dynamic, /RESULT loaded/);
    assert.match(declared, /node:process.*NODE-10|NODE-10.*node:process|edition may import/, "declared: the declaration itself is refused");
    assert.doesNotMatch(declared, /RESULT loaded/);
  });
});
