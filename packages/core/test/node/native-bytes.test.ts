// CSR-WO-3004a (FEEDBACK F106, node/RULES.md NODE-13): every global the lockdown leaves that takes a byte view either
// copies it before any work it starts goes on, or reads it later only through the live view; none hands the view's memory
// to asynchronous native work, which a later free (a transfer list, a byte stream's queue) would leave reading memory other
// objects own. The compression streams did, and the lockdown deletes them.
//
// The inventory: every own string-keyed name of the global object after the lockdown, each in one class below. A name a
// later Node adds fails the first test until it is classed. Each name that takes bytes is measured by `measure`: the call
// is made with the libuv pool busy, then after k turns of the event loop the view is either filled with other bytes or
// detached by a transfer whose receiver is kept alive. An API that answers the filled bytes read the view after the call;
// one that still answers the original bytes after the detach held the memory, not the view. Doing both is the hazard:
// memory under native work after the call. A JavaScript reader sees a detached view as empty, and a copy sees neither.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { describe, it } from "node:test";

import { UNCOPIED_BYTE_GLOBALS } from "../../src/node/lockdown.ts";

/** The language's own: no byte view reaches native work through any of them. */
const LANGUAGE = ["AggregateError", "Array", "ArrayBuffer", "AsyncDisposableStack", "BigInt", "BigInt64Array", "BigUint64Array", "Boolean", "DataView", "Date", "DisposableStack", "Error", "EvalError", "Float16Array", "Float32Array", "Float64Array", "Function", "Infinity", "Int16Array", "Int32Array", "Int8Array", "Intl", "Iterator", "JSON", "Map", "Math", "NaN", "Number", "Object", "Promise", "Proxy", "RangeError", "ReferenceError", "Reflect", "RegExp", "Set", "String", "Symbol", "SuppressedError", "SyntaxError", "TypeError", "URIError", "Uint16Array", "Uint32Array", "Uint8Array", "Uint8ClampedArray", "WeakMap", "WeakSet", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "escape", "eval", "globalThis", "isFinite", "isNaN", "parseFloat", "parseInt", "undefined", "unescape"];
/** The platform's that take no bytes: text, events, timers, the clock, the console facade, the global object's name. */
const NO_BYTES = ["AbortController", "AbortSignal", "ByteLengthQueuingStrategy", "CloseEvent", "CountQueuingStrategy", "CryptoKey", "CustomEvent", "DOMException", "Event", "EventTarget", "Headers", "Navigator", "TextEncoder", "TextEncoderStream", "URL", "URLPattern", "URLSearchParams", "atob", "btoa", "clearImmediate", "clearInterval", "clearTimeout", "console", "global", "performance", "queueMicrotask", "setImmediate", "setInterval", "setTimeout"];
/** Synchronous: the bytes are read before the call returns, by `Buffer`'s methods, the decoder, a clone, a port's message
 *  (serialized as it is posted) and the message event. Measured below with the others. */
const SYNCHRONOUS = ["Buffer", "MessageChannel", "MessageEvent", "MessagePort", "TextDecoder", "structuredClone"];
/** The web streams: JavaScript, holding a chunk as a view; a byte stream's queue takes the view's buffer by transfer. */
const STREAMS = ["ReadableByteStreamController", "ReadableStream", "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest", "ReadableStreamDefaultController", "ReadableStreamDefaultReader", "TextDecoderStream", "TransformStream", "TransformStreamDefaultController", "WritableStream", "WritableStreamDefaultController", "WritableStreamDefaultWriter"];
/** Taking bytes into data a later asynchronous read answers: the blob store, the fetch bodies, WebCrypto (each method
 *  that takes bytes measured, and every method classed). */
const LATER = ["Blob", "Crypto", "File", "FormData", "Request", "Response", "SubtleCrypto", "crypto"];

