// The release check at start (CSR-WO-2019 §2; release/RULES.md RI-18…RI-28). The node's entry runs it before it
// imports the rest of the core: it recomputes the distribution digest of the tree it is running from, and verifies
// the manifest's `build` block against the operator's key set, outside the root. A tree that does not verify refuses
// start, by name.
//
// This module and its static imports are the verifier, evaluated before the check: node built-ins and first-party
// code only, never z-schema or the manifest's schema validator (RI-18; the closure is held by a test). What a
// process cannot do is prove its own integrity to itself: a tree-writer who rewrites this verifier as well as a
// handler is answered only by a verifier outside the node, comparing the digest the health route reports with the
// release's (RULES, *The limits*).

import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import process from "node:process";

import type { KeyEntry } from "../audit/signer.ts";
import { parseJsonStrict } from "../transport/json.ts";
import { type ManifestFile, readManifestFile } from "../node/manifest-file.ts";
import { NodeStartError, pathOrFileUrl, SettingsError } from "../node/names.ts";
import { parseBundle, treeDiffers } from "./bundle.ts";
import { distributionDigest, distributionListing, HEX64, type Listing, printable, resolved, whereInRoot } from "./digest.ts";
import { parseReleaseKeys } from "./keys.ts";
import { mountsExposingRoot, readMountinfo } from "./mounts.ts";
import { type BuildRefusal, verifyBuild } from "./sign.ts";
import { checkDevelopmentTree, checkEditionPlace } from "./tree-check.ts";

/** RELEASE_INTEGRITY, CLEARSEAL_RELEASE_KEYS and CLEARSEAL_BUNDLE, as the snapshot holds them (RI-20, RI-43). */
export interface ReleaseSettings {
  /** `on` unless the operator set RELEASE_INTEGRITY=off. */
  readonly integrity: "on" | "off";
  /** CLEARSEAL_RELEASE_KEYS: the key set's absolute path or `file:` URL; undefined when integrity is off. */
  readonly keys: string | URL | undefined;
  /** CLEARSEAL_BUNDLE: the bundle's manifest, an absolute path or `file:` URL; required with integrity on (RI-43). */
  readonly bundle: string | URL | undefined;
}

/** The development setting's one name and one value (RI-47): a name no tool but this one sets, and a value that says
 *  what it admits, so neither a generic `NODE_ENV=development` nor a truthy word from a template turns it on. */
export const DEVELOPMENT_SETTING = "CLEARSEAL_DEVELOPMENT";
export const DEVELOPMENT_VALUE = "unsigned-tree";

/** This process's id, read when the verifier loads (RI-47's unit marker). */
const OWN_PID = String(process.pid);

/**
 * RELEASE_INTEGRITY: unset (or empty) is on, the default for every start; `off` starts an unsigned tree, with its row.
 * Any other value refuses start. With it on, CLEARSEAL_RELEASE_KEYS is required; with it off, a key set named is
 * refused, so a configured check is never silently skipped (RI-20). CLEARSEAL_BUNDLE is required with it on; with it
 * off, the entry requires it of every installed core (RI-43).
 *
 * RI-47: the check off is development mode, which needs CLEARSEAL_DEVELOPMENT=unsigned-tree as well, never a default.
 * The setting is refused with the check on, and where the node is a systemd unit's main process, as the documented
 * release unit starts it (SYSTEMD_EXEC_PID is the process's own id).
 */
