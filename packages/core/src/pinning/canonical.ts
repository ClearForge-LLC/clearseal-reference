// The canonical form, version 3 (docs/canonical-form.md; version 1 ratified 2026-09-26, version 2
// the gate's ruling of 2026-12-03: resources, resource templates and prompts, A11–A13; version 3 the
// gate's G3 of 2026-12-17: svc: entries judged by systemd's unit-name set, A14). The ONE
// canonicalizer: the pin side and the verify side (-1001) both import it; no copy of its logic
// exists anywhere else (N1). It is written from the specification, rule by rule. The rule ids
// (A1…A14) in comments and in every refusal point back to that text.
//
// It owns the bytes it hashes: the JCS layer (RFC 8785) is implemented here, with no
// dependency. Only two platform facilities are used, and both are the definitions JCS itself
// defers to:
// - String(number), which is ECMAScript's Number::toString;
// - the default Array sort, which compares UTF-16 code units.
//
// The vectors in packages/core/test/vectors/canonical-v3.json come from an independent Python
// oracle. This file is checked against them and never writes them (N3).

import { createHash } from "node:crypto";

import { CAPABILITY_CLASSES, GATE_READ_FIELDS, PINNED_FIELDS } from "../capability/fields.ts";
import { matchesOwn } from "../containment/own.ts";
import { JsonParseError, parseJsonStrict } from "../transport/json.ts";

export const CANONICAL_FORM_VERSION = 3;

/** The largest accepted magnitude (A2): 2^53 − 1. */
const MAX_MAGNITUDE = Number.MAX_SAFE_INTEGER;

/** A1: an input nested deeper than 512 objects and arrays, counted together, is refused, on the
 *  text path and the value path alike. */
const MAX_NESTING = 512;

/** Every refusal the specification defines. `rule` names the rule that refuses. */
export class CanonicalRefusal extends Error {
  override name = "CanonicalRefusal";
  readonly rule: string;
  constructor(rule: string, message: string) {
    super(`${rule}: ${message}`);
    this.rule = rule;
  }
}

const refuse = (rule: string, message: string): never => {
  throw new CanonicalRefusal(rule, message);
};

// ---------------------------------------------------------------------------------------------
// A3 — strings are their code points as given, with no normalization. An unpaired surrogate is
// refused, and so is a string whose first code point is U+FEFF.

function checkString(s: string): void {
  if (s.charCodeAt(0) === 0xfeff) refuse("A3", "a string begins with U+FEFF");
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = s.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) refuse("A3", "a lone surrogate");
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) {
      refuse("A3", "a lone surrogate");
    }
  }
}

// ---------------------------------------------------------------------------------------------
// A1 — RFC 8785. The serialization of strings: `"` and `\` escaped; U+0008, U+0009, U+000A, U+000C
// and U+000D as \b \t \n \f \r; every other code point below U+0020 as \u00 and two lower-case hex
// digits; everything else as is.

const SHORT_ESCAPES: Readonly<Record<number, string>> = { 0x08: "\\b", 0x09: "\\t", 0x0a: "\\n", 0x0c: "\\f", 0x0d: "\\r", 0x22: '\\"', 0x5c: "\\\\" };

function serializeString(s: string): string {
  checkString(s);
  let out = '"';
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x20 && c !== 0x22 && c !== 0x5c) continue;
    out += s.slice(start, i) + (SHORT_ESCAPES[c] ?? `\\u${c.toString(16).padStart(4, "0")}`);
    start = i + 1;
  }
  return `${out}${s.slice(start)}"`;
}

// A2 — numbers by ECMAScript Number::toString (JCS's serialization of numbers). NaN, the
// infinities, negative zero, and any magnitude over 2^53 − 1 are refused. Every double that large
// is an integer, so this is the prior's integer bound, and JCS's positive-exponent form never
// appears.
function serializeNumber(n: number): string {
  if (!Number.isFinite(n)) refuse("A2", "NaN or an infinity");
  if (Object.is(n, -0)) refuse("A2", "negative zero");
  if (Math.abs(n) > MAX_MAGNITUDE) refuse("A2", "a magnitude over 2^53 - 1");
  return String(n);
}

