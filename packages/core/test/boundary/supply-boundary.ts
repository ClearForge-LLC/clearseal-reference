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
//       parentheses or computed access);
//   (d) no property of a namespace import of the core is read, even a type-only one's;
//   (e) so process.getBuiltinModule, createRequire, loadEnvFile and every other process member are
//       unreachable: (c) removes process itself;
//   (f) every file parses: a syntactic diagnostic is a finding, because a statement TypeScript misreads
//       is one these rules read as something else (`import source m from "X"` parses as an
//       `import ... =` and a stray string, so "X" escaped every import rule: the re-test's M-1).
//       CSR-WO-1007c §1.3;
//   (g) the package declares no script npm runs on install, and ships no binding.gyp, which npm turns
//       into one: code that runs when an operator installs the edition, before any node exists
//       (CSR-WO-1007c §1.4);
//   (h) every file these rules read, every file an import reaches, and every package entry is of a kind they model:
//       an ES module, as Node itself would load it (its extension, the nearest package.json's `type`, a WebAssembly
//       header on a file with no extension). Every other kind runs under run-time rules these rules do not read, and
//       the node refuses it at load too (CSR-WO-3004 R2-1; node/RULES.md NODE-7, which keeps the one list).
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
// why dist/, where the entry usually lives, is read by these same static rules (CSR-WO-1007a, F3).

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { builtinModules } from "node:module";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import ts from "typescript";

import { LOCKDOWN_FLAGS, MODULE_FORMATS } from "../../src/node/lockdown.ts";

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

/** Node built-ins an edition's source may import: pure helpers with no reach outside the process. */
export const ALLOWED_BUILTINS: ReadonlySet<string> = new Set(["node:path", "node:url"]);
const BUILTINS = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

/** Globals that load code or reach out without an import: refused wherever they are referenced. */
const FORBIDDEN_GLOBALS = new Set(["eval", "Function", "fetch", "WebSocket", "XMLHttpRequest", "EventSource", "globalThis", "global", "require", "module", "Proxy", "Reflect",
  // belt-and-suspenders: CSR-WO-3004 R2-2 (node/RULES.md NODE-8), the process-wide timeline's globals, which the
  // lockdown removes; named here too, so an edition that counts on them is refused before any node runs it.
  "Performance", "PerformanceEntry", "PerformanceMark", "PerformanceMeasure", "PerformanceObserver", "PerformanceObserverEntryList", "PerformanceResourceTiming"]);
/** The core's controls by name: an edition that names one is building its own. */
const CONTROL_NAMES = new Set(["PinGate", "PinnedRegistry", "buildManifest", "serializeManifest", "parseManifest", "Admission", "loadPinnedRegistry", "startTransport", "startNode", "startNodeFromEnv", "captureSettings", "PreparedNode", "runNode"]);

/**
 * The package scripts npm runs when a package is installed (CSR-WO-1007c §1.4). From npm 11's own
 * documentation (docs/content/using-npm/scripts.md, *Life Cycle Operation Order*): `npm install` and
 * `npm ci` run preinstall, install, postinstall, prepublish, preprepare, prepare and postprepare;
 * `npm rebuild` runs preinstall, install, postinstall and prepare; `dependencies` runs after any command
 * that changes node_modules. A `binding.gyp` at the package root makes npm run `node-gyp rebuild` as the
 * install script when neither `install` nor `preinstall` is declared, so it is refused alongside them.
 */
export const INSTALL_SCRIPTS: readonly string[] = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare", "dependencies"];

/** Not read: dependencies and the edition's own tests. dist/ IS read (CSR-WO-1007a adversarial pass,
 *  F3): the package entry an edition's bin/ loads is usually dist/index.js, and code the checker never
 *  reads is code that runs unchecked, before startNode, in the node's process. */
/**
 * The edition's shipped tree: everything but its own tests and its dependencies' trees. Those two are not
 * held to these rules (a test imports node:test; a dependency is its own author's), and nothing shipped
 * may import into them (UNSHIPPED), so no code there ever runs when the node imports the edition. Every
 * other file is read, `dist/` included (CSR-WO-1007a's F3) and extensions or none (CSR-WO-1007b's H-1),
 * and an import that resolves to a file outside the read set is a finding: reachability is closed.
 */
