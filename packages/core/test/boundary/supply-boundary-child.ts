// The supply boundary's runtime rules, run in a fresh process for one edition (supply-boundary.ts starts it). CSR-WO-3004
// R8-1: it runs the edition as a node would, and nothing more. The edition lies installed beside a copy of the core, in the
// export check's scratch outside any checkout; this process takes the core's own lockdown, walk and import from that copy,
// locks itself down before any code of the edition runs, and imports the edition through the core's one import, so its
// load hook holds the edition to the files the walk read and the built-ins it declared (node/RULES.md NODE-9, NODE-10).
// The parent gives it no variable of its own environment, an empty working directory, no grant to write, and a time limit.
// The edition's own code cannot have patched this process's built-ins before the checks below captured them. Its report
// is authenticated (CSR-WO-1007a §1.4b): the parent writes a nonce on stdin, read here to its end before anything of the
// edition's loads, and the one report line carries it.
//
// Usage: node <the lockdown's flags> <the permission flags> supply-boundary-child.ts <core dir> <edition name>
//   (the nonce on stdin)

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { types } from "node:util";

// Before any edition code runs: the nonce, from stdin, read to its end, so nothing is left there.
const nonce = readFileSync(0, "utf8").trim();
if (!/^[0-9a-f]{64}$/.test(nonce)) {
  process.stderr.write("supply-boundary-child: no nonce on stdin\n");
  process.exit(2);
}
const REPORT_MARKER = "clearseal-supply-boundary-report ";
// The process this runs in, as it is before the edition loads: the parent refuses a report that names another.
const env = Object.keys(process.env);
const cwd = process.cwd();
const write = process.permission.has("fs.write");

// Captured before any edition code runs.
const ownKeys = Reflect.ownKeys;
const getDescriptor = Object.getOwnPropertyDescriptor;
const getProto = Object.getPrototypeOf;
const isProxy = types.isProxy;
const hasInstanceOf = Function.prototype[Symbol.hasInstance];
const hasInstance = (fn: unknown, v: unknown): boolean => Boolean(Reflect.apply(hasInstanceOf, fn, [v]));
const functionToString = getDescriptor(Function.prototype, "toString")?.value as (this: unknown) => string;
const sourceOf = (f: unknown): string => String(Reflect.apply(functionToString, f, []));
const stringify = JSON.stringify;
const parse = JSON.parse;
const stdout = process.stdout.write.bind(process.stdout);
const objectKeys = Object.keys;
/** Built-in prototypes: their accessors (a URL's href) are the platform's, not the edition's. */
const BUILTIN_PROTOS = new Set<unknown>([Object.prototype, Function.prototype, Array.prototype, getProto(async function () {}), getProto(function* () {}), URL.prototype, Date.prototype, Map.prototype, Set.prototype, RegExp.prototype, Promise.prototype, Error.prototype, String.prototype, Number.prototype]);

interface Finding {
  file: string;
  rule: string;
  detail: string;
}

const [coreDir, name] = process.argv.slice(2) as [string, string];
const findings: Finding[] = [];

// The core as the node holds it: the installed copy beside the edition, by its own files.
const at = (file: string): string => pathToFileURL(join(coreDir, "dist", ...file.split("/"))).href;
const core = (await import(at("index.js"))) as Record<string, unknown> & {
  PinGate: abstract new (...args: never[]) => object;
  PinnedRegistry: { isGenuine: (value: unknown) => boolean };
  CAGE_METHODS: readonly string[];
};
const { lockDown } = (await import(at("node/lockdown.js"))) as { lockDown: () => Promise<void> };
const { editionFilesFor, importEdition } = (await import(at("node/edition-files.js"))) as {
  editionFilesFor: (name: string) => { manifest: { path: string } };
  importEdition: (files: unknown) => Promise<Record<string, unknown>>;
};
const coreValues = new Set<unknown>(Object.values(core).filter((v) => typeof v === "function" || (typeof v === "object" && v !== null)));
const isGenuine = core.PinnedRegistry.isGenuine;
const CAGE_METHODS = core.CAGE_METHODS;

const isObject = (v: unknown): v is Record<PropertyKey, unknown> => typeof v === "object" && v !== null;
const isClass = (v: unknown): boolean => typeof v === "function" && /^class[\s{]/.test(sourceOf(v));
const TAG_FIELDS = ["capability_class", "untrusted_input_facing", "scope", "privacy_sensitive", "recoverability_basis", "elevated", "containment_domain"];

/** Each kind's structural check: undefined when the value is that kind, else what it should be. */
const CHECKS: Record<string, (v: unknown) => string | undefined> = {
  "tool-definitions": (given) => {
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
    }
    if (!Array.isArray(v) || v.length === 0) return "a non-empty array of tool definitions";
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
    if (!isObject(v) || v["type"] !== "object") return "a JSON Schema object with type object";
    if (stringify(parse(stringify(v))) !== stringify(v)) return "plain JSON data";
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
  if (isGenuine(v)) return "a PinnedRegistry";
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

// As the node's entry does: the edition's list read before the lockdown, the lockdown, then the one import. The kinds the
// edition declares are read from the package.json the walk hashed, before any of its code runs.
let entry = "package.json";
let mod: Record<string, unknown> = {};
let declared: Record<string, string> = {};
try {
  const files = editionFilesFor(name);
  const pkg = parse(readFileSync(files.manifest.path, "utf8")) as { exports?: unknown; clearseal?: { exports?: Record<string, string> } };
  declared = pkg.clearseal?.exports ?? {};
  // The entry's file, to name in a finding: the static rules held exports["."] to one file.
  const dot: unknown = typeof pkg.exports === "string" ? pkg.exports : isObject(pkg.exports) ? pkg.exports["."] : undefined;
  const file: unknown = isObject(dot) ? dot["default"] : dot;
  if (typeof file === "string") entry = file;
  await lockDown();
  mod = await importEdition(files);
} catch (err) {
  findings.push({ file: entry, rule: "entry-unloadable", detail: `the entry does not load as a node loads it: ${err instanceof Error ? (err.message.split("\n")[0] ?? "") : "error"}` });
}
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
  const wrong = check(value);
  if (wrong !== undefined) add("kind-mismatch", `declared ${kind}, but it is not ${wrong}`);
  const control = controlIn(value);
  if (control !== undefined) add("control-exported", `carries ${control}`);
}
stdout(`${REPORT_MARKER}${stringify({ nonce, findings, env, cwd, write })}\n`);