function isPlainObject(v: object): boolean {
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** The members of a plain object, each read once from its property descriptor. Only enumerable,
 *  string-keyed data properties can be JSON members: an accessor, a symbol key or a non-enumerable
 *  property is refused, never skipped, so that no value reaches the hash other than the ones
 *  serialized. */
function dataMembers(v: object): [string, unknown][] {
  const out: [string, unknown][] = [];
  for (const key of Reflect.ownKeys(v)) {
    const d = Reflect.getOwnPropertyDescriptor(v, key);
    if (typeof key !== "string" || d === undefined || d.enumerable !== true || !("value" in d)) return refuse("A1", "only enumerable data members with string names are JSON");
    out.push([key, d.value]);
  }
  return out;
}

/** The elements of an array, each read once; an array carrying anything besides its elements and
 *  its length, or a hole, is refused. */
function dataElements(v: unknown[]): unknown[] {
  const keys = Reflect.ownKeys(v);
  if (keys.length !== v.length + 1) refuse("A1", "an array with a hole or an extra property is not JSON");
  const out: unknown[] = [];
  for (let i = 0; i < v.length; i++) {
    const d = Reflect.getOwnPropertyDescriptor(v, String(i));
    if (d === undefined || !("value" in d)) return refuse("A8", "an array hole is not a JSON value");
    out.push(d.value);
  }
  return out;
}

function serialize(v: unknown, depth = 0): string {
  if (v === null) return "null";
  if (v === true) return "true";
  if (v === false) return "false";
  if (typeof v === "number") return serializeNumber(v);
  if (typeof v === "string") return serializeString(v);
  if (typeof v === "object" && depth >= MAX_NESTING) refuse("A1", `nested deeper than ${String(MAX_NESTING)}`);
  if (Array.isArray(v)) return `[${dataElements(v).map((x) => serialize(x, depth + 1)).join(",")}]`;
  if (typeof v === "object" && isPlainObject(v)) {
    // A1: members ordered by their names as UTF-16 code units, which is how < compares strings.
    const members = dataMembers(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const parts: string[] = [];
    for (const [name, value] of members) {
      // A8: a member whose value is not a JSON value is refused, never dropped.
      if (value === undefined) refuse("A8", `member "${name}" has no JSON value`);
      parts.push(`${serializeString(name)}:${serialize(value, depth + 1)}`);
    }
    return `{${parts.join(",")}}`;
  }
  return refuse("A1", `a ${typeof v} is not a JSON value`);
}

/** A1–A3: the canonical JSON text of a value (JCS). */
export function canonicalJson(value: unknown): string {
  return serialize(value);
}

/** A1–A3: the canonical bytes of a value, UTF-8. */
export function canonicalBytes(value: unknown): Buffer {
  return Buffer.from(serialize(value), "utf8");
}

/** Parses JSON text for canonicalization. A duplicate key is refused (A1); so is a lone
 *  surrogate escape (A3) and a number out of the double range (A2). Negative zero survives
 *  parsing as -0, so serialization refuses it (A2). */
export function parseCanonicalJson(text: string): unknown {
  try {
    return parseJsonStrict(text, MAX_NESTING);
  } catch (err) {
    if (!(err instanceof JsonParseError)) throw err;
    if (err.kind === "duplicate-key") return refuse("A1", "a duplicate key");
    if (err.kind === "lone-surrogate") return refuse("A3", "a lone surrogate");
    if (err.message.startsWith("number out of range")) return refuse("A2", "a number out of range");
    return refuse("A1", `not JSON text (${err.kind})`);
  }
}

// ---------------------------------------------------------------------------------------------
// A4 — the top-level description, and only it:
// 1. CR LF, then CR, become LF;
// 2. each line's trailing run of U+0020, U+0009, U+000C or U+000B is removed;
// 3. leading and trailing LF are removed.
// The trailing run is found by a scan from the line's end, not a regular expression, so a
// long run of spaces followed by other text costs linear time.

const LINE_TRAILING = new Set([0x20, 0x09, 0x0c, 0x0b]);

export function normalizeDescription(description: string): string {
  checkString(description);
  const lines = description.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const stripped = lines.map((line) => {
    let end = line.length;
    while (end > 0 && LINE_TRAILING.has(line.charCodeAt(end - 1))) end--;
    return line.slice(0, end);
  });
  const text = stripped.join("\n");
  let start = 0;
  let end = text.length;
  while (start < end && text.charCodeAt(start) === 0x0a) start++;
  while (end > start && text.charCodeAt(end - 1) === 0x0a) end--;
  return text.slice(start, end);
}

// ---------------------------------------------------------------------------------------------
// A5 — a tool name must match the whole of [a-z0-9][a-z0-9._-]{0,63}; it is refused, never
// rewritten. No m flag, so $ is the end of the string only (never "before a final newline").

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function checkToolName(name: unknown): string {
  if (typeof name !== "string" || !NAME.test(name)) return refuse("A5", "a tool name outside [a-z0-9][a-z0-9._-]{0,63}");
  return name;
}

// ---------------------------------------------------------------------------------------------
// A7 — a set-valued field: its distinct strings in UTF-16 order, case preserved, or null.

export function canonicalSet(value: unknown): string[] | null {
  if (value === null) return null;
  if (!Array.isArray(value)) return refuse("A7", "a set must be an array of strings or null");
  const members = new Set<string>();
  for (let i = 0; i < value.length; i++) {
    const member: unknown = value[i];
    if (typeof member !== "string") return refuse("A7", "a set must be an array of strings or null");
    checkString(member);
    members.add(member);
  }
  return [...members].sort();
}

// ---------------------------------------------------------------------------------------------
// A14 (version 3) — an svc: entry names exactly one systemd service: a prefix, an optional @instance, and the
// `.service` suffix, in systemd's unit-name characters (ASCII letters of either case, digits, `:`, `_`, `.`,
// `\`, `-`, and `@` only to open and inside an instance), at most 255 characters, and never beginning with `-`.
// Every other unit type is refused: a slice's journal is every member's (journalctl matches _SYSTEMD_SLICE), and
// restarting a target, slice or socket acts on other units by systemd's own semantics (the R1 ruling, within G3).
// A bare template (`x@.service`) names no unit and is refused. No glob character, white space, slash or
// non-ASCII character can pass, so systemctl and journalctl take the name verbatim (measured on systemd 259:
// each accepted spelling is its own Id; 256 characters, an unknown suffix or no suffix is rewritten, never
// refused).

// The unit-name grammar (A14), the one copy, reached only through isUnitName. Module-private (R1): no other code
// can hold the object, so none can recompile it. Freezing would not stop that: measured on Node 24,
// RegExp.prototype.compile on a frozen pattern replaces the pattern before it throws.
const UNIT_NAME = /^(?!-)[A-Za-z0-9:_.\\-]+(?:@[A-Za-z0-9:_.\\@-]+)?\.service$/;
/** The longest unit name systemd takes verbatim (A14; measured). */
export const UNIT_NAME_MAX = 255;

/** Does `name` satisfy A14? Matched through RegExp.prototype.exec as captured at load, never a replaced `test` or
 *  `exec`, since the systemd binding checks a name with it right before a spawn (SYS-1, SYS-13). */
export function isUnitName(name: string): boolean {
  return typeof name === "string" && name.length <= UNIT_NAME_MAX && matchesOwn(UNIT_NAME, name);
}

/** A14: a containment_domain is a set (A7) whose every svc: entry names one unit. */
export function canonicalDomain(value: unknown): string[] | null {
  const members = canonicalSet(value);
  for (const m of members ?? []) {
    if (m.startsWith("svc:") && !isUnitName(m.slice(4))) refuse("A14", "an svc: entry outside the unit-name grammar");
  }
  return members;
}

// ---------------------------------------------------------------------------------------------
// A6, A8 — a pinned object's field set. Every field is present (null where it does not apply); a
// missing field or an extra one is refused; booleans are never coerced. The tool's ten (A6), and the
// resource's, the resource template's and the prompt's (A11–A13), each the seven capability-tag
// fields plus its own.

const CLASSES: ReadonlySet<string> = new Set(CAPABILITY_CLASSES);

/** The seven capability-tag fields (A6): the pinned tool object less the three a tool has of its own.
 *  Derived from the capability module's one list, never restated. */
export const TAG_FIELDS: readonly string[] = PINNED_FIELDS.filter((f) => f !== "name" && f !== "description" && f !== "input_schema");

/** A11: the resource's eleven hashed fields. */
export const RESOURCE_FIELDS: readonly string[] = ["uri", "name", "description", "mime_type", ...TAG_FIELDS];
/** A12: the resource template's twelve. */
export const TEMPLATE_FIELDS: readonly string[] = ["uri_template", "name", "description", "mime_type", "variables", ...TAG_FIELDS];
/** A13: the prompt's ten. */
export const PROMPT_FIELDS: readonly string[] = ["name", "description", "arguments", ...TAG_FIELDS];

function booleanField(tool: Record<string, unknown>, field: string): boolean {
  const v = tool[field];
  if (typeof v !== "boolean") refuse("A6", `${field} must be true or false`);
  return v as boolean;
}

/** A snapshot of an object's fields, read once, so a field cannot read one way when checked and
 *  another when hashed; every field of the set present (A8) and none outside it (A6). */
function fieldSnapshot(value: unknown, fields: readonly string[], what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !isPlainObject(value)) return refuse("A6", `a ${what} must be an object`);
  const t: Record<string, unknown> = Object.fromEntries(dataMembers(value));
  for (const field of fields) {
    if (!Object.hasOwn(t, field) || t[field] === undefined) refuse("A8", `the field ${field} is missing`);
  }
  const allowed = new Set(fields);
  for (const field of Object.keys(t)) {
    if (!allowed.has(field)) refuse("A6", `the field ${field} is not one of the ${what}'s ${String(fields.length)}`);
  }
  return t;
}

/** The seven capability-tag fields of a snapshot, checked and canonical (A5–A8). */
function tagMembers(t: Record<string, unknown>): Record<string, unknown> {
  const capabilityClass = t["capability_class"];
  const scope = t["scope"];
  const basis = t["recoverability_basis"];
  if (typeof capabilityClass !== "string" || !CLASSES.has(capabilityClass)) return refuse("A5", "capability_class outside the four rungs");
  if (typeof scope !== "string") return refuse("A6", "scope must be a string");
  if (basis !== null && typeof basis !== "string") return refuse("A6", "recoverability_basis must be a string or null");
  // A14 (version 3), after A7 has judged the set: each svc: entry names one unit.
  canonicalDomain(t["containment_domain"]);
  return {
    capability_class: capabilityClass,
    untrusted_input_facing: booleanField(t, "untrusted_input_facing"),
    scope,
    privacy_sensitive: booleanField(t, "privacy_sensitive"),
    recoverability_basis: basis,
    elevated: booleanField(t, "elevated"),
    containment_domain: canonicalSet(t["containment_domain"]),
  };
}

/** The top-level description: a string, normalized (A3, A4). */
function descriptionField(t: Record<string, unknown>): string {
  const description = t["description"];
  if (typeof description !== "string") return refuse("A6", "description must be a string");
  return normalizeDescription(description);
}

/** The canonical tool object, before serialization. */
export function canonicalToolObject(tool: unknown): Record<string, unknown> {
  const t = fieldSnapshot(tool, PINNED_FIELDS, "tool");
  const schema = t["input_schema"];
  const description = descriptionField(t);
  if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return refuse("A6", "input_schema must be an object");
  return { name: checkToolName(t["name"]), description, input_schema: schema, ...tagMembers(t) };
}

/** A6: the canonical bytes of a tool. */
export function canonicalToolBytes(tool: unknown): Buffer {
  return canonicalBytes(canonicalToolObject(tool));
}

const sha256 = (bytes: Buffer): string => createHash("sha256").update(bytes).digest("hex");

/** A9: tool_hash, lower-case hex. */
export function toolHash(tool: unknown): string {
  return sha256(canonicalToolBytes(tool));
}

// ---------------------------------------------------------------------------------------------
// A11 — the resource. A12 — the resource template. A13 — the prompt. Each whole-string pattern is
// anchored at both ends with no m flag, so $ is the end of the string only (A5's trap).

/** A11: a lower-case scheme and colon, then 1–2,048 printable ASCII characters other than { and }. */
const URI = /^[a-z][a-z0-9+.-]{0,31}:[!-z|~]{1,2048}$/;
/** A12: A11's rule with { and } allowed. */
const URI_TEMPLATE = /^[a-z][a-z0-9+.-]{0,31}:[!-~]{1,2048}$/;
/** A11: a lower-case type and subtype, no parameters. */
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,63}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,63}$/;
/** A12, A13: a template variable's or a prompt argument's name. */
const VARIABLE_NAME = /^[A-Za-z0-9_]{1,64}$/;
const MAX_PATTERN = 512;
const MAX_VARIABLE_LENGTH = 2048;

