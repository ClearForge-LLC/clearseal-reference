// The supply boundary (N1; architecture §4 *Core ↔ edition*, §5 *Where OS primitives live*;
// CSR-WO-1004 §1.5, CSR-WO-1007 §1.3, CSR-WO-1007a §1.2, §1.4). An edition may export only the kinds
// in KINDS, each declared by name in its package.json ("clearseal": { "exports": { <export>: <kind> } }).
// It assembles nothing and names no manifest: the core's startNode builds the gate, the registry and
// the transport from the edition's definitions and configuration schema, against the manifest the
// operator names in CLEARSEAL_MANIFEST. So its source rules are short enough to hold:
//   (a) imports from @clearseal/core are type-only: an edition holds no core value at all. The node's
//       entry is the core's own (`clearseal-node`), so an edition ships no scaffold (CSR-WO-1007b §1.3);
//   (b) every file an import can reach is read: the walk covers the whole tree, extensions or none, and an
//       import that reaches the edition's own test/ or node_modules/, or any file the walk did not read, is
//       a finding; so is a package entry or exports target it did not read. There is nowhere left to hide
//       code that runs when the entry is imported (CSR-WO-1007b §1.5);
//   (c) `process` and `import.meta` are not referenced at all (by name, alias, destructuring,
//       parentheses or computed access), and neither is a forbidden global. Every identifier is read as a reference
//       but in the positions `isReference` lists as names, so a position it never met is a reference, refused
//       (CSR-WO-3004 R8-2: a class's heritage clause was read as a type, and hid a network global). Every reference is
//       bound with the TypeScript checker, and one the file does not bind must be a global PERMITTED_GLOBALS names
//       (CSR-WO-3004 R9-2: V8 resolves an unbound name through the global object's prototype chain). A write to a
//       global, a member of one or a prototype, and any __proto__ write, is a finding too, the lockdown's second layer;
//       and so is a `then` export, in any form (R9-3: it makes the module's namespace a thenable);
//   (d) no property of a namespace import of the core is read, even a type-only one's;
//   (e) so process.getBuiltinModule, createRequire, loadEnvFile and every other process member are
//       unreachable: (c) removes process itself;
//   (f) every file parses: a syntactic diagnostic is a finding, because a statement TypeScript misreads
//       is one these rules read as something else (`import source m from "X"` parses as an
//       `import ... =` and a stray string, so "X" escaped every import rule: the re-test's M-1).
//       CSR-WO-1007c §1.3;
//   (g) installing the edition runs none of its code or anyone else's, before any node exists: its package.json
//       declares only what an allowlist names (the keys, the script names, the core as its one peer by an exact
//       version, the clearseal block's keys), so it brings no other package and no script npm runs on its own; its
//       name is none of the core's tree, so it takes no package's place; and its root holds only the entries an
//       allowlist names, so it ships nothing npm reads at install (a build file it turns into an install script, a
//       lockfile that decides what is installed) (CSR-WO-1007c §1.4; CSR-WO-3004 R4). These rules read the package
//       they are given; a node is installed only from a bundle that (j) checks, so they read what is installed;
//   (h) every file these rules read, every file an import reaches, and every package entry is of a kind they model:
//       an ES module, as Node itself would load it (its extension, the nearest package.json's `type`, a WebAssembly
//       header on a file with no extension). Every other kind runs under run-time rules these rules do not read, and
//       the node refuses it at load too (CSR-WO-3004 R2-1; node/RULES.md NODE-7, which keeps the one list).
//   (i) every built-in a file imports is one the edition declares in its package.json (clearseal.builtins), and the
//       declaration names only built-ins an edition may import; the node holds it to the same list at load
//       (CSR-WO-3004 R4; node/RULES.md NODE-10, which keeps the one reading).
//   (j) a bundle, the only install source, is checked as a whole (checkBundle; release/RULES.md RI-41): every package
//       is the core, the edition, or a package of the core's tree as the repository's lockfile pins it, at every
//       lockfile path; every tarball is its pin's bytes; no lockfile entry links, chooses by platform or marks install
//       scripts; the core is this repository's; and installed as documented, the tree is the manifest's listing, the
//       edition passes (a) to (i), and no package of the tree declares install-time code (CSR-WO-3004 R5).
//   (k) the check is never where an edition's code runs unchecked (CSR-WO-3004 R8-1, R8-3): no code of the edition runs
//       while any finding stands, of any rule, the bundle's core judged by its bytes first; the export check then runs
//       it as a node would, in the core's child loader (node/edition-loader.ts; node/RULES.md NODE-12, R9), which locks
//       itself down and imports the edition through the core's one import (NODE-9, NODE-10), from a copy installed
//       beside a copy of the core in scratch outside any checkout, with none of the caller's variables, an empty
//       working directory of its own, no grant to write, a grant to read its install alone (Node's permission model),
//       and a time limit.
// The kinds are listed in KINDS, and the core's child (node/edition-child.ts) names them too; an edition imports no
// value of the core.
//
// What this is and is not: DEFENSE IN DEPTH. Static reading of JavaScript is best effort against a
// hostile author, not a sandbox, and an author with arbitrary code in the node's process can defeat
// any check made from outside it (a module that detects the check, the Function constructor reached
// through `.constructor`, deferred to the P2 hardening WO). The runtime guarantee is the core's, and
// it does not depend on this checker: startNode admits only definitions that hash to the manifest the
// operator named (CSR-WO-1007a §1.1), the transport serves only a genuine PinnedRegistry, and a tool
// reaches out only through its cage. The export rules run in a fresh child process per edition, so an
// edition cannot patch the checker's own built-ins, and the child's report is authenticated by a nonce
// the loaded entry never sees (node/edition-loader.ts), so an entry that prints a result of its own is refused;
// an entry with arbitrary code could still look for the nonce in its own process's memory, which is
// why dist/, where the entry usually lives, is read by these same static rules (CSR-WO-1007a, F3), and why
// the export check runs only an edition they admit, under rule (k).

import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

import { ALLOWED_BUILTINS, declaredBuiltins, editionWalk, SKIP_TOP } from "../../src/node/edition-files.ts";
import { EDITION_LOAD_TIMEOUT_MS, loadEdition, PACKAGE_NAME, scratchDir } from "../../src/node/edition-loader.ts";
import { MODULE_FORMATS, NETWORK_GLOBALS } from "../../src/node/lockdown.ts";
import { type Bundle, BUNDLE_MANIFEST, nameAt, parseBundle, sha256Hex, treeDiffers } from "../../src/release/bundle.ts";
import { BUNDLE_INSTALL, coreTree, integrityOf, isolatedNpm } from "../../src/release/bundle-tool.ts";
import { CORE_PACKAGE, distributionListing } from "../../src/release/digest.ts";
import { parseJsonStrict } from "../../src/transport/json.ts";

export interface Finding {
  /** The file, relative to the edition's directory (or the entry, for an export). */
  file: string;
  rule: string;
  detail: string;
}

/** The kinds an edition may export. The structural check for each runs in the child
 *  (node/edition-child.ts); `null` marks a kind the architecture names but the core does not define
 *  yet, so nothing can be that kind today. A deploy scaffold is bin/ and its configuration, not an
 *  export (CSR-WO-1007 §1.2). */
export const KINDS: Readonly<Record<string, "checked" | null>> = Object.freeze({
  "tool-definitions": "checked",
  "configuration-schema": "checked",
  cage: "checked",
  "approval-notifier": null,
  "audit-store": null,
});

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Globals that load code or reach out without an import: refused wherever they are referenced. The network globals are
 *  the lockdown's one list (NODE-11), which deletes them too. */
