// The supply boundary (N1; architecture §4 *Core ↔ edition*, §5 *Where OS primitives live*;
// CSR-WO-1004 §1.5, CSR-WO-1007 §1.3, CSR-WO-1007a §1.2, §1.4). An edition may export only the kinds
// in KINDS, each declared by name in its package.json ("clearseal": { "exports": { <export>: <kind> } }).
// It assembles nothing and names no manifest: the core's startNode builds the gate, the registry and
// the transport from the edition's definitions and configuration schema, against the manifest the
// operator names in CLEARSEAL_MANIFEST. Its source rules, (a) to (i), are the core's since CSR-WO-3004 R10
// (node/edition-check.ts, where each is stated; node/RULES.md NODE-12), so the core's loader runs them on what it loads.
// This file holds the two the build runs over them:
//   (j) a bundle, the only install source, is checked as a whole (checkBundle; release/RULES.md RI-41): every package
//       is the core, the edition, or a package of the core's tree as the repository's lockfile pins it, at every
//       lockfile path; every tarball is its pin's bytes; no lockfile entry links, chooses by platform or marks install
//       scripts; the core is this repository's; and installed as documented, the tree is the manifest's listing, the
//       edition passes (a) to (i), and no package of the tree declares install-time code (CSR-WO-3004 R5).
//   (k) the check is never where an edition's code runs unchecked (CSR-WO-3004 R8-1, R8-3, R10): no code of the edition
//       runs while any finding stands, of any rule, the bundle's core judged by its bytes first. The export check is the
//       core's child loader (node/edition-loader.ts; node/RULES.md NODE-12), which runs rules (a) to (i) on the copy it
//       will load and loads nothing while one finds anything, then holds its child to the files those rules read, by
//       digest; the child locks itself down and imports the edition through the core's one import (NODE-9, NODE-10),
//       from that copy, installed beside a copy of the core in scratch outside any checkout, with none of the caller's
//       variables, an empty working directory of its own, no grant to write, a grant to read its install alone (Node's
//       permission model), and a time limit.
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

import { cpSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { type Finding } from "../../src/node/edition-check.ts";
import { loadEdition, scratchDir } from "../../src/node/edition-loader.ts";
import { type Bundle, BUNDLE_MANIFEST, nameAt, parseBundle, sha256Hex, treeDiffers } from "../../src/release/bundle.ts";
import { BUNDLE_INSTALL, coreTree, integrityOf, isolatedNpm } from "../../src/release/bundle-tool.ts";
import { CORE_PACKAGE, distributionListing } from "../../src/release/digest.ts";
import { parseJsonStrict } from "../../src/transport/json.ts";

/** The static rules are the core's (node/edition-check.ts); named here for the boundary's tests. */
export { checkSource, CLEARSEAL_KEYS, type Finding, FORBIDDEN_GLOBALS, nodeFormat, PACKAGE_KEYS, PERMITTED_GLOBALS, SCRIPT_NAMES } from "../../src/node/edition-check.ts";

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

/** The repository whose core and lockfile the boundary checks against. */
const REPO = fileURLToPath(new URL("../../../../", import.meta.url));
/** The core's production tree as the repository's lockfile pins it, by path: the bundle tool's one walk (RI-41). */
const PINS = coreTree(REPO);
/** The names npm installs beside an edition: the core's and every package of the core's tree. An edition by one of them
 *  would be installed in that package's place, and the core would load its code as its own. */
const CORE_TREE: ReadonlySet<string> = new Set([CORE_PACKAGE, ...PINS.map((p) => nameAt(p.path))]);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export interface ExportCheckOptions {
  /** CSR-WO-3004 R8-3: the time limit, in milliseconds, after which the child is killed and the edition refused (the
   *  core loader's EDITION_LOAD_TIMEOUT_MS by default). */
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
 * Every finding for the edition in `dir`; none means it keeps to the boundary. CSR-WO-3004 R10: the core's one loader
 * (node/edition-loader.ts) with the export rules as its purpose: it runs the static rules on its copy of the edition (its
 * tree but the top-level test/ and node_modules/, which nothing shipped imports, installed beside a copy of the core in
 * scratch outside the checkout), and only when they find nothing does it run the export rules in its locked-down child.
 */
export function checkEdition(dir: string, options: ExportCheckOptions = {}): Finding[] {
  const loaded = loadEdition(dir, "exports", options);
  // The loader's own static findings, when it ran no child for them.
  if (!loaded.ok && loaded.stage === "check") return [...loaded.findings];
  if (!loaded.ok) return [{ file: "package.json", rule: "check-failed", detail: `the export check did not ${loaded.stage === "setup" ? "run" : "complete"}: ${loaded.detail}` }];
  const findings = exportFindings(loaded.result);
  return typeof findings === "string" ? [{ file: "package.json", rule: "check-failed", detail: `the export check did not complete: ${findings}` }] : findings;
}

/** The export check by its R8 name, which is checkEdition since the loader checks first (R10). */
export const runExportCheck = checkEdition;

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
      // The edition's own rules, (a) to (i), are the loader's below: it runs them on its copy before anything else.
      if (path !== edition.path) {
        const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
        for (const name of isRecord(scripts) ? Object.keys(scripts) : []) if (INSTALL_SCRIPTS.has(name)) add(`${path}/package.json`, `scripts.${name}: a script npm runs at install`);
        if (isRecord(manifest) && manifest["gypfile"] !== undefined) add(`${path}/package.json`, "gypfile: a build npm runs at install");
        for (const name of readdirSync(at)) if (/^binding\.gyp$/i.test(name)) add(`${path}/${name}`, "a build file npm runs at install");
      }
      // npm installs a tarball at the path its lockfile names, whatever name the tarball gives itself; every rule
      // above reads names, so a package is the one its path names.
      if (!isRecord(manifest) || manifest["name"] !== nameAt(path)) add(`${path}/package.json`, `its name is not ${nameAt(path)}, the package its path installs`);
    }
    // The edition's rules and the export check, on the edition as installed here, by the core's loader with this
    // repository's built core (it copies its own dist; the bundle's core was held to this repository's by its bytes
    // above). It runs only when the bundle itself has no finding: no code of the edition runs while any stands (rule (k)).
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