export function releaseSettingsFrom(env: Readonly<Record<string, string>>): ReleaseSettings {
  const value = env["RELEASE_INTEGRITY"];
  const keys = env["CLEARSEAL_RELEASE_KEYS"];
  const hasKeys = keys !== undefined && keys !== "";
  const named = env["CLEARSEAL_BUNDLE"];
  const bundle = named === undefined || named === "" ? undefined : pathOrFileUrl(named, "CLEARSEAL_BUNDLE");
  const development = env[DEVELOPMENT_SETTING];
  const hasDevelopment = development !== undefined && development !== "";
  if (hasDevelopment && development !== DEVELOPMENT_VALUE) throw new SettingsError(`${DEVELOPMENT_SETTING} is ${DEVELOPMENT_VALUE}, or unset (release/RULES.md RI-47)`);
  if (value === "off") {
    if (hasKeys) throw new SettingsError("RELEASE_INTEGRITY=off with CLEARSEAL_RELEASE_KEYS set: a key set named is never ignored; unset one of them");
    if (!hasDevelopment) throw new SettingsError(`RELEASE_INTEGRITY=off needs ${DEVELOPMENT_SETTING}=${DEVELOPMENT_VALUE} as well: development mode is never a default. A release starts with the check on, installed by the release recipe (README, The release recipe; release/RULES.md RI-47)`);
    if (env["SYSTEMD_EXEC_PID"] === OWN_PID) throw new SettingsError(`${DEVELOPMENT_SETTING} is set, and the node is a systemd unit's main process, as the documented release unit starts it: a release never runs in development mode (release/RULES.md RI-47)`);
    return Object.freeze({ integrity: "off", keys: undefined, bundle });
  }
  if (value !== undefined && value !== "") throw new SettingsError("RELEASE_INTEGRITY is off, or unset (the release check runs)");
  if (hasDevelopment) throw new SettingsError(`${DEVELOPMENT_SETTING} is set, and the release check is on: a release never runs in development mode; unset it, or set RELEASE_INTEGRITY=off as well for a development tree (release/RULES.md RI-47)`);
  if (!hasKeys) throw new SettingsError(`CLEARSEAL_RELEASE_KEYS is required: the absolute path of the operator's release key set, outside the distribution root (or RELEASE_INTEGRITY=off with ${DEVELOPMENT_SETTING}=${DEVELOPMENT_VALUE} for an unsigned development tree)`);
  if (bundle === undefined) throw new SettingsError(BUNDLE_REQUIRED);
  return Object.freeze({ integrity: "on", keys: pathOrFileUrl(keys, "CLEARSEAL_RELEASE_KEYS"), bundle });
}

const BUNDLE_REQUIRED = "CLEARSEAL_BUNDLE is required: the absolute path of the manifest of the bundle the tree was installed from, outside the distribution root; an installed tree starts only as its bundle's (release/RULES.md RI-43)";

/** Why a start was refused: the step that failed, or the build block's own reason (RI-19). */
export type ReleaseRefusal = "not-a-release" | "manifest" | "keys" | "keys-inside-root" | "listing" | "keys-shared" | "file-inside-root" | "load-differs" | "resolve-refused" | "native-code" | "mount-inside-root" | "edition-unlisted" | "bundle" | "bundle-differs" | "dev-tree-differs" | "edition-place" | BuildRefusal;

/** A start the release check refused: the reason, by name, and the detail (paths and rules, never key material). */
export class ReleaseRefused extends NodeStartError {
  override name = "ReleaseRefused";
  readonly reason: ReleaseRefusal;
  /** Whether a path lies inside the release root (RI-23), once the listing has been walked; undefined for a refusal
   *  made before it, whose root is not known: its row then goes to stderr, and no store file is read (RI-21). */
  contains: ((path: string) => boolean) | undefined;
  constructor(reason: ReleaseRefusal, detail: string) {
    super(`release integrity: ${reason}: ${printable(detail)}`);
    this.reason = reason;
  }
}

/** An installed tree that is its bundle's (RI-43): what the entry holds every later load to. */
export interface CheckedTree {
  /** Whether a path lies inside the distribution root, by path or by the identity of anything under it: no operator
   *  file may (RI-23). */
  readonly contains: (path: string) => boolean;
  /** Registers the load hook in this thread: every module loaded from now on is held to the listing (RI-32). */
  holdLoads(): void;
  /** The listed SHA-256 of the file at `path` (absolute), or undefined when the listing holds no such file (NODE-9). */
  digestOf(path: string): string | undefined;
  /** A schema worker that holds its own loads to the listing before it imports `url` (RI-32). */
  spawnWorker(url: URL): Worker;
}