export const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set(["eval", "Function", ...NETWORK_GLOBALS, "globalThis", "global", "require", "module", "Proxy", "Reflect",
  // belt-and-suspenders: CSR-WO-3004 R2-2 (node/RULES.md NODE-8), the process-wide timeline's globals, which the
  // lockdown removes; named here too, so an edition that counts on them is refused before any node runs it.
  "Performance", "PerformanceEntry", "PerformanceMark", "PerformanceMeasure", "PerformanceObserver", "PerformanceObserverEntryList", "PerformanceResourceTiming"]);
/**
 * (c) CSR-WO-3004 R9-2: the globals an edition may name. V8 resolves a name no scope of the file binds against the global
 * scope, whose object inherits from Object.prototype; so an accessor defined on any prototype in that chain is reached
 * by every unbound name the global object lacks, in a process where those prototypes are not yet frozen. An unbound name
 * must therefore be one of these. Each is an own property of the global object once the lockdown has run, so resolution
 * stops there and never reaches a prototype (free-names.test.ts checks each against a locked-down child on the Node it
 * runs on). The list is every such own property except those that load code (Function, eval, WebAssembly), reach the
 * process or the global object (process, global, globalThis), hide what they do (Proxy, Reflect), or reach another
 * thread or process-wide state (navigator, the message channels, shared memory). Which globals an edition may use is a
 * policy (FEEDBACK section 17 records it); the first-party editions use a small part of it.
 */
export const PERMITTED_GLOBALS: ReadonlySet<string> = new Set([
  // ECMAScript's own.
  "AggregateError", "Array", "ArrayBuffer", "AsyncDisposableStack", "BigInt", "BigInt64Array", "BigUint64Array", "Boolean", "DataView", "Date", "DisposableStack", "Error", "EvalError", "FinalizationRegistry",
  "Float16Array", "Float32Array", "Float64Array", "Infinity", "Int16Array", "Int32Array", "Int8Array", "Intl", "Iterator", "JSON", "Map", "Math", "NaN", "Number", "Object", "Promise", "RangeError",
  "ReferenceError", "RegExp", "Set", "String", "SuppressedError", "Symbol", "SyntaxError", "TypeError", "URIError", "Uint16Array", "Uint32Array", "Uint8Array", "Uint8ClampedArray", "WeakMap", "WeakRef",
  "WeakSet", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "escape", "isFinite", "isNaN", "parseFloat", "parseInt", "undefined", "unescape",
  // The platform's, as the lockdown leaves them: data classes, text, URLs, streams, events, the timer and clock facades,
  // the console facade, and the web crypto object.
  "AbortController", "AbortSignal", "Blob", "Buffer", "ByteLengthQueuingStrategy", "CloseEvent", "CompressionStream", "CountQueuingStrategy", "Crypto", "CryptoKey", "CustomEvent", "DOMException",
  "DecompressionStream", "Event", "EventTarget", "File", "FormData", "Headers", "ReadableByteStreamController", "ReadableStream", "ReadableStreamBYOBReader", "ReadableStreamBYOBRequest",
  "ReadableStreamDefaultController", "ReadableStreamDefaultReader", "Request", "Response", "SubtleCrypto", "TextDecoder", "TextDecoderStream", "TextEncoder", "TextEncoderStream", "TransformStream",
  "TransformStreamDefaultController", "URL", "URLPattern", "URLSearchParams", "WritableStream", "WritableStreamDefaultController", "WritableStreamDefaultWriter", "atob", "btoa", "clearImmediate",
  "clearInterval", "clearTimeout", "console", "crypto", "performance", "queueMicrotask", "setImmediate", "setInterval", "setTimeout", "structuredClone",
]);
/** The calls that write a property, or a prototype, of the object their first argument names. */
const DEFINING_CALLS: ReadonlySet<string> = new Set(["defineProperty", "defineProperties", "setPrototypeOf", "assign"]);
/** The legacy methods that define an accessor on the object they are called on. */
const DEFINING_METHODS: ReadonlySet<string> = new Set(["__defineGetter__", "__defineSetter__"]);
/** The core's controls by name: an edition that names one is building its own. */
const CONTROL_NAMES = new Set(["PinGate", "PinnedRegistry", "buildManifest", "serializeManifest", "parseManifest", "Admission", "loadPinnedRegistry", "startTransport", "startNode", "startNodeFromEnv", "captureSettings", "PreparedNode", "runNode"]);

/**
 * (g) What an edition's package.json may declare, by allowlist (CSR-WO-3004 R4): anything else is refused, so a field
 * npm acts on at install (another package to bring, in any of npm's fields for it, or a script it runs on its own) is
 * refused without being named here. The scripts an edition may declare are ones npm runs only when asked by name; its one
 * peer is the core, which npm installs beside it, and it declares no other package: the boundary reads source before
 * install, and cannot read what a registry would hand npm, or what that package's install would run.
 */
export const PACKAGE_KEYS: ReadonlySet<string> = new Set(["name", "version", "private", "type", "description", "license", "author", "keywords", "homepage", "repository", "bugs", "exports", "main", "files", "scripts", "peerDependencies", "clearseal"]);
export const SCRIPT_NAMES: ReadonlySet<string> = new Set(["build", "typecheck", "test", "lint"]);
export const CLEARSEAL_KEYS: ReadonlySet<string> = new Set(["exports", "builtins"]);
const PEER = "@clearseal/core";
/** The peer's value: an exact version, which npm resolves by the operator's own registry and nothing the edition names
 *  (an alias, a git or file spec, a URL, a range, a tag); each part without a leading zero and of a safe size, so npm
 *  reads it as a version and never as a tag. */
const PEER_VERSION = /^(0|[1-9]\d{0,14})\.(0|[1-9]\d{0,14})\.(0|[1-9]\d{0,14})$/;
/** The files an edition's root may hold besides the source the walk reads (CSR-WO-3004 R4): its package.json, the
 *  compiler's settings, declaration files, a licence or readme by a named extension, and Markdown. Anything else at the
 *  root, a file npm reads at install among them, is refused without being named here, whether a file, a link or
 *  anything but a directory. */
const ROOT_FILES: readonly RegExp[] = [/^package\.json$/, /^tsconfig(\.[\w-]+)?\.json$/, /\.d\.[cm]?ts$/, /^(readme|copying|license|licence)(\.(md|txt|markdown))?$/i, /\.md$/i];
/** A directory at the root is the walk's, by a plain name: npm reads some names at install whether file or directory
 *  (a build file, by its extension). */
const ROOT_DIR = /^[\w-]+$/;
/** The repository whose core and lockfile the boundary checks against. */
const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
/** The core's production tree as the repository's lockfile pins it, by path: the bundle tool's one walk (RI-41). */
const PINS = coreTree(REPO);
/** The names npm installs beside an edition: the core's and every package of the core's tree. An edition by one of them
 *  would be installed in that package's place, and the core would load its code as its own. */
const CORE_TREE: ReadonlySet<string> = new Set([PEER, ...PINS.map((p) => nameAt(p.path))]);

/**
 * The edition's shipped tree is what the core's walk reads (node/edition-files.ts, `editionWalk`, the one copy): every
 * file but its own tests and its dependencies' trees, `dist/` included (CSR-WO-1007a's F3) and extensions or none
 * (CSR-WO-1007b's H-1). The node admits that same list at start and loads nothing else of the edition (NODE-9), and an
 * import that resolves to a file outside it is a finding here: reachability is closed. Those two directories are not
 * held to these rules (a test imports node:test; a dependency is its own author's), and nothing shipped may import into
 * them (UNSHIPPED).
 */
