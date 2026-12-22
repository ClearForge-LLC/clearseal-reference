// The supply boundary's static rules (N1; architecture §4 *Core ↔ edition*), in the core since CSR-WO-3004 R10: the
// core's one loader (node/edition-loader.ts) runs them on its own copy of an edition before the child sees it, and starts nothing
// while any finding stands (node/RULES.md NODE-12). They read an edition's files and never import them. The boundary's
// bundle rules and its command (test/boundary/supply-boundary.ts) call them through the loader. An edition may export
// only the kinds that module lists, each declared by name in its package.json; it assembles nothing and names no
// manifest. The rules:
//   (a) imports from @clearseal/core are type-only: an edition holds no core value at all. The node's
//       entry is the core's own (`clearseal-node`), so an edition ships no scaffold (CSR-WO-1007b §1.3);
//   (b) every file an import can reach is read: the walk covers the whole tree, extensions or none, and an
//       import that reaches the edition's own test/ or node_modules/, or any file the walk did not read, is
//       a finding; so is a package entry or exports target it did not read, and a relative specifier with an
//       encoding, a query or a fragment (R11, F88: the last two name a read file as another module). There is
//       nowhere left to hide code that runs when the entry is imported (CSR-WO-1007b §1.5);
//   (c) `process` and `import.meta` are not referenced at all (by name, alias, destructuring,
//       parentheses or computed access), and neither is a forbidden global. Every identifier is read as a reference
//       but in the positions `isReference` lists as names, so a position it never met is a reference, refused
//       (CSR-WO-3004 R8-2: a class's heritage clause was read as a type, and hid a network global). Every reference is
//       bound with the TypeScript checker, and one the file does not bind must be a global PERMITTED_GLOBALS names
//       (CSR-WO-3004 R9-2: V8 resolves an unbound name through the global object's prototype chain; R10-5 narrowed the
//       list to the globals the first-party editions use). A write to a global, a member of one, a prototype or a
//       built-in module's object, and any __proto__ write, is a finding too, the lockdown's second layer, followed to its
//       target through a defining function called by call, apply, a comma or spread arguments, an alias the rule can
//       read, and a prototype reached through an instance (R10-4); a binding's value is not read, so the lockdown is the
//       one layer for a built-in held in one (node/RULES.md NODE-12). A name in a parameter's default resolves as V8
//       resolves it, outside the body's own names (R10-3). A `then` export, in any form, is a finding (R9-3: it makes
//       the module's namespace a thenable);
//   (d) no property of a namespace import of the core is read, even a type-only one's;
//   (e) so process.getBuiltinModule, createRequire, loadEnvFile and every other process member are
//       unreachable: (c) removes process itself;
//   (f) every file parses: a syntactic diagnostic is a finding, because a statement TypeScript misreads
//       is one these rules read as something else (`import source m from "X"` parses as an
//       `import ... =` and a stray string, so "X" escaped every import rule: the re-test's M-1).
//       CSR-WO-1007c §1.3. The parser reads every file as a module, which is how Node runs each file of an edition, even one
//       that neither imports nor exports (CSR-WO-3004 R12-1: parsed as a script, top-level `await` reads as a name,
//       and `await /…/` hid code); a file the parser does not take as a module is a finding;
//   (g) installing the edition runs none of its code or anyone else's, before any node exists: its package.json
//       declares only what an allowlist names (the keys, the script names, the core as its one peer by an exact
//       version, the clearseal block's keys), so it brings no other package and no script npm runs on its own; its
//       name passes the one name rule the loader also reads (`nameRefusal`: none of the core's tree, a built-in's, a
//       node_modules segment, or a segment a file system may read as another name), so it takes no place the core
//       resolves from; and its root holds only the entries an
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
//
// What this is and is not: DEFENSE IN DEPTH. Static reading of JavaScript is best effort against a hostile author, not
// a sandbox. The runtime guarantee is the core's and does not depend on this checker: the lockdown (NODE-2 to NODE-11),
// the pin gate, the genuine registry and the cage. Its parser is TypeScript's, pinned exactly, a dependency of the core
// imported only here; nothing the node's entry reaches before the release check imports this module.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { builtinModules, isBuiltin } from "node:module";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

