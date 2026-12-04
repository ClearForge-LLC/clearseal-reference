// The pin gate (CSR-WO-1001 §1.2, northstar N2). It loads an approved manifest, then admits only
// the definitions whose hash matches their entry. Tools, resources, resource templates and prompts
// (CSR-WO-2009 §1.4) go through the one loop below, each kind against its own array:
// - a definition with no entry is unpinned;
// - a definition whose hash differs is drifted;
// - a definition the canonical form refuses is invalid;
// - two definitions with one name are both refused, since ambiguity is never first-wins;
// - an entry with no definition is removed.
// Every refusal names the entry and the reason (and, for any kind but a tool, the kind). The
// comparison is constant-time on the hex digests.
//
// The gate's output is an Admission. Only this module can create one, and the pinned registry's
// constructor accepts nothing else, so there is no path from a raw definition to a registered
// tool that does not pass through admit: verify-before-register is structural.

import { timingSafeEqual } from "node:crypto";

import { CanonicalRefusal, canonicalJson, MANIFEST_KINDS, type ManifestKind, objectHash } from "./canonical.ts";
import { type CapabilityTag, canonicalInput, type DefinitionsInput, definitionsOf, type Manifest, parseManifest, pinnedHashes, type PinnablePrompt, type PinnableResource, type PinnableResourceTemplate, type PinnableTool, type PromptArgument, promptInput, resourceInput, type TemplateVariable, templateInput } from "./manifest.ts";

/** The tag fields of a frozen snapshot; the snapshot is deep-frozen, so this view is too. */
const tagOf = (s: Record<string, unknown>): Readonly<CapabilityTag> =>
  Object.freeze({ capability_class: s["capability_class"], untrusted_input_facing: s["untrusted_input_facing"], scope: s["scope"], privacy_sensitive: s["privacy_sensitive"], recoverability_basis: s["recoverability_basis"], elevated: s["elevated"], containment_domain: s["containment_domain"] } as CapabilityTag);

export type RefusalReason = "unpinned" | "drifted" | "invalid" | "duplicate" | "removed";

export interface PinRefusal {
  /** The entry's identity: a tool's, template's or prompt's name, a resource's URI. */
  name: string;
  /** Absent for a tool; otherwise "resource", "resource template" or "prompt" (CSR-WO-2009 §1.4). */
  kind?: string;
  reason: RefusalReason;
  /** For `invalid`: the canonical-form rule that refused the definition. */
  rule?: string;
}

/** What the registry serves for an admitted tool: the canonical snapshot the gate hashed, deep-frozen,
 *  and the handler. Nothing is read from the definition again after admit, so the served name,
 *  description and schema are exactly the bytes behind tool_hash (the description as A4 normalizes it). */
export interface AdmittedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** The seven tag fields, from the same frozen snapshot that was hashed (CSR-WO-1002 D-1). */
  readonly capability: Readonly<CapabilityTag>;
  readonly toolHash: string;
  readonly handler: PinnableTool["handler"];
}

/** What the registry serves for an admitted resource: the hashed snapshot's fields and the handler. */
export interface AdmittedResource {
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
  readonly capability: Readonly<CapabilityTag>;
  readonly hash: string;
  readonly handler: PinnableResource["handler"];
}

/** An admitted resource template; `variables` is the pinned checks, from the hashed snapshot. */
export interface AdmittedTemplate {
  readonly uriTemplate: string;
  readonly name: string;
  readonly description: string;
  readonly mimeType: string;
  readonly variables: Readonly<Record<string, Readonly<TemplateVariable>>>;
  readonly capability: Readonly<CapabilityTag>;
  readonly hash: string;
  readonly handler: PinnableResourceTemplate["handler"];
}