const SKIP_TOP: ReadonlySet<string> = new Set(["test", "node_modules"]);
/** Directories an import from shipped code may not reach, named for a clearer finding than "unread". */
const UNSHIPPED: readonly string[] = ["test", "node_modules"];

/** The edition's source files: everything under its directory except the top-level test/ and
 *  node_modules/, dist/ included. A symbolic link anywhere in the tree is itself a finding. */
function sourceFiles(dir: string, findings: Finding[]): string[] {
  const out: string[] = [];
  const walk = (d: string, top: boolean): void => {
    for (const name of readdirSync(d)) {
      if (top && SKIP_TOP.has(name)) continue;
      const p = join(d, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) {
        findings.push({ file: relative(dir, p).split(sep).join("/"), rule: "symlink", detail: "a symbolic link in an edition's tree could lead anywhere; editions hold files" });
        continue;
      }
      if (st.isDirectory()) walk(p, false);
      // A file with no extension is a module Node loads when it is imported by that exact name (measured on
      // 24.21.0, with the package "type": "module"), so it is read like any other. A file with some other
      // extension (.json, .md) is data these rules do not cover.
      // Case-insensitively: a file named .JS is a module on a case-insensitive file system, and reading
      // it costs nothing (CSR-WO-1007b adversarial pass, L1).
      else if (/\.(ts|mts|cts|js|mjs|cjs|tsx|jsx)$/i.test(name) ? !/\.d\.ts$/i.test(name) : !name.includes(".")) out.push(p);
    }
  };
  walk(dir, true);
  return out.sort();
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
      const type = (JSON.parse(text) as { type?: unknown }).type;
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

/** Is this identifier a reference (an expression), rather than a name being declared or a member
 *  being named? */
function isReference(id: ts.Identifier): boolean {
  const p = id.parent;
  if ((ts.isPropertyAccessExpression(p) && p.name === id) || (ts.isQualifiedName(p) && p.right === id)) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isGetAccessorDeclaration(p) || ts.isSetAccessorDeclaration(p) || ts.isPropertySignature(p) || ts.isMethodSignature(p) || ts.isEnumMember(p)) && p.name === id) return false;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) || ts.isBindingElement(p) || ts.isFunctionExpression(p) || ts.isClassExpression(p)) && p.name === id) return false;
  if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isExportSpecifier(p) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  if (ts.isTypeReferenceNode(p) || ts.isExpressionWithTypeArguments(p) || ts.isTypeQueryNode(p)) return false;
  return true;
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
  entryFilesChecked(dir, edition, read, findings);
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
  installScripts(dir, findings);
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

/** (g) Install-time code: a lifecycle script npm runs on install, or a binding.gyp it turns into one. */
function installScripts(dir: string, findings: Finding[]): void {
  let scripts: unknown;
  try {
    scripts = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { scripts?: unknown }).scripts;
  } catch {
    return; // A missing or unreadable package.json is the export check's finding, not this one's.
  }
  if (typeof scripts === "object" && scripts !== null) {
    for (const name of INSTALL_SCRIPTS) {
      if (Object.hasOwn(scripts, name)) findings.push({ file: "package.json", rule: "install-script", detail: `scripts.${name}: npm runs it when the edition is installed, before any node exists; an edition ships no install-time code` });
    }
  }
  if (readdirSync(dir).some((name) => name.toLowerCase() === "binding.gyp")) findings.push({ file: "binding.gyp", rule: "install-script", detail: "npm runs node-gyp rebuild on install when a package ships binding.gyp and declares neither install nor preinstall; an edition ships no install-time code" });
}

const CHILD = fileURLToPath(new URL("./supply-boundary-child.ts", import.meta.url));

/**
 * Every file the package's `exports` names must be one the walk read (CSR-WO-1007b §1.5): an entry the
 * rules never read is code that runs, unchecked, the moment the node imports the edition.
 */
