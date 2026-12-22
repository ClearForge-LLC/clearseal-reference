// CSR-WO-3004 R9: the child of the core's one loader (node/edition-loader.ts starts it). It loads one edition as the node
// does, in a process of its own, and sends back plain data alone: the edition's values never leave it. The loader installs
// a copy of this core in one root of a scratch directory outside any checkout, and the edition in another beside it (R11),
// and runs this file from that copy, with the lockdown's flags, Node's permission model reading those two roots alone and
// writing nothing, the environment the
// purpose needs and no more, an empty working directory of its own, and a time limit. Here the core's walk reads the
// edition's files, the lockdown runs, and the core's one import (importEdition) loads it, so the load hook holds it to
// the files the walk read and the built-ins it declared (node/RULES.md NODE-9, NODE-10).
//
// Its report is authenticated (CSR-WO-1007a §1.4b): the loader writes a nonce on stdin, then one line of JSON, the
// request; both are read to stdin's end before anything of the edition's loads, and the one report line carries the
// nonce. It also says what process it ran in, read before the edition loads, and the loader refuses a report that names
// another.
//
// Usage: node <the lockdown's flags> <the permission flags> edition-child.js <edition name> <exports | pin>
//   (on stdin: the nonce, a newline, the request)
//
// The purposes:
//   exports  the supply boundary's export rules (test/boundary/supply-boundary.ts rule (k)): each export against its
//            declared kind, and no control in any value, the list a definitions builder builds included; findings back.
//   pin      `npm run pin` (pinning/cli.ts): the edition's definitions, built as the node builds them, judged against the
//            manifest the request carries; the diff, the admission and the manifest approve would write come back.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { types } from "node:util";
import process from "node:process";

import * as core from "../index.ts";
import { lockDown } from "./lockdown.ts";
import { EDITION_ROOT, editionFilesFor, heldToChecked, importEdition, REPORT_MARKER } from "./edition-files.ts";
import { builtEdition, type ConfiguredEdition, CORE_PREFIXES, editionSettings, readEditionConfig } from "./start.ts";
import { type DefinitionsInput, hashedEntries } from "../pinning/manifest.ts";
import { PinGate } from "../pinning/gate.ts";
import { TAG_FIELDS } from "../pinning/canonical.ts";

// Before any edition code runs: the nonce and the request, from stdin, read to its end, so nothing is left there.
const input = readFileSync(0, "utf8");
const newline = input.indexOf("\n");
const nonce = newline < 0 ? input : input.slice(0, newline);
if (!/^[0-9a-f]{64}$/.test(nonce)) {
  process.stderr.write("edition-child: no nonce on stdin\n");
  process.exit(2);
}
// The process this runs in, as it is before the edition loads: the loader refuses a report that names another. This file
// lies at <core root>/node_modules/@clearseal/core/dist/node/; the scratch directory that holds the two roots must not be
// readable, nor anything else outside them.
const env = Object.keys(process.env);
const cwd = process.cwd();
const write = process.permission.has("fs.write");
const install = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..");
const read = process.permission.has("fs.read", dirname(install));
// R11 (F85): the edition's root, beside the core's, and the file in it the edition's name is resolved from: the walk and
// the one import both look from there, never from the core's own files.
const from = join(dirname(install), EDITION_ROOT, "edition-child");
const ownEnv: Record<string, string | undefined> = { ...process.env };

// Captured before any edition code runs.
const ownKeys = Reflect.ownKeys;
const getDescriptor = Object.getOwnPropertyDescriptor;
const getProto = Object.getPrototypeOf;
const isArray = Array.isArray;
const isFinite = Number.isFinite;
const isProxy = types.isProxy;
const hasInstanceOf = Function.prototype[Symbol.hasInstance];
const hasInstance = (fn: unknown, v: unknown): boolean => Boolean(Reflect.apply(hasInstanceOf, fn, [v]));
const functionToString = getDescriptor(Function.prototype, "toString")?.value as (this: unknown) => string;
const sourceOf = (f: unknown): string => String(Reflect.apply(functionToString, f, []));
const stringify = JSON.stringify;
const parse = JSON.parse;
const stdout = process.stdout.write.bind(process.stdout);
const objectKeys = Object.keys;
const OBJECT_PROTO = Object.prototype;
const ARRAY_PROTO = Array.prototype;
/** Built-in prototypes: their accessors (a URL's href) are the platform's, not the edition's. */
const BUILTIN_PROTOS = new Set<unknown>([Object.prototype, Function.prototype, Array.prototype, getProto(async function () {}), getProto(function* () {}), URL.prototype, Date.prototype, Map.prototype, Set.prototype, RegExp.prototype, Promise.prototype, Error.prototype, String.prototype, Number.prototype]);