const UNSHIPPED: readonly string[] = [...SKIP_TOP];

/** The edition's source files, by the core's walk. A symbolic link anywhere in the tree is itself a finding, and so is
 *  an entry that is neither a file nor a directory (F68); `special` says whether there was one. */
function sourceFiles(dir: string, findings: Finding[]): { files: string[]; special: boolean } {
  const { files, links, others } = editionWalk(dir);
  const at = (p: string): string => relative(dir, p).split(sep).join("/");
  for (const p of links) findings.push({ file: at(p), rule: "symlink", detail: "a symbolic link in an edition's tree could lead anywhere; editions hold files" });
  for (const p of others) findings.push({ file: at(p), rule: "special-file", detail: "neither a file nor a directory (a named pipe, a socket, a device): editions hold files, and reading one can block" });
  return { files, special: others.length > 0 };
}

/** F22 (CSR-WO-3004 R3): a package.json as Node's own reader must read it, one value for each key: a key given twice (in
 *  any spelling, escapes decoded) is read one way here and another way by Node, so the file is refused, not guessed. */
function packageJson(text: string): Record<string, unknown> {
  const value = parseJsonStrict(text, 64);
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}
/** The `type` of the package scope `file` is in, as Node finds it: the nearest package.json at or above the file's
 *  directory, inside the edition. Undefined when that package.json declares none (Node then picks by the file's syntax),
 *  "unreadable" when it does not parse, and "outside" when no package.json lies inside the edition. */
function scopeType(file: string, edition: string): string | undefined {
  for (let d = dirname(file); d === edition || d.startsWith(`${edition}${sep}`); d = dirname(d)) {
    let text: string;
    try {
      text = readFileSync(join(d, "package.json"), "utf8");
    } catch {
      continue;
    }
    try {
      const type = packageJson(text)["type"];
      return typeof type === "string" ? type : undefined;
    } catch {
      return "unreadable";
    }
  }
  return "outside";
}

/** A WebAssembly module's first four bytes: Node loads a file with no extension that starts with them as WebAssembly. */
function wasmHeader(file: string): boolean {
  try {
    const head = readFileSync(file).subarray(0, 4);
    return head.length === 4 && head[0] === 0x00 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d;
  } catch {
    return false;
  }
}

/**
 * (h) CSR-WO-3004 R2-1: the format Node 24 gives `file` (a real path inside `edition`) when it loads it, by its loader's
 * own rules, measured on 24.21.0: the extension first; for `.js`, `.ts` and no extension, the package scope's `type`;
 * with none, Node chooses by the file's syntax ("by-syntax"); a file with no extension that starts with a WebAssembly
 * header is WebAssembly. Anything else is named by its extension.
 */
export function nodeFormat(file: string, edition: string): string {
  const ext = extname(file);
  const fixed: Readonly<Record<string, string>> = { ".mjs": "module", ".mts": "module-typescript", ".cjs": "commonjs", ".cts": "commonjs-typescript", ".json": "json", ".wasm": "wasm", ".node": "addon" };
  if (Object.hasOwn(fixed, ext)) return fixed[ext] as string;
  if (ext !== ".js" && ext !== ".ts" && ext !== "") return `unknown (${ext})`;
  if (ext === "" && wasmHeader(file)) return "wasm";
  const type = scopeType(file, edition);
  const typescript = ext === ".ts" ? "-typescript" : "";
  if (type === "module") return `module${typescript}`;
  if (type === "commonjs") return `commonjs${typescript}`;
  return type === undefined ? "by-syntax" : `package type ${type}`;
}

/** (h) The finding for a file whose kind these rules do not model, or undefined for an ES module. */
function moduleKind(file: string, edition: string, what: string): Finding | undefined {
  const format = nodeFormat(file, edition);
  if (MODULE_FORMATS.includes(format)) return undefined;
  return { file: relative(edition, file).split(sep).join("/"), rule: "module-kind", detail: `${what} would load as ${format}: an edition ships ES modules only, the one kind these rules model (Node runs every other kind under rules they do not read)` };
}

const nameOf = (n: ts.PropertyName | ts.BindingName | undefined): string | undefined => (n !== undefined && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n)) ? n.text : undefined);

/**
 * Is this identifier a reference, read or written as a value? CSR-WO-3004 R8-2: every identifier is, except in the
 * positions listed here, each by the parent's kind and the slot the identifier fills, so a node kind these rules never
 * met reads as a reference and is refused, not passed. Not a reference:
 * - a name being declared: a binding, function, class, parameter, type parameter, type, interface, enum or namespace;
 * - a member's name: after `.`, a property key, a method or accessor name, a destructuring key, an enum member, a JSX
 *   attribute's name, the name after `import.` or `new.`;
 * - an import's or export's name (an export with no source names a local binding, which the module declares);
 * - a label;
 * - a type position, which no JavaScript file holds (rule (f) refuses its syntax there) and which an edition's
 *   TypeScript never runs (NODE-9 loads JavaScript only): a type's name, a `typeof` type query, and the names of an
 *   `implements` clause or an interface's `extends`. A class's `extends` is a value: the class's prototype is it.
 * A shorthand property (`{ fetch }`) is a reference: it reads the binding it names.
 */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent;
  return !(declaredName(id, p) || memberName(id, p) || moduleName(id, p) || labelName(id, p) || typeName(id));
}

/** The node kinds whose `name` slot declares a binding or a type. */
const declares = (p: ts.Node): boolean =>
  ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isFunctionExpression(p) || ts.isClassDeclaration(p) || ts.isClassExpression(p) || ts.isBindingElement(p) ||
  ts.isTypeParameterDeclaration(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) || ts.isEnumDeclaration(p) || ts.isModuleDeclaration(p) || ts.isImportEqualsDeclaration(p) || ts.isNamespaceExportDeclaration(p);
const declaredName = (id: ts.Identifier, p: ts.Node): boolean => declares(p) && (p as ts.NamedDeclaration).name === id;

/** The node kinds whose `name` slot names a member, never a binding. */
const names = (p: ts.Node): boolean =>
  ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p) ||
  ts.isEnumMember(p) || ts.isJsxAttribute(p) || ts.isPropertyAccessExpression(p) || ts.isMetaProperty(p) || ts.isNamedTupleMember(p);
const memberName = (id: ts.Identifier, p: ts.Node): boolean => (names(p) && (p as ts.NamedDeclaration).name === id) || (ts.isQualifiedName(p) && p.right === id) || (ts.isBindingElement(p) && p.propertyName === id);

const moduleName = (id: ts.Identifier, p: ts.Node): boolean =>
  ((ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) && (p.name === id || p.propertyName === id)) || ((ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isNamespaceExport(p)) && p.name === id);

const labelName = (id: ts.Identifier, p: ts.Node): boolean => (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) && p.label === id;

/** A type position: the identifier, or the qualified name it heads, is a type's name or a type query's, or the
 *  expression of an `implements` clause or an interface's `extends`. */
function typeName(id: ts.Identifier): boolean {
  let n: ts.Node = id;
  while (ts.isQualifiedName(n.parent) && n.parent.left === n) n = n.parent;
  const p = n.parent;
  if ((ts.isTypeReferenceNode(p) && p.typeName === n) || (ts.isTypeQueryNode(p) && p.exprName === n) || (ts.isImportTypeNode(p) && p.qualifier === n) || (ts.isTypePredicateNode(p) && p.parameterName === n)) return true;
  if (ts.isExpressionWithTypeArguments(p) && p.expression === n && ts.isHeritageClause(p.parent)) return p.parent.token === ts.SyntaxKind.ImplementsKeyword || ts.isInterfaceDeclaration(p.parent.parent);
  return false;
}