/** An admitted prompt; `arguments` in canonical order (by name), from the hashed snapshot. */
export interface AdmittedPrompt {
  readonly name: string;
  readonly description: string;
  readonly arguments: readonly Readonly<PromptArgument>[];
  readonly capability: Readonly<CapabilityTag>;
  readonly hash: string;
  readonly handler: PinnablePrompt["handler"];
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/** Never exported: without it no code outside this module can construct an Admission. */
const ISSUE = Symbol("PinGate.admit");
/** Every Admission PinGate.admit issued; the registry checks membership at construction. */
const issued = new WeakSet<object>();

/** The gate's decision. Only PinGate.admit can construct one: the constructor demands a token that
 *  this module never exports, and the private brand makes the type nominal, so an object that only
 *  looks like an Admission does not type-check either. */
export class Admission {
  readonly #brand = "admission";
  /** The admitted tools. */
  readonly admitted: readonly AdmittedTool[];
  readonly resources: readonly AdmittedResource[];
  readonly templates: readonly AdmittedTemplate[];
  readonly prompts: readonly AdmittedPrompt[];
  readonly refused: readonly PinRefusal[];
  constructor(token: symbol, admitted: Admitted, refused: readonly PinRefusal[]) {
    if (token !== ISSUE) throw new TypeError("an Admission is issued only by PinGate.admit");
    this.admitted = Object.freeze([...admitted.tools]);
    this.resources = Object.freeze([...admitted.resources]);
    this.templates = Object.freeze([...admitted.templates]);
    this.prompts = Object.freeze([...admitted.prompts]);
    this.refused = Object.freeze([...refused]);
    issued.add(this);
    Object.freeze(this);
  }

  /** The brand, for diagnostics only. */
  get kind(): string {
    return this.#brand;
  }
}

/** True only for an Admission that PinGate.admit issued. */
export function isIssuedAdmission(value: unknown): value is Admission {
  return typeof value === "object" && value !== null && issued.has(value);
}

const sameHash = (a: string, b: string): boolean => {
  // Both are 64 lower-case hex digits: the manifest schema requires it and toolHash produces it.
  const x = Buffer.from(a, "ascii");
  const y = Buffer.from(b, "ascii");
  return x.length === y.length && timingSafeEqual(x, y);
};

interface Admitted {
  tools: AdmittedTool[];
  resources: AdmittedResource[];
  templates: AdmittedTemplate[];
  prompts: AdmittedPrompt[];
}

/** One kind's definitions as the gate reads them: each one's identity, its canonical input, and how
 *  the admitted entry is made from the hashed snapshot. */
interface Group<D> {
  kind: ManifestKind;
  definitions: readonly D[];
  identity: (d: D) => string;
  input: (d: D) => Record<string, unknown>;
  admit: (snapshot: Record<string, unknown>, hash: string, d: D) => void;
}

/** The longest identity a refusal names, in characters (N4): an invalid definition's identity is
 *  unchecked, so it is cut, with a marker, before it reaches the start-up log. */
const MAX_REFUSAL_NAME = 256;
const refusalName = (identity: unknown): string => {
  const chars = [...String(identity)];
  return chars.length > MAX_REFUSAL_NAME ? `${chars.slice(0, MAX_REFUSAL_NAME).join("")}…(truncated)` : chars.join("");
};

/** The pinned variables of a template snapshot, as the registry checks them. */
const variablesOf = (s: Record<string, unknown>): Record<string, TemplateVariable> =>
  Object.fromEntries(Object.entries(s["variables"] as Record<string, { pattern: string; max_length: number }>).map(([name, v]) => [name, { pattern: v.pattern, maxLength: v.max_length }]));

export class PinGate {
  /** Per kind (its manifest array), identity to pinned hash. */
  readonly #entries: ReadonlyMap<string, ReadonlyMap<string, string>>;

  private constructor(manifest: Manifest) {
    this.#entries = new Map(MANIFEST_KINDS.map((kind) => [kind.array, pinnedHashes(manifest, kind)]));
  }

  /** Loads a manifest from its text. The gate keeps its own copy, so editing the file afterwards
   *  changes nothing. Throws ManifestError on any defect. */
  static load(manifestText: string): PinGate {
    return new PinGate(parseManifest(manifestText));
  }

