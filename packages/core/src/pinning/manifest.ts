// The pin manifest, manifest_version 2 (CSR-WO-1001 §1.1; CSR-WO-2009 §1.2). A file the operator
// approved: four arrays, one {identity, hash} entry per tool, resource, resource template and prompt,
// each sorted by identity, and manifest_hash over exactly the object docs/canonical-form.md A9
// defines, so a hand edit to any entry is detectable without a signature. A version-1 manifest is
// refused (A10-1). generated_at and the build block are outside the hash. The build slots are present,
// nullable and not enforced; the schema says which control enforces each.
//
// The file is JSON. It is parsed by the transport's strict parser, which refuses duplicate keys,
// and validated against packages/core/schemas/manifest.schema.json by the core's own validator,
// with remote references off. Then the checks a schema cannot express run: the order, uniqueness,
// and the recomputed hash.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { byIdentity, CANONICAL_FORM_VERSION, CanonicalRefusal, canonicalBytes, MANIFEST_KINDS, type ManifestKind, objectHash, TAG_FIELDS } from "./canonical.ts";
import { JsonParseError, parseJsonStrict } from "../transport/json.ts";
import type { PromptHandler, ResourceHandler, Tool } from "../transport/registry.ts";
import { compileSchema } from "../transport/schema.ts";
import { ManifestError } from "./manifest-error.ts";

export const MANIFEST_VERSION = 2;

/** The capability tag: the seven pinned fields a tool carries beyond name, description and
 *  input_schema (ClearSeal v0.8 §3). Their meaning is enforced by the capability module (-1002);
 *  here they are hashed as given. */
export interface CapabilityTag {
  capability_class: string;
  untrusted_input_facing: boolean;
  scope: string;
  privacy_sensitive: boolean;
  recoverability_basis: string | null;
  elevated: boolean;
  containment_domain: string[] | null;
}

/** A tool as the node defines it for pinning. Only hashed fields are carried: it has no `title`
 *  or `annotations`, so nothing the manifest does not cover is ever served. */
export interface PinnableTool extends Omit<Tool, "title" | "annotations" | "description"> {
  description: string;
  capability: CapabilityTag;
}

/** A resource as the node defines it for pinning (A11). Only hashed fields are carried: no `title`,
 *  `annotations`, `icons` or `size`, so nothing the manifest does not cover is ever served. */
export interface PinnableResource {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
  capability: CapabilityTag;
  handler: ResourceHandler;
}

/** One template variable's pinned check (A12): an anchored pattern and a length bound. */
export interface TemplateVariable {
  pattern: string;
  maxLength: number;
}

/** A resource template as the node defines it for pinning (A12). */
export interface PinnableResourceTemplate {
  uriTemplate: string;
  name: string;
  description: string;
  mimeType: string;
  variables: Readonly<Record<string, TemplateVariable>>;
  capability: CapabilityTag;
  handler: ResourceHandler;
}

/** One declared prompt argument (A13). */
export interface PromptArgument {
  name: string;
  description: string;
  required: boolean;
}

/** A prompt as the node defines it for pinning (A13). */
export interface PinnablePrompt {
  name: string;
  description: string;
  arguments: readonly PromptArgument[];
  capability: CapabilityTag;
  handler: PromptHandler;
}

/** Everything a node pins: its tools, and the resources, resource templates and prompts it serves. */
export interface Definitions {
  tools: readonly PinnableTool[];
  resources?: readonly PinnableResource[];
  resourceTemplates?: readonly PinnableResourceTemplate[];
  prompts?: readonly PinnablePrompt[];
}

/** A bare array is a node's tools alone. */
export type DefinitionsInput = readonly PinnableTool[] | Definitions;

/** The four arrays, each present: a kind left out is empty. */
export function definitionsOf(input: DefinitionsInput): Required<Definitions> {
  if (Array.isArray(input)) return { tools: input as readonly PinnableTool[], resources: [], resourceTemplates: [], prompts: [] };
  const d = input as Definitions;
  return { tools: d.tools, resources: d.resources ?? [], resourceTemplates: d.resourceTemplates ?? [], prompts: d.prompts ?? [] };
}

/** The seven tag fields of a definition's capability tag, each read once and picked by name. A tag
 *  carrying any key besides its seven is refused: otherwise a tag named `description` could replace
 *  the description that is hashed while another is served. */
