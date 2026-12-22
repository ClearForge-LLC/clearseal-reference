// NODE-9 (CSR-WO-3004 R3): what of an edition the node loads is exactly what the supply boundary's walk read. The walk is
// here, the one copy: the boundary (test/boundary/supply-boundary.ts) reads the files it returns, and the node, at start,
// walks the edition's tree just before importing it, hashes each file, and admits that list alone. After the lockdown the core's load
// hook (node/lockdown.ts) refuses every load of a file under an admitted edition's root that is not on its list or whose
// bytes are not the hashed ones, and every import from an edition's file that does not land on its own list or on a
// built-in, whatever the file's kind, name, package field or install shape. Nothing here reads a file's syntax: the
// boundary's rules run where the boundary runs (node/RULES.md NODE-9 states the split).

import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { types } from "node:util";

import { parseJsonStrict } from "../transport/json.ts";

/** Captured when the core loads, before any edition code could replace it. */
const isModuleNamespaceObject = types.isModuleNamespaceObject;

/** NODE-2: the node refuses to start, naming why, when its process is not locked down. Defined here, where the lockdown's
 *  load hook judges an edition's files, and exported by node/lockdown.ts. */
export class LockdownError extends Error {
  override name = "LockdownError";
}

/** The core's child loader's report line (node/edition-loader.ts): its marker, then JSON { nonce, env, cwd, write, read,
 *  result }. Here, where the child (node/edition-child.ts) can import it without the loader's static rules. */
export const REPORT_MARKER = "clearseal-edition-report ";

/** CSR-WO-3004 R11 (F85): the loader's scratch directory's two roots, by fixed names of the core's own: the core and its
 *  tree in one, the edition in the other. The child finds the edition's root beside its own. */
export const CORE_ROOT = "core";
export const EDITION_ROOT = "edition";

/** Not read: the edition's own tests and its dependencies' trees. Nothing shipped may import into them. */
export const SKIP_TOP: ReadonlySet<string> = new Set(["test", "node_modules"]);

/** The Node built-ins an edition's source may import: pure helpers with no reach outside the process. */
export const ALLOWED_BUILTINS: ReadonlySet<string> = new Set(["node:path", "node:url"]);

/**
 * NODE-10 (CSR-WO-3004 R4): the built-ins an edition declares it imports, from its package.json's `clearseal` block: a
 * `builtins` array, present even when empty, of distinct `node:` names, each one ALLOWED_BUILTINS holds. The one reading,
 * for the boundary (which refuses an edition whose declaration fails it, or whose file imports a built-in the
 * declaration does not name) and for the node (which reads it with the walk at start and refuses, at resolution, any other built-in an
 * edition's file imports). Throws, naming what is wrong.
 */
export function declaredBuiltins(manifest: unknown): readonly string[] {
  const block = typeof manifest === "object" && manifest !== null && !Array.isArray(manifest) ? (manifest as Record<string, unknown>)["clearseal"] : undefined;
  const list = typeof block === "object" && block !== null && !Array.isArray(block) ? (block as Record<string, unknown>)["builtins"] : undefined;
  if (!Array.isArray(list)) throw new Error("clearseal.builtins is not an array: an edition declares the built-ins it imports, none as []");
  const names: string[] = [];
  for (const v of list as unknown[]) {
    if (typeof v !== "string" || !ALLOWED_BUILTINS.has(v)) throw new Error(`clearseal.builtins names ${JSON.stringify(v)}, which is not a built-in an edition may import (${[...ALLOWED_BUILTINS].join(", ")})`);
    if (names.includes(v)) throw new Error(`clearseal.builtins names ${v} twice`);
    names.push(v);
  }
  return Object.freeze(names);
}

/**
 * The format an edition's file loads as, after the lockdown: an ES module in JavaScript, the one kind the boundary reads
 * as Node runs it. A TypeScript module runs through Node's type stripper, a second reader the boundary does not model;
 * the core's own source tree keeps that kind (NODE-7), an edition does not (NODE-9).
 */
export const EDITION_FORMAT = "module";

/** A file the walk reads: source of the kinds below, or a file with no extension. Case-insensitively,
 *  so a file named .JS is read too (CSR-WO-1007b adversarial pass, L1). */
const isWalked = (name: string): boolean => (/\.(ts|mts|cts|js|mjs|cjs|tsx|jsx)$/i.test(name) ? !/\.d\.ts$/i.test(name) : !name.includes("."));

/**
 * The edition's files as the boundary reads them: everything under `dir` but the top-level test/ and node_modules/,
 * dist/ included, of the kinds `isWalked` reads. A symbolic link is never followed: it is returned in
 * `links`, and the files it leads to are not read through it. An entry that is neither a file, a directory nor a link
 * (a named pipe, a socket, a device) is returned in `others`, whatever its name, and never opened (F68: a read of a
 * named pipe blocks).
 */
