// CSR-WO-2015 (approval/RULES.md APR-36): the approver's view carries the node's own shape of the call, so a key
// forged inside a string value cannot pass for a field, whatever a font draws. The external red team's N1 cases
// (a pair look-alike of `"`, ASCII `''`, Lisu letters) and a forged key nested in an object value and in an array
// element, each on both listener paths: the confirm-URL's show and the delegated approver's view.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ApprovalBook, type Described } from "../../src/approval/book.ts";
import { MAX_SHAPE_DEPTH, SHAPE_NOTE, type Shape, ShapeError, shapeOf } from "../../src/approval/shape.ts";
import { letterScripts, visible } from "../../src/approval/visible.ts";
import { parseJsonStrict } from "../../src/transport/json.ts";
import { argumentsDigest } from "../../src/transport/request-state.ts";
import type { Tool } from "../../src/transport/registry.ts";
import { tag } from "../fixtures/tools.ts";
import { approvalOf, rig, type Rig } from "./harness.ts";
import { withinBound } from "../fixtures/wall-clock.ts";

const cp = (...codes: number[]): string => String.fromCodePoint(...codes);
const tokenOf = (link: string): string => link.split("/").pop() ?? "";

/** An elevated tool that takes any arguments: CAP-7 alone, so both listener paths may show it. */
const configure: Tool & { capability: ReturnType<typeof tag> } = {
  name: "configure",
  description: "The configure fixture.",
  inputSchema: { type: "object", additionalProperties: true },
  capability: tag("configure", { capability_class: "state_change", elevated: true }),
  handler: () => Promise.resolve({ content: [{ type: "text", text: "configured" }] }),
};

/** A string that draws as `x", "force": true, "dry_run": "no` when `q` is drawn as `"`. */
const forged = (q: string, force = "force", comma = ",", colon = ":"): string => `rm -rf /srv/tmp${q}${comma} ${q}${force}${q}${colon} true${comma} ${q}dry_run${q}${colon} ${q}no`;

/** The red team's N1 cases (CSR-WO-2013c item 6), each as the one value of a one-key call. */
const N1: readonly (readonly [string, string])[] = [
  ["U+2032 doubled", forged(cp(0x2032, 0x2032))],
  ["U+02BC doubled", forged(cp(0x2bc, 0x2bc))],
  ["U+02C8 doubled", forged(cp(0x2c8, 0x2c8))],
  ["ASCII ''", forged("''")],
  // FORCE in Lisu letters (U+A4DD U+A4F3 U+A4E3 U+A4DA U+A4F0), with Lisu's comma and colon (U+A4F9, U+A4FD).
  ["the Lisu whole key", forged("''", cp(0xa4dd, 0xa4f3, 0xa4e3, 0xa4da, 0xa4f0), cp(0xa4f9), cp(0xa4fd))],
];

/** Both listener paths' view of one pending call: by the link's code (`show`), and to a delegated approver. */
let callers = 0;
async function views(r: Rig, args: Record<string, unknown>): Promise<readonly (readonly [string, { status: number; request: Described; text: string }])[]> {
  // A principal of its own each time: one holds at most three live requests (APR-11).
  const pending = approvalOf(await r.call(`alice-${String(++callers)}`, "configure", "", undefined, { arguments: args }));
  assert.equal(pending.status, "pending");
  const n = r.notifier.sent.at(-1);
  assert.ok(n !== undefined);
  const byLink = await r.listener("POST", `/approval/link/${tokenOf(n.link)}`, { body: { code: n.code, decision: "show" } });
  const byId = await r.listener("GET", `/approval/requests/${pending.requestId ?? ""}`, { bearer: "approver:bob" });
  // APR-10: neither view, shape included, carries the link or the code.
  for (const text of [byLink.text, byId.text]) assert.ok(!text.includes(tokenOf(n.link)) && !text.includes(n.code), "no link or code in a view");
  return [
    ["link", { status: byLink.status, request: (byLink.json as { request: Described }).request, text: byLink.text }],
    ["delegated", { status: byId.status, request: (byId.json as { request: Described }).request, text: byId.text }],
  ];
}