function matched(value: unknown, pattern: RegExp, rule: string, what: string): string {
  if (typeof value !== "string" || !pattern.test(value)) return refuse(rule, `${what} outside its pattern`);
  return value;
}

/** A plain object's members, or a refusal under `rule`. */
function plainMembers(value: unknown, rule: string, what: string): [string, unknown][] {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !isPlainObject(value)) return refuse(rule, `${what} must be an object`);
  return dataMembers(value);
}

/** An object with exactly the given members, read once. */
function exactly(value: unknown, keys: readonly string[], rule: string, what: string): Record<string, unknown> {
  const members = Object.fromEntries(plainMembers(value, rule, what));
  const given = Object.keys(members);
  if (given.length !== keys.length || !keys.every((k) => Object.hasOwn(members, k) && members[k] !== undefined)) refuse(rule, `${what} must have exactly ${keys.join(", ")}`);
  return members;
}

/** A12: the variables object, each member {pattern, max_length}. Built by Object.fromEntries, which
 *  defines own members: an assignment would make a variable named `__proto__` the object's prototype
 *  and drop it from the bytes (found by the oracle cross-check, CSR-WO-2009). */
function canonicalVariables(value: unknown): Record<string, unknown> {
  const out: [string, unknown][] = [];
  for (const [name, spec] of plainMembers(value, "A12", "variables")) {
    matched(name, VARIABLE_NAME, "A12", "a variable name");
    const v = exactly(spec, ["pattern", "max_length"], "A12", `the variable ${name}`);
    const pattern = v["pattern"];
    const maxLength = v["max_length"];
    if (typeof pattern !== "string") return refuse("A12", "a pattern must be a string");
    checkString(pattern);
    // Characters are code points (A3), not UTF-16 code units.
    const length = [...pattern].length;
    if (length < 1 || length > MAX_PATTERN) refuse("A12", `a pattern must be 1 to ${String(MAX_PATTERN)} characters`);
    if (typeof maxLength !== "number" || !Number.isInteger(maxLength) || maxLength < 1 || maxLength > MAX_VARIABLE_LENGTH) refuse("A12", `max_length must be an integer from 1 to ${String(MAX_VARIABLE_LENGTH)}`);
    out.push([name, { pattern, max_length: maxLength }]);
  }
  return Object.fromEntries(out);
}