export function editionWalk(dir: string): { files: string[]; links: string[]; others: string[] } {
  const files: string[] = [];
  const links: string[] = [];
  const others: string[] = [];
  const walk = (d: string, top: boolean): void => {
    for (const name of readdirSync(d)) {
      if (top && SKIP_TOP.has(name)) continue;
      const p = join(d, name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) links.push(p);
      else if (st.isDirectory()) walk(p, false);
      else if (!st.isFile()) others.push(p);
      else if (isWalked(name)) files.push(p);
    }
  };
  walk(dir, true);
  return { files: files.sort(), links: links.sort(), others: others.sort() };
}

/** One file the node admits: its real path, by the kernel's resolver, and the SHA-256 of its bytes. */
export interface EditionFile {
  readonly path: string;
  readonly sha256: string;
}

/** The node's list for one edition: its package name, its root by real path, the files the walk read there, and its
 *  package.json as read at start with the built-ins it declares (NODE-10). */
export interface EditionFiles {
  readonly name: string;
  /** The file the name is resolved from, by the walk and by the one import alike (R11, F85). */
  readonly from: string;
  readonly root: string;
  readonly files: readonly EditionFile[];
  readonly manifest: EditionFile;
  readonly builtins: readonly string[];
}

/**
 * CSR-WO-3004 R10 (NODE-12, F79): holds `files`, a walk in the loader's child, to the digests the static rules recorded
 * for the copy they read (by path relative to the package, "/"-separated): the same paths, the same bytes, and no other.
 * Throws when they differ, before anything of the edition loads.
 */
export function heldToChecked(files: EditionFiles, checked: Readonly<Record<string, unknown>> | undefined): void {
  const here = new Map([...files.files, files.manifest].map((f) => [relative(files.root, f.path).split(sep).join("/"), f.sha256] as const));
  if (checked === undefined || here.size !== Object.keys(checked).length || [...here].some(([k, v]) => !Object.hasOwn(checked, k) || checked[k] !== v)) throw new Error("its files are not the ones the static rules read");
}

/** The kernel's real path of `path` (fs.realpathSync is lexical on `..` after a link; the native one is not). */
const realOf = (path: string): string => realpathSync.native(path);

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

/** Is `path` `root` or under it? Both real paths. */
const within = (path: string, root: string): boolean => path === root || path.startsWith(root.endsWith(sep) ? root : `${root}${sep}`);

/**
 * The directory Node's resolver finds for the package `name`, imported from `from`: the first `node_modules/<name>`
 * at or above `from`'s directory, as ES module resolution looks (it reads no NODE_PATH). Undefined when there is none.
 */
export function packageDirFor(name: string, from: string): string | undefined {
  for (let d = dirname(from); ; d = dirname(d)) {
    const candidate = join(d, "node_modules", ...name.split("/"));
    if (existsSync(join(candidate, "package.json"))) return candidate;
    if (dirname(d) === d) return undefined;
  }
}

/**
 * NODE-9: the list for the edition `name`, as the core resolves it: its package's root by real path, walked and hashed.
 * Computed by the core at start, before the lockdown, from the tree it is about to import (never taken from anything the
 * edition ships), and frozen. Throws LockdownError when no such package is installed where the node resolves it.
 */
export function editionFilesFor(name: string, from: string = fileURLToPath(import.meta.url)): EditionFiles {
  const dir = packageDirFor(name, from);
  if (dir === undefined) throw new LockdownError(`no package named ${name} is installed where the node resolves it`);
  const root = realOf(dir);
  const files = editionWalk(root).files.map((p) => {
    const path = realOf(p);
    return Object.freeze({ path, sha256: sha256(readFileSync(path)) });
  });
  // NODE-10: the declaration is read here, once, from the bytes hashed here, and never from the tree again.
  const manifestPath = join(root, "package.json");
  const bytes = readFileSync(manifestPath);
  let builtins: readonly string[];
  try {
    builtins = declaredBuiltins(parseJsonStrict(bytes.toString("utf8"), 64));
  } catch (err) {
    throw new LockdownError(`${name}'s package.json: ${err instanceof Error ? err.message : "unreadable"} (node/RULES.md NODE-10)`);
  }
  return Object.freeze({ name, from, root, files: Object.freeze(files), manifest: Object.freeze({ path: manifestPath, sha256: sha256(bytes) }), builtins });
}

/** An admitted edition, for the hook: its root, its files by real path, and the built-ins it declared (NODE-10). */
interface Admitted {
  readonly name: string;
  readonly root: string;
  readonly files: ReadonlyMap<string, string>;
  readonly builtins: ReadonlySet<string>;
}

