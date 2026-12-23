// Resources, resource templates and prompts as the transport serves them (CSR-WO-2009; SPEC-MAP RS-*,
// PR-*; transport/RESOURCES.md TR-1…TR-9). This module owns the one new parsing surface: a resource
// template's URI. It parses a template when the node is built, and matches, decodes and checks a
// requested URI before any handler sees a value from it. It also checks prompt arguments, and holds
// the static prompt helper.
//
// The template grammar, as built (RFC 6570 level 1 only, TR-1…TR-4):
//   template   = literal *( "{" varname "}" literal )     at least one variable
//   varname    = 1*64( ALPHA / DIGIT / "_" )
//   literal    = any characters but "{" and "}"; only the first and last may be empty, so two
//                variables always have a literal between them
// Any operator (+ # . / ; ? &), modifier (:n, *), list (a,b), unclosed or stray brace, repeated
// variable, or variable the pinned `variables` does not declare refuses the template at build.

import { isPlainObject } from "./jsonrpc.ts";
import type { PromptArgument } from "../pinning/manifest.ts";

export class TemplateError extends Error {
  override name = "TemplateError";
}

const VARIABLE = /^[A-Za-z0-9_]{1,64}$/;

/** A parsed template: literals[0] var[0] literals[1] … var[n-1] literals[n]. */
export interface ParsedTemplate {
  readonly literals: readonly string[];
  readonly names: readonly string[];
}

/** TR-1, TR-2: parses a level-1 template, refusing everything else. `declared` is the pinned
 *  variables' names; the template must use exactly those, each once. */
export function parseTemplate(template: string, declared: readonly string[]): ParsedTemplate {
  const literals: string[] = [];
  const names: string[] = [];
  let literal = "";
  for (let i = 0; i < template.length; i++) {
    const c = template[i] as string;
    if (c === "}") throw new TemplateError("a } with no { before it");
    if (c !== "{") {
      literal += c;
      continue;
    }
    const close = template.indexOf("}", i + 1);
    if (close < 0) throw new TemplateError("a { with no } after it");
    const expression = template.slice(i + 1, close);
    if (!VARIABLE.test(expression)) throw new TemplateError("only RFC 6570 level 1 is supported: {name}, with no operator (+ # . / ; ? &), no modifier (:n, *) and no list");
    if (names.length > 0 && literal === "") throw new TemplateError("two variables with no literal between them cannot be split");
    if (names.includes(expression)) throw new TemplateError(`the variable ${expression} appears twice`);
    literals.push(literal);
    names.push(expression);
    literal = "";
    i = close;
  }
  literals.push(literal);
  if (names.length === 0) throw new TemplateError("a template with no variable is a resource, not a template");
  // N3: a literal `.` or `..` segment (each variable stood in by a letter) can never be read, since such a
  // URI is refused before matching (hasDotSegment).
  if (hasDotSegment(literals.join("x"))) throw new TemplateError("a literal holds a . or .. path segment, so no URI could ever reach the template");
  const want = [...declared].sort();
  if (JSON.stringify([...names].sort()) !== JSON.stringify(want)) throw new TemplateError("the template's variables are not exactly the pinned variables");
  return Object.freeze({ literals: Object.freeze(literals), names: Object.freeze(names) });
}

/** TR-3: the raw span of each variable, or undefined when the URI does not have the template's
 *  shape. The literal parts must match exactly; each variable takes the shortest span up to the next
 *  literal (the last, when the template ends with it, takes the rest); the URI must end exactly there. */
export function matchShape(t: ParsedTemplate, uri: string): string[] | undefined {
  const first = t.literals[0] ?? "";
  if (!uri.startsWith(first)) return undefined;
  let pos = first.length;
  const raw: string[] = [];
  for (let k = 0; k < t.names.length; k++) {
    const next = t.literals[k + 1] ?? "";
    const end = next === "" ? uri.length : uri.indexOf(next, pos);
    if (end < 0) return undefined;
    raw.push(uri.slice(pos, end));
    pos = end + next.length;
  }
  return pos === uri.length ? raw : undefined;
}

const UNRESERVED = /^[A-Za-z0-9\-._~]$/;

/** RFC 6570 simple string expansion of one value: each unreserved ASCII character as it is, every
 *  other UTF-8 byte as %XX in upper case. */