/** A tree that verified: what the start row and the health route report, and the manifest's bytes, read once. */
export interface VerifiedRelease extends CheckedTree {
  readonly digest: string;
  readonly commit: string;
  readonly kid: string;
  /** The end of the signing key's window (RI-26). */
  readonly keyValidTo: string;
  /** The manifest as the check read it: the gate parses these bytes (RI-18). */
  readonly manifest: ManifestFile;
  /** The key set, for the separation from the audit keys (RI-25). */
  readonly keys: readonly KeyEntry[];
  /** The digest recomputed over the same root, edition and manifest_hash equals the verified one (RI-27). */
  recheck(): boolean;
}

/** A module load as Node's synchronous hooks see it. */
interface LoadResult {
  readonly format?: string | null | undefined;
  readonly source?: string | ArrayBuffer | ArrayBufferView | null | undefined;
}
type NextLoad = (url: string, context?: object) => LoadResult;
/** A resolution as Node's synchronous hooks see it. */
interface ResolveResult {
  readonly url: string;
}
type NextResolve = (specifier: string, context?: object) => ResolveResult;

/**
 * RI-32, RI-33: the two module hooks. Self-contained, with its built-ins from `process.getBuiltinModule`, so the schema
 * worker's bootstrap carries this same source text into its own thread.
 * - `resolve` is default-deny (RI-33): every resolution lands on a `node:` built-in or on a listed `file:` URL under
 *   `root` (spelled as Node's own module URLs spell it) that is not a native addon. Anything else throws by name.
 * - `load` (RI-32): the bytes Node hands its evaluator have the listed SHA-256, so what runs is what was hashed, not
 *   whatever the file holds by then.
 */
export function heldModules(root: string, entries: readonly (readonly [string, string])[]): { resolve: (specifier: string, context: object, nextResolve: NextResolve) => ResolveResult; load: (url: string, context: object, nextLoad: NextLoad) => LoadResult } {
  const { createHash } = process.getBuiltinModule("node:crypto");
  const path = process.getBuiltinModule("node:path");
  const { fileURLToPath: toPath } = process.getBuiltinModule("node:url");
  const files = new Map(entries);
  /** The listed path of a `file:` URL, or undefined when it lies outside the root. */
  const listedPath = (url: string): string | undefined => {
    const rel = path.relative(root, toPath(url));
    return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel) ? undefined : rel.split(path.sep).join("/");
  };
  return {
    resolve: (specifier, context, nextResolve) => {
      const resolved = nextResolve(specifier, context);
      const { url } = resolved;
      if (url.startsWith("node:")) return resolved;
      // A search or a hash makes a listed file another module to Node, evaluated again (RI-33).
      if (url.startsWith("file:") && (new URL(url).search !== "" || new URL(url).hash !== "")) throw new Error(`${JSON.stringify(specifier)} resolves to a file URL with a search or a hash, which would evaluate a listed module again: only listed files and node built-ins resolve (RI-33)`);
      const listed = url.startsWith("file:") ? listedPath(url) : undefined;
      if (listed === undefined || !files.has(listed) || /\.node$/i.test(listed)) {
        const where = !url.startsWith("file:") ? `a ${url.slice(0, url.indexOf(":") + 1) || "schemeless"} URL` : listed === undefined ? "a file outside the distribution root" : /\.node$/i.test(listed) ? `a native addon (${listed})` : `${listed}, which is not a listed file`;
        throw new Error(`${JSON.stringify(specifier)} resolves to ${where}: only listed files and node built-ins resolve (RI-33)`);
      }
      return resolved;
    },
    load: (url, context, nextLoad) => {
      const loaded = nextLoad(url, context);
      if (!url.startsWith("file:")) return loaded;
      const listed = listedPath(url);
      const expected = listed === undefined ? undefined : files.get(listed);
      const s = loaded.source;
      const bytes = s === null || s === undefined ? undefined : typeof s === "string" ? Buffer.from(s, "utf8") : ArrayBuffer.isView(s) ? Buffer.from(s.buffer, s.byteOffset, s.byteLength) : Buffer.from(s);
      if (expected === undefined || bytes === undefined || createHash("sha256").update(bytes).digest("hex") !== expected) {
        throw new Error(`${listed ?? "a module outside the distribution root"} ${expected === undefined ? "is not a listed file" : "was loaded with bytes that are not the listed ones"}: the node loads only what the release check hashed (RI-32)`);
      }
      return loaded;
    },
  };
}

