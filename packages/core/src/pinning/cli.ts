// The operator path (CSR-WO-1001 §1.5): `npm run pin -- <diff|approve|verify> --edition <package directory>
// --manifest <file> [--yes]`. CSR-WO-3004 R9: the edition is loaded the node's way, by the core's child loader, never in
// this process (node/RULES.md NODE-12); the core must be built, since the child runs from a copy of its dist/.
//
//   diff     one line per tool, resource, resource template and prompt: unchanged | drifted
//            (old → new) | new (unpinned) | removed.
//            Exits 1 when anything is not unchanged.
//   approve  prints the diff, and writes a new manifest from the current definitions only when
//            --yes is given. The flag is required, not a prompt, so the approval is in the shell
//            history. Never run at node start.
//   verify   loads the manifest and admits the definitions. Exits 0 only when every entry is admitted
//            and nothing is removed.
//
// The edition exports `definitions`: an array of PinnableTool, or {tools, resources,
// resourceTemplates, prompts} (CSR-WO-2009). The manifest written is version 2. A version-1 manifest
// is refused everywhere (A10-1), except that diff and approve read it as pinning nothing and say so,
// since approve is how the operator regenerates it. Hashes are printed as their first 12 hex digits:
// enough for a human to compare, and the manifest holds the full values. A tool is named bare; every
// other entry is named with its kind, as `prompt greeting`.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { byIdentity, objectHash } from "./canonical.ts";
import { PinGate } from "./gate.ts";
import { type Loaded, loadEdition } from "../node/edition-loader.ts";
import { CORE_PREFIXES } from "../node/start.ts";
import { canonicalInputs, type DefinitionsInput, type Manifest, ManifestError, parseManifest, pinnedHashes, serializeManifest, VERSION_1_REFUSED, VERSION_2_REFUSED } from "./manifest.ts";

export type DiffStatus = "unchanged" | "drifted" | "new" | "removed" | "duplicate";
export interface DiffLine {
  name: string;
  status: DiffStatus;
  old?: string;
  new?: string;
}

const short = (hash: string | undefined): string => (hash ?? "").slice(0, 12);

/** The diff between a manifest (or none) and the current definitions, sorted by name. */
export function diffManifest(manifestText: string | undefined, definitions: DefinitionsInput): DiffLine[] {
  const manifest: Manifest | undefined = manifestText === undefined ? undefined : parseManifest(manifestText);
  const lines: DiffLine[] = [];
  for (const { kind, inputs } of canonicalInputs(definitions)) {
    const label = (id: string): string => (kind.array === "tools" ? id : `${kind.noun} ${id}`);
    const pinned = manifest === undefined ? new Map<string, string>() : pinnedHashes(manifest, kind);
    const current = new Map<string, string>();
    const duplicated = new Set<string>();
    for (const input of inputs) {
      const id = input[kind.identity] as string;
      if (current.has(id)) duplicated.add(id);
      current.set(id, objectHash(kind.canonical(input)));
    }
    // Two definitions with one identity are refused by the gate and never approved; diff says so.
    for (const id of duplicated) current.delete(id);
    for (const id of duplicated) lines.push({ name: label(id), status: "duplicate" });
    for (const [id, hash] of current) {
      const old = pinned.get(id);
      if (old === undefined) lines.push({ name: label(id), status: "new", new: hash });
      else if (old === hash) lines.push({ name: label(id), status: "unchanged", new: hash });
      else lines.push({ name: label(id), status: "drifted", old, new: hash });
    }
    for (const [id, old] of pinned) if (!current.has(id) && !duplicated.has(id)) lines.push({ name: label(id), status: "removed", old });
  }
  return lines.sort((a, b) => byIdentity(a.name, b.name));
}

/** The rule refusing the text when it is a manifest refused only for being an earlier version: A10-1 (version 1)
 *  or A10-3 (canonical form version 2); undefined otherwise. */
function earlierVersion(text: string): string | undefined {
  try {
    parseManifest(text);
    return undefined;
  } catch (e) {
    if (!(e instanceof ManifestError)) return undefined;
    return e.message === VERSION_1_REFUSED ? "version 1, which is refused (A10-1)" : e.message === VERSION_2_REFUSED ? "canonical form version 2, which is refused (A10-3)" : undefined;
  }
}