import { ALLOWED_BUILTINS, declaredBuiltins, editionWalk, packageDirFor, SKIP_TOP } from "./edition-files.ts";
import { MODULE_FORMATS, NETWORK_GLOBALS } from "./lockdown.ts";
import { CORE_PACKAGE } from "../release/digest.ts";
import { DEPENDENCY_MAPS } from "../release/tree-check.ts";
import { parseJsonStrict } from "../transport/json.ts";

export interface Finding {
  /** The file, relative to the edition's directory (or the entry, for an export). */
  file: string;
  rule: string;
  detail: string;
}

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Globals that load code or reach out without an import: refused wherever they are referenced. The network globals are
 *  the lockdown's one list (NODE-11), which deletes them too. */
export const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set(["eval", "Function", ...NETWORK_GLOBALS, "globalThis", "global", "require", "module", "Proxy", "Reflect",
  // belt-and-suspenders: CSR-WO-3004 R2-2 (node/RULES.md NODE-8), the process-wide timeline's globals, which the
  // lockdown removes; named here too, so an edition that counts on them is refused before any node runs it.
  "Performance", "PerformanceEntry", "PerformanceMark", "PerformanceMeasure", "PerformanceObserver", "PerformanceObserverEntryList", "PerformanceResourceTiming"]);
/**
 * (c) CSR-WO-3004 R9-2, narrowed in R10-5 (FEEDBACK F76, the gate's ruling): the globals an edition may name. V8
 * resolves a name no scope of the file binds against the global scope, whose object inherits from Object.prototype; so
 * an accessor defined on any prototype in that chain is reached by every unbound name the global object lacks, in a
 * process where those prototypes are not yet frozen. An unbound name must therefore be one of these, and each is an own
 * property of the global object once the lockdown has run, so resolution stops there (free-names.test.ts checks each in
 * a locked-down child). The list is the globals the first-party editions use, measured: the teaching edition and the
 * core's probe editions. A name off it is refused.
 *
 * Adding one (node/RULES.md NODE-12 states the same): the request names the global and the edition that needs it, and
 * shows (1) why the edition cannot do without it; (2) that it grants nothing the rules forbid or the lockdown takes away: it loads no
 * code, reaches neither the process nor the global object, hides nothing it does, and reaches no other thread or
 * process-wide state; and (3) a test in free-names.test.ts that names it, beside the locked-down child's check that it
 * is an own property of the global object. The list is changed here, and nowhere else.
 */
