// The checked bundle (CSR-WO-3004 R5; release/RULES.md RI-41…RI-45). What a node's install holds is decided by one input
// the operator checked, never by a registry's metadata or a fresh resolution: the bundle. It is a directory with the
// core's tarball, the edition's, the tarball of every package of the core's tree, a lockfile that pins each of them by
// version and integrity to its tarball in the bundle, the package.json that names the core and the edition, and this
// manifest. The manifest names each package by where it installs, its name, version, integrity and tarball, and lists
// every file the install holds with its SHA-256: the listing of RI-1…RI-9, as the bundle's own install writes it.
//
// The node never trusts the install to have followed the bundle. At start, before anything of the core's tree or the
// edition is evaluated, the entry lists the installed tree the way Node loads it (digest.ts) and requires it to be the
// bundle's listing, file for file, with release integrity on or off (RI-43). The manifest is the operator's file,
// outside the root, which npm never writes.
//
// This module is part of the verifier (RI-18): node built-ins and first-party code only.

import { createHash } from "node:crypto";

import { canonicalJson } from "../pinning/canonical.ts";
import { parseJsonStrict } from "../transport/json.ts";
import { HEX64, type Listing, type ListingEntry } from "./digest.ts";

/** The manifest's file name in a bundle directory. */
export const BUNDLE_MANIFEST = "clearseal-bundle.json";

/** One package of the bundle (RI-41): where it installs, what it is, and its tarball in the bundle. */
export interface BundlePackage {
  /** Its directory under the install root, as the lockfile keys it: `node_modules/<name>`, nested or not. */
  readonly path: string;
  readonly name: string;
  readonly version: string;
  /** The tarball's SHA-512, as npm's lockfile writes it (`sha512-<base64>`). */
  readonly integrity: string;
  /** The tarball's path in the bundle: `tarballs/<file>.tgz`. */
  readonly tarball: string;
}

/** A bundle's manifest (RI-41). */
export interface Bundle {
  readonly version: 1;
  /** The edition the bundle installs. */
  readonly edition: string;
  /** SHA-256 of the bundle's package.json and package-lock.json, lower-case hex. */
  readonly package: string;
  readonly lockfile: string;
  /** Every package, sorted by path. */
  readonly packages: readonly BundlePackage[];
  /** Every file the install holds (RI-1…RI-9's listing), sorted by path. */
  readonly files: readonly ListingEntry[];
}