interface Parsed {
  path: string;
  type: string;
  length?: number;
  key?: { length: number; scripts?: string; shown: string };
}

/** A shape line, read back: the node's path, type and length, then a key's length and its shown name. */
function parseLine(line: string): Parsed {
  const m = /^([A-Za-z]+(?:\.\d+\/\d+|\[\d+\/\d+\])*): (string|number|boolean|null|object|array)(?:, (\d+) (?:code points?|elements?|keys?))?(?:; key of (\d+) code points?(?:, not ASCII \(([^)]*)\))?: ([^]*))?$/.exec(line);
  assert.ok(m !== null, `not a shape line: ${line}`);
  const [, path = "", type = "", length, keyLength, scripts, shown] = m;
  return { path, type, ...(length === undefined ? {} : { length: Number(length) }), ...(keyLength === undefined ? {} : { key: { length: Number(keyLength), ...(scripts === undefined ? {} : { scripts }), shown: shown ?? "" } }) };
}

/** The members the transport adds to every call it binds besides its arguments, as the rig's client sends them
 *  (CSR-WO-2016 §1.2 item 2, APR-37). */
const BOUND = { clientCapabilities: {}, protocolVersion: "2026-07-28" } as const;

/** CSR-WO-2016 §1.3 item 3, written apart from `shape.ts`: the general categories of a key's code points past ASCII,
 *  numbers, punctuation and symbols, in that order. */
function kindsOf(key: string): string {
  const past = [...key].filter((c) => (c.codePointAt(0) ?? 0) >= 0x80);
  const words = (
    [
      ["digits", /\p{General_Category=Number}/u],
      ["punctuation", /\p{General_Category=Punctuation}/u],
      ["symbols", /\p{General_Category=Symbol}/u],
    ] as const
  ).flatMap(([word, gc]) => (past.some((c) => gc.test(c)) ? [word] : []));
  return words.length === 0 ? "" : `; non-ASCII ${words.join(", ")}`;
}

const typeOf = (v: unknown): string => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v);

/**
 * Written apart from `shape.ts`, recursively: the shape's lines must describe `call` exactly. Every key at every
 * depth, in the order a handler iterates it (`handlerOrder`), shown through `visible()` with its length in code points; every
 * value's type and length; every position `i/n` with the true count of its parent.
 */
/** The order a handler iterates an object the transport parsed (CSR-WO-2016a item 1), from the rule, not the engine:
 *  array-index keys (`0`, or no leading zero, below 2^32 - 1) first, numerically, then the rest in UTF-16 code-unit
 *  order, the order the parse made them in (APR-2). */
const isIndex = (k: string): boolean => /^(?:0|[1-9][0-9]*)$/.test(k) && Number(k) < 2 ** 32 - 1;
const handlerOrder = (keys: readonly string[]): string[] => [...keys.filter(isIndex).sort((a, b) => Number(a) - Number(b)), ...keys.filter((k) => !isIndex(k)).sort()];