/** The static rules, over every source file of the edition. */
export function checkSource(dir: string): Finding[] {
  const findings: Finding[] = [];
  const edition = realpathSync(dir);
  const { files, special } = sourceFiles(dir, findings);
  // F68: with a special file anywhere in the tree, nothing more is read: a named pipe opened as a package.json blocks.
  if (special) return findings;
  // Every file the walk read, by its real path: an import that reaches anything else reaches code these
  // rules never saw (CSR-WO-1007b §1.5).
  const read = new Set(files.map((f) => realpathSync(f)));
  // An import must land on a file these rules read, so every module the entry can reach is checked.
  const pkg = entryFilesChecked(dir, edition, read, findings);
  // (i) The built-ins the edition declares; a declaration that fails the one reading is a finding, and declares none.
  let declared: ReadonlySet<string> = new Set();
  if (pkg !== undefined) {
    try {
      declared = new Set(declaredBuiltins(pkg));
    } catch (err) {
      findings.push({ file: "package.json", rule: "builtins-declaration", detail: `${err instanceof Error ? err.message : "unreadable"} (node/RULES.md NODE-10)` });
    }
  }
  // (h) Every file read here is of a kind these rules model, as Node would load it.
  for (const file of files) {
    const kind = moduleKind(realpathSync(file), edition, "this file");
    if (kind !== undefined) findings.push(kind);
  }
  for (const file of files) {
    const rel = relative(dir, file).split(sep).join("/");
    const add = (rule: string, detail: string): void => {
      findings.push({ file: rel, rule, detail });
    };
    // A file with no extension is JavaScript to Node, so it is parsed as JavaScript here.
    const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, basename(file).includes(".") ? undefined : ts.ScriptKind.JS);
    // (f) A file these rules cannot read as written is a finding, whatever else they find in it.
    const { diagnostics, checker } = fileProgram(src);
    for (const d of diagnostics) {
      const { line } = d.start === undefined ? { line: -1 } : src.getLineAndCharacterOfPosition(d.start);
      add("parse-error", `line ${String(line + 1)}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}: a statement these rules cannot parse can hide an import from every one of them`);
    }
    /** Local names bound to a type-only core import, and to a core namespace. */
    const typeOnly = new Set<string>();
    const namespaces = new Set<string>();

    const relativeSpecifier = (spec: string): void => {
      if (spec.includes("%")) {
        add("import-outside-exports", `"${spec}": an encoded specifier cannot be checked`);
        return;
      }
      let target: string;
      try {
        target = realpathSync(fileURLToPath(new URL(spec, pathToFileURL(file))));
      } catch {
        add("import-outside-exports", `"${spec}" does not resolve to a file in the edition`);
        return;
      }
      if (target !== edition && !target.startsWith(`${edition}${sep}`)) {
        add("import-outside-exports", `"${spec}" resolves outside the edition (${relative(edition, target).split(sep).join("/")})`);
        return;
      }
      const inside = relative(edition, target).split(sep);
      if (inside.length > 1 && UNSHIPPED.includes(inside[0] as string)) {
        add("import-unshipped", `"${spec}" reaches ${inside[0] ?? ""}/: shipped code imports neither the edition's tests nor its dependencies' trees, and code there runs when the entry is imported`);
        return;
      }
      if (!read.has(target)) {
        add("import-unread", `"${spec}" resolves to ${relative(edition, target).split(sep).join("/")}, which these rules did not read: every file an import can reach is read`);
        return;
      }
      // (h) A file read here that Node would load as another kind than an ES module.
      const kind = moduleKind(target, edition, `"${spec}"`);
      if (kind !== undefined) add("module-kind", `${kind.detail} (it reaches ${kind.file})`);
    };

    // First pass: imports and re-exports, so local names are known before they are used.
    for (const stmt of src.statements) {
      // R9-3: a module namespace that exports `then` is a thenable: the import that loads the edition resolves through it,
      // to a value of the edition's choosing. Refused in every file, since `export *` carries a name on.
      if (exportedNames(stmt).includes("then")) add("then-export", "then: a module that exports then makes its namespace a thenable, so the import that loads it hands on whatever that then chooses (node/RULES.md NODE-9)");
      if (ts.isImportEqualsDeclaration(stmt) && ts.isExternalModuleReference(stmt.moduleReference)) add("core-import", "import = require(): an edition's imports are ES imports, checked by name");
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const spec = stmt.moduleSpecifier.text;
        const clause = stmt.importClause;
        if (spec === "@clearseal/core") {
          const bindings = clause?.namedBindings;
          if (clause?.isTypeOnly === true) {
            if (clause.name !== undefined) typeOnly.add(clause.name.text);
            if (bindings !== undefined && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
            if (bindings !== undefined && ts.isNamedImports(bindings)) for (const el of bindings.elements) typeOnly.add(el.name.text);
            continue;
          }
          if (clause?.name !== undefined) add("core-import", "a default import of the core: an edition imports only types from the core");
          if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
            namespaces.add(bindings.name.text);
            add("core-import", `import * as ${bindings.name.text}: a namespace reaches every control; an edition imports only types from the core`);
          }
          if (bindings !== undefined && ts.isNamedImports(bindings)) {
            for (const el of bindings.elements) {
              if (el.isTypeOnly) {
                typeOnly.add(el.name.text);
                continue;
              }
              const imported = (el.propertyName ?? el.name).text;
              add("core-import", `${imported}: an edition imports only types from the core; the node's entry is the core's own (clearseal-node)`);
            }
          }
        } else if (spec.startsWith("@clearseal/core/")) add("import-outside-exports", `"${spec}": the core is reached only through its package entry`);
        else if (spec.startsWith(".")) relativeSpecifier(spec);
        else if (BUILTINS.has(spec)) {
          if (!ALLOWED_BUILTINS.has(spec)) add("builtin-forbidden", `"${spec}": an edition reaches outside the process only through a tool's cage`);
          else if (!declared.has(spec)) add("builtin-undeclared", `"${spec}": not in the edition's clearseal.builtins, and the node refuses at load a built-in the edition did not declare (NODE-10)`);
        } else add("import-outside-exports", `"${spec}": an edition depends on the core's package entry and nothing else`);
      }
      if (ts.isExportDeclaration(stmt) && stmt.moduleSpecifier !== undefined && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const spec = stmt.moduleSpecifier.text;
        if (spec.startsWith(".")) relativeSpecifier(spec);
        else if (!stmt.isTypeOnly) add("core-reexport", `re-exports from "${spec}": an edition exports its own kinds, never the core's values`);
      }
    }

    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) add("dynamic-import", "import(): an edition's imports are static and checked");
      // (c) import.meta, in any form: an edition names no file of its own, its manifest least of all.
      if (ts.isMetaProperty(node) && node.keywordToken === ts.SyntaxKind.ImportKeyword) add("import-meta", "import.meta: an edition refers to no file by its own location; the operator names the manifest (CLEARSEAL_MANIFEST)");
      // (d) a property of a core namespace, read in an expression.
      if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && ts.isIdentifier(node.expression) && namespaces.has(node.expression.text)) add("core-namespace-access", `${node.expression.text}${ts.isPropertyAccessExpression(node) ? `.${node.name.text}` : "[...]"}: an edition reads nothing from the core's namespace`);

      if (ts.isIdentifier(node) && isReference(node)) {
        const t = node.text;
        // (c) process, by any name: every alias starts from a reference to process itself.
        if (t === "process") add("process-referenced", "process: an edition reads nothing from the process; the core reads the configuration and starts the node");
        if (FORBIDDEN_GLOBALS.has(t)) add("forbidden-global", `${t}: code loading and network access go through the core and the cage`);
        if (CONTROL_NAMES.has(t)) add("control-constructed", `${t}: the core's gate, registry and transport are built by the core alone`);
        if (typeOnly.has(t)) add("type-import-as-value", `${t}: imported from the core as a type, used as a value`);
        // R9-2: a free name, which a getter on Object.prototype could answer for, must be a global an edition may use.
        if (t !== "process" && !FORBIDDEN_GLOBALS.has(t) && !CONTROL_NAMES.has(t) && !PERMITTED_GLOBALS.has(t) && !boundHere(node, src, checker)) add("free-name", `${t}: no binding in this file, so V8 resolves it in the global scope and its prototype chain; an edition names only its own bindings and the globals it may use`);
      }
      // R9-2, defence in depth (the lockdown freezes the built-ins at run time): no write to a global, a member of one or a
      // prototype, by assignment, update, delete or a defining call; and no write of __proto__ anywhere.
      const written: ts.Expression[] = [];
      if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) written.push(...(node.operatorToken.kind === ts.SyntaxKind.EqualsToken ? assignedTargets(node.left) : [node.left]));
      if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) written.push(node.operand);
      if (ts.isDeleteExpression(node)) written.push(node.expression);
      if ((ts.isForInStatement(node) || ts.isForOfStatement(node)) && !ts.isVariableDeclarationList(node.initializer)) written.push(...assignedTargets(node.initializer));
      if (ts.isCallExpression(node) && DEFINING_CALLS.has(accessedName(node.expression) ?? "") && node.arguments[0] !== undefined) written.push(node.arguments[0]);
      if (ts.isCallExpression(node) && DEFINING_METHODS.has(accessedName(node.expression) ?? "") && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression))) written.push(node.expression.expression);
      for (const w of written) {
        const root = chainRoot(w);
        if (accessedName(w) === "__proto__") add("prototype-write", `${w.getText(src).slice(0, 80)}: an edition sets no object's prototype by __proto__`);
        else if (root !== undefined && !boundHere(root, src, checker) && isReference(root)) add("global-write", `${w.getText(src).slice(0, 80)}: an edition writes to no global, no member of one and no prototype (the lockdown freezes them; this is its second layer)`);
      }

      // No verifier: a member named verify in any form, and no member whose name cannot be read.
      const memberName = ts.isMethodDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) || ts.isShorthandPropertyAssignment(node) ? node.name : undefined;
      if (memberName !== undefined) {
        if (ts.isComputedPropertyName(memberName)) {
          const e = memberName.expression;
          if (ts.isStringLiteral(e) && e.text === "verify") add("control-constructed", "a verify member: an edition does not verify tokens");
          else if (!ts.isStringLiteral(e) && !ts.isNumericLiteral(e)) add("computed-member", "a member whose name is computed cannot be checked");
        } else if (nameOf(memberName) === "verify") add("control-constructed", "a verify member: an edition does not verify tokens");
      }
      if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) && node.argumentExpression.text === "verify") add("control-constructed", 'a ["verify"] member: an edition does not verify tokens');
      if (ts.isHeritageClause(node) && node.types.some((t) => /\bVerifier\b/.test(t.expression.getText(src)))) add("control-constructed", "implements Verifier: the verifier is the core's");
      ts.forEachChild(node, visit);
    };
    visit(src);
  }
  if (pkg !== undefined) installTime(pkg, dir, new Set(files.filter((f) => !relative(dir, f).includes(sep)).map((f) => basename(f))), findings);
  return findings;
}