/** Each API that takes bytes, as one call answering a promise of bytes, text or a verdict. */
const PROBES = `{
  Blob: (v) => new Blob([v]).arrayBuffer(),
  File: (v) => new File([v], "f").arrayBuffer(),
  "FormData (a blob)": (v) => { const f = new FormData(); f.append("b", new Blob([v])); return f.get("b").arrayBuffer(); },
  Response: (v) => new Response(v).arrayBuffer(),
  Request: (v) => new Request("http://127.0.0.1/", { method: "POST", body: v }).arrayBuffer(),
  "crypto.subtle.digest": (v) => crypto.subtle.digest("SHA-256", v),
  "crypto.subtle.encrypt": (v) => crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12) }, keys.gcm, v),
  "crypto.subtle.decrypt": (v) => crypto.subtle.decrypt({ name: "AES-CTR", counter: new Uint8Array(16), length: 64 }, keys.ctr, v),
  "crypto.subtle.sign": (v) => crypto.subtle.sign("HMAC", keys.hmac, v),
  "crypto.subtle.verify": (v) => crypto.subtle.verify("HMAC", keys.hmac, keys.mac, v),
  "crypto.subtle.importKey": async (v) => crypto.subtle.exportKey("raw", await crypto.subtle.importKey("raw", v, { name: "HMAC", hash: "SHA-256" }, true, ["sign"])),
  "crypto.subtle.deriveBits (salt)": (v) => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: v, iterations: 2 }, keys.pbkdf2, 256),
  "crypto.subtle.deriveKey (salt)": async (v) => crypto.subtle.exportKey("raw", await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: v, iterations: 2 }, keys.pbkdf2, { name: "HMAC", hash: "SHA-256", length: 256 }, true, ["sign"])),
  "crypto.subtle.deriveBits (HKDF info)": (v) => crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(16), info: v }, keys.hkdf, 256),
  "crypto.subtle.encrypt (additionalData)": (v) => crypto.subtle.encrypt({ name: "AES-GCM", iv: new Uint8Array(12), additionalData: v }, keys.gcm, new Uint8Array(16)),
  "crypto.subtle.decapsulateBits": (v) => crypto.subtle.decapsulateBits({ name: "ML-KEM-768" }, keys.kem.privateKey, v),
  "crypto.subtle.decapsulateKey": async (v) => crypto.subtle.exportKey("raw", await crypto.subtle.decapsulateKey({ name: "ML-KEM-768" }, keys.kem.privateKey, v, { name: "HMAC", hash: "SHA-256" }, true, ["sign"])),
  "crypto.subtle.unwrapKey": async (v) => crypto.subtle.exportKey("raw", await crypto.subtle.unwrapKey("raw", v, keys.ctrWrap, { name: "AES-CTR", counter: new Uint8Array(16), length: 64 }, { name: "HMAC", hash: "SHA-256" }, true, ["sign"])),
  Buffer: (v) => Promise.resolve(Buffer.concat([Buffer.from(v.buffer, v.byteOffset, v.byteLength)])),
  TextDecoder: (v) => Promise.resolve(new TextDecoder().decode(v)),
  structuredClone: (v) => Promise.resolve(structuredClone(v)),
  MessagePort: (v) => new Promise((resolve) => { const { port1, port2 } = new MessageChannel(); port2.onmessage = (e) => { resolve(e.data); port1.close(); port2.close(); }; port1.postMessage(v); }),
  TextDecoderStream: (v) => { const s = new TextDecoderStream(); const w = s.writable.getWriter(); void w.write(v); void w.close(); return readAll(s.readable); },
  WritableStream: (v) => new Promise((resolve) => { const w = new WritableStream({ write: (chunk) => new Promise((r) => setTimeout(r, 20)).then(() => { try { resolve(new Uint8Array(chunk)); } catch (e) { resolve("refused " + e.name); } }) }).getWriter(); void w.write(v); }),
  "ReadableStream (bytes)": (v) => readAll(new ReadableStream({ type: "bytes", start(c) { c.enqueue(v); c.close(); } })),
  ...(typeof CompressionStream === "function" ? {
    CompressionStream: (v) => { const s = new CompressionStream("gzip"); const w = s.writable.getWriter(); void w.write(v); void w.close(); return readAll(s.readable); },
    DecompressionStream: (v) => { const s = new DecompressionStream("gzip"); const w = s.writable.getWriter(); void w.write(v); void w.close(); return readAll(s.readable); },
  } : {}),
}`;