/** A13: the arguments, a set keyed by name: sorted by name, a repeated name refused (A7). */
function canonicalArguments(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return refuse("A13", "arguments must be an array");
  const args = dataElements(value).map((element) => {
    const a = exactly(element, ["name", "description", "required"], "A13", "an argument");
    const description = a["description"];
    if (typeof description !== "string") return refuse("A13", "an argument's description must be a string");
    checkString(description);
    if (typeof a["required"] !== "boolean") return refuse("A13", "an argument's required must be true or false");
    return { name: matched(a["name"], VARIABLE_NAME, "A13", "an argument name"), description, required: a["required"] };
  });
  args.sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
  for (let i = 1; i < args.length; i++) {
    if (args[i]?.name === args[i - 1]?.name) refuse("A13", "two arguments with one name");
  }
  return args;
}

/** A11: the canonical resource object. */
export function canonicalResourceObject(resource: unknown): Record<string, unknown> {
  const t = fieldSnapshot(resource, RESOURCE_FIELDS, "resource");
  return { uri: matched(t["uri"], URI, "A11", "a resource URI"), name: checkToolName(t["name"]), description: descriptionField(t), mime_type: matched(t["mime_type"], MEDIA_TYPE, "A11", "a media type"), ...tagMembers(t) };
}

/** A12: the canonical resource template object. */
export function canonicalTemplateObject(template: unknown): Record<string, unknown> {
  const t = fieldSnapshot(template, TEMPLATE_FIELDS, "resource template");
  return {
    uri_template: matched(t["uri_template"], URI_TEMPLATE, "A12", "a URI template"),
    name: checkToolName(t["name"]),
    description: descriptionField(t),
    mime_type: matched(t["mime_type"], MEDIA_TYPE, "A11", "a media type"),
    variables: canonicalVariables(t["variables"]),
    ...tagMembers(t),
  };
}