/**
 * One file as a program of its own, through the public Program API: its syntactic diagnostics (the parse's own errors,
 * and for a JavaScript file the TypeScript-only syntax Node would refuse) and a checker that binds its names. Nothing is
 * resolved and no library is loaded, and the file is a module whatever it holds (as Node loads an edition's files), so a
 * name resolves only to what the file itself declares or imports.
 */
function fileProgram(src: ts.SourceFile): { diagnostics: readonly ts.Diagnostic[]; checker: ts.TypeChecker } {
  const host = ts.createCompilerHost({});
  host.getSourceFile = (name) => (name === src.fileName ? src : undefined);
  host.fileExists = (name) => name === src.fileName;
  host.readFile = () => undefined;
  const program = ts.createProgram({ rootNames: [src.fileName], options: { noResolve: true, noLib: true, allowJs: true, types: [], moduleDetection: ts.ModuleDetectionKind.Force }, host });
  return { diagnostics: program.getSyntacticDiagnostics(src), checker: program.getTypeChecker() };
}

/**
 * (c) CSR-WO-3004 R9-2: does this reference resolve to a binding V8 creates in this file: a variable, a parameter, a
 * function, a class, a catch binding or a value import? Not a type, an interface, a type-only import, a JSDoc type, an
 * ambient (`declare`) name, a namespace, or a name the checker makes up (`arguments`, `globalThis`, `undefined`): each of
 * those leaves the name unbound, for V8 to resolve in the global scope at run time.
 */
function boundHere(id: ts.Identifier, src: ts.SourceFile, checker: ts.TypeChecker): boolean {
  const p = id.parent;
  const symbol = ts.isShorthandPropertyAssignment(p) && p.name === id ? checker.getShorthandAssignmentValueSymbol(p) : checker.getSymbolAtLocation(id);
  return (symbol?.declarations ?? []).some((d) => d.getSourceFile() === src && valueBinding(d) && !ambient(d));
}

/** Declared in an ambient context: with `declare` itself, or inside a `declare` block (`declare global`, a `declare
 *  namespace`), which the parser marks on every node within. */
const ambient = (d: ts.Node): boolean => {
  for (let x: ts.Node | undefined = d; x !== undefined; x = x.parent) if (ts.canHaveModifiers(x) && (ts.getModifiers(x) ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return true;
  return false;
};

function valueBinding(d: ts.Node): boolean {
  if (ts.isFunctionDeclaration(d)) return d.body !== undefined && !inJsDoc(d);
  if (ts.isVariableDeclaration(d) || ts.isParameter(d) || ts.isFunctionExpression(d) || ts.isClassDeclaration(d) || ts.isClassExpression(d) || ts.isBindingElement(d)) return !inJsDoc(d);
  if (ts.isImportClause(d)) return !d.isTypeOnly;
  if (ts.isImportSpecifier(d)) return !d.isTypeOnly && !d.parent.parent.isTypeOnly;
  if (ts.isNamespaceImport(d)) return !d.parent.isTypeOnly;
  return false;
}

const inJsDoc = (n: ts.Node): boolean => {
  for (let x: ts.Node | undefined = n; x !== undefined; x = x.parent) if (ts.isJSDoc(x) || x.kind === ts.SyntaxKind.JSDocTypedefTag || x.kind === ts.SyntaxKind.JSDocCallbackTag) return true;
  return false;
};

/** The identifier an access chain starts from (`a` of `a.b[c].d`), through parentheses, non-null marks and type
 *  assertions, but not through a call: what a call returns may be a fresh object (`Object.create(null)`), and a write to
 *  a built-in by way of a call or an alias is the lockdown's to refuse at run time (NODE-3), not this rule's. */
function chainRoot(e: ts.Expression): ts.Identifier | undefined {
  let x: ts.Expression = e;
  for (;;) {
    if (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
    else if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) x = x.expression;
    else return ts.isIdentifier(x) ? x : undefined;
  }
}

/** The places an assignment writes: the target itself, or each leaf of a destructuring pattern. */
function assignedTargets(target: ts.Expression): ts.Expression[] {
  const t = ts.isParenthesizedExpression(target) ? target.expression : target;
  if (ts.isArrayLiteralExpression(t)) return t.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : assignedTargets(ts.isSpreadElement(el) ? el.expression : el)));
  if (ts.isObjectLiteralExpression(t))
    return t.properties.flatMap((pr) => (ts.isPropertyAssignment(pr) ? assignedTargets(pr.initializer) : ts.isShorthandPropertyAssignment(pr) ? [pr.name] : ts.isSpreadAssignment(pr) ? assignedTargets(pr.expression) : []));
  if (ts.isBinaryExpression(t) && t.operatorToken.kind === ts.SyntaxKind.EqualsToken) return assignedTargets(t.left);
  return [t];
}