/**
 * The distribution root of the entry at `entryUrl`: the entry is `<root>/node_modules/@clearseal/core/dist/node/cli.js`,
 * by the one resolver (RI-18). Anything else is not a release, and is refused.
 */
function releaseRoot(entryUrl: string): string {
  const core = resolved(fileURLToPath(new URL("../../", entryUrl)));
  if (!installed(core)) throw new ReleaseRefused("not-a-release", `the node is not running from a release root: its core is at ${core}, not <root>/node_modules/@clearseal/core (start a release by node <root>/node_modules/@clearseal/core/dist/node/cli.js, or set RELEASE_INTEGRITY=off and ${DEVELOPMENT_SETTING}=${DEVELOPMENT_VALUE} for a development tree)`);
  return dirname(dirname(dirname(core)));
}

/** Whether a manifest's build block carries a signature: a release's manifest, which starts verified (RI-47). A
 *  development tree's manifest has none, or an empty block; one that does not parse is the gate's to refuse. */
export function carriesSignature(bytes: Buffer): boolean {
  try {
    const value = parseJsonStrict(bytes.toString("utf8"), 64) as { build?: { signature?: unknown } | null } | null;
    return typeof value?.build?.signature === "string";
  } catch {
    return false;
  }
}

/** Whether a core sits at an install's place, `<root>/node_modules/@clearseal/core`. */
function installed(core: string): boolean {
  return basename(core) === "core" && basename(dirname(core)) === "@clearseal" && basename(dirname(dirname(core))) === "node_modules";
}

/** Where a core lies, for the development-mode row (RI-47): at an install's place, in this repository's workspace
 *  (RI-44), or elsewhere. */
export function coreLocation(core: string): "install" | "workspace" | "other" {
  return installed(core) ? "install" : inWorkspace(core) ? "workspace" : "other";
}

/**
 * RI-44: the core runs from this repository's workspace: `<repository>/packages/core`, no `node_modules` on its path (an
 * install never puts it there), under the workspace root's own package.json. Named positively, so that a core a
 * resolver placed anywhere else is refused, not taken for a development tree.
 */
function inWorkspace(core: string): boolean {
  if (core.split(sep).includes("node_modules") || basename(core) !== "core" || basename(dirname(core)) !== "packages") return false;
  try {
    const top = parseJsonStrict(readFileSync(join(dirname(dirname(core)), "package.json"), "utf8"), 4) as { name?: unknown; workspaces?: unknown };
    return top.name === "clearseal-reference" && Array.isArray(top.workspaces) && top.workspaces.includes("packages/*");
  } catch {
    return false;
  }
}

/**
 * RI-43: the installed tree, listed as Node loads it, is the bundle's: the manifest the operator names, outside the root,
 * read as a regular file and held to its shape, lists the same packages and the same files with the same bytes. Then
 * every later load is held to that listing (RI-32), so the node loads only the files the bundle's check agreed.
 */
