// What the node's entry reads before the release check (release/RULES.md RI-18): the start refusals, and the two
// settings the check needs, the edition's name and the manifest's path. Kept free of every other import but a built-in's, so
// the check runs before the rest of the core is evaluated; node/settings.ts re-exports them and reads them into the
// snapshot.

import process from "node:process";

/** A node that refuses to start for its configuration or its edition's shape (N4). */
export class NodeStartError extends Error {
  override name = "NodeStartError";
}

/** A node that refuses to start for a setting in the snapshot: a NodeStartError, named for its step. */
export class SettingsError extends NodeStartError {
  override name = "SettingsError";
}

/** The edition a node serves: a package name, resolved from the operator's own install. */
const PACKAGE_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;

/**
 * A frozen copy of the environment's string values: the caller's object can be written afterwards without changing it.
 * On Windows, where environment names are case-insensitive, every name is upper-cased, so a check for `NODE_OPTIONS`
 * also reads `node_options` (release/RULES.md RI-38).
 */
export function frozenEnv(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): Readonly<Record<string, string>> {
  const copy: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [k, v] of Object.entries(env)) if (typeof v === "string") copy[platform === "win32" ? k.toUpperCase() : k] = v;
  return Object.freeze(copy);
}

/**
 * Environment names that are one name on Windows, where names are case-insensitive: each group of two or more, joined by
 * "/" (release/RULES.md RI-38). An environment block can hold both; the frozen copy would keep one and Node another.
 */
export function caseCollisions(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string[] {
  if (platform !== "win32") return [];
  const groups = new Map<string, string[]>();
  for (const k of Object.keys(env)) groups.set(k.toUpperCase(), [...(groups.get(k.toUpperCase()) ?? []), k]);
  return [...groups.values()].filter((g) => g.length > 1).map((g) => g.join("/"));
}

/** An operator's file setting as a path or a URL (a `file:` one is read, any other refused by its reader); `name` for
 *  the refusal. */
export function pathOrFileUrl(value: string, name: string): string | URL {
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(value) || value.startsWith("file:")) {
    try {
      return new URL(value);
    } catch {
      throw new SettingsError(`${name} is not a valid URL`);
    }
  }
  return value;
}

/** CLEARSEAL_MANIFEST as a path or a `file:` URL. Required: the operator names the manifest. */
export function manifestPathFrom(env: Readonly<Record<string, string>>): string | URL {
  const value = env["CLEARSEAL_MANIFEST"];
  if (value === undefined || value === "") throw new SettingsError("CLEARSEAL_MANIFEST is required: the operator names the approved manifest (an absolute path or a file: URL); a node without one does not start");
  return pathOrFileUrl(value, "CLEARSEAL_MANIFEST");
}

/** CLEARSEAL_EDITION: a package name, never a path. A path would let the edition choose what loads. */
export function editionNameFrom(env: Readonly<Record<string, string>>): string {
  const value = env["CLEARSEAL_EDITION"];
  if (value === undefined || value === "") throw new SettingsError("CLEARSEAL_EDITION is required: the package name of the edition this node serves");
  if (!PACKAGE_NAME.test(value)) throw new SettingsError(`CLEARSEAL_EDITION must be a package name, not a path or a URL (got ${JSON.stringify(value)}): the operator's install decides what it resolves to`);
  return value;
}