/** A13: the canonical prompt object. */
export function canonicalPromptObject(prompt: unknown): Record<string, unknown> {
  const t = fieldSnapshot(prompt, PROMPT_FIELDS, "prompt");
  return { name: checkToolName(t["name"]), description: descriptionField(t), arguments: canonicalArguments(t["arguments"]), ...tagMembers(t) };
}

/** A9: the SHA-256 of a canonical object's bytes, lower-case hex. */
export function objectHash(canonical: Record<string, unknown>): string {
  return sha256(canonicalBytes(canonical));
}

// ---------------------------------------------------------------------------------------------
// A9, A10 — the manifest hash covers {canonical_form_version, tools, resources, resource_templates,
// prompts}: each an array of {identity, hash} sorted by identity, all four always present. A version
// this implementation does not implement is refused, and so is a repeated identity within an array.

/** The four kinds a manifest pins: the array's name, its entries' identity and hash members, and the
 *  canonical object of one definition (A9). The one table both the hash and the manifest file read. */
export const MANIFEST_KINDS = [
  { array: "tools", noun: "tool", identity: "name", hash: "tool_hash", canonical: canonicalToolObject },
  { array: "resources", noun: "resource", identity: "uri", hash: "resource_hash", canonical: canonicalResourceObject },
  { array: "resource_templates", noun: "resource template", identity: "name", hash: "template_hash", canonical: canonicalTemplateObject },
  { array: "prompts", noun: "prompt", identity: "name", hash: "prompt_hash", canonical: canonicalPromptObject },
] as const;