export function expandValue(value: string): string {
  let out = "";
  for (const byte of Buffer.from(value, "utf8")) {
    const c = String.fromCharCode(byte);
    out += byte < 0x80 && UNRESERVED.test(c) ? c : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** TR-4: a raw span percent-decoded once, or undefined. Refused: a `%` not followed by two hex digits,
 *  a character outside ASCII, bytes that are not UTF-8 (an overlong form among them), and any spelling
 *  that is not the one expansion of its value: a lower-case escape, an escaped unreserved character, a
 *  reserved character left raw. So one value has one accepted spelling. */
export function decodeValue(raw: string): string | undefined {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c === 0x25) {
      const hex = raw.slice(i + 1, i + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) return undefined;
      bytes.push(Number.parseInt(hex, 16));
      i += 2;
    } else if (c < 0x80) bytes.push(c);
    else return undefined;
  }
  let value: string;
  try {
    value = UTF8.decode(Uint8Array.from(bytes));
  } catch {
    return undefined;
  }
  return expandValue(value) === raw ? value : undefined;
}

/** Format, control, and line and paragraph separator characters: NUL and every other C0 and C1
 *  control, DEL, bidi overrides and zero-width marks, U+2028 and U+2029. */
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** A refusal by the fixed list: the audit row's check name, and the reason (naming the class, never the
 *  value). */
export interface FixedRefusal {
  check: "empty" | "fixed-refusal";
  reason: string;
}

const fixed = (reason: string): FixedRefusal => ({ check: "fixed-refusal", reason });

/** TR-5, the fixed refusal list: what a decoded variable may never be or contain, whatever its pinned
 *  pattern says. An operator cannot loosen it, and a port must not (PORTING.md). The empty value is on it
 *  (R2-prime): with it refused, every value is non-empty, not a single dot and holds no double dot, so it
 *  contains a character that is not a dot, and no concatenation of values and literal dots, through any
 *  separator, can form a dot segment (RESOURCES.md TR-5). */
export function fixedRefusal(value: string): FixedRefusal | undefined {
  if (value === "") return { check: "empty", reason: "an empty value: beside literal dots, empty values compose a dot segment" };
  if (value.includes("/")) return fixed("a path separator (/)");
  if (value.includes("\\")) return fixed("a path separator (\\)");
  if (value === "." || value.includes("..")) return fixed("a dot segment");
  if (value.includes("%")) return fixed("a percent sign: an encoding inside the value (a double encoding)");
  if (CONTROL.test(value)) return fixed("NUL, a control, format or line-separator character");
  return undefined;
}

/** The pattern a variable is checked against: the pinned one, anchored whole-value. The group keeps an
 *  alternation inside the anchors (`a|b` becomes `^(?:a|b)$`, never `^a|b$`). */
export function anchoredPattern(pattern: string): string {
  return `^(?:${pattern})$`;
}

/** The longest escaped spelling of one code point: four UTF-8 bytes, each %XX (TR-3, TR-6). */
export const MAX_ESCAPED_CHARS_PER_CODE_POINT = 12;

/** The arguments object a handler receives: own members only, and no prototype, so a handler that
 *  reads an absent optional name (`args.constructor`, `args.toString`) gets undefined, never an
 *  inherited function (adversarial pass F7). */
export const handlerArgs = (entries: Iterable<readonly [string, string]>): Record<string, string> => Object.setPrototypeOf(Object.fromEntries(entries), null) as Record<string, string>;

/** R2 (the external red team, 2026-12-04): true when the URI's path (after the scheme, before any `?` or
 *  `#`) has a segment that is exactly `.` or `..`, and such a URI is refused before any template is
 *  matched. Defence in depth only, NOT the guarantee: a handler composes from variables, not from the
 *  URI's path, and empty values once composed `..` through other separators, a query or a fragment
 *  (R2-prime). The guarantee is the fixed list's empty-value rule (fixedRefusal, TR-5). */
