// The shape of a call, as the node states it (CSR-WO-2015; approval/RULES.md APR-36). `visible()` decides code
// points, not glyphs: two raw code points can draw one `"` (U+2032 twice, ASCII `''`), and a word of one script
// can draw a whole key, so an approver who reads JSON structure from glyphs can be shown a field that is not
// there. The shape is that structure in words and numbers only the node writes: every value in the call, at
// every depth, with its type and length, every object's key count, and each key's own length before its name.
// A key forged inside a string value is then a string of some length, whatever any font draws.

import { letterScripts, visible } from "./visible.ts";

/** What the approver reads beside the caller's arguments. The node writes all of it except the key names,
 *  which are shown through `visible()`, each last on its line. */
export interface Shape {
  /** The number of keys in the call's `arguments`: the first thing to check. */
  readonly topLevelArguments: number;
  /** The call's own members, by the names the transport writes: a line naming another is not the node's. */
  readonly members: readonly string[];
  readonly note: string;
  /** One line per value in the call, depth first, each object's keys in the order its handler iterates them. */
  readonly lines: readonly string[];
}

export const SHAPE_NOTE = "The shape is the call's structure, read by the node from the call the grant binds. The arguments text below it is the caller's, shown escaped. Where the two seem to differ, the shape is right.";

/** The call's own members, in canonical order. The transport writes these names (`transport/dispatch.ts`), never
 *  the caller: everything a handler receives that the caller chose (APR-37). */
const MEMBERS: readonly string[] = ["arguments", "clientCapabilities", "inputResponses", "protocolVersion", "requestState"];

/** Not a call the transport writes: only a direct `ApprovalBook` caller can hand one over. */
export class ShapeError extends Error {
  override name = "ShapeError";
}

/** The deepest call the shape describes. Each line names its whole path, so the view grows with depth times values:
 *  bounded here. The gate refuses a deeper call as `too-large` (APR-17), whatever the transport's `maxJsonDepth`,
 *  so an approver is never asked about a call that cannot be shown (CSR-WO-2015 adversarial pass, 2). */
export const MAX_SHAPE_DEPTH = 128;

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;
const codePoints = (s: string): string => plural([...s].length, "code point", "code points");

/** An object's keys in the order its handler iterates them (CSR-WO-2016a item 1, the external red team's F1 on #130):
 *  the transport's parse builds every object in code-unit order (APR-2), and JavaScript iterates an object's
 *  array-index keys first, numerically, then the rest in the order they were made. So `2` comes before `10`, as in
 *  the handler and in the approver's text; the digest is `canonicalJson`'s, unchanged. */
const keysOf = (o: object): string[] => Object.keys(Object.fromEntries(Object.keys(o).sort().map((k) => [k, 0])));

/** A key as the line ends: its length, and, if it is not ASCII, the scripts of its letters, node-written, so a real
 *  key spelled in look-alike letters of another script (Cyrillic `ехес` for `exec`) is told from the honest one by
 *  more than its sort position (CSR-WO-2015 adversarial pass, 1; CSR-WO-2015a item 1). Then the key itself, last. */
function describeKey(key: string): string {
  const ascii = /^\p{ASCII}*$/u.test(key);
  const marked = ascii ? "" : `, not ASCII (${letterScripts(key)}${nonAsciiKinds(key)})`;
  return `; key of ${codePoints(key)}${marked}: ${spaced(visible(key))}`;
}

/** The kinds of code point beside letters that a key's scripts do not name, each said when the key holds one outside
 *  ASCII: a number (`N`, as Devanagari U+0967), punctuation (`P`, as U+2010) or a symbol (`S`, as U+2212). A key's
 *  scripts are those of its letters only (CSR-WO-2015a item 1), so `café` with Devanagari digits, or `naive` with a
 *  minus sign, read plain `Latn` without this (CSR-WO-2016 §1.3 item 3, the external red team's spot-check of #127). */