function bundledTree(root: string, listing: Listing, bundlePath: string | URL, entryUrl: string, inRoot: (path: string) => boolean): CheckedTree {
  let file: ManifestFile;
  try {
    file = readManifestFile(bundlePath);
  } catch (err) {
    throw new ReleaseRefused("bundle", `CLEARSEAL_BUNDLE: ${err instanceof Error ? err.message.replaceAll("committed manifest", "bundle's manifest").replace(/(?<!bundle's )manifest/g, "bundle's manifest") : "unreadable"}`);
  }
  if (inRoot(file.path)) throw new ReleaseRefused("file-inside-root", "the bundle's manifest (CLEARSEAL_BUNDLE) lies inside the distribution root: every file the operator names is kept outside the tree it judges (RI-23)");
  let differs: string | undefined;
  try {
    differs = treeDiffers(listing, parseBundle(file.bytes.toString("utf8")));
  } catch (err) {
    throw new ReleaseRefused("bundle", `CLEARSEAL_BUNDLE: ${err instanceof Error ? err.message : "unreadable"}`);
  }
  if (differs !== undefined) throw new ReleaseRefused("bundle-differs", `${differs}: the installed tree is not the bundle's; a node's tree is installed from its bundle, and nothing else (RI-43)`);
  // RI-32: the listing by path, for the load hook, and the root as Node's own module URLs spell it (on Windows the
  // kernel's resolver writes long names where Node's URLs may keep a short one).
  const held = listing.entries.map((e) => [e.path, e.sha256] as const);
  const listed = new Map(held);
  const urlRoot = fileURLToPath(new URL("../../../../../", entryUrl));
  return {
    contains: inRoot,
    digestOf: (path: string): string | undefined => {
      const rel = relative(root, path);
      return rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? undefined : listed.get(rel.split(sep).join("/"));
    },
    holdLoads: (): void => {
      const hooks = heldModules(urlRoot, held);
      const refused = (reason: "resolve-refused" | "load-differs", err: unknown): ReleaseRefused => new ReleaseRefused(reason, err instanceof Error ? err.message : "a module the release check did not list");
      registerHooks({
        resolve: (specifier, context, nextResolve) => {
          try {
            return hooks.resolve(specifier, context, nextResolve);
          } catch (err) {
            throw refused("resolve-refused", err);
          }
        },
        load: (url, context, nextLoad) => {
          try {
            return hooks.load(url, context, nextLoad) as ReturnType<typeof nextLoad>;
          } catch (err) {
            throw refused("load-differs", err);
          }
        },
      });
      // RI-34: no native code after the check. An addon is loaded by dlopen, which no module hook sees.
      process.dlopen = (): never => {
        throw new ReleaseRefused("native-code", "a native addon was to be loaded after the release check: a release runs no native code (RI-34)");
      };
    },
    // RI-32, RI-33, RI-34: the worker registers the same two hooks, from their source text, before it imports its
    // module, and runs with --no-addons, since its own dlopen is not the main thread's.
    spawnWorker: (url: URL): Worker => new Worker(`const { registerHooks } = require("node:module");\nconst { workerData } = require("node:worker_threads");\nregisterHooks((${heldModules.toString()})(workerData.root, workerData.entries));\nimport(workerData.url).catch((err) => { setImmediate(() => { throw err; }); });\n`, { eval: true, execArgv: ["--no-addons"], workerData: { root: urlRoot, entries: held, url: url.href } }),
  };
}

/** RI-46: the edition at its own name's place, and no package of the core's tree bearing or declaring its name. */
function editionPlaced(root: string, core: string, edition: string): void {
  try {
    checkEditionPlace(root, core, edition);
  } catch (err) {
    throw new ReleaseRefused("edition-place", `${err instanceof Error ? err.message : "the edition's place could not be read"} (RI-46)`);
  }
}

/** `err` as a ReleaseRefused naming `step`, whatever threw it, with what is known of the root (RI-19). */
function refusedAt(err: unknown, step: ReleaseRefusal, contains: ((path: string) => boolean) | undefined): ReleaseRefused {
  const refused = err instanceof ReleaseRefused ? err : new ReleaseRefused(step, err instanceof Error ? err.message : "the check could not complete");
  refused.contains ??= contains;
  return refused;
}