export function hasDotSegment(uri: string): boolean {
  const afterScheme = uri.slice(uri.indexOf(":") + 1);
  const end = afterScheme.search(/[?#]/);
  const path = end < 0 ? afterScheme : afterScheme.slice(0, end);
  return path.split("/").some((segment) => segment === "." || segment === "..");
}

/** R1: every string in a request's input responses, wherever it sits. A handler may build a path or host
 *  from any of them, so a refused sink is checked against them all. Bounded by the request's own
 *  parse depth. Walked only by responseMatcher, once, over the core's copy (N1, N2). */
export function stringLeaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringLeaves);
  if (isPlainObject(value)) return Object.values(value).flatMap(stringLeaves);
  return [];
}

/** N1, N2: whether any non-empty string of a request's input responses occurs in a sink. The responses are
 *  walked once, when the matcher is built (on a primitive's first refused reach, never for a tool), and each
 *  sink is then checked whichever way is cheaper: every distinct leaf against the sink, or every window of
 *  the sink whose length is some leaf's length against the set of leaves. So one refused reach costs at most
 *  min(leaves, sink length × distinct leaf lengths), never a fresh walk. */
export function responseMatcher(inputResponses: unknown): (sink: string) => boolean {
  const leaves = new Set(stringLeaves(inputResponses).filter((v) => v !== ""));
  const list = [...leaves];
  const lengths = [...new Set(list.map((v) => v.length))].sort((a, b) => a - b);
  return (sink: string): boolean => {
    if (list.length === 0) return false;
    let windows = 0;
    for (const k of lengths) if (k <= sink.length) windows += sink.length - k + 1;
    if (list.length <= windows) return list.some((v) => sink.includes(v));
    for (const k of lengths) {
      for (let i = 0; i + k <= sink.length; i++) if (leaves.has(sink.slice(i, i + k))) return true;
    }
    return false;
  };
}

/** A value's length in characters: code points, as A3 counts them, not UTF-16 code units. */
export const characters = (value: string): number => [...value].length;

/** TR-7: checks prompts/get's `arguments` against the pinned declarations. Returns the arguments as an
 *  object of strings, or the reason they are refused, naming the pinned argument key and never a value
 *  or an undeclared key (which is a caller value). */
export function checkPromptArguments(given: unknown, declared: readonly PromptArgument[], maxBytes: number): { ok: true; args: Record<string, string> } | { ok: false; why: string } {
  if (given === undefined) given = {};
  if (!isPlainObject(given)) return { ok: false, why: "arguments must be an object of strings" };
  const names = new Set(declared.map((a) => a.name));
  // Collected, then built by Object.fromEntries: an argument named `__proto__` is a member, not a prototype.
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(given)) {
    if (!names.has(key)) return { ok: false, why: "an argument the prompt does not declare" };
    if (typeof value !== "string") return { ok: false, why: `the argument ${key} must be a string` };
    if (Buffer.byteLength(value, "utf8") > maxBytes) return { ok: false, why: `the argument ${key} is longer than ${String(maxBytes)} bytes` };
    entries.push([key, value]);
  }
  const args = handlerArgs(entries);
  for (const a of declared) {
    if (a.required && !Object.hasOwn(args, a.name)) return { ok: false, why: `the required argument ${a.name} is missing` };
  }
  return { ok: true, args };
}

const PLACEHOLDER = /\{\{([A-Za-z0-9_]{1,64})\}\}/g;

/** TR-8: substitutes `{{name}}` in a text with the argument of that name, literally and in one pass.
 *  A value is never scanned again, so a value containing `{{other}}` stays as written, and a
 *  replacement pattern such as `$&` in a value is text (the replacer is a function). A placeholder
 *  naming no given argument is left as it is. */
export function substitute(text: string, args: Readonly<Record<string, string>>): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => (Object.hasOwn(args, name) ? (args[name] as string) : whole));
}

/** The static prompt helper (CSR-WO-2009 §1.8): a prompt handler that returns fixed messages, with
 *  `{{name}}` placeholders in their text parts filled from the arguments by `substitute`. Image and
 *  embedded-resource parts are returned as they are. */
export function staticPrompt(messages: readonly { role: "user" | "assistant"; content: Record<string, unknown> & { type: string } }[]) {
  const fixed = structuredClone(messages);
  return (args: Record<string, string>) =>
    Promise.resolve({
      messages: fixed.map((m) => ({ role: m.role, content: m.content.type === "text" && typeof m.content["text"] === "string" ? { ...m.content, text: substitute(m.content["text"], args) } : structuredClone(m.content) })),
    });
}