function tagInput(capability: unknown): Record<string, unknown> {
  if (typeof capability !== "object" || capability === null) throw new CanonicalRefusal("A6", "a capability tag must be an object");
  const extra = Reflect.ownKeys(capability).filter((k) => !(TAG_FIELDS as readonly PropertyKey[]).includes(k));
  if (extra.length > 0) throw new CanonicalRefusal("A6", `the capability tag has fields outside its seven: ${extra.map(String).join(", ")}`);
  const tag = capability as Record<string, unknown>;
  return Object.fromEntries(TAG_FIELDS.map((field) => [field, tag[field]]));
}

// Each input reads (and so checks) the capability tag, and a template its variables, before the identity:
// a definition the canonical form refuses there has had its identity read by nothing, so the gate's one
// read of it names the refusal (N4). Member order does not reach the hash: A1 sorts members.

/** The ten-field canonical input of a pinnable tool (A6). */
export function canonicalInput(tool: PinnableTool): Record<string, unknown> {
  const tag = tagInput(tool.capability);
  return { name: tool.name, description: tool.description, input_schema: tool.inputSchema, ...tag };
}

/** The eleven-field canonical input of a pinnable resource (A11). */
export function resourceInput(resource: PinnableResource): Record<string, unknown> {
  const tag = tagInput(resource.capability);
  return { uri: resource.uri, name: resource.name, description: resource.description, mime_type: resource.mimeType, ...tag };
}

/** The twelve-field canonical input of a pinnable template (A12). Each variable must carry exactly
 *  `pattern` and `maxLength`, so no key the hash does not cover rides along beside them. */
export function templateInput(template: PinnableResourceTemplate): Record<string, unknown> {
  const tag = tagInput(template.capability);
  const given: unknown = template.variables;
  if (typeof given !== "object" || given === null || Array.isArray(given)) throw new CanonicalRefusal("A12", "variables must be an object");
  // Own members only, by Object.fromEntries: an assignment would turn a variable named `__proto__` into
  // the object's prototype and drop it from the hash.
  const variables: [string, unknown][] = [];
  for (const [name, spec] of Object.entries(given as Record<string, unknown>)) {
    if (typeof spec !== "object" || spec === null || Reflect.ownKeys(spec).length !== 2 || !Object.hasOwn(spec, "pattern") || !Object.hasOwn(spec, "maxLength")) throw new CanonicalRefusal("A12", `the variable ${name} must have exactly pattern and maxLength`);
    const v = spec as Record<string, unknown>;
    variables.push([name, { pattern: v["pattern"], max_length: v["maxLength"] }]);
  }
  return { uri_template: template.uriTemplate, name: template.name, description: template.description, mime_type: template.mimeType, variables: Object.fromEntries(variables), ...tag };
}

/** The ten-field canonical input of a pinnable prompt (A13). */
export function promptInput(prompt: PinnablePrompt): Record<string, unknown> {
  const tag = tagInput(prompt.capability);
  return { name: prompt.name, description: prompt.description, arguments: prompt.arguments, ...tag };
}

export interface ManifestEntry {
  name: string;
  tool_hash: string;
}

export interface ResourceEntry {
  uri: string;
  resource_hash: string;
}

export interface TemplateEntry {
  name: string;
  template_hash: string;
}

export interface PromptEntry {
  name: string;
  prompt_hash: string;
}

/** The four arrays inside manifest_hash (A9). */
export interface ManifestArrays {
  tools: ManifestEntry[];
  resources: ResourceEntry[];
  resource_templates: TemplateEntry[];
  prompts: PromptEntry[];
}

export interface BuildSlots {
  commit: string | null;
  distribution_digest: string | null;
  signature: string | null;
  kid: string | null;
  key_valid_from: string | null;
  key_valid_to: string | null;
}

export interface Manifest extends ManifestArrays {
  manifest_version: number;
  canonical_form_version: number;
  generated_at: string;
  manifest_hash: string;
  build: BuildSlots;
}

/** RFC 3339 date-time, as the manifest carries it. Checked here, not in the schema: the validator
 *  refuses a pattern this long as a ReDoS risk. The string is bounded first, so the check is cheap. */
