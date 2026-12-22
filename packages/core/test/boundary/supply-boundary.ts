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
//       (CSR-WO-3004 R8-2: a class's heritage clause was read as a type, and hid a network global);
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
//       it as a node would, in a child that locks itself down and imports the edition through the core's one import
//       (node/RULES.md NODE-9, NODE-10), from a copy installed beside a copy of the core in scratch outside any checkout,
//       with none of the caller's variables, an empty working directory of its own, no grant to write (Node's
//       permission model), and a time limit.
// The kinds and the one allowed value import are data in this one place.
//
// What this is and is not: DEFENSE IN DEPTH. Static reading of JavaScript is best effort against a
// hostile author, not a sandbox, and an author with arbitrary code in the node's process can defeat
// any check made from outside it (a module that detects the check, the Function constructor reached
// through `.constructor`, deferred to the P2 hardening WO). The runtime guarantee is the core's, and
// it does not depend on this checker: startNode admits only definitions that hash to the manifest the
// operator named (CSR-WO-1007a §1.1), the transport serves only a genuine PinnedRegistry, and a tool
// reaches out only through its cage. The export rules run in a fresh child process per edition, so an
// edition cannot patch the checker's own built-ins, and the child's report is authenticated by a nonce
// the loaded entry never sees (checkExports), so an entry that prints a result of its own is refused;
// an entry with arbitrary code could still look for the nonce in its own process's memory, which is
// why dist/, where the entry usually lives, is read by these same static rules (CSR-WO-1007a, F3), and why
// the export check runs only an edition they admit, under rule (k).

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

import { ALLOWED_BUILTINS, declaredBuiltins, editionWalk, SKIP_TOP } from "../../src/node/edition-files.ts";
import { LOCKDOWN_FLAGS, MODULE_FORMATS, NETWORK_GLOBALS } from "../../src/node/lockdown.ts";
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
 *  (supply-boundary-child.ts); `null` marks a kind the architecture names but the core does not define
 *  yet, so nothing can be that kind today. A deploy scaffold is bin/ and its configuration, not an
 *  export (CSR-WO-1007 §1.2). */
export const KINDS: Readonly<Record<string, "checked" | null>> = Object.freeze({
  "tool-definitions": "checked",
  "configuration-schema": "checked",
  cage: "checked",
  "approval-notifier": null,
  "audit-store": null,
});

/** The core values an edition may import: none. The node's entry is the core's own (CSR-WO-1007b §1.3). */
export const BIN_CORE_IMPORTS: ReadonlySet<string> = new Set<string>();

const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Globals that load code or reach out without an import: refused wherever they are referenced. The network globals are
 *  the lockdown's one list (NODE-11), which deletes them too. */