/** The member a property access or element access names, when it is written out. */
const accessedName = (e: ts.Expression): string | undefined =>
  ts.isPropertyAccessExpression(e) ? e.name.text : ts.isElementAccessExpression(e) && (ts.isStringLiteral(e.argumentExpression) || ts.isNoSubstitutionTemplateLiteral(e.argumentExpression)) ? e.argumentExpression.text : undefined;

/** The names an `export` statement or declaration gives the module (R9-3 reads them for `then`). */
function exportedNames(stmt: ts.Statement): string[] {
  if (ts.isExportDeclaration(stmt)) {
    const clause = stmt.exportClause;
    if (clause === undefined) return [];
    if (ts.isNamespaceExport(clause)) return [clause.name.text];
    return clause.elements.map((el) => el.name.text);
  }
  const exported = ts.canHaveModifiers(stmt) && (ts.getModifiers(stmt) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
  if (!exported) return [];
  if (ts.isVariableStatement(stmt)) return stmt.declarationList.declarations.flatMap((d) => bindingNames(d.name));
  if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt) || ts.isModuleDeclaration(stmt)) && stmt.name !== undefined && ts.isIdentifier(stmt.name)) return [stmt.name.text];
  return [];
}

const bindingNames = (n: ts.BindingName): string[] => (ts.isIdentifier(n) ? [n.text] : n.elements.flatMap((el) => (ts.isOmittedExpression(el) ? [] : bindingNames(el.name))));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** (g) Install-time code, by allowlist over the package.json (PACKAGE_KEYS) and over the files at the root (ROOT_FILES,
 *  beside the source the walk read there, `walked`). */
function installTime(pkg: Record<string, unknown>, dir: string, walked: ReadonlySet<string>, findings: Finding[]): void {
  const add = (detail: string): void => {
    findings.push({ file: "package.json", rule: "install-time", detail: `${detail}: installing an edition runs none of its code or anyone else's, before any node exists` });
  };
  for (const key of Object.keys(pkg)) if (!PACKAGE_KEYS.has(key)) add(`${key}: not a field an edition's package.json may declare`);
  // FEEDBACK F40: a name that is no string is refused, not skipped.
  if (typeof pkg["name"] !== "string") add("name: not a string; an edition is installed and imported by its name");
  else if (CORE_TREE.has(pkg["name"])) add(`name: ${pkg["name"].slice(0, 64)} is the core's or a package of the core's tree, so installing the edition would put its code in that package's place`);
  // CSR-WO-3004 R8-1: the export check installs the edition at node_modules/<name>, so its name is a package name npm
  // installs, and nothing that leads out of that place.
  else if (!PACKAGE_NAME.test(pkg["name"])) add(`name: ${JSON.stringify(pkg["name"].slice(0, 64))} is not a package name npm installs`);
  const scripts = pkg["scripts"];
  if (scripts !== undefined && !isRecord(scripts)) add("scripts is not an object");
  if (isRecord(scripts)) for (const name of Object.keys(scripts)) if (!SCRIPT_NAMES.has(name) || typeof scripts[name] !== "string") add(`scripts.${name}: not a script an edition may declare (${[...SCRIPT_NAMES].join(", ")}, which npm runs only when asked)`);
  const peers = pkg["peerDependencies"];
  if (peers !== undefined && !(isRecord(peers) && Object.keys(peers).every((k) => k === PEER))) add(`peerDependencies: an edition's one peer is ${PEER}`);
  if (isRecord(peers) && Object.hasOwn(peers, PEER) && !(typeof peers[PEER] === "string" && PEER_VERSION.test(peers[PEER]))) add(`peerDependencies.${PEER}: ${JSON.stringify(peers[PEER]).slice(0, 64)} is not an exact version, so the edition would name what npm installs as the core`);
  const block = pkg["clearseal"];
  if (isRecord(block)) for (const key of Object.keys(block)) if (!CLEARSEAL_KEYS.has(key)) add(`clearseal.${key}: not a field of the clearseal block`);
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory() ? !ROOT_DIR.test(e.name) : !walked.has(e.name) && !ROOT_FILES.some((re) => re.test(e.name))) findings.push({ file: e.name, rule: "install-time", detail: "not an entry an edition's root may hold (npm reads some at install, file or directory: a build file it runs, a lockfile that decides what it installs); installing an edition runs none of its code or anyone else's, before any node exists" });
  }
}

/**
 * Every file the package's `exports` names must be one the walk read (CSR-WO-1007b §1.5): an entry the
 * rules never read is code that runs, unchecked, the moment the node imports the edition. Returns the package.json as
 * read, or undefined when it is missing or unreadable.
 */
function entryFilesChecked(dir: string, edition: string, read: ReadonlySet<string>, findings: Finding[]): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = readFileSync(join(dir, "package.json"), "utf8");
  } catch {
    findings.push({ file: "package.json", rule: "no-entry", detail: 'no package.json: an edition has one entry, exports["."]' });
    return undefined;
  }
  let pkg: Record<string, unknown>;
  try {
    pkg = packageJson(text);
  } catch (err) {
    findings.push({ file: "package.json", rule: "package-json", detail: `${err instanceof Error ? err.message : "unreadable"}: Node and these rules would read the package's fields apart (FEEDBACK F22)` });
    return undefined;
  }
  oneEntry(pkg["exports"], findings);
  const targets: string[] = [];
  // A target under a "types" condition is for the type checker, never loaded by a node: the one target not judged here.
  // Under any other condition, whatever file it names is code like any other (CSR-WO-3004 R3).
  const collect = (v: unknown, key: string): void => {
    if (typeof v === "string") {
      if (key !== "types") targets.push(v);
    } else if (typeof v === "object" && v !== null) for (const [k, inner] of Object.entries(v as Record<string, unknown>)) collect(inner, Array.isArray(v) ? key : k);
  };
  collect(pkg["exports"], "");
  // (h) CSR-WO-3004 R2-1: `main` is the entry Node loads when there is no `exports`, so it is held to the same rules.
  const main = pkg["main"];
  if (typeof main === "string") targets.push(main.startsWith(".") ? main : `./${main}`);
  for (const t of targets) {
    if (!t.startsWith(".")) continue;
    let target: string;
    try {
      target = realpathSync(join(dir, t));
    } catch {
      findings.push({ file: "package.json", rule: "entry-unread", detail: `exports names "${t}", which does not resolve to a file` });
      continue;
    }
    if (target !== edition && !target.startsWith(`${edition}${sep}`)) findings.push({ file: "package.json", rule: "entry-unread", detail: `exports names "${t}", which resolves outside the edition` });
    else if (!read.has(target)) findings.push({ file: "package.json", rule: "entry-unread", detail: `exports names "${t}", which these rules did not read: an entry the checker cannot read is code that runs unchecked when the node imports the edition` });
    else if (moduleKind(target, edition, "") !== undefined) findings.push({ file: "package.json", rule: "module-kind", detail: `the entry "${t}" would load as ${nodeFormat(target, edition)}: an edition's entries are ES modules only, the one kind these rules model` });
  }
  return pkg;
}