  /** The tool names the manifest pins, in manifest order. */
  pinnedNames(): string[] {
    return [...(this.#entries.get("tools")?.keys() ?? [])];
  }

  admit(definitions: DefinitionsInput): Admission {
    const refused: PinRefusal[] = [];
    const out: Admitted = { tools: [], resources: [], templates: [], prompts: [] };
    const d = definitionsOf(definitions);
    const [tools, resources, templates, prompts] = MANIFEST_KINDS;
    const groups = [
      { kind: tools, definitions: d.tools, identity: (t) => t.name, input: canonicalInput, admit: (s, hash, t) => out.tools.push(Object.freeze({ name: s["name"] as string, description: s["description"] as string, inputSchema: s["input_schema"] as Record<string, unknown>, capability: tagOf(s), toolHash: hash, handler: t.handler })) } satisfies Group<PinnableTool>,
      { kind: resources, definitions: d.resources, identity: (r) => r.uri, input: resourceInput, admit: (s, hash, r) => out.resources.push(Object.freeze({ uri: s["uri"] as string, name: s["name"] as string, description: s["description"] as string, mimeType: s["mime_type"] as string, capability: tagOf(s), hash, handler: r.handler })) } satisfies Group<PinnableResource>,
      { kind: templates, definitions: d.resourceTemplates, identity: (t) => t.name, input: templateInput, admit: (s, hash, t) => out.templates.push(Object.freeze({ uriTemplate: s["uri_template"] as string, name: s["name"] as string, description: s["description"] as string, mimeType: s["mime_type"] as string, variables: deepFreeze(variablesOf(s)), capability: tagOf(s), hash, handler: t.handler })) } satisfies Group<PinnableResourceTemplate>,
      { kind: prompts, definitions: d.prompts, identity: (p) => p.name, input: promptInput, admit: (s, hash, p) => out.prompts.push(Object.freeze({ name: s["name"] as string, description: s["description"] as string, arguments: s["arguments"] as readonly PromptArgument[], capability: tagOf(s), hash, handler: p.handler })) } satisfies Group<PinnablePrompt>,
    ] as const;
    for (const group of groups) this.#admitKind(group as Group<unknown>, refused);
    return new Admission(ISSUE, out, refused);
  }

  #admitKind<D>(group: Group<D>, refused: PinRefusal[]): void {
    const kind = group.kind.array === "tools" ? {} : { kind: group.kind.noun };
    const entries = this.#entries.get(group.kind.array) ?? new Map<string, string>();
    // One read of each definition, into its canonical object; a deep-frozen copy of that object is
    // both what is hashed and what is served, and the identity is read from it (R6): never from the
    // definition a second time, so a getter cannot hash as one identity and count as another. Only a
    // definition the canonical form refuses is named by its own identity, read once, for the refusal.
    const read = group.definitions.map((d) => {
      let input: Record<string, unknown> | undefined;
      try {
        input = group.input(d);
        const snapshot = deepFreeze(JSON.parse(canonicalJson(group.kind.canonical(input))) as Record<string, unknown>);
        return { d, name: snapshot[group.kind.identity] as string, snapshot, hash: objectHash(snapshot) };
      } catch (err) {
        if (!(err instanceof CanonicalRefusal)) throw err;
        // N4: the one read of the identity, the input's own when it was built (its tag and variables are
        // read first, so a refusal there leaves the identity unread), cut for the log.
        return { d, name: refusalName(input === undefined ? group.identity(d) : input[group.kind.identity]), rule: err.rule };
      }
    });
    const counts = new Map<string, number>();
    for (const r of read) counts.set(r.name, (counts.get(r.name) ?? 0) + 1);
    const seen = new Set<string>();
    for (const r of read) {
      const { name, snapshot, hash } = r;
      seen.add(name);
      if ((counts.get(name) ?? 0) > 1) {
        refused.push({ name, ...kind, reason: "duplicate" });
        continue;
      }
      if (snapshot === undefined || hash === undefined) {
        refused.push({ name, ...kind, reason: "invalid", ...(r.rule === undefined ? {} : { rule: r.rule }) });
        continue;
      }
      const pinned = entries.get(name);
      if (pinned === undefined) refused.push({ name, ...kind, reason: "unpinned" });
      else if (!sameHash(hash, pinned)) refused.push({ name, ...kind, reason: "drifted" });
      else group.admit(snapshot, hash, r.d);
    }
    for (const name of entries.keys()) {
      if (!seen.has(name)) refused.push({ name, ...kind, reason: "removed" });
    }
  }
}