export const PERMITTED_GLOBALS: ReadonlySet<string> = new Set([
  // ECMAScript's own.
  "Array", "Date", "Error", "JSON", "Map", "Object", "Promise", "RegExp", "String", "Symbol", "undefined",
  // The platform's, as the lockdown leaves them: data, text, events, the timer and clock facades, the console facade and
  // the web crypto object.
  "AbortSignal", "Buffer", "Event", "TextDecoder", "clearImmediate", "clearTimeout", "console", "crypto", "performance", "setImmediate", "setTimeout",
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
const PEER = CORE_PACKAGE;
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
/** A package name npm installs (lower case, at most 214 characters, an optional scope): one whose copy lands at its own
 *  place under the install's node_modules, and nowhere else. */
export const PACKAGE_NAME = /^(?=.{1,214}$)(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** This core's package directory: this module lies at <core>/src/node or <core>/dist/node. */
export const CORE_DIR = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));

const readPackage = (dir: string): Record<string, unknown> => {
  const value = parseJsonStrict(readFileSync(join(dir, "package.json"), "utf8"), 64);
  return isRecord(value) ? value : {};
};

/** The names a package.json declares in `maps`. */
const declaredIn = (dir: string, maps: readonly string[]): string[] => {
  const pkg = readPackage(dir);
  return maps.flatMap((map) => {
    const d = pkg[map];
    return Object.keys(isRecord(d) ? d : {});
  });
};

/** This core's production tree as installed beside it: each package by name, at its real path, found as Node's resolver
 *  finds it from the package that depends on it. Throws when a dependency is missing or installed twice apart. */
export function corePackages(): ReadonlyMap<string, string> {
  const found = new Map<string, string>();
  const deps = (dir: string): string[] => declaredIn(dir, ["dependencies"]);
  const queue: [string, string][] = deps(CORE_DIR).map((n) => [CORE_DIR, n]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [from, name] = next;
    const dir = packageDirFor(name, join(from, "package.json"));
    if (dir === undefined) throw new Error(`the core's dependency ${name} is not installed beside it`);
    const real = realpathSync(dir);
    const prior = found.get(name);
    if (prior !== undefined) {
      if (prior !== real) throw new Error(`the core's tree holds two copies of ${name}`);
      continue;
    }
    found.set(name, real);
    for (const d of deps(real)) queue.push([real, d]);
  }
  return found;
}

/** The names npm installs beside an edition: the core's and every package of its tree. An edition by one of them would be
 *  installed in that package's place, and the core would load its code as its own. Read once, from the installed core. */
let coreTreeNames: ReadonlySet<string> | undefined;
const coreTree = (): ReadonlySet<string> => (coreTreeNames ??= treeNames());

/** CSR-WO-3004 R11: every name the core's tree declares, through each dependency map the release check reads (an
 *  optional or peer dependency is a place npm may install), whether installed here or not; an installed one's own
 *  declarations are followed. */
function treeNames(): Set<string> {
  const names = new Set<string>([CORE_PACKAGE]);
  const queue: [string, string][] = declaredIn(CORE_DIR, DEPENDENCY_MAPS).map((n) => [CORE_DIR, n]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [from, name] = next;
    if (names.has(name)) continue;
    names.add(name);
    const dir = packageDirFor(name, join(from, "package.json"));
    if (dir !== undefined) for (const d of declaredIn(realpathSync(dir), DEPENDENCY_MAPS)) queue.push([realpathSync(dir), d]);
  }
  return names;
}

/**
 * CSR-WO-3004 R11 (FEEDBACK F85): why an edition may not be named `name`, or undefined. One rule, read by rule (g) on
 * the tree and by the core's loader before it copies anything (node/edition-loader.ts). The name must be one npm
 * installs (F69), and none that could take a place the core resolves from where npm installs an edition beside the
 * core: the core's own or a package of its tree (or one nested under such a name), a built-in module's, or one with a
 * `node_modules` segment, which Node's lookup reads as a directory of its own (the release check refuses such a slot
 * too, RI-3). A segment ending in a dot or holding `~` is refused as well: a file system may read either as another
 * name (a dropped trailing dot, a short name), which this rule does not try to predict.
 */
export function nameRefusal(name: unknown): string | undefined {
  if (typeof name !== "string") return "not a string; an edition is installed and imported by its name";
  if (!PACKAGE_NAME.test(name)) return `${JSON.stringify(name.slice(0, 64))} is not a package name npm installs`;
  if (name.split("/").some((s) => s.endsWith(".") || s.includes("~"))) return `${name} has a segment ending in a dot or holding ~, which a file system may read as another name`;
  if (name.split("/").includes("node_modules")) return `${name} names a node_modules directory, which Node's lookup reads as one of its own`;
  for (const p of coreTree()) if (name === p || name.startsWith(`${p}/`)) return `${name} is the core's or a package of the core's tree, so installing the edition would put its code in that package's place`;
  if (isBuiltin(name) || isBuiltin(`node:${name}`)) return `${name} is a built-in module's name`;
  return undefined;
}

/**
 * The edition's shipped tree is what the core's walk reads (node/edition-files.ts, `editionWalk`, the one copy): every
 * file but its own tests and its dependencies' trees, `dist/` included (CSR-WO-1007a's F3) and extensions or none
 * (CSR-WO-1007b's H-1). The node admits that same list at start and loads nothing else of the edition (NODE-9), and an
 * import that resolves to a file outside it is a finding here: reachability is closed. Those two directories are not
 * held to these rules (a test imports node:test; a dependency is its own author's), and nothing shipped may import into
 * them (SKIP_TOP).
 */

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
  return checkTree(dir).findings;
}