/**
 * The start check of a node whose release check is off (RI-43, RI-44). A core installed at
 * `<root>/node_modules/@clearseal/core` is checked against its bundle as a release is; a core that runs from its source
 * tree (a development tree: a workspace's link, never an install) has no install to check, and is undefined, with its
 * row. A bundle named for a development tree, or none for an installed core, refuses start.
 */
export function checkInstalled(opts: { readonly entryUrl: string; readonly edition: string; readonly bundlePath: string | URL | undefined }): CheckedTree | undefined {
  let step: ReleaseRefusal = "not-a-release";
  let contains: ((path: string) => boolean) | undefined;
  try {
    let root: string;
    try {
      root = releaseRoot(opts.entryUrl);
    } catch (err) {
      if (!(err instanceof ReleaseRefused)) throw err;
      const core = resolved(fileURLToPath(new URL("../../", opts.entryUrl)));
      if (!inWorkspace(core)) throw new ReleaseRefused("not-a-release", `the core at ${core} runs neither from an install (<root>/node_modules/@clearseal/core, from its bundle) nor from this repository's workspace (<repository>/packages/core): a node starts from its bundle's install, or from the source tree (RI-43, RI-44)`);
      if (opts.bundlePath !== undefined) throw new ReleaseRefused("bundle", "CLEARSEAL_BUNDLE is set, and the core runs from its source tree, not from an install: a development tree has no bundle; unset it, or start the bundle's install (RI-44)");
      // RI-45: what is installed in the workspace is what its lockfile pins, as an install is its bundle's.
      const repository = dirname(dirname(core));
      try {
        checkDevelopmentTree(repository);
      } catch (err) {
        throw new ReleaseRefused("dev-tree-differs", `${err instanceof Error ? err.message : "the development tree could not be read"}: a development tree's installed packages are its lockfile's (RI-45)`);
      }
      editionPlaced(repository, core, opts.edition);
      return undefined;
    }
    step = "bundle";
    if (opts.bundlePath === undefined) throw new ReleaseRefused("bundle", BUNDLE_REQUIRED);
    step = "listing";
    const listing = distributionListing(root, opts.edition);
    contains = (path: string): boolean => whereInRoot(root, path, listing.identities) !== undefined;
    const tree = bundledTree(root, listing, opts.bundlePath, opts.entryUrl, contains);
    editionPlaced(root, join(root, "node_modules", "@clearseal", "core"), opts.edition);
    return tree;
  } catch (err) {
    throw refusedAt(err, step, contains);
  }
}

/**
 * The check (RI-18, RI-19, RI-23, RI-28, RI-43). Every failure is a ReleaseRefused naming its step, whatever threw it:
 * a raw ENOTDIR from a path on the walk refuses start by name, never escapes as an error of another kind.
 */