/**
 * The one entry an edition has: `exports["."]`, a file or an object of the `types` and `default` conditions alone, and no
 * other subpath. Read here, before any code of the edition runs (CSR-WO-3004 R8-1; the export check read it before).
 */
function oneEntry(exp: unknown, findings: Finding[]): void {
  const add = (rule: string, detail: string): void => {
    findings.push({ file: "package.json", rule, detail });
  };
  const dot = typeof exp === "string" ? exp : isRecord(exp) ? exp["."] : undefined;
  if (isRecord(dot)) {
    const extra = Object.keys(dot).filter((c) => c !== "types" && c !== "default");
    if (extra.length > 0) add("conditional-exports", `exports["."] has conditions ${extra.join(", ")}: an edition has one entry, and what is checked is what loads`);
  }
  if (typeof (isRecord(dot) ? dot["default"] : dot) !== "string") add("no-entry", 'an edition has one entry, exports["."]');
  if (isRecord(exp) && Object.keys(exp).some((k) => k !== ".")) add("conditional-exports", 'an edition exports one entry, "."');
}

/** CSR-WO-3004 R8-3: how long the export check may run before its child is killed and the edition refused: the core
 *  loader's limit (node/edition-loader.ts). */
export const EXPORT_CHECK_TIMEOUT_MS = EDITION_LOAD_TIMEOUT_MS;

export interface ExportCheckOptions {
  /** The time limit, in milliseconds (EXPORT_CHECK_TIMEOUT_MS by default). */
  timeoutMs?: number;
}

const isFinding = (v: unknown): v is Finding =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join(",") === "detail,file,rule" && ["file", "rule", "detail"].every((k) => typeof (v as Record<string, unknown>)[k] === "string");

/** The export rules' findings from the child's result, or why the result is no list of findings. */
export function exportFindings(result: Record<string, unknown>): Finding[] | string {
  const { findings } = result;
  return Array.isArray(findings) && findings.every(isFinding) ? findings : "the authenticated report does not carry a well-formed findings array";
}

/**
 * Every finding for the edition in `dir`; none means it keeps to the boundary. CSR-WO-3004 R8-1: no code of the edition
 * runs while any static finding stands, whatever its rule.
 */
export function checkEdition(dir: string, options: ExportCheckOptions = {}): Finding[] {
  const source = checkSource(dir);
  return source.length > 0 ? source : runExportCheck(dir, options);
}

/**
 * The export check alone, with no static rule before it: checkEdition's second half, exported so a test can hold the
 * child's own layers to account with an edition the static rules refuse. CSR-WO-3004 R9: it is the core's one loader
 * (node/edition-loader.ts) with the export rules as its purpose, run on a copy of the edition (its tree but the top-level
 * test/ and node_modules/, which nothing shipped imports) installed beside a copy of the core in scratch outside the
 * checkout, never on a path inside the repository.
 */
export function runExportCheck(dir: string, options: ExportCheckOptions = {}): Finding[] {
  const loaded = loadEdition(dir, "exports", { timeoutMs: options.timeoutMs ?? EXPORT_CHECK_TIMEOUT_MS });
  if (!loaded.ok) return [{ file: "package.json", rule: "check-failed", detail: `the export check did not ${loaded.stage === "setup" ? "run" : "complete"}: ${loaded.detail}` }];
  const findings = exportFindings(loaded.result);
  return typeof findings === "string" ? [{ file: "package.json", rule: "check-failed", detail: `the export check did not complete: ${findings}` }] : findings;
}

/** (j) The lockfile fields a bundle's entry may hold (CSR-WO-3004 R5): what a package declares and where its tarball is
 *  in the bundle. Anything else is refused without being named here: a field by which npm would link, skip, choose by
 *  platform, or run a package's install scripts (it runs them only where the lockfile marks them, measured). */