/** What the static rules found, and the SHA-256 of every file they read as source or as the package's manifest, by its
 *  path relative to `dir` with "/" between names: the bytes judged, which the loader holds the child's load to. */
export interface Checked {
  findings: Finding[];
  digests: ReadonlyMap<string, string>;
}

/** The static rules, over every source file of the edition, with the digests of what they read. */
export function checkTree(dir: string): Checked {
  const findings: Finding[] = [];
  const digests = new Map<string, string>();
  /** A file's text as these rules read it, its bytes' digest recorded under its path in the edition. */
  const read = (file: string): string => {
    const bytes = readFileSync(file);
    digests.set(relative(dir, file).split(sep).join("/"), createHash("sha256").update(bytes).digest("hex"));
    return bytes.toString("utf8");
  };
  const edition = realpathSync(dir);
  const { files, special } = sourceFiles(dir, findings);
  // F68: with a special file anywhere in the tree, nothing more is read: a named pipe opened as a package.json blocks.
  if (special) return { findings, digests };
  // Every file the walk read, by its real path: an import that reaches anything else reaches code these
  // rules never saw (CSR-WO-1007b §1.5).
  const walked = new Set(files.map((f) => realpathSync(f)));
  // An import must land on a file these rules read, so every module the entry can reach is checked.
  const pkg = entryFilesChecked(dir, edition, walked, findings, read);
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
    // A file with no extension is JavaScript to Node, so it is parsed as JavaScript here. CSR-WO-3004 R12-1: always as a
    // module, since Node runs each file of an edition as one (rule (h)): parsed as a script, a file that neither imports
    // nor exports reads top-level `await` as a name, so where V8 reads `await /…/` as a regular expression the parse
    // read a division, and the two saw different code.
    const src = ts.createSourceFile(file, read(file), { languageVersion: ts.ScriptTarget.Latest, setExternalModuleIndicator: moduleGoal }, true, basename(file).includes(".") ? undefined : ts.ScriptKind.JS);
    // belt-and-suspenders: the parse above forces the module goal; a file it did not (a parser that stops honouring the
    // option) is refused, never read in the other goal.
    if (!ts.isExternalModule(src)) add("module-goal", "this file was not parsed as a module, which is how Node runs it: what these rules read would not be what V8 runs");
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
      // CSR-WO-3004 R11 (F88): a query or a fragment makes the same file another module, evaluated again; the load hook
      // refuses one at load (NODE-9), and these rules refuse it before anything runs.
      if (spec.includes("?") || spec.includes("#")) {
        add("import-outside-exports", `"${spec}": a specifier carrying a query string or a fragment names a file as another module`);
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
      if (inside.length > 1 && SKIP_TOP.has(inside[0] as string)) {
        add("import-unshipped", `"${spec}" reaches ${inside[0] ?? ""}/: shipped code imports neither the edition's tests nor its dependencies' trees, and code there runs when the entry is imported`);
        return;
      }
      if (!walked.has(target)) {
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
      // The objects a defining call writes to: its first argument, called directly, through a comma (`(0, f)(o)`), by
      // `call` (its second argument) or `apply` (the first element of its array), or spread from an array (R10-4).
      const defined: ts.Expression[] = [];
      const firstOf = (args: readonly ts.Expression[]): void => {
        const a = args[0];
        if (a === undefined) return;
        const spread = ts.isSpreadElement(a) ? unwrapped(a.expression) : undefined;
        if (spread === undefined) defined.push(a);
        else if (ts.isArrayLiteralExpression(spread) && spread.elements[0] !== undefined && !ts.isSpreadElement(spread.elements[0])) defined.push(spread.elements[0]);
        else add("defining-call-unread", `${node.getText(src).slice(0, 80)}: the object a defining call writes to is spread from what these rules cannot read`);
      };
      if (ts.isCallExpression(node)) {
        const callee = unwrapped(node.expression);
        const direct = definingName(callee);
        const via = (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) && ["call", "apply"].includes(accessedName(callee) ?? "") ? definingName(callee.expression) : undefined;
        if (direct !== undefined && DEFINING_CALLS.has(direct)) firstOf(node.arguments);
        if (direct !== undefined && DEFINING_METHODS.has(direct) && (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))) defined.push(callee.expression);
        if (via !== undefined && accessedName(callee) === "call") firstOf(node.arguments.slice(1));
        if (via !== undefined && accessedName(callee) === "apply") {
          const list = node.arguments[1] === undefined ? undefined : unwrapped(node.arguments[1]);
          if (list !== undefined && ts.isArrayLiteralExpression(list)) firstOf(list.elements);
          else add("defining-call-unread", `${node.getText(src).slice(0, 80)}: the object a defining call writes to is in a list these rules cannot read`);
        }
      }
      written.push(...defined);
      // A defining function taken as a value (an alias, a renamed copy) is a write these rules could not follow (R10-4).
      if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) && definingName(node) !== undefined) {
        let up: ts.Node = node;
        while (ts.isParenthesizedExpression(up.parent) || (ts.isBinaryExpression(up.parent) && up.parent.operatorToken.kind === ts.SyntaxKind.CommaToken && up.parent.right === up)) up = up.parent;
        const called = ts.isCallExpression(up.parent) && up.parent.expression === up;
        const viaCallApply = (ts.isPropertyAccessExpression(up.parent) || ts.isElementAccessExpression(up.parent)) && ["call", "apply"].includes(accessedName(up.parent) ?? "") && ts.isCallExpression(up.parent.parent) && up.parent.parent.expression === up.parent;
        if (!called && !viaCallApply) add("defining-alias", `${node.getText(src).slice(0, 80)}: a defining function taken as a value, whose writes these rules cannot follow`);
      }
      const copied = ts.isBindingElement(node) && node.propertyName !== undefined ? nameOf(node.propertyName) : undefined;
      if (copied !== undefined && (DEFINING_CALLS.has(copied) || DEFINING_METHODS.has(copied))) add("defining-alias", `${node.getText(src).slice(0, 80)}: a defining function copied under another name, whose writes these rules cannot follow`);
      for (const w of written) {
        const root = chainRoot(w);
        if (accessedName(w) === "__proto__") add("prototype-write", `${w.getText(src).slice(0, 80)}: an edition sets no object's prototype by __proto__`);
        // The object written to: a defining call's target itself, or the object a member write writes into.
        else if (throughPrototype(defined.includes(w) ? w : ts.isPropertyAccessExpression(w) || ts.isElementAccessExpression(w) ? w.expression : w)) add("prototype-write", `${w.getText(src).slice(0, 80)}: an edition writes to no prototype it reaches from an object`);
        else if (root !== undefined && isReference(root) && (!boundHere(root, src, checker) || builtinImport(root, checker))) add("global-write", `${w.getText(src).slice(0, 80)}: an edition writes to no global, no built-in module's object, no member of either and no prototype (the lockdown freezes them; this is its second layer)`);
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
  return { findings, digests };
}