export const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set(["eval", "Function", ...NETWORK_GLOBALS, "globalThis", "global", "require", "module", "Proxy", "Reflect",
  // belt-and-suspenders: CSR-WO-3004 R2-2 (node/RULES.md NODE-8), the process-wide timeline's globals, which the
  // lockdown removes; named here too, so an edition that counts on them is refused before any node runs it.
  "Performance", "PerformanceEntry", "PerformanceMark", "PerformanceMeasure", "PerformanceObserver", "PerformanceObserverEntryList", "PerformanceResourceTiming"]);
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
/** A package name npm installs, scoped or not, lowercase, of at most 214 characters. */
const PACKAGE_NAME = /^(?=.{1,214}$)(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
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

/** The edition's source files, by the core's walk. A symbolic link anywhere in the tree is itself a finding. */
function sourceFiles(dir: string, findings: Finding[]): string[] {
  const { files, links } = editionWalk(dir);
  for (const p of links) findings.push({ file: relative(dir, p).split(sep).join("/"), rule: "symlink", detail: "a symbolic link in an edition's tree could lead anywhere; editions hold files" });
  return files;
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
  const files = sourceFiles(dir, findings);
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
    for (const d of syntaxErrors(src)) {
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
 * TypeScript's syntactic diagnostics for one file, through the public Program API: the parse's own
 * errors, and for a JavaScript file the TypeScript-only syntax Node would refuse. Nothing is resolved or
 * type-checked; the program holds this one file.
 */
function syntaxErrors(src: ts.SourceFile): readonly ts.Diagnostic[] {
  const host = ts.createCompilerHost({});
  host.getSourceFile = (name) => (name === src.fileName ? src : undefined);
  host.fileExists = (name) => name === src.fileName;
  host.readFile = () => undefined;
  const program = ts.createProgram({ rootNames: [src.fileName], options: { noResolve: true, noLib: true, allowJs: true, types: [] }, host });
  return program.getSyntacticDiagnostics(src);
}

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

const CHILD = fileURLToPath(new URL("./supply-boundary-child.ts", import.meta.url));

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

/** The child's report line: its marker, then JSON { nonce, findings, env, cwd, write }. */
export const REPORT_MARKER = "clearseal-supply-boundary-report ";

const isFinding = (v: unknown): v is Finding =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join(",") === "detail,file,rule" && ["file", "rule", "detail"].every((k) => typeof (v as Record<string, unknown>)[k] === "string");

/** The child's report: its findings, and the process it ran in as it saw that process before the edition loaded (the
 *  names of its environment, its working directory, whether it could write a file). */
export interface Report {
  findings: Finding[];
  env: string[];
  cwd: string;
  write: boolean;
}

/**
 * The child's report from its stdout, trusted only if authenticated. The nonce reaches the child on
 * stdin, which the child reads to its end before it loads anything of the edition's; the loaded entry
 * can print anything, but not a line carrying a nonce it never saw. Exactly one report line must carry
 * this nonce and a well-formed report; anything else (no line, two, a wrong nonce, a malformed
 * report, a non-zero exit) is a check-failed finding, never a clean result.
 */
export function parseReport(stdout: string, nonce: string): Report | string {
  const lines = stdout.split("\n").filter((l) => l.startsWith(REPORT_MARKER));
  const ours: Record<string, unknown>[] = [];
  for (const line of lines) {
    let value: unknown;
    try {
      value = JSON.parse(line.slice(REPORT_MARKER.length));
    } catch {
      continue;
    }
    if (isRecord(value) && value["nonce"] === nonce) ours.push(value);
  }
  if (ours.length !== 1) return `${String(ours.length)} authenticated report lines (${String(lines.length)} report-looking lines): the child's own report is missing or doubled`;
  const { findings, env, cwd, write } = ours[0] ?? {};
  if (!Array.isArray(findings) || !findings.every(isFinding)) return "the authenticated report does not carry a well-formed findings array";
  if (!Array.isArray(env) || !env.every((k) => typeof k === "string") || typeof cwd !== "string" || typeof write !== "boolean") return "the authenticated report does not say what process the child ran in";
  return { findings, env, cwd, write };
}

/** CSR-WO-3004 R8-3: how long the export check may run before its child is killed and the edition refused. Generous, for
 *  a slow runner: the teaching edition's check takes well under a second. */
export const EXPORT_CHECK_TIMEOUT_MS = 60_000;

export interface ExportCheckOptions {
  /** The time limit, in milliseconds (EXPORT_CHECK_TIMEOUT_MS by default). */
  timeoutMs?: number;
}

/**
 * The child's environment (CSR-WO-3004 R8-1): none of the caller's variables. On Windows the platform's process launcher
 * (libuv's) adds the few a Windows process needs, from the caller's environment, to any environment it is given; those
 * names, and only those, are allowed there.
 */
export const CHILD_ENV: Readonly<Record<string, string>> = Object.freeze({});
const WINDOWS_ADDED: ReadonlySet<string> = new Set(["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "PATH", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"]);
/** The child writes no file: Node's permission model, reading allowed (the core, its tree, the edition, the child
 *  itself), and no other grant (no write, no child process, no worker, no add-on). */
export const CHILD_PERMISSIONS: readonly string[] = Object.freeze(["--permission", "--allow-fs-read=*"]);

/** Is `path` outside every git checkout: no directory at or above it holds a `.git`? */
function outsideCheckout(path: string): boolean {
  for (let d = path; ; d = dirname(d)) {
    if (existsSync(join(d, ".git"))) return false;
    if (dirname(d) === d) return true;
  }
}

/** A fresh scratch directory for one export check, outside every checkout, or a reason there is none. */
function exportScratch(): string {
  const scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "clearseal-boundary-exports-")));
  if (!outsideCheckout(scratch) || scratch.startsWith(REPO)) {
    rmSync(scratch, { recursive: true, force: true });
    throw new Error(`the system's temporary directory (${tmpdir()}) lies inside a checkout, and the export check runs no edition code there`);
  }
  return scratch;
}

/** The repository's core as an installed package under `root` (its package.json and the files it ships), with its
 *  production tree at the repository lockfile's pins: what a node holds, copied, so nothing resolves back into the
 *  checkout. */
function installCore(root: string): void {
  const core = join(root, "node_modules", ...CORE_PACKAGE.split("/"));
  for (const f of ["package.json", "dist", "schemas"]) cpSync(join(REPO, "packages", "core", f), join(core, f), { recursive: true });
  for (const p of PINS) cpSync(join(REPO, ...p.path.split("/")), join(root, ...p.path.split("/")), { recursive: true, dereference: true });
}