/** The measurement, in a child of its own: locked down first, or not (the control). Prints one JSON line. */
function measure(locked: boolean): { names: string[]; hazards: string[]; per: Record<string, string>; subtle: string[] } {
  const lockdown = JSON.stringify(new URL("../../src/node/lockdown.ts", import.meta.url).href);
  const script = `
const { createHash } = await import("node:crypto");
const { gzipSync } = await import("node:zlib");
const { lockDown } = await import(${lockdown});
const nodeProcess = (await import("node:process")).default;
${locked ? "await lockDown();" : ""}
const SIZE = 1 << 18;
const pbkdf2 = await crypto.subtle.importKey("raw", new Uint8Array(16), "PBKDF2", false, ["deriveBits", "deriveKey"]);
const keys = {
  gcm: await crypto.subtle.importKey("raw", new Uint8Array(16), "AES-GCM", false, ["encrypt"]),
  ctr: await crypto.subtle.importKey("raw", new Uint8Array(16), "AES-CTR", false, ["decrypt"]),
  ctrWrap: await crypto.subtle.importKey("raw", new Uint8Array(16), "AES-CTR", false, ["unwrapKey"]),
  hmac: await crypto.subtle.importKey("raw", new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]),
  pbkdf2,
  hkdf: await crypto.subtle.importKey("raw", new Uint8Array(32), "HKDF", false, ["deriveBits"]),
  kem: await crypto.subtle.generateKey({ name: "ML-KEM-768" }, false, ["encapsulateBits", "decapsulateBits", "decapsulateKey"]),
};
keys.ciphertext = (await crypto.subtle.encapsulateBits({ name: "ML-KEM-768" }, keys.kem.publicKey)).ciphertext;
keys.mac = await crypto.subtle.sign("HMAC", keys.hmac, new Uint8Array(SIZE).fill(0x41));
/** A stream's whole output, bytes concatenated or text joined. */
const readAll = async (readable) => { const parts = []; const r = readable.getReader(); for (;;) { const { done, value } = await r.read(); if (done) break; parts.push(value); } return typeof parts[0] === "string" ? parts.join("") : Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength))); };
const probes = ${PROBES};
const busy = () => Array.from({ length: 4 }, () => crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new Uint8Array(16), iterations: 200000 }, pbkdf2, 256));
const tick = () => new Promise((r) => setImmediate(r));
const original = (name) => (name === "DecompressionStream" ? new Uint8Array(gzipSync(Buffer.alloc(SIZE, 0x41))) : name.startsWith("crypto.subtle.decapsulate") ? new Uint8Array(keys.ciphertext.slice(0)) : new Uint8Array(SIZE).fill(0x41));
const norm = (x) => x instanceof ArrayBuffer || ArrayBuffer.isView(x) ? createHash("sha256").update(new Uint8Array(x.buffer ?? x, x.byteOffset ?? 0, x.byteLength)).digest("hex").slice(0, 16) : typeof x === "string" ? "text " + createHash("sha256").update(x).digest("hex").slice(0, 16) : String(x);
const kept = [];
const once = async (name, k, act) => {
  const pool = busy();
  const view = original(name);
  let answer;
  try {
    const p = probes[name](view);
    p.catch(() => undefined);
    for (let i = 0; i < k; i++) await tick();
    try { act?.(view); } catch {}
    answer = norm(await Promise.race([p, new Promise((_, reject) => setTimeout(() => reject(new Error("no answer")), 3000))]));
  } catch (e) { answer = "refused " + e.name; }
  await Promise.all(pool);
  return answer;
};
// A detach a stream's own adapter, or zlib's, meets throws a TypeError or a RangeError outside any promise the probe holds: that run
// answers "refused" when its time is up. Any other throw ends the measurement loudly.
nodeProcess.on("uncaughtException", (e) => {
  if (!(e instanceof TypeError || e instanceof RangeError)) {
    console.error("measurement failed: " + String(e));
    nodeProcess.exit(2);
  }
});
const per = {}; const hazards = [];
for (const name of Object.keys(probes)) {
  const asCalled = await once(name, 0);
  const seen = [];
  for (const k of [0, 1, 5, 20, 60]) {
    const filled = await once(name, k, (v) => v.fill(0x42));
    const detached = await once(name, k, (v) => { kept.push(structuredClone(v.buffer, { transfer: [v.buffer] })); });
    const later = filled !== asCalled, held = detached === asCalled;
    seen.push(k + ":" + (later ? "read later" : "as called") + "/" + (held ? "held" : "not held") + (later && !held ? " (" + detached.slice(0, 30) + ")" : ""));
    if (later && held && !hazards.includes(name)) hazards.push(name);
  }
  per[name] = seen.join(" ");
}
const names = Reflect.ownKeys(globalThis).filter((k) => typeof k === "string").sort();
const subtle = Object.getOwnPropertyNames(SubtleCrypto.prototype).sort();
console.log(JSON.stringify({ names, hazards, per, subtle }));`;
  // From a file: a script given with -e sees every built-in module as a global, which no node's process does.
  const dir = mkdtempSync(join(tmpdir(), "native-bytes-"));
  const file = join(dir, "measure.mjs");
  writeFileSync(file, script);
  const r = spawnSync(process.execPath, ["--disallow-code-generation-from-strings", file], { encoding: "utf8", timeout: 240_000 });
  rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim().split("\n").pop() ?? "") as { names: string[]; hazards: string[]; per: Record<string, string>; subtle: string[] };
}

