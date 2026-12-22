// The bundle tool (CSR-WO-3004 R5; release/RULES.md RI-41, RI-42): `npm run release -- bundle`, run from the repository
// at the release's commit. It writes the one input a node is installed from:
// - the core's and the edition's tarballs, packed here with scripts disabled;
// - the tarball of every package of the core's production tree, at the version and integrity the repository's lockfile
//   pins (taken from `--tarballs`, or fetched by the lockfile's own URL), each refused unless its SHA-512 is the pin;
// - a package.json naming the core and the edition, and a lockfile naming every package by version and integrity, its
//   `resolved` the tarball in the bundle;
// - the manifest (bundle.ts): every package, and every file the bundle's install holds, listed by installing it here
//   exactly as the operator will (offline, scripts disabled, no bin links, npm's own configuration files and
//   environment set aside) and listing that tree as a node does at start.
// Nothing here runs at a node's start; the node reads the manifest only (bundle.ts).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";

import { parseJsonStrict } from "../transport/json.ts";
import { BUNDLE_MANIFEST, type Bundle, type BundlePackage, bundleText, nameAt, sha256Hex } from "./bundle.ts";
import { CORE_PACKAGE, distributionListing, ReleaseError } from "./digest.ts";
import { nameRefusal } from "../node/edition-name.ts";

/** npm's own CLI, run by this node: no shell, the same on every platform. */
export function npmCli(): string {
  const candidates = [process.env["npm_execpath"], join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"), join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")];
  const found = candidates.find((c) => c !== undefined && c.endsWith("npm-cli.js") && existsSync(c));
  if (found === undefined) throw new ReleaseError(`npm's CLI is not beside ${process.execPath}`);
  return found;
}

/** This process's environment without npm's own settings, which would otherwise reach a child npm. */
function npmFreeEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^npm_/i.test(k) && k !== "NODE_OPTIONS") env[k] = v;
  return env;
}

/**
 * npm, run in `cwd` with every setting that decides what it does on its own command line (which wins over any `.npmrc`
 * and the environment): scripts disabled, a private cache, and empty user and global configuration files of its own.
 * `node` is the node process's own flags, before npm's CLI (a test's network guard).
 */