export type ManifestKind = (typeof MANIFEST_KINDS)[number];

export interface ManifestInput {
  canonical_form_version: unknown;
  tools: unknown;
  resources: unknown;
  resource_templates: unknown;
  prompts: unknown;
}

/** A9 order: by identity in UTF-16 code units, which is how < compares strings. */
export const byIdentity = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A9: the canonical bytes of a manifest hash object. */
export function canonicalManifestBytes(input: ManifestInput): Buffer {
  const given: unknown = input;
  if (typeof given !== "object" || given === null || Array.isArray(given) || !isPlainObject(given)) return refuse("A9", "a manifest must be an object");
  const manifest = Object.fromEntries(dataMembers(given)) as Partial<Record<string, unknown>>;
  if (manifest["canonical_form_version"] !== CANONICAL_FORM_VERSION) refuse("A10", "a canonical_form_version this implementation does not implement");
  const members = new Set<string>(["canonical_form_version", ...MANIFEST_KINDS.map((k) => k.array)]);
  for (const key of Object.keys(manifest)) {
    if (!members.has(key)) refuse("A9", `the member ${key} is not the version or one of the four arrays`);
  }
  const object: Record<string, unknown> = { canonical_form_version: CANONICAL_FORM_VERSION };
  for (const kind of MANIFEST_KINDS) {
    const definitions = manifest[kind.array];
    if (definitions === undefined) return refuse("A8", `the array ${kind.array} is missing`);
    if (!Array.isArray(definitions)) return refuse("A9", `${kind.array} must be an array`);
    const entries = dataElements(definitions).map((d) => {
      const canonical = kind.canonical(d);
      return { [kind.identity]: canonical[kind.identity] as string, [kind.hash]: objectHash(canonical) };
    });
    entries.sort((a, b) => byIdentity(a[kind.identity] as string, b[kind.identity] as string));
    for (let i = 1; i < entries.length; i++) {
      if (entries[i]?.[kind.identity] === entries[i - 1]?.[kind.identity]) refuse("A9", `two ${kind.array} with one ${kind.identity}`);
    }
    object[kind.array] = entries;
  }
  return canonicalBytes(object);
}

/** A9: manifest_hash, lower-case hex. */
export function manifestHash(manifest: ManifestInput): string {
  return sha256(canonicalManifestBytes(manifest));
}

// ---------------------------------------------------------------------------------------------
// The subset invariant (A6, N3): every field a gate reads is inside the hash.

/** The fields the hash actually covers, read from the canonicalizer's own output rather than
 *  restated, so the answer comes from the same code that makes the hash. */
export function canonicalFieldSet(): ReadonlySet<string> {
  const representative = canonicalToolObject({
    name: "a",
    description: "",
    input_schema: {},
    capability_class: "read_only",
    untrusted_input_facing: false,
    scope: "",
    privacy_sensitive: false,
    recoverability_basis: null,
    elevated: false,
    containment_domain: null,
  });
  return new Set(Object.keys(representative));
}

/** The gate-read fields the hash does not cover. It takes the list as an argument so that a
 *  test can prove the check is able to go red; any name it returns is a hole. */
export function gateFieldsNotPinned(gateFields: readonly string[] = GATE_READ_FIELDS): string[] {
  const covered = canonicalFieldSet();
  return gateFields.filter((f) => !covered.has(f)).sort();
}