function entryFilesChecked(dir: string, edition: string, read: ReadonlySet<string>, findings: Finding[]): void {
  let pkg: { exports?: unknown; main?: unknown };
  try {
    pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { exports?: unknown; main?: unknown };
  } catch {
    return; // A missing or unreadable package.json is the export check's finding, not this one's.
  }
  const targets: string[] = [];
  const collect = (v: unknown): void => {
    if (typeof v === "string") targets.push(v);
    else if (typeof v === "object" && v !== null) for (const inner of Object.values(v as Record<string, unknown>)) collect(inner);
  };
  collect(pkg.exports);
  // (h) CSR-WO-3004 R2-1: `main` is the entry Node loads when there is no `exports`, so it is held to the same rules.
  if (typeof pkg.main === "string") targets.push(pkg.main.startsWith(".") ? pkg.main : `./${pkg.main}`);
  for (const t of targets) {
    // A "types" target is a declaration file: types, not code, and never loaded by a node.
    if (!t.startsWith(".") || t.endsWith(".d.ts")) continue;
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
}

/** The child's report line: its marker, then JSON { nonce, findings }. */
export const REPORT_MARKER = "clearseal-supply-boundary-report ";

const isFinding = (v: unknown): v is Finding =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).sort().join(",") === "detail,file,rule" && ["file", "rule", "detail"].every((k) => typeof (v as Record<string, unknown>)[k] === "string");

/**
 * The child's findings from its stdout, trusted only if authenticated. The nonce reaches the child on
 * stdin, which the child reads to its end before it loads anything of the edition's; the loaded entry
 * can print anything, but not a line carrying a nonce it never saw. Exactly one report line must carry
 * this nonce and a well-formed findings array; anything else (no line, two, a wrong nonce, a malformed
 * array, a non-zero exit) is a check-failed finding, never a clean result.
 */
export function parseReport(stdout: string, nonce: string): Finding[] | string {
  const lines = stdout.split("\n").filter((l) => l.startsWith(REPORT_MARKER));
  const ours: unknown[] = [];
  for (const line of lines) {
    let value: unknown;
    try {
      value = JSON.parse(line.slice(REPORT_MARKER.length));
    } catch {
      continue;
    }
    if (typeof value === "object" && value !== null && (value as { nonce?: unknown }).nonce === nonce) ours.push((value as { findings?: unknown }).findings);
  }
  if (ours.length !== 1) return `${String(ours.length)} authenticated report lines (${String(lines.length)} report-looking lines): the child's own report is missing or doubled`;
  const findings = ours[0];
  if (!Array.isArray(findings) || !findings.every(isFinding)) return "the authenticated report does not carry a well-formed findings array";
  return findings;
}

/** The runtime rules, run in a fresh node process for this edition alone. */
function checkExports(dir: string): Finding[] {
  const env = { ...process.env };
  delete env["NODE_TEST_CONTEXT"];
  const nonce = randomBytes(32).toString("hex");
  const failed = (detail: string): Finding[] => [{ file: "package.json", rule: "check-failed", detail: `the export check did not complete: ${detail}` }];
  let out: string;
  try {
    out = execFileSync(process.execPath, [...LOCKDOWN_FLAGS, CHILD, dir], { encoding: "utf8", env, input: nonce, stdio: ["pipe", "pipe", "pipe"] });
  } catch (err) {
    // An edition that crashes the check, or exits it early, is refused, not waved through.
    const e = err as { stderr?: string; message?: string };
    return failed((e.stderr ?? e.message ?? "").trim().split("\n")[0] ?? "");
  }
  const report = parseReport(out, nonce);
  return typeof report === "string" ? failed(report) : report;
}

/** Every finding for the edition in `dir`; none means it keeps to the boundary. */
export function checkEdition(dir: string): Finding[] {
  const source = checkSource(dir);
  // (h) An edition with a file of a kind these rules do not model is not loaded by the export check either: its code
  // would run in the checker's process under rules nothing here read.
  if (source.some((f) => f.rule === "module-kind")) return source;
  return [...source, ...checkExports(dir)];
}

/** Every package under packages/ other than the core. */
export function editions(packagesDir: string): string[] {
  return readdirSync(packagesDir)
    .filter((name) => name !== "core" && lstatSync(join(packagesDir, name)).isDirectory())
    .map((name) => join(packagesDir, name));
}