void describe("CSR-WO-3004a (F106, NODE-13): no global the lockdown leaves hands a byte view to asynchronous native work", () => {
  void it("the inventory: every global name after the lockdown is classed, the compression streams are gone, and every global that takes bytes copies them or reads only the live view", () => {
    const { names, hazards, per, subtle } = measure(true);
    console.log(`NATIVE-BYTES locked down:\n${Object.entries(per).map(([k, v]) => `  ${k}: ${v}`).join("\n")}\n  hazards: ${JSON.stringify(hazards)}`);
    const classed = [...LANGUAGE, ...NO_BYTES, ...SYNCHRONOUS, ...STREAMS, ...LATER].sort();
    assert.deepEqual(names.filter((n) => !classed.includes(n)), [], "a global no class names: measure it and class it");
    assert.deepEqual(classed.filter((n) => !names.includes(n)), [], "a classed global the lockdown leaves no more");
    for (const name of UNCOPIED_BYTE_GLOBALS) assert.ok(!names.includes(name), `${name} is deleted`);
    assert.deepEqual(hazards, []);
    // WebCrypto: each method that takes bytes is measured above; algorithm parameters that are bytes (a salt, HKDF's
    // info, AES-GCM's additional data) pass the same conversion and are measured on three of them.
    const measured = Object.keys(per).filter((k) => k.startsWith("crypto.subtle.")).map((k) => (k.split(".")[2] ?? "").split(" ")[0]);
    const noBytes = ["constructor", "encapsulateBits", "encapsulateKey", "exportKey", "generateKey", "getPublicKey", "wrapKey"];
    assert.deepEqual(subtle.filter((m) => !noBytes.includes(m) && !measured.includes(m)), [], "a WebCrypto method that takes bytes and is not measured");
  });

  void it("the control: where no lockdown ran, the same measurement finds the compression stream holding the memory under native work, and the decompression stream, on the same zlib path, reading its chunk after the call", () => {
    const { hazards, per } = measure(false);
    console.log(`NATIVE-BYTES no lockdown: ${["CompressionStream", "DecompressionStream"].map((k) => `${k}: ${per[k] ?? "-"}`).join("; ")}; hazards: ${JSON.stringify(hazards)}`);
    assert.deepEqual(hazards, ["CompressionStream"], "the measurement finds what it exists to find, and nothing the lockdown leaves");
    // A detached chunk makes the decompressing side fail before it answers, so whether zlib held the memory is not seen
    // in its output; that it reads the chunk later, by zlib on the thread pool as the compressing side does, is.
    assert.match(per["DecompressionStream"] ?? "", /^0:read later\/not held \(refused TypeError\) 1:read later\/not held/);
  });
});