/** CSR-WO-3004 R12-1: marks a file a module as it is parsed, so the parser reads it in the module goal (top-level `await`
 *  an operator, the module's reserved words) and the binder scopes it as one. */
const moduleGoal = (f: ts.SourceFile): void => {
  (f as { externalModuleIndicator?: unknown }).externalModuleIndicator = true;
};

/**
 * One file as a program of its own, through the public Program API: its syntactic diagnostics (the parse's own errors,
 * and for a JavaScript file the TypeScript-only syntax Node would refuse) and a checker that binds its names. Nothing is
 * resolved and no library is loaded. The file comes parsed in the module goal (R12-1); the program's own module
 * detection never re-parses a file it is handed, so the parse decides the goal, not this option.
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
  return (symbol?.declarations ?? []).some((d) => d.getSourceFile() === src && valueBinding(d) && !ambient(d) && seenFrom(id, d));
}

/** Is `n` inside `outer` (or `outer` itself)? */
function inside(n: ts.Node, outer: ts.Node): boolean {
  for (let x: ts.Node | undefined = n; x !== undefined; x = x.parent) if (x === outer) return true;
  return false;
}

/**
 * CSR-WO-3004 R10-3 (FEEDBACK F81): whether the declaration `d` is in scope where `id` is. A function's parameter list,
 * its defaults included, is evaluated in a scope of its own, which the body's own names never enter: V8 resolves a name
 * there outside the function, where TypeScript's binder finds a function of that name declared in the body.
 */