/** The editions this thread admitted, by root. Written only by admitEdition, which the core calls before each import. */
const admitted = new Map<string, Admitted>();

/** A load NODE-9 refuses: a file under an edition's root that is not on its list, other bytes, another kind, or an
 *  import from an edition's file that leaves its list. */
export class EditionLoadRefused extends LockdownError {
  override name = "EditionLoadRefused";
}

const refuse = (what: string): never => {
  throw new EditionLoadRefused(`${what}: after the lockdown an edition loads only the files the supply boundary's walk read at start, with the bytes it hashed (node/RULES.md NODE-9)`);
};

/** The admitted edition whose root holds `path` (a real path), the deepest when roots nest. */
function editionAt(path: string): Admitted | undefined {
  let found: Admitted | undefined;
  for (const e of admitted.values()) if (within(path, e.root) && (found === undefined || e.root.length > found.root.length)) found = e;
  return found;
}

/** The name the one import is resolving right now, and the parent it resolves it from (set only around that call). */
let resolving: { readonly name: string; readonly parentURL: string } | undefined;

/**
 * CSR-WO-3004 R11 (NODE-9, FEEDBACK F85): the parent Node resolves `specifier` from, for the lockdown's resolve hook. The
 * one import resolves an edition's name from the file its walk resolved it from: in the node's process that is this
 * module itself, beside which npm installs the edition; in the loader's child it is a file of the edition's own root,
 * which no lookup from the core passes through. Every other resolution keeps its own parent.
 */
export function editionParent(specifier: string, parentURL: string | undefined): string | undefined {
  const r = resolving;
  return r !== undefined && specifier === r.name && parentURL === import.meta.url ? r.parentURL : parentURL;
}

/** A `file:` URL's path, by the kernel's real path where it has one, else as written (for a file that does not exist). */
function pathsOf(url: string): { real: string | undefined; written: string } {
  const written = fileURLToPath(url);
  try {
    return { real: realOf(written), written };
  } catch {
    return { real: undefined, written };
  }
}

/** The admitted edition a module at `url` belongs to, judged by its real path, and by its path as written when either
 *  lies under a root (a link into an edition, or a file that cannot be resolved there, is the edition's to answer for). */
function editionOfUrl(url: string): { edition: Admitted | undefined; real: string | undefined } {
  const { real, written } = pathsOf(url);
  return { edition: (real === undefined ? undefined : editionAt(real)) ?? editionAt(written), real };
}

/**
 * NODE-9, at resolution: `url` (a module Node resolved, or a `file:` URL named outright) for an importer at `parentURL`.
 * - From an edition's file, a resolution lands on a file of that edition's list or on a `node:` built-in, nothing else.
 * - A file under an admitted root, whoever imports it, is on that edition's list, by its real path, with no search or
 *   hash (either would evaluate the file again as another module).
 */