const [name, purpose] = process.argv.slice(2) as [string, string];
let request: Record<string, unknown> = {};
// CSR-WO-3004 R10 (NODE-12): the SHA-256 of every file the loader's static rules read, by its path in the edition. The
// edition's files are held to exactly these before it is imported, and the load hook holds each load to them.
let checked: Record<string, unknown> | undefined;
try {
  const parsed: unknown = parse(newline < 0 ? "{}" : input.slice(newline + 1) || "{}");
  if (typeof parsed === "object" && parsed !== null && !isArray(parsed)) {
    const r: unknown = (parsed as Record<string, unknown>)["request"];
    const c: unknown = (parsed as Record<string, unknown>)["checked"];
    if (typeof r === "object" && r !== null && !isArray(r)) request = r as Record<string, unknown>;
    if (typeof c === "object" && c !== null && !isArray(c)) checked = c as Record<string, unknown>;
  }
} catch {
  // An unreadable request is an empty one, and no digests at all: nothing is imported then.
}

const coreValues = new Set<unknown>(Object.values(core).filter((v) => typeof v === "function" || (typeof v === "object" && v !== null)));
const PinnedRegistry = core.PinnedRegistry;
const CAGE_METHODS = core.CAGE_METHODS;

const isObject = (v: unknown): v is Record<PropertyKey, unknown> => typeof v === "object" && v !== null;
const isClass = (v: unknown): boolean => typeof v === "function" && /^class[\s{]/.test(sourceOf(v));
const firstLine = (err: unknown): string => (err instanceof Error ? (err.message.split("\n")[0] ?? "") : "error");

/**
 * Plain JSON data, judged by its structure (CSR-WO-3004 R9, RT8-4): null, a boolean, a string, a finite number, an array
 * of such, or an object of the plain prototype (or none) whose own properties are enumerable data properties named by
 * strings and holding such. Nothing of the value runs: no getter, no toJSON, no proxy trap.
 */
function plainJson(v: unknown, path: Set<unknown> = new Set(), depth = 0): boolean {
  if (v === null || typeof v === "boolean" || typeof v === "string") return true;
  if (typeof v === "number") return isFinite(v);
  if (!isObject(v) || isProxy(v) || path.has(v) || depth > 256) return false;
  const proto: unknown = getProto(v);
  const array = isArray(v);
  if (array ? proto !== ARRAY_PROTO : proto !== OBJECT_PROTO && proto !== null) return false;
  path.add(v);
  try {
    const keys = ownKeys(v);
    for (const key of keys) {
      if (typeof key !== "string") return false;
      const d = getDescriptor(v, key);
      if (d === undefined || !("value" in d)) return false;
      if (array && key === "length") continue;
      if (array && !/^(0|[1-9][0-9]*)$/.test(key)) return false;
      if (d.enumerable !== true || !plainJson(d.value, path, depth + 1)) return false;
    }
    if (array && keys.length !== (getDescriptor(v, "length")?.value as number) + 1) return false;
    return true;
  } finally {
    path.delete(v);
  }
}

/** What a tool-definitions builder built, by the export it is: walked for controls as the export itself is (RT8-4). */
const built = new Map<string, unknown>();

/** Each kind's structural check: undefined when the value is that kind, else what it should be. */
const CHECKS: Record<string, (v: unknown, exported: string) => string | undefined> = {
  "tool-definitions": (given, exported) => {
    // NODE-1 (CSR-WO-3003 §5, F4): definitions may be a function of the edition's settings. The check reads the list
    // it builds with no variable set; what it builds under other settings is held at start by the core's own gates
    // (the pin gate, and the registry's exec refusal, N7), which judge every build.
    let v = given;
    if (typeof given === "function") {
      if (isClass(given)) return "a list of tool definitions, or a function of the edition's settings that builds one (not a class)";
      try {
        v = Reflect.apply(given as (settings: object) => unknown, undefined, [Object.freeze({})]);
      } catch {
        return "definitions(settings) builds with no variable set: the check reads that build";
      }
      built.set(exported, v);
    }
    if (!isArray(v) || v.length === 0) return "a non-empty array of tool definitions";
    for (const t of v as unknown[]) {
      if (!isObject(t)) return "every element is an object";
      if (typeof t["name"] !== "string" || typeof t["description"] !== "string" || !isObject(t["inputSchema"]) || typeof t["handler"] !== "function") return `${String(t["name"])}: name, description, inputSchema and handler`;
      const cap = t["capability"];
      if (!isObject(cap) || !TAG_FIELDS.every((f) => Object.hasOwn(cap, f))) return `${String(t["name"])}: a capability tag with the seven fields`;
      if (cap["capability_class"] === "arbitrary_exec") return `${String(t["name"])}: not an arbitrary_exec tool (N7: an edition ships none)`;
      const extra = Object.keys(t).filter((k) => !["name", "description", "inputSchema", "capability", "handler"].includes(k));
      if (extra.length > 0) return `${String(t["name"])}: no members beyond a pinnable tool's (${extra.join(", ")})`;
    }
    return undefined;
  },
  "configuration-schema": (v) => {
    if (!isObject(v) || isProxy(v) || getDescriptor(v, "type")?.value !== "object") return "a JSON Schema object with type object";
    if (!plainJson(v)) return "plain JSON data";
    return undefined;
  },
  cage: (v) => {
    if (!isClass(v)) return "a class implementing Cage";
    const members = ownKeys((v as { prototype: object }).prototype).filter((k) => k !== "constructor").map(String).sort();
    const required = [...CAGE_METHODS].sort();
    return stringify(members) === stringify(required) ? undefined : `exactly Cage's methods (${required.join(", ")}), not ${members.join(", ")}`;
  },
};

/** A control, or something that could hide one, anywhere in an exported value. Reads descriptors, so
 *  no getter runs; walks own keys (symbols included) and prototypes. */
function controlIn(v: unknown, seen = new Set<unknown>()): string | undefined {
  if ((!isObject(v) && typeof v !== "function") || seen.has(v)) return undefined;
  seen.add(v);
  if (isProxy(v)) return "a Proxy, whose members cannot be read";
  if (coreValues.has(v)) return "a value the core exports: an edition exports its own kinds, never the core's";
  if (hasInstance(core.PinGate, v)) return "a PinGate";
  if (PinnedRegistry.isGenuine(v)) return "a PinnedRegistry";
  for (let o: object | null = v; o !== null && !BUILTIN_PROTOS.has(o); o = getProto(o) as object | null) {
    for (const key of ownKeys(o)) {
      const d = getDescriptor(o, key);
      if (d === undefined) continue;
      if (d.get !== undefined || d.set !== undefined) return `an accessor (${String(key)}), which can answer differently each time it is read`;
      if (key === "verify" && typeof d.value === "function") return "a verifier (a verify method)";
      if (key === "caller" || key === "callee" || key === "arguments") continue;
      const found = controlIn(d.value, seen);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

interface Finding {
  file: string;
  rule: string;
  detail: string;
}

/** The supply boundary's export rules, on the namespace the one import handed over. */
function judgeExports(mod: Record<string, unknown>, entry: string, declared: Record<string, string>, findings: Finding[]): void {
  // A module namespace's string keys are its exports (its Symbol.toStringTag is not one).
  for (const exported of objectKeys(mod)) {
    const value = mod[exported];
    const add = (rule: string, detail: string): void => {
      findings.push({ file: entry, rule, detail: `export ${exported}: ${detail}` });
    };
    const kind = declared[exported];
    if (kind === undefined) {
      add("export-undeclared", "not declared in package.json clearseal.exports");
      continue;
    }
    if (kind === "approval-notifier" || kind === "audit-store") {
      add("kind-reserved", `"${kind}": the core defines no such interface yet`);
      continue;
    }
    const check = CHECKS[kind];
    if (check === undefined) {
      add("kind-unknown", `"${kind}" is not one of ${[...Object.keys(CHECKS), "approval-notifier", "audit-store"].join(", ")}`);
      continue;
    }
    const wrong = check(value, exported);
    if (wrong !== undefined) add("kind-mismatch", `declared ${kind}, but it is not ${wrong}`);
    const control = controlIn(value) ?? (built.has(exported) ? controlIn(built.get(exported)) : undefined);
    if (control !== undefined) add("control-exported", `carries ${control}`);
  }
}

/** `npm run pin`'s work on the namespace: the definitions as the node builds them, judged against the request's manifest. */
function pin(mod: Record<string, unknown>): Record<string, unknown> {
  let d = mod["definitions"];
  if (typeof d === "function") {
    // NODE-1: built from the edition's variables, validated by its schema. The loader first asks which prefix they carry
    // (the schema says, and no variable is handed over before it has), then runs this again with those variables alone.
    const schema = mod["configSchema"];
    if (!isObject(schema)) return { error: `${name} exports definitions(settings) but no configSchema to validate the settings by` };
    const prefix = schema["x-clearseal-env-prefix"];
    if (typeof prefix !== "string" || !/^[A-Z][A-Z0-9]*_$/.test(prefix) || CORE_PREFIXES.includes(prefix)) return { error: `${name}'s configuration schema names no prefix of its own for its variables` };
    if (request["settings"] !== true) return { prefix };
    readEditionConfig(schema, ownEnv);
    d = builtEdition({ definitions: d as ConfiguredEdition["definitions"], configSchema: schema }, editionSettings(schema, ownEnv)).definitions;
  }
  // CSR-WO-3004 R10 (F80): a single plain copy of the list, read once; everything pin sees comes from it.
  const definitions = plainDefinitions(d);
  if (definitions === undefined) return { error: `${name} does not export definitions: an array of tools, or {tools, resources, resourceTemplates, prompts}, each a list of plain values` };
  if (request["command"] === "verify") {
    const manifest = request["manifest"];
    if (typeof manifest !== "string") return { error: "verify needs the manifest" };
    const admission = PinGate.load(manifest).admit(definitions);
    return { admitted: admission.admitted.length, refused: admission.refused.map((r) => ({ name: r.name, reason: r.reason, rule: r.rule })) };
  }
  return { entries: hashedEntries(definitions) };
}

/** A list's own indexed values, read once through the captured descriptors; undefined for a proxy, or for an index that
 *  is an accessor or missing. */
function plainList(v: unknown): unknown[] | undefined {
  if (!isArray(v) || isProxy(v)) return undefined;
  const length: unknown = getDescriptor(v, "length")?.value;
  if (typeof length !== "number") return undefined;
  const out: unknown[] = [];
  for (let i = 0; i < length; i++) {
    const d = getDescriptor(v, String(i));
    if (d === undefined || !("value" in d)) return undefined;
    out[i] = d.value;
  }
  return out;
}

/** The definitions as one plain copy: the list, or the four lists of the object form, each read once. */
function plainDefinitions(d: unknown): DefinitionsInput | undefined {
  const list = plainList(d);
  if (list !== undefined) return list as DefinitionsInput;
  if (!isObject(d) || isProxy(d)) return undefined;
  const out: Record<string, unknown[]> = {};
  for (const key of ["tools", "resources", "resourceTemplates", "prompts"]) {
    const desc = getDescriptor(d, key);
    if (desc === undefined) continue;
    const l = "value" in desc ? plainList(desc.value) : undefined;
    if (l === undefined) return undefined;
    out[key] = l;
  }
  return out["tools"] === undefined ? undefined : (out as unknown as DefinitionsInput);
}

// As the node's entry does: the edition's list read before the lockdown, the lockdown, then the one import. The kinds the
// edition declares are read from the package.json the walk hashed, before any of its code runs.
let entry = "package.json";
let mod: Record<string, unknown> | undefined;
let declared: Record<string, string> = {};
let failure: string | undefined;
try {
  const files = editionFilesFor(name, from);
  // The files this child would load are the bytes the static rules read: the same paths, the same digests.
  heldToChecked(files, checked);
  const pkg = parse(readFileSync(files.manifest.path, "utf8")) as { exports?: unknown; clearseal?: { exports?: Record<string, string> } };
  declared = pkg.clearseal?.exports ?? {};
  // The entry's file, to name in a finding: the static rules held exports["."] to one file.
  const dot: unknown = typeof pkg.exports === "string" ? pkg.exports : isObject(pkg.exports) ? pkg.exports["."] : undefined;
  const file: unknown = isObject(dot) ? dot["default"] : dot;
  if (typeof file === "string") entry = file;
  await lockDown();
  mod = await importEdition(files);
} catch (err) {
  failure = firstLine(err);
}

let result: Record<string, unknown>;
if (purpose === "exports") {
  const findings: Finding[] = [];
  if (mod === undefined) findings.push({ file: entry, rule: "entry-unloadable", detail: `the entry does not load as a node loads it: ${failure ?? "error"}` });
  else judgeExports(mod, entry, declared, findings);
  result = { findings };
} else if (purpose === "pin") {
  if (mod === undefined) result = { error: `${name} does not load as a node loads it: ${failure ?? "error"}` };
  else {
    try {
      result = pin(mod);
    } catch (err) {
      result = { error: err instanceof Error ? `${err.name}: ${firstLine(err)}` : "error" };
    }
  }
} else result = { error: `no purpose ${String(purpose)}` };
stdout(`${REPORT_MARKER}${stringify({ nonce, env, cwd, write, read, result })}\n`);
