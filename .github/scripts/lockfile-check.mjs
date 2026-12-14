// Each audited lockfile is the one npm would write (CSR-WO-2021). The audit gate (audit-summary.mjs) decides
// runtime or dev from npm's `--omit=dev` report, and npm decides that from the lockfile's flags, so a hand-set
// `dev`, `optional` or `peer` flag could make a runtime advisory read as dev. This runs in the `audit` job,
// before the audit, over the two trees it covers, and fails the job naming the tree and the package path.
//
// Two checks, each fail closed:
//   1. Regenerate. A copy of the tree's package.json files and its lockfile goes to a scratch directory, and
//      npm (`install --package-lock-only`) writes the lockfile there. The written file must equal the committed
//      file byte for byte. npm runs `--offline` with an empty cache, so it cannot fetch a packument: it cannot
//      resolve a version the lockfile does not already hold, and the two-week age floor stands by construction.
//      It runs with no configuration the repository or the environment can set: no `.npmrc` is copied, the user
//      and global configuration files are empty, and every `npm_config_*` variable is removed. The copy's
//      lockfile is written with a four-space indent, which npm never writes, so a run in which npm writes
//      nothing fails instead of passing. Catches: a flag set or removed by hand, on any entry; an entry added
//      or removed; an edge removed; field or key order; whitespace; a duplicate key.
//   2. The registry. Regeneration keeps a lockfile's `version`, `resolved`, `integrity` and recorded edges as
//      they stand (measured, FEEDBACK §0). So each registry entry is compared with the registry's metadata for
//      that exact version: `resolved` must be its tarball, `integrity` its integrity, and the entry's
//      `dependencies`, `optionalDependencies`, `peerDependencies` and `peerDependenciesMeta` its own (in any
//      key order). It reads only, and only the exact version. An unreachable registry, an unreadable answer,
//      a version the registry does not hold, and an entry the check cannot judge (an alias, a bundled entry,
//      one with no `resolved` or `integrity`) each fail.
//
// Every guard whose deletion leaves the check running has a deletion stub in lockfile-check.test.mjs (N5).
//
// Usage (from the repository root): node .github/scripts/lockfile-check.mjs   (appends to $GITHUB_STEP_SUMMARY)

import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** The two trees the audit covers, by the name the audit gate gives each. */
export const TREES = [
  { name: "root", dir: "." },
  { name: "dev/as-harness", dir: "dev/as-harness" },
];
export const REGISTRY = "https://registry.npmjs.org/";
const LOCKFILE = "package-lock.json";
/** The fields of a lockfile entry that record its edges, which npm's flags are computed from. */
const EDGES = ["dependencies", "optionalDependencies", "peerDependencies", "peerDependenciesMeta"];

/** @param {unknown} o @returns {o is Record<string, unknown>} */
const isRecord = (o) => typeof o === "object" && o !== null && !Array.isArray(o);
/** @param {unknown} o @param {string} k @returns {unknown} */
const get = (o, k) => (isRecord(o) && Object.hasOwn(o, k) ? o[k] : undefined);
/** A value as a message shows it, cut short. @param {unknown} v */
const show = (v) => {
  const text = v === undefined ? "absent" : JSON.stringify(v);
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
};
/** JSON with every object's keys sorted, for a comparison in which key order does not count. @param {unknown} v */
const canonical = (v) => JSON.stringify(v ?? null, (_, /** @type {unknown} */ x) => (isRecord(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
/** @param {string} text @returns {unknown} undefined when the text is not JSON */
const parse = (text) => {
  try {
    return /** @type {unknown} */ (JSON.parse(text));
  } catch {
    return undefined;
  }
};

/** Every package.json under `dir`, as a path relative to it, outside node_modules and .git. @param {string} dir @param {string} [rel] @returns {string[]} */
function manifests(dir, rel = "") {
  return readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const p = path.join(rel, e.name);
    if (e.isDirectory()) return e.name === "node_modules" || e.name === ".git" ? [] : manifests(dir, p);
    return e.isFile() && e.name === "package.json" ? [p] : [];
  });
}

/** The environment without npm's configuration variables, which npm reads in any letter case. @param {NodeJS.ProcessEnv} env */
const scrubbed = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^npm_config_/i.test(k)));

/**
 * The lockfile npm writes for the tree at `dir`, from a scratch copy; nothing in `dir` is written.
 * @param {string} dir @param {{ npm?: string, env?: NodeJS.ProcessEnv }} [options] `npm` is the command run
 * @returns {{ written: string } | { error: string }}
 */