/**
 * The runtime rules (CSR-WO-3004 R8-1), for the edition `name` installed beside the core under `root`, a directory of the
 * export check's own scratch. The child runs the edition as a node would and nothing more: the lockdown's flags and the
 * lockdown first, the edition read by the core's walk and imported through the core's one import (NODE-9, NODE-10), with
 * no variable of the caller's environment, an empty working directory of its own outside any checkout, no grant to write,
 * and a time limit (R8-3). It reports what process it ran in, and a report that says otherwise is refused.
 */
function checkExports(scratch: string, root: string, name: string, options: ExportCheckOptions): Finding[] {
  const failed = (detail: string): Finding[] => [{ file: "package.json", rule: "check-failed", detail: `the export check did not complete: ${detail}` }];
  const cwd = join(scratch, "cwd");
  mkdirSync(cwd);
  const timeout = options.timeoutMs ?? EXPORT_CHECK_TIMEOUT_MS;
  const nonce = randomBytes(32).toString("hex");
  let out: string;
  try {
    out = execFileSync(process.execPath, [...LOCKDOWN_FLAGS, ...CHILD_PERMISSIONS, CHILD, join(root, "node_modules", ...CORE_PACKAGE.split("/")), name], { encoding: "utf8", env: { ...CHILD_ENV }, cwd, input: nonce, stdio: ["pipe", "pipe", "pipe"], timeout, killSignal: "SIGKILL" });
  } catch (err) {
    // An edition that crashes the check, exits it early or outruns its limit is refused, not waved through.
    const e = err as { code?: string; signal?: string | null; stderr?: string; message?: string };
    if (e.code === "ETIMEDOUT" || e.signal === "SIGKILL") return failed(`it did not finish within ${String(timeout)} ms`);
    return failed((e.stderr ?? e.message ?? "").trim().split("\n")[0] ?? "");
  }
  const report = parseReport(out, nonce);
  if (typeof report === "string") return failed(report);
  const wrong = childRefusal(report, cwd);
  return wrong === undefined ? report.findings : failed(wrong);
}

/** Why the child's report is refused for the process it says it ran in, or undefined: a variable beyond CHILD_ENV (on
 *  Windows, beyond what the launcher adds too), a working directory other than its own `cwd`, or a grant to write. */
export function childRefusal(report: Report, cwd: string, platform: string = process.platform): string | undefined {
  // On Windows a name that starts with "=" is a drive's current directory, kept by the process itself, not a variable.
  const extra = report.env.filter((k) => !(platform === "win32" && (WINDOWS_ADDED.has(k.toUpperCase()) || k.startsWith("="))) && !Object.hasOwn(CHILD_ENV, k));
  if (extra.length > 0) return `its child held variables of the caller's environment (${extra.slice(0, 8).join(", ")})`;
  let same = false;
  try {
    same = realpathSync.native(report.cwd) === realpathSync.native(cwd);
  } catch {
    // A directory that does not exist is not its own.
  }
  if (!same) return "its child ran in another working directory than its own empty one";
  if (report.write) return "its child could write files";
  return undefined;
}

/** The edition's package name, as its package.json gives it (checkSource has held it to a name npm installs). */
const editionName = (dir: string): string => (packageJson(readFileSync(join(dir, "package.json"), "utf8"))["name"] as string);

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
 * child's own layers to account with an edition the static rules refuse. It runs on a copy of the edition (its tree but
 * the top-level test/ and node_modules/, which nothing shipped imports) installed beside a copy of the core in scratch
 * outside the checkout, never on a path inside the repository.
 */
export function runExportCheck(dir: string, options: ExportCheckOptions = {}): Finding[] {
  const name = editionName(dir);
  let scratch: string;
  try {
    scratch = exportScratch();
  } catch (err) {
    return [{ file: "package.json", rule: "check-failed", detail: `the export check did not run: ${err instanceof Error ? err.message : "error"}` }];
  }
  try {
    const root = join(scratch, "root");
    installCore(root);
    cpSync(dir, join(root, "node_modules", ...name.split("/")), { recursive: true, verbatimSymlinks: true, filter: (src) => !SKIP_TOP.has(relative(dir, src).split(sep)[0] ?? "") });
    return checkExports(scratch, root, name, options);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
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
    scratch = exportScratch();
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
    if (findings.length === 0) for (const f of checkExports(scratch, root, bundle.edition, options)) findings.push({ ...f, file: `${edition.path}/${f.file}` });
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