const LOCK_KEYS: ReadonlySet<string> = new Set(["version", "resolved", "integrity", "license", "dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "engines", "bin"]);
/** (j) The scripts npm runs of a package installed from a tarball, when scripts run at all (measured: npm 11.19.0 runs
 *  these three, and a build file as the install script, and no other script of a dependency). The second layer under
 *  the lockfile's own rule above: refused anywhere in a bundle's tree. */
const INSTALL_SCRIPTS: ReadonlySet<string> = new Set(["preinstall", "install", "postinstall"]);

/**
 * (j) The bundle as a whole (CSR-WO-3004 R5; release/RULES.md RI-41, RI-42): the one input a node is installed from.
 * - Its directory holds its manifest, package.json, lockfile and one tarball per package, and nothing else; the manifest
 *   is held to its shape and names the two files by their SHA-256.
 * - Its package.json names the core and the edition, each by its tarball; its lockfile names every package of the
 *   manifest, at the manifest's path, by its version, its tarball and that tarball's SHA-512, with only the fields above.
 * - Its packages are the core (packed from this repository, byte for byte), the edition, and the core's production tree
 *   at exactly the repository lockfile's pins, all of them: a package no pin names is refused, and so is
 *   a pin moved or missing.
 * - Installed as documented (offline, scripts disabled), it is exactly the manifest's listing; the edition installed
 *   is held to every edition rule (checkEdition), and no package of the tree declares an install script or ships a build
 *   file.
 */
export function checkBundle(dir: string, options: ExportCheckOptions = {}): Finding[] {
  const findings: Finding[] = [];
  const add = (file: string, detail: string): void => {
    findings.push({ file, rule: "bundle", detail: `${detail}: a node is installed from its checked bundle, and nothing else` });
  };
  let bundle: Bundle;
  try {
    bundle = parseBundle(readFileSync(join(dir, BUNDLE_MANIFEST), "utf8"));
  } catch (err) {
    add(BUNDLE_MANIFEST, `${err instanceof Error ? err.message : "unreadable"}`);
    return findings;
  }
  const byPath = new Map(bundle.packages.map((p) => [p.path, p] as const));
  // The directory: the three files and one tarball per package, regular files only.
  const tarballs = new Set(bundle.packages.map((p) => p.tarball));
  for (const e of readdirSync(dir, { withFileTypes: true })) if (!(e.isFile() && ["package.json", "package-lock.json", BUNDLE_MANIFEST].includes(e.name)) && !(e.isDirectory() && e.name === "tarballs")) add(e.name, "not an entry of a bundle");
  for (const e of readdirSync(join(dir, "tarballs"), { withFileTypes: true })) if (!e.isFile() || !tarballs.has(`tarballs/${e.name}`)) add(`tarballs/${e.name}`, "not the tarball of a package the manifest names");
  const text = (f: string): string | undefined => {
    try {
      const bytes = readFileSync(join(dir, f));
      if (sha256Hex(bytes) !== (f === "package.json" ? bundle.package : bundle.lockfile)) add(f, "its SHA-256 is not the manifest's");
      return bytes.toString("utf8");
    } catch {
      add(f, "missing");
      return undefined;
    }
  };
  const strict = (f: string, t: string | undefined): Record<string, unknown> => {
    try {
      const v = t === undefined ? undefined : parseJsonStrict(t, 64);
      if (isRecord(v)) return v;
    } catch {
      // Refused below.
    }
    add(f, "not a JSON object with unique members");
    return {};
  };
  const pkg = strict("package.json", text("package.json"));
  const lock = strict("package-lock.json", text("package-lock.json"));
  const edition = byPath.get(`node_modules/${bundle.edition}`);
  const core = byPath.get(`node_modules/${CORE_PACKAGE}`);
  if (edition === undefined || core === undefined || bundle.edition === CORE_PACKAGE) {
    add(BUNDLE_MANIFEST, "it names no core and no edition of its own");
    return findings;
  }
  const dependencies = { [CORE_PACKAGE]: `file:${core.tarball}`, [bundle.edition]: `file:${edition.tarball}` };
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const sorted = (o: unknown): unknown => (isRecord(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]])) : o);
  if (Object.keys(pkg).sort().join(",") !== "dependencies,name,private" || pkg["private"] !== true || !same(sorted(pkg["dependencies"]), sorted(dependencies))) add("package.json", "it is a private package whose dependencies are the core and the edition, each by its tarball in the bundle, and nothing else");
  const entries = isRecord(lock["packages"]) ? lock["packages"] : {};
  if (Object.keys(lock).sort().join(",") !== "lockfileVersion,name,packages,requires" || lock["lockfileVersion"] !== 3 || lock["requires"] !== true || lock["name"] !== pkg["name"]) add("package-lock.json", "it is a version 3 lockfile of the bundle's package.json, and nothing else");
  const top = entries[""];
  if (!isRecord(top) || Object.keys(top).sort().join(",") !== "dependencies,name" || top["name"] !== pkg["name"] || !same(sorted(top["dependencies"]), sorted(dependencies))) add("package-lock.json", "its root entry is the bundle's package.json's");
  // Every lockfile path, each by its own key (FEEDBACK F40): the manifest's packages and nothing else.
  for (const [path, entry] of Object.entries(entries)) {
    if (path === "") continue;
    const p = byPath.get(path);
    if (p === undefined || !isRecord(entry)) {
      add("package-lock.json", `${path.slice(0, 200)}: a package the manifest does not name`);
      continue;
    }
    for (const key of Object.keys(entry)) if (!LOCK_KEYS.has(key)) add("package-lock.json", `${path}: ${key.slice(0, 64)} is not a field a bundle's lockfile entry may hold`);
    if (entry["version"] !== p.version || entry["resolved"] !== `file:${p.tarball}` || entry["integrity"] !== p.integrity) add("package-lock.json", `${path}: its version, tarball and integrity are not the manifest's`);
    let bytes: Buffer | undefined;
    try {
      bytes = readFileSync(join(dir, ...p.tarball.split("/")));
    } catch {
      add(p.tarball, "missing");
    }
    if (bytes !== undefined && integrityOf(bytes) !== p.integrity) add(p.tarball, "its SHA-512 is not its integrity");
  }
  for (const p of bundle.packages) if (!Object.hasOwn(entries, p.path)) add("package-lock.json", `${p.path}: the manifest's package, not in the lockfile`);
  // The packages: the core, the edition and the core's tree at the repository's pins, all of them and nothing else.
  const pins = new Map(PINS.map((p) => [p.path, p] as const));
  for (const p of bundle.packages) {
    if (p === core || p === edition) continue;
    const pin = pins.get(p.path);
    if (pin === undefined) add(p.path, "a package the repository's lockfile does not pin: a bundle holds the core, the edition and the core's tree as the repository's lockfile pins it");
    else if (pin.version !== p.version || pin.integrity !== p.integrity) add(p.path, `not the repository lockfile's pin (${pin.version})`);
  }
  for (const pin of PINS) if (!byPath.has(pin.path)) add(pin.path, "a package of the core's tree the bundle does not hold");
  // The edition in a place of the core's tree would run when that package is loaded, before the lockdown (RI-41).
  if (CORE_TREE.has(bundle.edition)) add(edition.path, "the edition is named as a package of the core's tree, whose place it would take");
  // Installed as documented, in scratch (offline, scripts disabled, whatever the findings so far): the listing, the
  // edition's static rules, and install-time code anywhere in the tree. The core's bytes are judged first, by packing this
  // repository's, and no code of the edition runs while any finding stands (CSR-WO-3004 R8-1).
  let scratch: string;
  try {
    scratch = scratchDir();
  } catch (err) {
    add(BUNDLE_MANIFEST, `the bundle's install could not be checked (${err instanceof Error ? err.message : "error"})`);
    return findings;
  }
  try {
    const packs = join(scratch, "packs");
    mkdirSync(packs);
    const [own] = JSON.parse(isolatedNpm(["pack", "--json", "--pack-destination", packs, join(REPO, "packages", "core")], scratch, scratch)) as { filename: string }[];
    if (own === undefined || integrityOf(readFileSync(join(packs, own.filename))) !== core.integrity) add(core.tarball, "not this repository's core, as packed here");
    const root = join(scratch, "root");
    mkdirSync(root);
    for (const f of ["package.json", "package-lock.json", "tarballs"]) cpSync(join(dir, f), join(root, f), { recursive: true });
    isolatedNpm(BUNDLE_INSTALL, root, scratch);
    rmSync(join(root, "node_modules", ".package-lock.json"), { force: true });
    const listing = distributionListing(root, bundle.edition);
    const differs = treeDiffers(listing, bundle);
    if (differs !== undefined) add(BUNDLE_MANIFEST, `installed as documented, ${differs}`);
    for (const path of listing.packages) {
      const at = join(root, ...path.split("/"));
      const manifest = parseJsonStrict(readFileSync(join(at, "package.json"), "utf8"), 64);
      if (path === edition.path) for (const f of checkSource(at)) findings.push({ ...f, file: `${path}/${f.file}` });
      else {
        const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
        for (const name of isRecord(scripts) ? Object.keys(scripts) : []) if (INSTALL_SCRIPTS.has(name)) add(`${path}/package.json`, `scripts.${name}: a script npm runs at install`);
        if (isRecord(manifest) && manifest["gypfile"] !== undefined) add(`${path}/package.json`, "gypfile: a build npm runs at install");
        for (const name of readdirSync(at)) if (/^binding\.gyp$/i.test(name)) add(`${path}/${name}`, "a build file npm runs at install");
      }
      // npm installs a tarball at the path its lockfile names, whatever name the tarball gives itself; every rule
      // above reads names, so a package is the one its path names.
      if (!isRecord(manifest) || manifest["name"] !== nameAt(path)) add(`${path}/package.json`, `its name is not ${nameAt(path)}, the package its path installs`);
    }
    // The export check, on the tree as installed here, its core this repository's by the bytes judged above.
    if (findings.length === 0) for (const f of runExportCheck(join(root, ...edition.path.split("/")), options)) findings.push({ ...f, file: `${edition.path}/${f.file}` });
  } catch (err) {
    add(BUNDLE_MANIFEST, `the bundle's install could not be checked (${err instanceof Error ? (err.message.split("\n")[0] ?? "") : "error"})`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return findings;
}

/** Every package under packages/ other than the core. */
export function editions(packagesDir: string): string[] {
  return readdirSync(packagesDir)
    .filter((name) => name !== "core" && lstatSync(join(packagesDir, name)).isDirectory())
    .map((name) => join(packagesDir, name));
}
