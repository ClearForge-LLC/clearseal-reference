// The operator path (CSR-WO-1001 §1.5): `npm run pin -- <diff|approve|verify> --definitions <module>
// --manifest <file> [--yes]`.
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
// The definitions module exports `definitions`: an array of PinnableTool, or {tools, resources,
// resourceTemplates, prompts} (CSR-WO-2009). The manifest written is version 2. A version-1 manifest
// is refused everywhere (A10-1), except that diff and approve read it as pinning nothing and say so,
// since approve is how the operator regenerates it. Hashes are printed as their first 12 hex digits:
// enough for a human to compare, and the manifest holds the full values. A tool is named bare; every
// other entry is named with its kind, as `prompt greeting`.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { byIdentity, objectHash } from "./canonical.ts";
import { PinGate } from "./gate.ts";
import { builtEdition, type ConfiguredEdition, editionSettings, readEditionConfig } from "../node/start.ts";
import { buildManifest, canonicalInputs, type DefinitionsInput, definitionsOf, type Manifest, ManifestError, parseManifest, pinnedHashes, serializeManifest, VERSION_1_REFUSED, VERSION_2_REFUSED } from "./manifest.ts";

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
  definitions: string;
  manifest: string;
  yes: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const [command = "", ...rest] = argv;
  let definitions = "";
  let manifest = "";
  let yes = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--yes") yes = true;
    else if (a === "--definitions") definitions = rest[++i] ?? "";
    else if (a === "--manifest") manifest = rest[++i] ?? "";
    else throw new Error(`unknown argument ${a ?? ""}`);
  }
  if (!["diff", "approve", "verify"].includes(command)) throw new Error("usage: pin <diff|approve|verify> --definitions <module> --manifest <file> [--yes]");
  if (definitions === "" || manifest === "") throw new Error("--definitions and --manifest are required");
  return { command, definitions, manifest, yes };
}

async function loadDefinitions(path: string, env: NodeJS.ProcessEnv): Promise<DefinitionsInput> {
  const mod = (await import(pathToFileURL(resolve(path)).href)) as { definitions?: unknown; configSchema?: unknown };
  let d = mod.definitions;
  // NODE-1 (CSR-WO-3003 §5, F4): definitions built from settings are built here as the node builds them, from the
  // edition's variables in this environment, validated by its schema: run pin with the node's environment, and the
  // manifest pins what that node will serve.
  if (typeof d === "function") {
    const schema = mod.configSchema;
    if (typeof schema !== "object" || schema === null) throw new Error(`${path} exports definitions(settings) but no configSchema to validate the settings by`);
    readEditionConfig(schema as Record<string, unknown>, env);
    d = builtEdition({ definitions: d as ConfiguredEdition["definitions"], configSchema: schema as Record<string, unknown> }, editionSettings(schema as Record<string, unknown>, env)).definitions;
  }
  if (!Array.isArray(d) && (typeof d !== "object" || d === null || !Array.isArray((d as { tools?: unknown }).tools))) throw new Error(`${path} does not export definitions: an array of tools, or {tools, resources, resourceTemplates, prompts}`);
  return d as DefinitionsInput;
}

/** Runs one command; returns the exit code. Output goes through `out`, errors through `err`. */
export async function runPin(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 2;
  }
  try {
    const definitions = await loadDefinitions(args.definitions, env);
    const exists = existsSync(args.manifest);
    const text = exists ? readFileSync(args.manifest, "utf8") : undefined;
    if (args.command === "verify") {
      if (text === undefined) {
        err(`no manifest at ${args.manifest}: a node without a manifest does not start`);
        return 1;
      }
      const admission = PinGate.load(text).admit(definitions);
      for (const r of admission.refused) out(`refused    ${r.name}  ${r.reason}${r.rule === undefined ? "" : ` (${r.rule})`}`);
      out(`verify: ${String(admission.admitted.length)} admitted, ${String(admission.refused.length)} refused`);
      return admission.refused.length === 0 ? 0 : 1;
    }
    const earlier = text === undefined ? undefined : earlierVersion(text);
    if (earlier !== undefined) out(`the manifest at ${args.manifest} is ${earlier}: every entry is listed as new, and approve replaces it`);
    const lines = diffManifest(earlier !== undefined ? undefined : text, definitions);
    if (!exists) out(`no manifest at ${args.manifest}: every entry is new`);
    out(formatDiff(lines));
    const changed = lines.some((l) => l.status !== "unchanged");
    if (args.command === "diff") return changed ? 1 : 0;
    if (!args.yes) {
      err("approve writes the manifest only with --yes, after the diff above has been read");
      return 2;
    }
    writeFileSync(args.manifest, serializeManifest(buildManifest(definitions)));
    const d = definitionsOf(definitions);
    out(`approved: ${args.manifest} written with ${String(d.tools.length)} tool(s), ${String(d.resources.length)} resource(s), ${String(d.resourceTemplates.length)} resource template(s) and ${String(d.prompts.length)} prompt(s)`);
    return 0;
  } catch (e) {
    if (e instanceof Error) {
      err(`${e.name}: ${e.message}`);
      return 1;
    }
    throw e;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await runPin(process.argv.slice(2));
}