export function formatDiff(lines: readonly DiffLine[]): string {
  return lines
    .map((l) => {
      if (l.status === "drifted") return `drifted    ${l.name}  ${short(l.old)} → ${short(l.new)}`;
      if (l.status === "new") return `new        ${l.name}  (unpinned) ${short(l.new)}`;
      if (l.status === "removed") return `removed    ${l.name}  ${short(l.old)}`;
      if (l.status === "duplicate") return `duplicate  ${l.name}  (two definitions, one name: both refused)`;
      return `unchanged  ${l.name}  ${short(l.new)}`;
    })
    .join("\n");
}

interface Args {
  command: string;
  edition: string;
  manifest: string;
  yes: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const [command = "", ...rest] = argv;
  let edition = "";
  let manifest = "";
  let yes = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--yes") yes = true;
    else if (a === "--edition") edition = rest[++i] ?? "";
    else if (a === "--definitions") throw new Error("--definitions is gone: pin loads an edition the node's way, by its package directory, --edition <dir> (node/RULES.md NODE-12)");
    else if (a === "--manifest") manifest = rest[++i] ?? "";
    else throw new Error(`unknown argument ${a ?? ""}`);
  }
  if (!["diff", "approve", "verify"].includes(command)) throw new Error("usage: pin <diff|approve|verify> --edition <package directory> --manifest <file> [--yes]");
  if (edition === "" || manifest === "") throw new Error("--edition and --manifest are required");
  return { command, edition, manifest, yes };
}

/** A line of the edition's for the operator's terminal: every control character (C0, DEL, C1) and every mark that turns
 *  text around (the bidirectional controls) shown as an escape, never sent, and the length capped (RT8-5). */
export function printable(text: string, max = 400): string {
  let shown = "";
  for (const c of text) {
    const n = c.codePointAt(0) ?? 0;
    shown += n < 0x20 || (n >= 0x7f && n <= 0x9f) || UNSHOWN.has(n) || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069) ? `\\u${n.toString(16).padStart(4, "0")}` : c;
  }
  return shown.length > max ? `${shown.slice(0, max)}…` : shown;
}
/** The single marks printable() escapes beside the ranges: Arabic letter mark, the two directional marks, and the line
 *  and paragraph separators. */
const UNSHOWN: ReadonlySet<number> = new Set([0x061c, 0x200e, 0x200f, 0x2028, 0x2029]);

/** What the child said, or the reason it said nothing usable. */
function childSaid(dir: string, loaded: Loaded): Record<string, unknown> {
  if (!loaded.ok) throw new Error(`${dir} did not load in the core's locked-down child: ${loaded.detail}`);
  const error = loaded.result["error"];
  if (typeof error === "string") throw new Error(error);
  return loaded.result;
}

/**
 * CSR-WO-3004 R9 (NODE-12): the edition is loaded the node's way, never in this process. The core's child loader runs it
 * locked down, through the walk and the one import, from a copy outside any checkout, with no write grant, a time limit and
 * none of this process's environment, and judges its definitions there: only the diff, the admission and the manifest come
 * back, as data. NODE-1 (CSR-WO-3003 §5, F4): definitions built from settings are built there as the node builds them, from
 * the edition's variables in this environment, validated by its schema: the child first says which prefix its schema
 * names, and is run again with the variables under that prefix alone, as a node started with this environment would
 * hand it. Run pin with the node's environment, and the manifest pins what that node will serve.
 */
function inChild(dir: string, request: Record<string, unknown>, env: NodeJS.ProcessEnv): Record<string, unknown> {
  const first = childSaid(dir, loadEdition(dir, "pin", { request }));
  const prefix = first["prefix"];
  if (prefix === undefined) return first;
  if (typeof prefix !== "string" || !/^[A-Z][A-Z0-9]*_$/.test(prefix) || CORE_PREFIXES.includes(prefix)) throw new Error(`${dir}'s configuration schema names no prefix of its own for its variables`);
  const given: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (k.startsWith(prefix) && v !== undefined) given[k] = v;
  return childSaid(dir, loadEdition(dir, "pin", { request: { ...request, settings: true }, env: given }));
}