export function regenerate(dir, { npm = "npm", env = process.env } = {}) {
  const committed = readFileSync(path.join(dir, LOCKFILE), "utf8");
  const data = parse(committed);
  if (data === undefined) return { error: `${LOCKFILE} is not JSON` };
  const scratch = mkdtempSync(path.join(tmpdir(), "lockfile-check-"));
  try {
    const tree = path.join(scratch, "tree");
    for (const m of manifests(dir)) {
      mkdirSync(path.join(tree, path.dirname(m)), { recursive: true });
      copyFileSync(path.join(dir, m), path.join(tree, m));
    }
    const sentinel = `${JSON.stringify(data, null, 4)}\n`;
    writeFileSync(path.join(tree, LOCKFILE), sentinel);
    // Two empty files: npm refuses one file as both its user and its global configuration.
    const user = path.join(scratch, "user-npmrc");
    const global = path.join(scratch, "global-npmrc");
    writeFileSync(user, "");
    writeFileSync(global, "");
    const args = ["install", "--package-lock-only", "--ignore-scripts", "--offline", `--cache=${path.join(scratch, "cache")}`, `--userconfig=${user}`, `--globalconfig=${global}`];
    const r = spawnSync(npm, args, { cwd: tree, env: scrubbed(env), encoding: "utf8", timeout: 300_000 });
    if (r.status !== 0) {
      const err = (r.stderr ?? "").split("\n").filter((l) => l.trim() !== "");
      const why = err.find((l) => l.startsWith("npm error code "))?.slice("npm error ".length) ?? err.at(-1) ?? r.error?.message ?? r.signal ?? "no output";
      return { error: `npm did not complete (exit ${String(r.status)}, ${why}); no lockfile is judged without it` };
    }
    const written = readFileSync(path.join(tree, LOCKFILE), "utf8");
    if (written === sentinel) return { error: "npm exited 0 and wrote no lockfile; no lockfile is judged without it" };
    return { written };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Where the committed lockfile first differs from the one npm wrote, naming the package path; undefined when
 * the two are the same bytes.
 * @param {string} committed @param {string} written @returns {string | undefined}
 */
export function difference(committed, written) {
  if (committed === written) return undefined;
  const a = parse(committed);
  const b = parse(written);
  /** @param {unknown} x @param {unknown} y @param {string} where @returns {string | undefined} */
  const field = (x, y, where) => {
    if (x === undefined) return `${where}: npm writes it, and the lockfile does not have it`;
    if (y === undefined) return `${where}: the lockfile has it, and npm does not write it`;
    if (!isRecord(x) || !isRecord(y)) return `${where}: ${show(x)} in the lockfile, ${show(y)} in npm's`;
    const f = [...new Set([...Object.keys(x), ...Object.keys(y)])].find((k) => JSON.stringify(x[k]) !== JSON.stringify(y[k]));
    return f === undefined ? `${where}: the order of its fields` : `${where}: ${f} is ${show(x[f])} in the lockfile, ${show(y[f])} in npm's`;
  };
  const pa = get(a, "packages");
  const pb = get(b, "packages");
  for (const k of new Set([...Object.keys(isRecord(pa) ? pa : {}), ...Object.keys(isRecord(pb) ? pb : {})])) {
    const x = get(pa, k);
    const y = get(pb, k);
    if (JSON.stringify(x) !== JSON.stringify(y)) return field(x, y, k === "" ? "the root entry" : k);
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) return field(a, b, "the lockfile's top level");
  // The same data in other text: whitespace, key order the parse kept, or a duplicate key it dropped.
  const lines = committed.split("\n");
  const other = written.split("\n");
  const n = lines.findIndex((l, i) => l !== other[i]);
  const entry = lines.slice(0, n + 1).reverse().map((l) => /^ {4}"([^"]*)": \{$/.exec(l)?.[1]).find((k) => k !== undefined);
  return `line ${String(n + 1)}${entry === undefined ? "" : `, in ${entry === "" ? "the root entry" : entry}`}: the text is not npm's where the data is (whitespace, key order or a duplicate key)`;
}

/**
 * Each registry entry of a lockfile against the registry's metadata for its exact version. `docFor` answers a
 * package name with its abbreviated packument, or throws.
 * @param {string} committed @param {(name: string) => Promise<unknown>} docFor @returns {Promise<string[]>} the problems, each naming a package path
 */
export async function sources(committed, docFor) {
  const packages = get(parse(committed), "packages");
  if (!isRecord(packages)) return [`${LOCKFILE} has no packages`];
  /** @type {string[]} */
  const problems = [];
  /** @type {Map<string, string>} */
  const unread = new Map();
  for (const [k, e] of Object.entries(packages)) {
    if (!k.startsWith("node_modules/") || get(e, "link") === true) continue; // the root and the workspaces are npm's to regenerate
    if (get(e, "name") !== undefined || get(e, "inBundle") !== undefined) {
      problems.push(`${k}: an aliased or bundled entry, which the check cannot judge`);
      continue;
    }
    const name = k.slice(k.lastIndexOf("node_modules/") + "node_modules/".length);
    const [version, resolved, integrity] = ["version", "resolved", "integrity"].map((f) => get(e, f));
    if (typeof version !== "string" || typeof resolved !== "string" || typeof integrity !== "string") {
      problems.push(`${k}: no version, resolved or integrity, which npm writes for a registry entry`);
      continue;
    }
    /** @type {unknown} */
    let doc;
    try {
      doc = await docFor(name);
    } catch (err) {
      unread.set(name, err instanceof Error ? err.message : String(err));
      continue;
    }
    const manifest = get(get(doc, "versions"), version);
    if (!isRecord(manifest)) {
      problems.push(`${k}: ${name}@${version} is not on the registry`);
      continue;
    }
    if (resolved !== get(get(manifest, "dist"), "tarball")) problems.push(`${k}: resolved is not the registry's tarball for ${name}@${version}`);
    if (integrity !== get(get(manifest, "dist"), "integrity")) problems.push(`${k}: integrity is not the registry's for ${name}@${version}`);
    for (const f of EDGES) if (canonical(get(e, f)) !== canonical(get(manifest, f))) problems.push(`${k}: ${f} is not ${name}@${version}'s on the registry`);
  }
  if (unread.size > 0) {
    const [first] = unread;
    problems.push(`the registry could not be read for ${String(unread.size)} package(s) (first: ${first?.[0] ?? ""}, ${first?.[1] ?? ""}); the check did not complete`);
  }
  return problems;
}

/**
 * A reader of `registry`'s abbreviated packuments, one request per name. It throws on any failure.
 * @param {string} registry @returns {(name: string) => Promise<unknown>}
 */
export function registryDocs(registry) {
  /** @type {Map<string, Promise<unknown>>} */
  const docs = new Map();
  return (name) => {
    let doc = docs.get(name);
    if (doc === undefined) {
      doc = fetch(new URL(name.replace("/", "%2f"), registry), { headers: { accept: "application/vnd.npm.install-v1+json" }, signal: AbortSignal.timeout(60_000) }).then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${String(r.status)}`);
        return /** @type {unknown} */ (await r.json());
      });
      docs.set(name, doc);
    }
    return doc;
  };
}

/**
 * Both checks over each tree under `root`. Returns the failures, each naming its tree.
 * @param {{ root: string, docFor: (name: string) => Promise<unknown>, npm?: string, env?: NodeJS.ProcessEnv }} options
 * @returns {Promise<{ tree: string, text: string }[]>}
 */
export async function check({ root, docFor, npm, env }) {
  /** @type {{ tree: string, text: string }[]} */
  const failures = [];
  for (const t of TREES) {
    const dir = path.join(root, t.dir);
    /** @param {string} text */
    const fail = (text) => {
      failures.push({ tree: t.name, text: `${t.name}: ${text}` });
    };
    /** @type {string} */
    let committed;
    try {
      committed = readFileSync(path.join(dir, LOCKFILE), "utf8");
    } catch {
      fail(`${LOCKFILE} cannot be read`);
      continue;
    }
    const r = regenerate(dir, { npm, env });
    if ("error" in r) fail(r.error);
    else {
      const d = difference(committed, r.written);
      if (d !== undefined) fail(`${LOCKFILE} is not the one npm would write: ${d}`);
    }
    for (const p of await sources(committed, docFor)) fail(p);
  }
  return failures;
}

/**
 * Runs the check, prints and appends the summary, and returns the exit code.
 * @param {{ root: string, registry: string, summaryFile: string | undefined }} options
 */
export async function main({ root, registry, summaryFile }) {
  const failures = await check({ root, docFor: registryDocs(registry) });
  const npmVersion = spawnSync("npm", ["--version"], { env: scrubbed(process.env), encoding: "utf8" }).stdout.trim();
  const lines = [
    `## Lockfile check: ${failures.length === 0 ? "passed" : "**FAILED**"}`,
    "",
    `Each tree's lockfile must be the one npm ${npmVersion} writes, offline, from its package.json files, and each registry entry must match ${registry} for its exact version.`,
    "",
    ...TREES.map((t) => `- \`${t.name}\`: ${failures.some((f) => f.tree === t.name) ? "**failed**" : "the one npm would write."}`),
  ];
  if (failures.length > 0) lines.push("", "### What failed", ...failures.map((f) => `- ${f.text}`));
  const text = `${lines.join("\n")}\n`;
  console.log(text);
  for (const f of failures) console.log(`::error title=Lockfile check::${f.text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
  if (summaryFile !== undefined) appendFileSync(summaryFile, text);
  return failures.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main({ root: process.cwd(), registry: REGISTRY, summaryFile: process.env.GITHUB_STEP_SUMMARY });
}