/** A manifest that is not a bundle's. */
export class BundleError extends Error {
  override name = "BundleError";
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const keysAre = (v: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(v).sort().join(",") === [...keys].sort().join(",");
const INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;
const TARBALL = /^tarballs\/[\w.@+-]+\.tgz$/;
const PACKAGE_PATH = /^node_modules\/(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*(?:\/node_modules\/(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*)*$/;

/** The package name a lockfile path installs: its last `node_modules/` segment or two. */
export function nameAt(path: string): string {
  return path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length);
}

/** The manifest's text, strictly read and held to its shape (RI-41). Throws BundleError naming what is wrong. */
export function parseBundle(text: string): Bundle {
  let value: unknown;
  try {
    value = parseJsonStrict(text, 8);
  } catch (err) {
    throw new BundleError(`not JSON with unique members (${err instanceof Error ? err.message : "unreadable"})`);
  }
  if (!isRecord(value) || !keysAre(value, ["version", "edition", "package", "lockfile", "packages", "files"])) throw new BundleError("its members are version, edition, package, lockfile, packages and files, and nothing else");
  const { version, edition, package: pkg, lockfile, packages, files } = value;
  if (version !== 1) throw new BundleError("version is 1");
  if (typeof edition !== "string" || edition === "") throw new BundleError("edition is a package name");
  if (typeof pkg !== "string" || !HEX64.test(pkg) || typeof lockfile !== "string" || !HEX64.test(lockfile)) throw new BundleError("package and lockfile are SHA-256s, 64 lower-case hex characters");
  if (!Array.isArray(packages) || !Array.isArray(files)) throw new BundleError("packages and files are arrays");
  const paths = new Set<string>();
  for (const p of packages as unknown[]) {
    if (!isRecord(p) || !keysAre(p, ["path", "name", "version", "integrity", "tarball"])) throw new BundleError("a package's members are path, name, version, integrity and tarball");
    if (typeof p["path"] !== "string" || !PACKAGE_PATH.test(p["path"]) || p["name"] !== nameAt(p["path"])) throw new BundleError(`${JSON.stringify(p["path"])}: a package's path is node_modules/<name>, nested or not, and its name is the path's`);
    if (typeof p["version"] !== "string" || p["version"] === "") throw new BundleError(`${p["path"]}: version is a string`);
    if (typeof p["integrity"] !== "string" || !INTEGRITY.test(p["integrity"])) throw new BundleError(`${p["path"]}: integrity is one sha512`);
    if (typeof p["tarball"] !== "string" || !TARBALL.test(p["tarball"])) throw new BundleError(`${p["path"]}: tarball is tarballs/<file>.tgz`);
    if (paths.has(p["path"])) throw new BundleError(`${p["path"]}: a package is named once`);
    paths.add(p["path"]);
  }
  const seen = new Set<string>();
  for (const f of files as unknown[]) {
    if (!isRecord(f) || !keysAre(f, ["path", "mode", "size", "sha256"]) || typeof f["path"] !== "string" || f["mode"] !== "regular" || typeof f["size"] !== "number" || !Number.isSafeInteger(f["size"]) || f["size"] < 0 || typeof f["sha256"] !== "string" || !HEX64.test(f["sha256"])) throw new BundleError("a file's members are path, mode (regular), size and sha256");
    if (seen.has(f["path"])) throw new BundleError(`${f["path"]}: a file is listed once`);
    seen.add(f["path"]);
  }
  return value as unknown as Bundle;
}

/** The manifest's canonical text: what the bundle tool writes and what its hash is taken over. */
export function bundleText(bundle: Bundle): string {
  return `${canonicalJson(bundle)}\n`;
}

/** SHA-256 of bytes, lower-case hex. */
export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Where the installed tree differs from the bundle (RI-43), or undefined when it is the bundle's: the same edition, the
 * same packages at the same paths, and the same files with the same bytes. Every difference is named: a package missing,
 * extra or at another path; a file missing, extra or with other bytes.
 */
export function treeDiffers(listing: Listing, bundle: Bundle): string | undefined {
  if (listing.edition !== bundle.edition) return `the node serves ${listing.edition}, and the bundle installs ${bundle.edition}`;
  const named = (xs: readonly string[], limit = 5): string => (xs.length > limit ? `${xs.slice(0, limit).join(", ")} and ${String(xs.length - limit)} more` : xs.join(", "));
  const installed = new Set(listing.packages);
  const pinned = new Set(bundle.packages.map((p) => p.path));
  const missing = [...pinned].filter((p) => !installed.has(p));
  const extra = [...installed].filter((p) => !pinned.has(p));
  if (missing.length > 0 || extra.length > 0) return [missing.length > 0 ? `the bundle's ${named(missing)} not installed` : "", extra.length > 0 ? `${named(extra)} installed and not the bundle's` : ""].filter((s) => s !== "").join("; ");
  const files = new Map(bundle.files.map((f) => [f.path, f] as const));
  const differs: string[] = [];
  for (const e of listing.entries) {
    const f = files.get(e.path);
    if (f === undefined) differs.push(`${e.path} (not the bundle's)`);
    else if (f.sha256 !== e.sha256 || f.size !== e.size) differs.push(`${e.path} (other bytes)`);
    files.delete(e.path);
  }
  for (const path of files.keys()) differs.push(`${path} (the bundle's, not installed)`);
  return differs.length === 0 ? undefined : named(differs);
}