export function isolatedNpm(args: readonly string[], cwd: string, scratch: string, node: readonly string[] = []): string {
  const run = isolatedNpmArgs(args, scratch, node);
  return execFileSync(process.execPath, run.argv, { cwd, env: run.env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** isolatedNpm's command line for `process.execPath`, and its environment. */
export function isolatedNpmArgs(args: readonly string[], scratch: string, node: readonly string[] = []): { argv: string[]; env: Record<string, string> } {
  const config = join(scratch, "npm-config");
  mkdirSync(config, { recursive: true });
  for (const f of ["user", "global"]) writeFileSync(join(config, f), "");
  return { argv: [...node, npmCli(), ...args, "--ignore-scripts", "--no-audit", "--no-fund", "--cache", join(scratch, "npm-cache"), "--userconfig", join(config, "user"), "--globalconfig", join(config, "global")], env: npmFreeEnv() };
}

/**
 * The documented install (RI-42): from the lockfile, offline, no development packages, no bin links, scripts disabled,
 * and no check for a newer npm (which asks the registry even offline: measured, npm 11.19.0).
 */
export const BUNDLE_INSTALL: readonly string[] = ["ci", "--offline", "--omit=dev", "--no-bin-links", "--ignore-scripts", "--no-update-notifier"];

/** A tarball's SHA-512, as npm's lockfile writes it. */
export function integrityOf(bytes: Uint8Array): string {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

/** A pinned package of the core's tree: its lockfile path, the lockfile's entry, and the fields a bundle's lockfile keeps. */
interface Pin {
  readonly path: string;
  readonly version: string;
  readonly integrity: string;
  readonly resolved: string;
  readonly entry: Record<string, unknown>;
}

/** The lockfile fields a bundle's entry keeps of the repository's: what the package declares, never where it came from. */
const KEPT = ["version", "license", "dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta", "engines", "bin"];

/**
 * The core's production tree as the repository's lockfile pins it (RI-41): every package the core's dependencies reach,
 * by Node's walk from the dependent's own lockfile path, each with its version, integrity and URL.
 */
export function coreTree(repo: string): Pin[] {
  const lock = parseJsonStrict(readFileSync(join(repo, "package-lock.json"), "utf8"), 64) as { packages?: Record<string, Record<string, unknown>> };
  const packages = lock.packages ?? {};
  const core = packages["packages/core"];
  if (core === undefined || core["name"] !== CORE_PACKAGE) throw new ReleaseError("the repository's lockfile holds no packages/core");
  const out = new Map<string, Pin>();
  /** The next directory up Node's walk from a lockfile path: a package's parent package, then the root. */
  const up = (at: string): string | undefined => (at === "" ? undefined : at.includes("/node_modules/") ? at.slice(0, at.lastIndexOf("/node_modules/")) : "");
  const visit = (from: string, name: string): void => {
    for (let at: string | undefined = from; at !== undefined; at = up(at)) {
      const path = `${at === "" ? "" : `${at}/`}node_modules/${name}`;
      const entry = packages[path];
      if (entry === undefined) continue;
      if (out.has(path)) return;
      const { version, integrity, resolved } = entry;
      if (typeof version !== "string" || typeof integrity !== "string" || typeof resolved !== "string") throw new ReleaseError(`${path}: the repository's lockfile pins it without a version, an integrity and a URL`);
      out.set(path, { path, version, integrity, resolved, entry });
      for (const dep of Object.keys({ ...(entry["dependencies"] as object | undefined), ...(entry["optionalDependencies"] as object | undefined) })) visit(path, dep);
      return;
    }
    throw new ReleaseError(`the repository's lockfile does not resolve ${name} from ${from}`);
  };
  for (const dep of Object.keys((core["dependencies"] as object | undefined) ?? {})) visit("packages/core", dep);
  return [...out.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The file name npm pack gives `name` at `version`. */
const packName = (name: string, version: string): string => `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;

/**
 * Writes the bundle for the edition in `editionDir` into `out`, which must not exist (RI-41). `tarballs`, when given, is a
 * directory holding the core's tree's tarballs as npm pack names them; otherwise each is fetched by its pinned URL. Either
 * way each is refused unless its SHA-512 is the pin. Returns the manifest.
 */
export function buildBundle(opts: { readonly repo: string; readonly editionDir: string; readonly out: string; readonly tarballs?: string }): Bundle {
  if (existsSync(opts.out)) throw new ReleaseError(`${opts.out} exists: the bundle is written into a new directory`);
  const scratch = mkdtempSync(join(tmpdir(), "clearseal-bundle-"));
  try {
    const dir = join(opts.out, "tarballs");
    mkdirSync(dir, { recursive: true });
    const packages: BundlePackage[] = [];
    const lockEntries: Record<string, Record<string, unknown>> = {};
    const add = (path: string, version: string, file: string, kept: Record<string, unknown>): void => {
      const integrity = integrityOf(readFileSync(join(dir, file)));
      packages.push({ path, name: nameAt(path), version, integrity, tarball: `tarballs/${file}` });
      lockEntries[path] = { ...kept, version, resolved: `file:tarballs/${file}`, integrity };
    };
    // The core and the edition, packed here with scripts disabled.
    const own = [join(opts.repo, "packages", "core"), opts.editionDir];
    const packed = JSON.parse(isolatedNpm(["pack", "--json", "--pack-destination", dir, ...own], scratch, scratch)) as { name: string; version: string; filename: string }[];
    if (packed.length !== 2) throw new ReleaseError("npm pack did not pack the core and the edition");
    const [core, edition] = packed as [{ name: string; version: string; filename: string }, { name: string; version: string; filename: string }];
    if (core.name !== CORE_PACKAGE) throw new ReleaseError(`the repository's packages/core is ${core.name}, not ${CORE_PACKAGE}`);
    if (edition.name === CORE_PACKAGE) throw new ReleaseError("the edition is the core");
    const manifestOf = (d: string): Record<string, unknown> => parseJsonStrict(readFileSync(join(d, "package.json"), "utf8"), 64) as Record<string, unknown>;
    const keep = (m: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> => Object.fromEntries(keys.filter((k) => m[k] !== undefined).map((k) => [k, m[k]]));
    add(`node_modules/${CORE_PACKAGE}`, core.version, core.filename, keep(manifestOf(own[0] as string), ["license", "dependencies", "bin", "engines"]));
    add(`node_modules/${edition.name}`, edition.version, edition.filename, keep(manifestOf(opts.editionDir), ["license", "peerDependencies", "engines"]));
    // The core's tree, each tarball the pin's bytes. An edition by one of its names would take that package's place.
    const pins = coreTree(opts.repo);
    if (pins.some((p) => nameAt(p.path) === edition.name)) throw new ReleaseError(`the edition ${edition.name} is named as a package of the core's tree, whose place it would take (RI-41)`);
    // CSR-WO-3004 R12-3 (FEEDBACK F92, F99): then the one name rule, as rule (g), the loader and the release check at start
    // read it, against the tree of the core being bundled, before any tarball of the tree is fetched.
    const named = nameRefusal(edition.name, own[0]);
    if (named !== undefined) throw new ReleaseError(`the edition ${edition.name}: ${named} (RI-41, node/RULES.md NODE-12)`);
    for (const pin of pins) {
      const file = packName(nameAt(pin.path), pin.version);
      if (opts.tarballs === undefined) execFileSync(process.execPath, [npmCli(), "pack", pin.resolved, "--ignore-scripts", "--pack-destination", dir], { cwd: scratch, env: npmFreeEnv(), stdio: ["ignore", "pipe", "pipe"] });
      else cpSync(join(opts.tarballs, file), join(dir, file));
      const got = integrityOf(readFileSync(join(dir, file)));
      if (got !== pin.integrity) throw new ReleaseError(`${pin.path}: the tarball's SHA-512 is not the repository lockfile's pin (${pin.integrity.slice(0, 23)}…): a bundle holds the pinned bytes only (RI-41)`);
      add(pin.path, pin.version, file, keep(pin.entry, KEPT.filter((k) => k !== "version")));
    }
    packages.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const dependencies = { [CORE_PACKAGE]: `file:tarballs/${core.filename}`, [edition.name]: `file:tarballs/${edition.filename}` };
    const pkgText = `${JSON.stringify({ name: "clearseal-bundle", private: true, dependencies }, null, 2)}\n`;
    const lockText = `${JSON.stringify({ name: "clearseal-bundle", lockfileVersion: 3, requires: true, packages: { "": { name: "clearseal-bundle", dependencies }, ...Object.fromEntries(packages.map((p) => [p.path, lockEntries[p.path]])) } }, null, 2)}\n`;
    writeFileSync(join(opts.out, "package.json"), pkgText);
    writeFileSync(join(opts.out, "package-lock.json"), lockText);
    // The listing, as the operator's install writes it and as a node lists it at start.
    const root = join(scratch, "root");
    mkdirSync(root);
    for (const f of ["package.json", "package-lock.json", "tarballs"]) cpSync(join(opts.out, f), join(root, f), { recursive: true });
    isolatedNpm(BUNDLE_INSTALL, root, scratch);
    rmSync(join(root, "node_modules", ".package-lock.json"), { force: true });
    const listing = distributionListing(root, edition.name);
    const pinned = new Set(packages.map((p) => p.path));
    const unpinned = listing.packages.filter((p) => !pinned.has(p));
    if (unpinned.length > 0 || listing.packages.length !== packages.length) throw new ReleaseError(`the bundle's install holds ${unpinned.length > 0 ? unpinned.join(", ") : "fewer packages than it pins"}: a bundle installs exactly the packages it pins (RI-41)`);
    const bundle: Bundle = { version: 1, edition: edition.name, package: sha256Hex(Buffer.from(pkgText)), lockfile: sha256Hex(Buffer.from(lockText)), packages, files: listing.entries.map((e) => ({ path: e.path, mode: e.mode, size: e.size, sha256: e.sha256 })) };
    writeFileSync(join(opts.out, BUNDLE_MANIFEST), bundleText(bundle));
    if (readdirSync(dir).length !== packages.length) throw new ReleaseError("the bundle's tarballs are not one per package");
    return bundle;
  } catch (err) {
    rmSync(opts.out, { recursive: true, force: true });
    throw err;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