const RFC3339 = /^(?=.{20,35}$)[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?(?:Z|[+-][0-9]{2}:[0-9]{2})$/;

export { ManifestError };

const EMPTY_BUILD: BuildSlots = { commit: null, distribution_digest: null, signature: null, kid: null, key_valid_from: null, key_valid_to: null };

const SCHEMA_URL = new URL("../../schemas/manifest.schema.json", import.meta.url);
let validateSchema: ((value: unknown) => boolean) | undefined;
function schemaValid(value: unknown): boolean {
  validateSchema ??= compileSchema(JSON.parse(readFileSync(SCHEMA_URL, "utf8")) as Record<string, unknown>);
  return validateSchema(value);
}

/** An entry's identity and hash, picked by name, as A9 hashes it. */
const entryOf = (kind: ManifestKind, e: object): Record<string, string> => {
  const r = e as Record<string, string>;
  return { [kind.identity]: r[kind.identity] as string, [kind.hash]: r[kind.hash] as string };
};

/** One kind's manifest entries, identity to hash. */
export const pinnedHashes = (manifest: Manifest, kind: ManifestKind): Map<string, string> => new Map((manifest[kind.array] as readonly object[] as Record<string, string>[]).map((e) => [e[kind.identity] as string, e[kind.hash] as string]));

/** A9: manifest_hash over {canonical_form_version, tools, resources, resource_templates, prompts},
 *  each entry its identity and hash only. */
export function manifestHashOf(arrays: ManifestArrays): string {
  const object: Record<string, unknown> = { canonical_form_version: CANONICAL_FORM_VERSION };
  for (const kind of MANIFEST_KINDS) object[kind.array] = arrays[kind.array].map((e) => entryOf(kind, e));
  return createHash("sha256").update(canonicalBytes(object)).digest("hex");
}

/** The one message a version-1 manifest gets (A10-1): what it lacks, and what the operator runs. */
export const VERSION_1_REFUSED = "manifest_version 1 is refused: canonical form version 2 pins tools, resources, resource templates and prompts in one manifest (A10-1). Regenerate the pins from the current definitions: npm run pin -- approve --edition <package directory> --manifest <file>";

/** The one message a version-2 manifest gets (A10-3, CSR-WO-3003 §3): its svc: entries were judged by another
 *  grammar, so it is re-pinned, never verified under version 3's rules. */
export const VERSION_2_REFUSED = "canonical_form_version 2 is refused: version 3 judges every svc: entry by systemd's unit-name set (A14), and a manifest approved under version 2's grammar is never verified under version 3's (A10-3). Regenerate the pins from the current definitions: npm run pin -- approve --edition <package directory> --manifest <file>";

/** Parses and checks a manifest. Every failure is a ManifestError naming what is wrong. */
export function parseManifest(text: string): Manifest {
  let value: unknown;
  try {
    value = parseJsonStrict(text, 64);
    // A10-3 (CSR-WO-3003 §3): a version-2 manifest gets the re-pin message, before any other check.
    if (typeof value === "object" && value !== null && (value as Record<string, unknown>)["canonical_form_version"] === 2) throw new ManifestError(VERSION_2_REFUSED);
  } catch (err) {
    if (err instanceof JsonParseError) throw new ManifestError(`the manifest is not JSON (${err.kind})`);
    throw err;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ManifestError("the manifest is not an object");
  const record = value as Record<string, unknown>;
  const known = new Set(["manifest_version", "canonical_form_version", "generated_at", "tools", "resources", "resource_templates", "prompts", "manifest_hash", "build"]);
  const unknown = Object.keys(record).filter((k) => !known.has(k));
  if (unknown.length > 0) throw new ManifestError(`unknown top-level field(s): ${unknown.join(", ")}`);
  if (record["manifest_version"] === 1) throw new ManifestError(VERSION_1_REFUSED);
  if (record["manifest_version"] !== MANIFEST_VERSION) throw new ManifestError("a manifest_version this implementation does not implement");
  if (record["canonical_form_version"] !== CANONICAL_FORM_VERSION) throw new ManifestError("a canonical_form_version this implementation does not implement");
  if (!schemaValid(record)) throw new ManifestError("the manifest does not match manifest.schema.json");
  const manifest = record as unknown as Manifest;
  if (!RFC3339.test(manifest.generated_at) || Number.isNaN(Date.parse(manifest.generated_at))) throw new ManifestError("generated_at is not an RFC 3339 date-time");
  for (const kind of MANIFEST_KINDS) {
    const ids = (manifest[kind.array] as object[]).map((e) => entryOf(kind, e)[kind.identity] as string);
    for (let i = 1; i < ids.length; i++) {
      const order = byIdentity(ids[i - 1] as string, ids[i] as string);
      if (order === 0) throw new ManifestError(`the ${kind.noun} ${ids[i] ?? ""} appears twice`);
      if (order > 0) throw new ManifestError(`${kind.array} are not sorted by ${kind.identity} in UTF-16 code units (A9)`);
    }
  }
  if (manifestHashOf(manifest) !== manifest.manifest_hash) throw new ManifestError("manifest_hash does not recompute: an entry was edited");
  return manifest;
}

/** Each kind's definitions as canonical input, beside the kind that hashes them. */
export function canonicalInputs(definitions: DefinitionsInput): { kind: ManifestKind; inputs: Record<string, unknown>[] }[] {
  const d = definitionsOf(definitions);
  const inputs = [d.tools.map(canonicalInput), d.resources.map(resourceInput), d.resourceTemplates.map(templateInput), d.prompts.map(promptInput)];
  return MANIFEST_KINDS.map((kind, i) => ({ kind, inputs: inputs[i] ?? [] }));
}

/** Each kind's identities and hashes, in the definitions' order, from one canonical pass over them: the data pin's child
 *  hands back, from which pin both shows the diff and writes the manifest (CSR-WO-3004 R10, FEEDBACK F80). */
export type HashedEntries = Readonly<Record<ManifestKind["array"], readonly (readonly [string, string])[]>>;

/** The definitions' identities and hashes, each definition read once. A definition the canonical form refuses throws. */
export function hashedEntries(definitions: DefinitionsInput): HashedEntries {
  const out: Partial<Record<ManifestKind["array"], (readonly [string, string])[]>> = {};
  for (const { kind, inputs } of canonicalInputs(definitions)) {
    out[kind.array] = inputs.map((input) => {
      const canonical = kind.canonical(input);
      return [canonical[kind.identity] as string, objectHash(canonical)] as const;
    });
  }
  return out as HashedEntries;
}

/** The four arrays for hashed entries: each identity with its hash, sorted by identity. A repeated identity within a kind
 *  is a ManifestError: approve never writes an ambiguous manifest. */
export function arraysOf(hashed: HashedEntries): ManifestArrays {
  const arrays: Record<string, Record<string, string>[]> = {};
  for (const kind of MANIFEST_KINDS) {
    const entries = hashed[kind.array].map(([id, hash]) => ({ [kind.identity]: id, [kind.hash]: hash }));
    entries.sort((a, b) => byIdentity(a[kind.identity] as string, b[kind.identity] as string));
    for (let i = 1; i < entries.length; i++) {
      if (entries[i]?.[kind.identity] === entries[i - 1]?.[kind.identity]) throw new ManifestError(`two ${kind.noun} definitions are identified as ${entries[i]?.[kind.identity] ?? ""}`);
    }
    arrays[kind.array] = entries;
  }
  return arrays as unknown as ManifestArrays;
}

/** The four arrays for a set of definitions. A repeated identity within a kind, or a definition the canonical form
 *  refuses, is a ManifestError: approve never writes an ambiguous or unhashable manifest. */
export function entriesFor(definitions: DefinitionsInput): ManifestArrays {
  return arraysOf(hashedEntries(definitions));
}

/** A new manifest holding `arrays`. */
export function manifestOf(arrays: ManifestArrays, now: Date = new Date()): Manifest {
  return {
    manifest_version: MANIFEST_VERSION,
    canonical_form_version: CANONICAL_FORM_VERSION,
    generated_at: now.toISOString(),
    ...arrays,
    manifest_hash: manifestHashOf(arrays),
    build: { ...EMPTY_BUILD },
  };
}

/** A new manifest for the given definitions. */
export function buildManifest(definitions: DefinitionsInput, now: Date = new Date()): Manifest {
  return manifestOf(entriesFor(definitions), now);
}

/** The manifest as file text: JSON, two-space indented, one trailing newline. */
export function serializeManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