function seenFrom(id: ts.Identifier, d: ts.Node): boolean {
  for (let x: ts.Node = id; x.parent !== undefined; x = x.parent) {
    const f = x.parent;
    if (ts.isParameter(x) && ts.isFunctionLike(f) && "body" in f && f.body !== undefined && inside(d, f.body)) return false;
  }
  return true;
}

/** CSR-WO-3004 R10-4: is `id` bound to an import of a built-in module? Such an object is shared by every module of the
 *  process, as a global is, so a write to it or a member of it is a write to a global. */
function builtinImport(id: ts.Identifier, checker: ts.TypeChecker): boolean {
  return (checker.getSymbolAtLocation(id)?.declarations ?? []).some((d) => {
    const decl = ts.isImportClause(d) ? d.parent : ts.isNamespaceImport(d) ? d.parent.parent : ts.isImportSpecifier(d) ? d.parent.parent.parent : undefined;
    return decl !== undefined && ts.isStringLiteral(decl.moduleSpecifier) && BUILTINS.has(decl.moduleSpecifier.text);
  });
}

/** An expression with its parentheses, type wrappers and comma prefixes (`(0, f)`) taken off: what is called or read. */
function unwrapped(e: ts.Expression): ts.Expression {
  let x = e;
  for (;;) {
    if (ts.isParenthesizedExpression(x) || ts.isNonNullExpression(x) || ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isTypeAssertionExpression(x)) x = x.expression;
    else if (ts.isBinaryExpression(x) && x.operatorToken.kind === ts.SyntaxKind.CommaToken) x = x.right;
    else return x;
  }
}

/** The name an expression reads a defining function by: a member access, or a bare name (a destructured copy). */
const definingName = (e: ts.Expression): string | undefined => {
  const x = unwrapped(e);
  const n = ts.isIdentifier(x) ? x.text : accessedName(x);
  return n !== undefined && (DEFINING_CALLS.has(n) || DEFINING_METHODS.has(n)) ? n : undefined;
};

/** CSR-WO-3004 R10-4: does the chain of `e` reach a prototype from an object (its `constructor`, its `__proto__`, or
 *  `getPrototypeOf` of it), at any link? Then a write through it writes to a shared prototype, whatever the root. */
function throughPrototype(e: ts.Expression): boolean {
  for (let x = unwrapped(e); ; ) {
    if (ts.isCallExpression(x)) {
      const callee = unwrapped(x.expression);
      if ((ts.isIdentifier(callee) ? callee.text : accessedName(callee)) === "getPrototypeOf") return true;
      x = unwrapped(callee);
    } else if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
      const n = accessedName(x);
      if (n === "constructor" || n === "__proto__") return true;
      x = unwrapped(x.expression);
    } else return false;
  }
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
  // FEEDBACK F40 (a name that is no string is refused, not skipped), R8-1, R11: the one name rule the loader also reads.
  const named = nameRefusal(pkg["name"]);
  if (named !== undefined) add(`name: ${named}`);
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
function entryFilesChecked(dir: string, edition: string, read: ReadonlySet<string>, findings: Finding[], readText: (file: string) => string): Record<string, unknown> | undefined {
  let text: string;
  try {
    text = readText(join(dir, "package.json"));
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