const KINDS: readonly (readonly [string, RegExp])[] = [
  ["digits", /\p{N}/u],
  ["punctuation", /\p{P}/u],
  ["symbols", /\p{S}/u],
];
function nonAsciiKinds(key: string): string {
  const outside = [...key].filter((c) => (c.codePointAt(0) ?? 0) > 0x7f);
  const found = KINDS.filter(([, kind]) => outside.some((c) => kind.test(c))).map(([word]) => word);
  return found.length === 0 ? "" : `; non-ASCII ${found.join(", ")}`;
}

/** CSR-WO-2015a item 2 (the external red team's F2): a key's leading and trailing spaces, and every space in a run of
 *  two or more, shown as `\u{0020}`, so padding cannot push a fake line onto a wrapping display's next row, and
 *  `"path "` is told from `"path"` by more than a count. A single space between words stays. The shape's own
 *  rendering only: `visible()` and the `arguments` text are unchanged. */
const spaced = (shown: string): string => shown.replace(/^ +| +$| {2,}/g, (run) => "\\u{0020}".repeat(run.length));

function describeValue(v: unknown): string {
  if (typeof v === "string") return `string, ${codePoints(v)}`;
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (v === null) return "null";
  if (Array.isArray(v)) return `array, ${plural(v.length, "element", "elements")}`;
  if (typeof v === "object") return `object, ${plural(keysOf(v).length, "key", "keys")}`;
  throw new ShapeError(`not a JSON value: ${typeof v}`);
}

/**
 * The shape of `argumentsJson`, the text the book holds for the approver: `JSON.stringify` of the call whose
 * canonical digest the grant binds. Parsed here, never taken from `visible()`'s output. Throws ShapeError if
 * the text is not a call object, so a view never goes out without its shape.
 */
export function shapeOf(argumentsJson: string): Shape {
  let call: unknown;
  try {
    call = JSON.parse(argumentsJson);
  } catch {
    throw new ShapeError("the call does not parse");
  }
  if (typeof call !== "object" || call === null || Array.isArray(call)) throw new ShapeError("the call is not an object");
  const members = keysOf(call);
  const stray = members.find((k) => !MEMBERS.includes(k));
  if (stray !== undefined) throw new ShapeError("the call has a member the transport does not write");
  const record = call as Record<string, unknown>;
  const args = record["arguments"];
  const lines: string[] = [];
  const present = MEMBERS.filter((m) => members.includes(m));
  // Depth first, with an explicit stack: no nesting depth can overflow the call stack.
  const stack: { path: string; depth: number; value: unknown; key?: string }[] = present
    .map((m) => ({ path: m, depth: 1, value: record[m] }))
    .reverse();
  for (let item = stack.pop(); item !== undefined; item = stack.pop()) {
    const { path, depth, value, key } = item;
    if (depth > MAX_SHAPE_DEPTH) throw new ShapeError(`the call is nested deeper than ${String(MAX_SHAPE_DEPTH)}`);
    lines.push(`${path}: ${describeValue(value)}${key === undefined ? "" : describeKey(key)}`);
    if (Array.isArray(value)) {
      const n = value.length;
      for (let i = n - 1; i >= 0; i--) stack.push({ path: `${path}[${String(i + 1)}/${String(n)}]`, depth: depth + 1, value: value[i] as unknown });
    } else if (typeof value === "object" && value !== null) {
      const keys = keysOf(value);
      const o = value as Record<string, unknown>;
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i] ?? "";
        stack.push({ path: `${path}.${String(i + 1)}/${String(keys.length)}`, depth: depth + 1, value: o[k], key: k });
      }
    }
  }
  const topLevelArguments = typeof args === "object" && args !== null && !Array.isArray(args) ? keysOf(args).length : 0;
  return Object.freeze({ topLevelArguments, members: Object.freeze(present), note: SHAPE_NOTE, lines: Object.freeze(lines) });
}