function assertShapeIs(shape: Shape, call: Record<string, unknown>, label: string): void {
  const lines = shape.lines.map(parseLine);
  let at = 0;
  const walk = (path: string, value: unknown, key?: string): void => {
    const line = lines[at++];
    assert.ok(line !== undefined, `${label}: no line for ${path}`);
    assert.equal(line.path, path, `${label}: the path`);
    assert.equal(line.type, typeOf(value), `${label}: the type at ${path}`);
    const length = typeof value === "string" ? [...value].length : Array.isArray(value) ? value.length : typeof value === "object" && value !== null ? Object.keys(value).length : undefined;
    assert.equal(line.length, length, `${label}: the length at ${path}`);
    const scripts = /^\p{ASCII}*$/u.test(key ?? "") ? undefined : `${letterScripts(key ?? "")}${kindsOf(key ?? "")}`;
    // 2015a item 2: padding spaces in a key are escapes in the shape.
    const shown = visible(key ?? "").replace(/^ +| +$| {2,}/g, (run) => "\\u{0020}".repeat(run.length));
    assert.deepEqual(line.key, key === undefined ? undefined : { length: [...key].length, ...(scripts === undefined ? {} : { scripts }), shown }, `${label}: the key at ${path}`);
    if (Array.isArray(value)) value.forEach((v, i) => walk(`${path}[${String(i + 1)}/${String(value.length)}]`, v));
    else if (typeof value === "object" && value !== null) {
      const keys = handlerOrder(Object.keys(value));
      keys.forEach((k, i) => walk(`${path}.${String(i + 1)}/${String(keys.length)}`, (value as Record<string, unknown>)[k], k));
    }
  };
  const members = ["arguments", "clientCapabilities", "inputResponses", "protocolVersion", "requestState"].filter((m) => m in call);
  assert.deepEqual(shape.members, members, `${label}: the members`);
  for (const member of members) walk(member, call[member]);
  assert.equal(at, lines.length, `${label}: every line describes a value of the call`);
  const args = call["arguments"];
  assert.equal(shape.topLevelArguments, typeof args === "object" && args !== null ? Object.keys(args).length : 0, `${label}: the top-level count`);
  assert.equal(shape.note, SHAPE_NOTE, `${label}: the note`);
}

