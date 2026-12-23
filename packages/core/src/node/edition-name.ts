// The one name rule for an edition (CSR-WO-3004 R11, F85; R12-3, F92), with no parser: the static rule (g) and the
// core's loader (node/edition-check.ts, node/edition-loader.ts), the tool that writes a bundle (release/bundle-tool.ts) and the release
// check's edition walk at start (release/tree-check.ts, RI-46) all read it here. It imports nothing of the core but the
// strict JSON reader and the release digest's package name, which the release check evaluates before anything else, so
// the node's entry reads it without bringing the static rules' parser into what it evaluates before its check (RI-18).

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CORE_PACKAGE } from "../release/digest.ts";
import { parseJsonStrict } from "../transport/json.ts";

/** The maps of a package.json that name a package npm may install beside it. */
export const DEPENDENCY_MAPS = ["dependencies", "optionalDependencies", "peerDependencies"] as const;

/** A package name npm installs (lower case, at most 214 characters, an optional scope): one whose copy lands at its own
 *  place under the install's node_modules, and nowhere else. */
export const PACKAGE_NAME = /^(?=.{1,214}$)(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

/** This core's package directory: this module lies at <core>/src/node or <core>/dist/node. */
export const CORE_DIR = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The names a package.json declares in `maps`. */
export const declaredIn = (dir: string, maps: readonly string[]): string[] => {
  const value = parseJsonStrict(readFileSync(join(dir, "package.json"), "utf8"), 64);
  const pkg = isRecord(value) ? value : {};
  return maps.flatMap((map) => {
    const d = pkg[map];
    return Object.keys(isRecord(d) ? d : {});
  });
};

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

/** The names of each core's tree, read once per core. */
const trees = new Map<string, ReadonlySet<string>>();

/** CSR-WO-3004 R11: every name the tree of the core at `coreDir` declares, through each dependency map (an optional or
 *  peer dependency is a place npm may install), whether installed there or not; an installed one's own declarations are
 *  followed. The core's own name with them. */
function treeNames(coreDir: string): ReadonlySet<string> {
  const known = trees.get(coreDir);
  if (known !== undefined) return known;
  const names = new Set<string>([CORE_PACKAGE]);
  const queue: [string, string][] = declaredIn(coreDir, DEPENDENCY_MAPS).map((n) => [coreDir, n]);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const [from, name] = next;
    if (names.has(name)) continue;
    names.add(name);
    const dir = packageDirFor(name, join(from, "package.json"));
    if (dir !== undefined) for (const d of declaredIn(realpathSync(dir), DEPENDENCY_MAPS)) queue.push([realpathSync(dir), d]);
  }
  trees.set(coreDir, names);
  return names;
}

/**
 * CSR-WO-3004 R11 (FEEDBACK F85, F92): why an edition may not be named `name`, or undefined. The name must be one npm
 * installs (F69), and none that could take a place the core at `coreDir` resolves from where npm installs an edition
 * beside it: the core's own or a package of its tree (or one nested under such a name), a built-in module's, or one with
 * a `node_modules` segment, which Node's lookup reads as a directory of its own (the release check refuses such a slot
 * too, RI-3). A segment ending in a dot or holding `~` is refused as well: a file system may read either as another
 * name (a dropped trailing dot, a short name), which this rule does not try to predict.
 */
export function nameRefusal(name: unknown, coreDir: string = CORE_DIR): string | undefined {
  if (typeof name !== "string") return "not a string; an edition is installed and imported by its name";
  if (!PACKAGE_NAME.test(name)) return `${JSON.stringify(name.slice(0, 64))} is not a package name npm installs`;
  if (name.split("/").some((s) => s.endsWith(".") || s.includes("~"))) return `${name} has a segment ending in a dot or holding ~, which a file system may read as another name`;
  if (name.split("/").includes("node_modules")) return `${name} names a node_modules directory, which Node's lookup reads as one of its own`;
  for (const p of treeNames(coreDir)) if (name === p || name.startsWith(`${p}/`)) return `${name} is the core's or a package of the core's tree, so installing the edition would put its code in that package's place`;
  if (isBuiltin(name) || isBuiltin(`node:${name}`)) return `${name} is a built-in module's name`;
  return undefined;
}