/** A value the child sent, as text: a string as it is, anything else as its JSON. */
const childText = (v: unknown): string => (typeof v === "string" ? v : (JSON.stringify(v) ?? typeof v));

const isDiffLine = (v: unknown): v is DiffLine =>
  typeof v === "object" && v !== null && typeof (v as DiffLine).name === "string" && ["unchanged", "drifted", "new", "removed", "duplicate"].includes((v as DiffLine).status) && ["old", "new"].every((k) => (v as Record<string, unknown>)[k] === undefined || typeof (v as Record<string, unknown>)[k] === "string");

/** Runs one command; returns the exit code. Output goes through `out`, errors through `err`. */
export function runPin(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  return Promise.resolve(pin(argv, out, err, env));
}

function pin(argv: readonly string[], out: (line: string) => void, err: (line: string) => void, env: NodeJS.ProcessEnv): number {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 2;
  }
  try {
    const exists = existsSync(args.manifest);
    const text = exists ? readFileSync(args.manifest, "utf8") : undefined;
    if (args.command === "verify") {
      if (text === undefined) {
        err(`no manifest at ${args.manifest}: a node without a manifest does not start`);
        return 1;
      }
      // The manifest is the operator's: parsed here before the child sees it, so a malformed one is refused as before.
      PinGate.load(text);
      const said = inChild(args.edition, { command: "verify", manifest: text }, env);
      const refused = said["refused"];
      const admitted = said["admitted"];
      if (!Array.isArray(refused) || typeof admitted !== "number") throw new Error("the child's admission is not one");
      for (const r of refused as { name?: unknown; reason?: unknown; rule?: unknown }[]) out(`refused    ${printable(childText(r.name))}  ${printable(childText(r.reason))}${r.rule === undefined ? "" : ` (${printable(childText(r.rule))})`}`);
      out(`verify: ${String(admitted)} admitted, ${String(refused.length)} refused`);
      return refused.length === 0 ? 0 : 1;
    }
    const earlier = text === undefined ? undefined : earlierVersion(text);
    if (earlier !== undefined) out(`the manifest at ${args.manifest} is ${earlier}: every entry is listed as new, and approve replaces it`);
    // Parsed here too, so a malformed manifest is refused before any edition code runs.
    if (earlier === undefined && text !== undefined) parseManifest(text);
    const said = inChild(args.edition, { command: args.command, ...(earlier === undefined && text !== undefined ? { manifest: text } : {}) }, env);
    const lines = said["lines"];
    if (!Array.isArray(lines) || !lines.every(isDiffLine)) throw new Error("the child's diff is not one");
    if (!exists) out(`no manifest at ${args.manifest}: every entry is new`);
    out(formatDiff(lines.map((l) => ({ ...l, name: printable(l.name) }))));
    const changed = lines.some((l) => l.status !== "unchanged");
    if (args.command === "diff") return changed ? 1 : 0;
    if (!args.yes) {
      err("approve writes the manifest only with --yes, after the diff above has been read");
      return 2;
    }
    const manifest = said["manifest"];
    const counts = said["counts"] as Record<string, unknown> | undefined;
    if (typeof manifest !== "string" || typeof counts !== "object" || counts === null) throw new Error("the child's manifest is not one");
    // The manifest the child built is written only as the strict reader reads it, and rewritten from what it read.
    writeFileSync(args.manifest, serializeManifest(parseManifest(manifest)));
    out(`approved: ${args.manifest} written with ${String(counts["tools"])} tool(s), ${String(counts["resources"])} resource(s), ${String(counts["resourceTemplates"])} resource template(s) and ${String(counts["prompts"])} prompt(s)`);
    return 0;
  } catch (e) {
    if (e instanceof Error) {
      err(printable(`${e.name}: ${e.message}`, 2000));
      return 1;
    }
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await runPin(process.argv.slice(2));
}