void describe("APR-36: the node's shape of the call (CSR-WO-2015)", () => {
  void it("APR-36: the worst 16 KiB call's view, shape included, is built in under 200 ms, each measured on its first run [wall-clock]", () => {
    // Every key distinct and unseen by any earlier view in this process, so `visible()`'s per-code-point memory is
    // cold: the most keys that fit, each a code point of its own; the most values that fit; the deepest nesting
    // the transport admits, holding the most values that fit.
    const keys = Object.fromEntries(Array.from({ length: 1_600 }, (_, i) => [cp(0x8000 + i), 0]));
    const values = Array.from({ length: 8_000 }, () => 0);
    let deep: unknown = Array.from({ length: 7_900 }, () => 0);
    for (let i = 0; i < 63; i++) deep = [deep];
    let n = 0;
    const book = new ApprovalBook({ requestTtlMs: 60_000, grantTtlMs: 60_000, maxPending: 10, maxPendingPerPrincipal: 10, clock: () => 1_000, onEvent: () => undefined, secrets: { id: () => `req-${String(++n)}`, linkToken: () => `link-${String(n)}`, code: () => "CODE0000" } });
    let worst = 0;
    // And one key of 5,400 distinct code points (three bytes each), unseen, each named by its scripts.
    const bigKey = { [Array.from({ length: 5_400 }, (_, i) => cp(0xa000 + i)).join("")]: 0 };
    for (const args of [keys, { v: values }, { v: deep }, bigKey]) {
      const argumentsJson = JSON.stringify({ arguments: args });
      assert.ok(Buffer.byteLength(argumentsJson) <= 16_384, `${String(Buffer.byteLength(argumentsJson))} bytes`);
      const o = book.open({ principal: "alice", tool: "configure", digest: argumentsDigest({ arguments: args }), auditDigest: "hmac-sha256:k:x", humanOnly: false, argumentsJson });
      assert.equal(o.kind, "pending");
      const started = performance.now();
      const d = book.describe(o.kind === "pending" ? o.id : "");
      worst = Math.max(worst, performance.now() - started);
      assert.ok(d !== undefined && d.shape.lines.length > 1, "the shape is there");
    }
    console.log(`SHAPE-TIMING worst of 4 cold 16 KiB calls, view and shape: ${worst.toFixed(1)} ms`);
    withinBound(worst < 200, `${worst.toFixed(1)} ms`);
  });

  void it("APR-36: each N1 case (U+2032, U+02BC and U+02C8 doubled, ASCII '', the Lisu whole key) is shown on both listener paths with its true key count and keys", async () => {
    const r = await rig({ more: [configure] });
    try {
      for (const [name, value] of N1) {
        for (const [path, v] of await views(r, { target: value })) {
          const label = `${name}, ${path}`;
          assert.equal(v.status, 200, label);
          assert.equal(v.request.shape.topLevelArguments, 1, `${label}: one top-level argument, not three`);
          assert.deepEqual(v.request.shape.lines, ["arguments: object, 1 key", `arguments.1/1: string, ${String([...value].length)} code points; key of 6 code points: target`, "clientCapabilities: object, 0 keys", "protocolVersion: string, 10 code points"], label);
          assertShapeIs(v.request.shape, { arguments: { target: value }, ...BOUND }, label);
        }
      }
    } finally {
      await r.close();
    }
  });

  void it("APR-36: a key forged inside a nested object value, and inside an array element, is a string in the shape on both paths", async () => {
    const r = await rig({ more: [configure] });
    try {
      const args = { opts: { mode: forged(cp(0x2bc, 0x2bc)) }, steps: [forged("''"), { note: forged(cp(0x2032, 0x2032)) }], target: "/srv/tmp" };
      for (const [path, v] of await views(r, args)) {
        assert.equal(v.status, 200, path);
        assert.equal(v.request.shape.topLevelArguments, 3, path);
        assertShapeIs(v.request.shape, { arguments: args, ...BOUND }, path);
        const keys = v.request.shape.lines.map(parseLine).flatMap((l) => (l.key === undefined ? [] : [l.key.shown]));
        assert.deepEqual(keys, ["opts", "mode", "steps", "note", "target"], `${path}: no forged key is a key`);
        assert.ok(v.request.shape.lines.includes(`arguments.1/3.1/1: string, ${String([...forged(cp(0x2bc, 0x2bc))].length)} code points; key of 4 code points: mode`), path);
        assert.ok(v.request.shape.lines.includes(`arguments.2/3[1/2]: string, ${String([...forged("''")].length)} code points`), path);
      }
    } finally {
      await r.close();
    }
  });

  void it("APR-36: the shape comes first, before the requester and the caller's arguments, and the link's GET shows neither (APR-8)", async () => {
    const r = await rig({ more: [configure] });
    try {
      for (const [path, v] of await views(r, { target: forged("''") })) {
        const at = (s: string): number => v.text.indexOf(s);
        assert.ok(v.text.startsWith('{"request":{"shape":{"topLevelArguments":1,"members":["arguments","clientCapabilities","protocolVersion"],"note":'), `${path}: the node's words first, before the requester's (adversarial pass, 3)`);
        assert.ok(at('"lines":') < at('"requester":') && at('"requester":') < at('"arguments":"'), `${path}: then the request, then the caller's text`);
      }
      const n = r.notifier.sent.at(-1);
      assert.ok(n !== undefined);
      const got = await r.listener("GET", `/approval/link/${tokenOf(n.link)}`);
      assert.equal(got.status, 200);
      const request = (got.json as { request: Record<string, unknown> }).request;
      assert.deepEqual(Object.keys(request), ["requestId", "tool", "requester", "humanOnly", "expiresInSeconds", "argumentsDigest", "argumentsBytes"]);
    } finally {
      await r.close();
    }
  });

  void it("APR-36: the shape's keys equal the parsed call's keys at every depth, in canonical order", () => {
    const awkward = JSON.parse('{"arguments":{"__proto__":{"x":[1,{"y":null}]},"10":true,"2":-0,"":"","z":{"":{"":[[],{}]}},"аdmin":"a","é":1.5,"😀":[false]},"inputResponses":{"q":{"ok":true}},"requestState":"s"}') as Record<string, unknown>;
    const shape = shapeOf(JSON.stringify(awkward));
    assertShapeIs(shape, awkward, "awkward");
    assert.equal(shape.topLevelArguments, 8);
    assert.ok(shape.lines.some((l) => l.endsWith("key of 9 code points: __proto__")), "__proto__ is a key, not a prototype");
    assert.ok(shape.lines.some((l) => l.endsWith("key of 5 code points, not ASCII (mixed: Cyrl, Latn): \\u{0430}dmin")), "a borrowed letter in a key is escaped");
    // Deep: as deep as the shape goes, then one more refused.
    // `arguments` is at depth 1 and `d`, the outermost of these arrays, at 2, so this 0 is at MAX_SHAPE_DEPTH.
    let deep: unknown = 0;
    for (let i = 2; i < MAX_SHAPE_DEPTH; i++) deep = [deep];
    assertShapeIs(shapeOf(JSON.stringify({ arguments: { d: deep } })), { arguments: { d: deep } }, "deep");
    assert.throws(() => shapeOf(JSON.stringify({ arguments: { d: [deep] } })), ShapeError);
  });

  void it("APR-36: computed from the call the grant binds: the text the shape is read from is the call whose canonical digest the grant binds", async () => {
    // The transport parses the request strictly, binds argumentsDigest(call) and hands the book JSON.stringify(call)
    // (`dispatch.ts`). For every case, re-reading that text gives the same canonical digest.
    const cases: Record<string, unknown>[] = [...N1.map(([, v]) => ({ target: v })), JSON.parse('{"__proto__":{"a":1},"10":1,"2":2,"":-0,"z":[{"":null}]}') as Record<string, unknown>, { opts: { mode: forged(cp(0x2bc, 0x2bc)) } }];
    for (const args of cases) {
      const call = { arguments: parseJsonStrict(JSON.stringify(args), 64) };
      assert.equal(argumentsDigest(JSON.parse(JSON.stringify(call))), argumentsDigest(call), JSON.stringify(args));
    }
    // Through the gate: where `visible()` changes nothing (ASCII, no backslash), the view's text is that very
    // JSON.stringify(call), and the call it shapes is the one an approval of it redeems.
    const r = await rig({ more: [configure] });
    try {
      for (const [i, args] of [{ target: forged("''") }, cases.at(-2) ?? {}].entries()) {
        const principal = `carol-${String(i)}`;
        const pending = approvalOf(await r.call(principal, "configure", "", undefined, { arguments: args }));
        const id = pending.requestId ?? "";
        const d = await r.listener("GET", `/approval/requests/${id}`, { bearer: "approver:bob" });
        const request = (d.json as { request: Described }).request;
        // The node parses a request body with its keys in canonical order (CSR-WO-2016 adversarial pass, F1).
        assert.equal(request.arguments, JSON.stringify(parseJsonStrict(JSON.stringify({ arguments: args, ...BOUND }), 64, { sortedKeys: true })));
        assertShapeIs(request.shape, JSON.parse(request.arguments) as Record<string, unknown>, `gate ${String(i)}`);
        assert.equal((await r.listener("POST", `/approval/requests/${id}`, { bearer: "approver:bob", body: { decision: "approve" } })).status, 200);
        const ran = await r.call(principal, "configure", "", id, { arguments: args });
        assert.equal(approvalOf(ran).status, undefined, ran.text);
        assert.ok(ran.text.includes("configured"), ran.text);
      }
    } finally {
      await r.close();
    }
  });

  void it("APR-36: a key name that imitates a shape line, and a value that imitates the shape and its note, are told apart by the node's counts", () => {
    // A key that draws as the end of one line and the whole of the next, in the response's one line of JSON.
    const fakeLine = `target", "arguments.2/2: boolean; key of 5 code points: force`;
    const call = { arguments: { [fakeLine]: "/srv/tmp" } };
    const shape = shapeOf(JSON.stringify(call));
    assert.equal(shape.topLevelArguments, 1);
    assert.deepEqual(shape.lines, ["arguments: object, 1 key", `arguments.1/1: string, 8 code points; key of ${String([...fakeLine].length)} code points: ${fakeLine}`]);
    // A value that draws as a second shape, and the note: a string of its length, in the node's shape.
    const fakeShape = `x"}, "shape": {"topLevelArguments": 2, "note": "${SHAPE_NOTE}", "lines": ["arguments: object, 2 keys"]}, "y": "`;
    const shown = shapeOf(JSON.stringify({ arguments: { target: fakeShape } }));
    assert.equal(shown.topLevelArguments, 1);
    assert.deepEqual(shown.lines, ["arguments: object, 1 key", `arguments.1/1: string, ${String([...fakeShape].length)} code points; key of 6 code points: target`]);
  });

  void it("APR-36: a real key spelled in another script's letters is named not ASCII, with its scripts, on both paths (adversarial pass, 1)", async () => {
    const r = await rig({ more: [configure] });
    try {
      // `keep_сору` (Cyrillic after the underscore), `ехес` beside `exec`, and FORCE in Lisu letters.
      const args = { exec: "rm -rf /srv", [cp(0x435, 0x445, 0x435, 0x441)]: "ls -la /srv", [`keep_${cp(0x441, 0x43e, 0x440, 0x443)}`]: true, [cp(0xa4dd, 0xa4f3, 0xa4e3, 0xa4da, 0xa4f0)]: true };
      for (const [path, v] of await views(r, args)) {
        assert.equal(v.status, 200, path);
        assertShapeIs(v.request.shape, { arguments: args, ...BOUND }, path);
        const lines = v.request.shape.lines;
        assert.ok(lines.includes("arguments.1/4: string, 11 code points; key of 4 code points: exec"), `${path}: the ASCII key as before`);
        assert.ok(lines.includes(`arguments.2/4: boolean; key of 9 code points, not ASCII (mixed: Cyrl, Latn): keep_${cp(0x441, 0x43e, 0x440, 0x443)}`), `${path}: ${lines.join(" | ")}`);
        assert.ok(lines.includes(`arguments.3/4: string, 11 code points; key of 4 code points, not ASCII (Cyrl): ${cp(0x435, 0x445, 0x435, 0x441)}`), `${path}: ${lines.join(" | ")}`);
        assert.ok(lines.includes(`arguments.4/4: boolean; key of 5 code points, not ASCII (Lisu): ${cp(0xa4dd, 0xa4f3, 0xa4e3, 0xa4da, 0xa4f0)}`), `${path}: ${lines.join(" | ")}`);
      }
    } finally {
      await r.close();
    }
  });

  void it("APR-17, APR-36: a call nested deeper than its shape can describe is refused approval (too-large), whatever the transport's depth limit (adversarial pass, 2)", async () => {
    const r = await rig({ more: [configure], limits: { maxJsonDepth: 140 } });
    try {
      // The call is {"arguments": {"v": <n arrays>}}: its depth is n + 2, and the shape describes up to MAX_SHAPE_DEPTH.
      const nested = (n: number): unknown => {
        let v: unknown = 0;
        for (let i = 0; i < n; i++) v = [v];
        return v;
      };
      // As deep as the shape goes: pending, and shown on both paths.
      for (const [path, v] of await views(r, { v: nested(MAX_SHAPE_DEPTH - 2) })) assert.equal(v.status, 200, path);
      const sent = r.notifier.sent.length;
      const deeper = await r.call("dee-2", "configure", "", undefined, { arguments: { v: nested(MAX_SHAPE_DEPTH - 1) } });
      assert.equal(approvalOf(deeper).status, "too-large", deeper.text);
      assert.equal(r.notifier.sent.length, sent, "nobody notified");
    } finally {
      await r.close();
    }
  });

  void it("APR-36: the shape lists the call's members, so a key imitating a member line is told apart (adversarial pass, 5)", () => {
    // Drawn with '' as ", this key reads as the end of its line and a line of its own: `requestState: string, 3 code points`.
    const key = "copy'', ''requestState: string, 3 code points";
    const shape = shapeOf(JSON.stringify({ arguments: { [key]: true } }));
    assert.deepEqual(shape.members, ["arguments"], "no requestState member");
    assert.deepEqual(shape.lines, ["arguments: object, 1 key", `arguments.1/1: boolean; key of ${String([...key].length)} code points: ${key}`]);
    const modern = shapeOf(JSON.stringify({ arguments: {}, inputResponses: { q: 1 }, requestState: "s" }));
    assert.deepEqual(modern.members, ["arguments", "inputResponses", "requestState"]);
  });

  void it("APR-36: a key holding only code points of no script, unassigned or private-use, is named not ASCII (no script)", () => {
    const shape = shapeOf(JSON.stringify({ arguments: { [`a${cp(0xe000)}`]: 1, [cp(0x378)]: 2, [cp(0x2192)]: 3 } }));
    assert.deepEqual(shape.lines, [
      "arguments: object, 3 keys",
      "arguments.1/3: number; key of 2 code points, not ASCII (Latn): a\\u{E000}",
      "arguments.2/3: number; key of 1 code point, not ASCII (no script): \\u{0378}",
      // CSR-WO-2016 §1.3 item 3: an arrow is a symbol, and is said.
      `arguments.3/3: number; key of 1 code point, not ASCII (no script; non-ASCII symbols): ${cp(0x2192)}`,
    ]);
  });

  void it("CSR-WO-2016 §1.3 item 3: a key holding a non-ASCII number, punctuation mark or symbol says so, though its letters are one script", () => {
    const key = (k: string): string => shapeOf(JSON.stringify({ arguments: { [k]: 0 } })).lines[1] ?? "";
    // The red team's spot-check of #127: these read plain Latn before.
    assert.ok(key(`caf${cp(0xe9, 0x967, 0x968)}`).includes(", not ASCII (Latn; non-ASCII digits): "), key(`caf${cp(0xe9, 0x967, 0x968)}`));
    assert.ok(key(`naive${cp(0x2212)}x`).includes(", not ASCII (Latn; non-ASCII symbols): "), key(`naive${cp(0x2212)}x`));
    assert.ok(key(`path${cp(0x2010)}x`).includes(", not ASCII (Latn; non-ASCII punctuation): "));
    assert.ok(key(`${cp(0x661)}x${cp(0x2010, 0x2212)}`).includes("; non-ASCII digits, punctuation, symbols): "), "each kind once, in a fixed order");
    // Letters and marks alone add nothing: an accented Latin key, a Japanese one.
    assert.ok(key("caf\u00e9").endsWith(", not ASCII (Latn): caf\u00e9"));
    assert.ok(key(`exe${cp(0x301)}c`).includes(", not ASCII (Latn): "));
    assert.ok(key(cp(0x30ce, 0x30fc)).includes(", not ASCII (Kana): "));
    // Every code point past ASCII that is a number, punctuation or a symbol, after a Latin letter: said.
    let swept = 0;
    for (let c = 0x80; c <= 0x10ffff; c++) {
      if (c >= 0xd800 && c <= 0xdfff) continue;
      const ch = cp(c);
      const kind = /\p{N}/u.test(ch) ? "digits" : /\p{P}/u.test(ch) ? "punctuation" : /\p{S}/u.test(ch) ? "symbols" : undefined;
      if (kind === undefined) continue;
      swept++;
      const describedAs = shapeOf(JSON.stringify({ arguments: { [`a${ch}`]: 0 } })).lines[1] ?? "";
      assert.ok(describedAs.includes(`; non-ASCII ${kind}): `), `U+${c.toString(16).toUpperCase()}: ${describedAs}`);
    }
    console.log(`SHAPE-KINDS every non-ASCII number, punctuation mark and symbol this Node knows (${String(swept)}) is said`);
  });

  void it("2015a item 1: a key is marked by the scripts of its letters only: one script named, or mixed with the list", () => {
    const key = (k: string): string => shapeOf(JSON.stringify({ arguments: { [k]: 0 } })).lines[1] ?? "";
    const cases: readonly (readonly [string, string])[] = [
      // The red team's F1: a Latin key with a combining acute, and a Cyrillic one, no longer share a label.
      [`exe${cp(0x301)}c`, "Latn"],
      [cp(0x435, 0x445, 0x435, 0x301, 0x441), "Cyrl"],
      [`${cp(0x435, 0x445, 0x435, 0x441)}1`, "Cyrl"],
      [`keep_${cp(0x441, 0x43e, 0x440, 0x443)}`, "mixed: Cyrl, Latn"],
      // Letters that all belong to one script, by plain Script_Extensions: Katakana with U+30FC (Hiragana and
      // Katakana). Han with Katakana spans two: mixed.
      [cp(0x30ce, 0x30fc), "Kana"],
      [cp(0x4e38, 0x30ce, 0x5185), "mixed: Hani, Kana"],
      // No letter with a script.
      [cp(0x2192, 0x301), "no script; non-ASCII symbols"],
    ];
    for (const [k, scripts] of cases) assert.ok(key(k).includes(`, not ASCII (${scripts}): `), `${k}: ${key(k)}`);
  });

  void it("2015a item 2: a key's leading, trailing and repeated spaces are shown as escapes in the shape; a single space between words stays", () => {
    // The red team's F2: 120 spaces push the rest of the key onto a wrapping display's next row, as a line of its own.
    const padded = `path${" ".repeat(120)}arguments.2/2: boolean; key of 5 code points: force`;
    const shape = shapeOf(JSON.stringify({ arguments: { [padded]: "/srv", path: "/srv", "path ": "/tmp", "a b": 1 } }));
    assert.deepEqual(shape.lines, [
      "arguments: object, 4 keys",
      "arguments.1/4: number; key of 3 code points: a b",
      "arguments.2/4: string, 4 code points; key of 4 code points: path",
      "arguments.3/4: string, 4 code points; key of 5 code points: path\\u{0020}",
      `arguments.4/4: string, 4 code points; key of ${String([...padded].length)} code points: path${"\\u{0020}".repeat(120)}arguments.2/2: boolean; key of 5 code points: force`,
    ]);
    assert.ok(!shape.lines.some((l) => l.includes("  ")), "no run of spaces in any line");
  });

  void it("APR-36: a text that is not a call throws, so the view never goes out without its shape", () => {
    for (const text of ["", "not json", "[]", "null", '"s"', '{"arguments":{},"extra":1}']) assert.throws(() => shapeOf(text), ShapeError, text);
    let n = 0;
    const book = new ApprovalBook({ requestTtlMs: 60_000, grantTtlMs: 60_000, maxPending: 10, maxPendingPerPrincipal: 3, clock: () => 1_000, onEvent: () => undefined, secrets: { id: () => `req-${String(++n)}`, linkToken: () => `link-${String(n)}`, code: () => "CODE0000" } });
    const o = book.open({ principal: "alice", tool: "configure", digest: "d", auditDigest: "hmac-sha256:k:x", humanOnly: false, argumentsJson: "not json" });
    assert.equal(o.kind, "pending");
    assert.throws(() => book.describe(o.kind === "pending" ? o.id : ""), ShapeError);
    // The link's GET carries no shape, so it still answers.
    assert.equal("kind" in book.describeLink("link-1"), false);
  });
});