export function judgeEditionResolve(url: string, parentURL: string | undefined): void {
  if (admitted.size === 0) return;
  const from = parentURL?.startsWith("file:") === true ? editionOfUrl(parentURL).edition : undefined;
  if (url.startsWith("node:")) {
    // NODE-10: Node resolves a built-in, by either spelling, to its `node:` URL; an edition's file reaches only the ones
    // its edition declared, as read at start.
    if (from !== undefined && !from.builtins.has(url)) throw new EditionLoadRefused(`${from.name} imports ${url.slice(0, 64)}, a built-in its package.json does not name: an edition's files import only the built-ins its package.json declared at start (node/RULES.md NODE-10)`);
    return;
  }
  if (!url.startsWith("file:")) {
    if (from !== undefined) refuse(`${from.name} imports ${url.slice(0, 64)}, which is no file of its own`);
    return;
  }
  const parsed = new URL(url);
  const { edition, real } = editionOfUrl(`file://${parsed.pathname}`);
  if (from !== undefined && edition !== from) refuse(`${from.name} imports ${fileURLToPath(url)}, which is no file of its own`);
  if (edition === undefined) return;
  if (parsed.search !== "" || parsed.hash !== "") refuse(`${fileURLToPath(`file://${parsed.pathname}`)} is named with a search or a hash`);
  if (real === undefined || !edition.files.has(real)) refuse(`${real ?? fileURLToPath(url)} is not on ${edition.name}'s list`);
}

/** A module source as Node's load hooks hand it on, as bytes. */
function bytesOf(source: unknown): Uint8Array | undefined {
  if (typeof source === "string") return Buffer.from(source, "utf8");
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return undefined;
}

/**
 * NODE-9, at load: a module under an admitted root is on its list, is an ES module in JavaScript, and the bytes Node
 * hands its evaluator have the hashed SHA-256 (a file changed or replaced after the walk is refused, not re-read).
 */
export function judgeEditionLoad(url: string, format: unknown, source: unknown): void {
  if (admitted.size === 0 || !url.startsWith("file:")) return;
  const { edition, real } = editionOfUrl(url);
  if (edition === undefined) return;
  const where = real ?? fileURLToPath(url);
  if (format !== EDITION_FORMAT) refuse(`${where} loads as ${String(format)}, and an edition's files load as JavaScript modules only`);
  // A file off the list has no digest, so no bytes match it; every load was judged at its resolution first, which names it.
  const expected = real === undefined ? undefined : edition.files.get(real);
  const bytes = bytesOf(source);
  if (bytes === undefined || sha256(bytes) !== expected) refuse(`${where} was loaded with bytes that are not the ones hashed at start`);
}

/** A verified release's listing, for NODE-9's agreement with it: each listed file's digest, and the refusal to throw. */
export interface SignedListing {
  digestOf(path: string): string | undefined;
  refused(detail: string): Error;
}

/**
 * NODE-9: the one way the core imports an edition. On a verified release (`signed`), every file of the list is first held
 * to the signed listing with the same bytes, or the start is refused by the release's own refusal: the walk and the check
 * read the tree at two moments. Then admits `files` for loading in this thread (replacing an earlier list for the same
 * root) and tries the hook: the edition's own package.json, which no walk reads, must be refused by name, or the list is
 * not held and the import is refused. Then resolves the edition by name, as Node would, from the file its walk resolved
 * it from (`files.from`), refuses unless its entry is on the list, and imports that entry.
 *
 * CSR-WO-3004 R9: the one door. No other import of an edition's code is written anywhere in the repository (the structural
 * test in test/node/one-door.test.ts holds that, from FEEDBACK §17.0's list), and this one refuses to run in a process the
 * lockdown has not locked down: the node's own process, or the core's child loader (node/edition-loader.ts), which every
 * other purpose goes through. What the import yields must be a module namespace: an edition that exports `then` makes its
 * namespace a thenable, which the import's own promise would resolve through, handing back a value of the edition's
 * choosing; that is refused here, and the export itself by the boundary's static rule.
 */
export async function importEdition(files: EditionFiles, signed?: SignedListing): Promise<Record<string, unknown>> {
  // Imported here, not at the top: the lockdown imports this module for its hook.
  const { verifyLockdown } = await import("./lockdown.ts");
  verifyLockdown();
  const unlisted = signed === undefined ? [] : [...files.files, files.manifest].filter((f) => signed.digestOf(f.path) !== f.sha256).map((f) => relative(files.root, f.path).split(sep).join("/"));
  if (signed !== undefined && unlisted.length > 0) throw signed.refused(`${unlisted.join(", ")}: a file the edition's walk read is not in the signed listing with the same bytes, so the node would load what the release check did not hash (node/RULES.md NODE-9)`);
  admitted.set(files.root, Object.freeze({ name: files.name, root: files.root, files: new Map(files.files.map((f) => [f.path, f.sha256] as const)), builtins: new Set(files.builtins) }));
  // belt-and-suspenders: verifyLockdown above already refuses a process whose lockdown (and so whose load hook) is missing;
  // this tries the hook on this root's own list, so a list the hook does not apply to (a root spelled otherwise than the
  // hook reads it) is refused too, not assumed held.
  let held = false;
  try {
    const probe: string = pathToFileURL(join(files.root, "package.json")).href;
    await import(probe, { with: { type: "json" } });
  } catch (err) {
    held = err instanceof EditionLoadRefused;
  }
  if (!held) throw new LockdownError(`the load hook did not refuse a file of ${files.name} that is not on its list: the edition's files are not held (node/RULES.md NODE-9)`);
  let entry: string;
  resolving = Object.freeze({ name: files.name, parentURL: pathToFileURL(files.from).href });
  try {
    entry = import.meta.resolve(files.name);
  } catch (err) {
    // The hook judges the resolution too: a refusal of NODE-9's is named in the message's first line.
    throw new LockdownError(`${files.name} does not resolve: ${err instanceof Error ? (err.message.split("\n")[0] ?? "") : "error"}`);
  } finally {
    resolving = undefined;
  }
  const { edition, real } = entry.startsWith("file:") ? editionOfUrl(entry) : { edition: undefined, real: undefined };
  // An entry that resolves outside every admitted root (a package field that leads out of the package) is judged here.
  if (edition?.root !== files.root || real === undefined || !edition.files.has(real)) refuse(`${files.name}'s entry ${entry.startsWith("file:") ? fileURLToPath(entry) : entry} is not on its list`);
  const mod: unknown = await import(entry);
  if (!isModuleNamespaceObject(mod)) throw new LockdownError(`${files.name}'s entry did not import as a module namespace: an edition that exports then hands its own value to the import (node/RULES.md NODE-9)`);
  return mod as Record<string, unknown>;
}