export function checkRelease(opts: { readonly entryUrl: string; readonly edition: string; readonly manifestPath: string | URL; readonly keysPath: string | URL; readonly bundlePath: string | URL; readonly now?: Date; readonly mountinfo?: string | null }): VerifiedRelease {
  let step: ReleaseRefusal = "not-a-release";
  let contains: ((path: string) => boolean) | undefined;
  try {
    const root = releaseRoot(opts.entryUrl);
    // RI-23: the listing first, so every inside-root test knows the identity of everything under the root.
    step = "listing";
    const listing = distributionListing(root, opts.edition);
    const inRoot = (path: string): boolean => whereInRoot(root, path, listing.identities) !== undefined;
    contains = inRoot;
    // RI-39, a diagnostic beside the host's mount layout: no mount but the root's own exposes part of the root
    // elsewhere. Before any operator path is trusted. Where there is no mountinfo (Windows, macOS), it is skipped.
    const mountinfo = opts.mountinfo === undefined ? readMountinfo() : (opts.mountinfo ?? undefined);
    const exposed = mountinfo === undefined ? [] : mountsExposingRoot(mountinfo, root, inRoot);
    if (exposed.length > 0) throw new ReleaseRefused("mount-inside-root", `${exposed.join("; ")}: a mount exposes part of the release root elsewhere; no part of the root is mounted, overlaid or exposed anywhere but its own mount (RI-39)`);
    step = "manifest";
    const manifest = readManifestFile(opts.manifestPath);
    step = "keys";
    let keysFile: ManifestFile;
    try {
      keysFile = readManifestFile(opts.keysPath);
    } catch (err) {
      throw new ReleaseRefused("keys", `CLEARSEAL_RELEASE_KEYS: ${err instanceof Error ? err.message.replaceAll("committed manifest", "key set").replaceAll("manifest", "key set") : "unreadable"}`);
    }
    // RI-23: the trust anchor is outside the tree it judges, by the one resolver.
    if (inRoot(keysFile.path)) throw new ReleaseRefused("keys-inside-root", "the release key set lies inside the distribution root: a root-writer could replace a key and re-sign; keep it outside the tree it judges");
    const keys = parseReleaseKeys(keysFile.bytes.toString("utf8"));
    // The manifest is read for its build block and manifest_hash only: the gate parses it in full, these same bytes,
    // after the check (RI-18). Each is held to its form here (RI-29).
    step = "malformed";
    const value = parseJsonStrict(manifest.bytes.toString("utf8"), 64);
    const record = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
    const manifestHash = record["manifest_hash"];
    if (typeof manifestHash !== "string" || !HEX64.test(manifestHash)) throw new ReleaseRefused("malformed", "the manifest has no manifest_hash of 64 lower-case hex characters");
    const digest = distributionDigest(listing, manifestHash);
    const check = verifyBuild({ build: record["build"] }, keys, digest, opts.now ?? new Date());
    if (!check.ok) throw new ReleaseRefused(check.reason, check.detail);
    // RI-43: the signed tree is its bundle's too: what was signed, what was checked and what loads are one listing.
    step = "bundle";
    const tree = bundledTree(root, listing, opts.bundlePath, opts.entryUrl, inRoot);
    editionPlaced(root, join(root, "node_modules", "@clearseal", "core"), opts.edition);
    const entry = keys.find((k) => k.kid === check.kid) as KeyEntry;
    return Object.freeze({
      ...tree,
      digest: check.digest,
      commit: check.commit,
      kid: check.kid,
      keyValidTo: entry.notAfter,
      manifest,
      keys,
      recheck: (): boolean => {
        try {
          return distributionDigest(distributionListing(root, opts.edition), manifestHash) === check.digest;
        } catch {
          return false;
        }
      },
    });
  } catch (err) {
    throw refusedAt(err, step, contains);
  }
}

/** How long before a signing key's window ends that start warns and the health route says so (RI-26). */
export const RELEASE_WARNING_DAYS = 14;

/** What a node holds of its release check for the health route (RI-22): never a key, never a kid. */
export type ReleaseHealth = { readonly integrity: "off" } | { readonly integrity: "verified"; readonly digest: string; readonly commit: string; readonly keyValidTo: string };

/** Does the key's window end within RELEASE_WARNING_DAYS of `now` (RI-26)? */
export function keyWindowEndsSoon(keyValidTo: string, now: number): boolean {
  return Date.parse(keyValidTo) - now <= RELEASE_WARNING_DAYS * 86_400_000;
}

/**
 * The health route's `release` member (RI-22, RI-26): the verified digest and commit, so an off-box verifier can
 * compare them with the release it expects, and the key window's end, with whether it ends within 14 days, worked
 * out at the time of the request: a node started 20 days before the end says so once it is 14 days away.
 */
export function releaseHealthBody(r: ReleaseHealth, now: number): Record<string, unknown> {
  if (r.integrity === "off") return { integrity: "off" };
  return { integrity: "verified", digest: r.digest, commit: r.commit, keyWindowEnds: r.keyValidTo, keyWindowEndsSoon: keyWindowEndsSoon(r.keyValidTo, now) };
}
