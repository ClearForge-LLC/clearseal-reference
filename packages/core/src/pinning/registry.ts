// The pinned registry (CSR-WO-1001 §1.3), the transport's one ToolRegistry. Its constructor takes
// the pin gate's Admission and nothing else. It checks at runtime that PinGate.admit issued the
// value, and the Admission's private brand makes the same demand at compile time. So no raw
// definition can be registered: verify-before-register is structural, not a convention (N2).
//
// Each admitted tool passes the transport's static registration checks, and its input_schema is
// compiled by the core's validator at construction, as before.

import { readFileSync } from "node:fs";
import process from "node:process";

import { type Admission, isIssuedAdmission, PinGate, type PinRefusal } from "./gate.ts";
import { type ApprovalBackend, DEFAULT_APPROVAL_BACKEND, ObligationError, obligationOf, unmetObligations } from "../capability/ladder.ts";
import { DelegationError, delegationProblem, humanOnly } from "../approval/policy.ts";
import { type Cage, type CageFactory, type CagePolicy, cagePolicy, type Reach, recordingCageFactory, withService } from "../containment/cage.ts";
import { SystemdBinding, systemdService, SystemdUnavailable } from "../containment/systemd.ts";
import type { HarnessTool } from "../containment/harness.ts";
import { type Domain, DomainError, parseDomain } from "../containment/domain.ts";
import { byIdentity } from "./canonical.ts";
import { type CapabilityTag, type DefinitionsInput, ManifestError } from "./manifest.ts";
import type { Limits } from "../transport/config.ts";
import { anchoredPattern, MAX_ESCAPED_CHARS_PER_CODE_POINT, parseTemplate, TemplateError } from "../transport/primitives.ts";
import { compileSchema } from "../transport/schema.ts";
import { type Primitives, prepareTool, type PinningStatus, type RegisteredPrompt, type RegisteredResource, type RegisteredTemplate, type RegisteredTool, type SchemaCompiler, type ToolRegistry, type VariableCheck } from "../transport/registry.ts";

export interface PinnedRegistryOptions {
  compile: SchemaCompiler;
  limits: Pick<Limits, "maxSchemaDepth" | "maxSchemaNodes">;
  /** PIN_STRICT: true stops the node on any refusal; false serves the admitted tools and leaves the
   *  refused ones absent. Omitted, it is read from the environment, strict unless exactly "false".
   *  It never excuses a missing manifest: without a manifest there is no gate, and without an
   *  admission there is no registry. */
  strict?: boolean;
  /** EXEC_TOOLS_FORBIDDEN: true refuses every arbitrary_exec definition at construction (N7).
   *  Omitted, it is read from the environment, forbidden unless exactly "false". An edition that
   *  turns it off must say why in its own tree. */
  execToolsForbidden?: boolean;
  /** Builds each call's cage from a tool's pinned domain and policy (its capability class, from the
   *  same frozen snapshot). Omitted: the core's RecordingCage. Editions pass their OS-level Cage
   *  here, and must honour the policy: a read_only tool's cage opens for reading only. */
  cageFor?: (domain: Domain, policy: CagePolicy) => CageFactory;
  /** Whether an approval backend is configured (CSR-WO-2001: the snapshot's APPROVAL_BACKEND).
   *  Omitted: "none", and every elevated tool is refused at construction (CAP-7). */
  approvalBackend?: ApprovalBackend;
  /** APPROVAL_DELEGATE_CONTAINED (CSR-WO-2001b, approval/RULES.md APR-6): the tools, by name and exact
   *  pinned tool_hash, whose Rule-of-Two approvals a delegated approver may decide. Each must name an
   *  admitted tool that containment discharges, or construction is refused. Omitted: none. */
  delegateContained?: readonly Readonly<{ name: string; hash: string }>[];
}

/** A definition the registry refuses at construction: its containment domain is malformed or
 *  non-canonical, or it is arbitrary_exec (CSR-WO-1002 §1.1, §1.4). It names the tool. */
export class ContainmentConstructionError extends Error {
  override name = "ContainmentConstructionError";
  readonly tool: string;
  constructor(tool: string, message: string) {
    super(`tool "${tool}": ${message}`);
    this.tool = tool;
  }
}

/** A resource, resource template or prompt the registry refuses at construction (CSR-WO-2009 §1.1,
 *  §1.9): a class other than read_only, elevated, a malformed domain, a template outside RFC 6570
 *  level 1, or a variable pattern the core's validator will not compile. It names the entry. */
export class PrimitiveConstructionError extends Error {
  override name = "PrimitiveConstructionError";
  readonly entry: string;
  constructor(kind: string, entry: string, message: string) {
    super(`${kind} "${entry}": ${message}`);
    this.entry = entry;
  }
}

/** EXEC_TOOLS_FORBIDDEN from the environment: forbidden unless the value is exactly "false". */
export function execToolsForbiddenFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["EXEC_TOOLS_FORBIDDEN"] !== "false";
}

/** Freezes plain data all the way down: objects and arrays, not functions. The admitted schema is
 *  the gate's deep-frozen snapshot already, so for it this walk only confirms. */
function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value;
  for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<PropertyKey, unknown>)[key]);
  return Object.freeze(value);
}

/**
 * One admitted tool, immutable (CSR-WO-1006 §1.1, N2): the object, its definition, the schema and
 * its parameter headers are frozen at construction, and list() and get() hand out these same
 * objects. Frozen in place, not copied per call: the object the dispatcher runs is the object
 * tools/list serves, and a caller that holds one can change nothing through it. The handler,
 * validator and cage factory are held by frozen references; the function objects themselves are
 * the edition's and the core's, not frozen here, and nothing served is read from them.
 */
function frozenTool(tool: RegisteredTool): RegisteredTool {
  return Object.freeze({
    definition: deepFreeze({ ...tool.definition }),
    handler: tool.handler,
    validate: tool.validate,
    paramHeaders: deepFreeze([...tool.paramHeaders]),
    ...(tool.newCage === undefined ? {} : { newCage: tool.newCage }),
    ...(tool.approval === undefined ? {} : { approval: Object.freeze({ humanOnly: tool.approval.humanOnly }) }),
  });
}

export class PinnedRegistry implements ToolRegistry {
  readonly #tools: ReadonlyMap<string, RegisteredTool>;
  readonly #domains: ReadonlyMap<string, readonly string[] | null>;
  readonly #classes: ReadonlyMap<string, string>;
  readonly pinning: PinningStatus;
  /** CSR-WO-2009: the admitted resources, resource templates and prompts, each read_only. */
  readonly primitives: Primitives;
  /** CSR-WO-2001b (APR-6): the tools whose Rule-of-Two approvals a delegate may decide, as checked at
   *  construction: name, pinned tool_hash and pinned domain, for the start's audit rows. */
  readonly delegatedContained: readonly Readonly<{ name: string; hash: string; domain: readonly string[] }>[];

  constructor(admission: Admission, options: PinnedRegistryOptions) {
    // Not extensible by subclassing: a subclass could override get() and serve an unpinned tool.
    if (new.target !== PinnedRegistry) throw new TypeError("PinnedRegistry cannot be subclassed");
    if (!isIssuedAdmission(admission)) throw new TypeError("a pinned registry is built only from PinGate.admit's Admission");
    const tools = new Map<string, RegisteredTool>();
    const execForbidden = options.execToolsForbidden ?? execToolsForbiddenFromEnv();
    const approvalBackend = options.approvalBackend ?? DEFAULT_APPROVAL_BACKEND;
    const cageFor = options.cageFor ?? defaultCageFor(admission);
    // CSR-WO-2001b (APR-6): each opt-in must name an admitted tool, by its exact pinned tool_hash, whose
    // Rule-of-Two approval containment discharges; any other entry refuses construction, naming it.
    const delegated: Readonly<{ name: string; hash: string; domain: readonly string[] }>[] = [];
    for (const listed of options.delegateContained ?? []) {
      if (delegated.some((d) => d.name === listed.name)) throw new DelegationError(`APPROVAL_DELEGATE_CONTAINED names ${JSON.stringify(listed.name.slice(0, 64))} twice`);
      const tool = admission.admitted.find((t) => t.name === listed.name);
      const problem = tool === undefined ? "it names no admitted tool" : delegationProblem(listed.hash, tool);
      if (problem !== undefined || tool === undefined) throw new DelegationError(`APPROVAL_DELEGATE_CONTAINED: ${JSON.stringify(listed.name.slice(0, 64))}: ${problem ?? ""}`);
      delegated.push(Object.freeze({ name: tool.name, hash: tool.toolHash, domain: tool.capability.containment_domain ?? [] }));
    }
    const domains = new Map<string, readonly string[] | null>();
    const classes = new Map<string, string>();
    for (const tool of admission.admitted) {
      // Everything here is read from the gate's frozen snapshot, the copy that was hashed.
      const { capability_class: capabilityClass, containment_domain: pinnedDomain } = tool.capability;
      // N7: a shell cannot be caged by a list, and the reference ships no exec tool at all.
      if (capabilityClass === "arbitrary_exec" && pinnedDomain !== null) throw new ContainmentConstructionError(tool.name, "arbitrary_exec is refused a containment domain (N7)");
      if (capabilityClass === "arbitrary_exec" && execForbidden) throw new ContainmentConstructionError(tool.name, "arbitrary_exec is refused while EXEC_TOOLS_FORBIDDEN is on (N7)");
      let domain: Domain;
      try {
        domain = parseDomain(pinnedDomain);
      } catch (err) {
        if (err instanceof DomainError) throw new ContainmentConstructionError(tool.name, err.message);
        throw err;
      }
      // The capability obligation (CSR-WO-2000, capability/RULES.md), computed from the same frozen
      // tag: Rule-of-Two, the owned_state basis, and no elevated tool while no approval backend exists.
      const unmet = unmetObligations(tool.capability, obligationOf(tool.capability), approvalBackend);
      if (unmet.length > 0) throw new ObligationError(tool.name, unmet);
      // Served exactly as hashed: the gate's frozen snapshot of name, description and schema.
      const prepared = prepareTool({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema, handler: tool.handler }, options.compile, options.limits);
      // CSR-WO-2001: an elevated tool needs approval on every call, and whether only a human may give it
      // is read from the same pinned tag (approval/RULES.md APR-1, APR-6).
      const approval = tool.capability.elevated ? { humanOnly: humanOnly(tool.capability) && !delegated.some((d) => d.name === tool.name) } : undefined;
      tools.set(tool.name, frozenTool({ ...prepared, newCage: cageFor(domain, cagePolicy(capabilityClass)), ...(approval === undefined ? {} : { approval }) }));
      domains.set(tool.name, tool.capability.containment_domain);
      classes.set(tool.name, capabilityClass);
    }
    this.#tools = tools;
    this.#domains = domains;
    this.#classes = classes;
    this.primitives = buildPrimitives(admission, options, approvalBackend, cageFor);
    // A refused resource, template or prompt carries its kind; only a refused tool is named on tools/call.
    const refusedNames = new Set(admission.refused.filter((r) => r.kind === undefined).map((r) => r.name));
    this.pinning = Object.freeze({
      strict: options.strict ?? pinStrictFromEnv(),
      admitted: tools.size,
      refused: admission.refused,
      isRefused: (name: string) => refusedNames.has(name),
    });
    this.delegatedContained = Object.freeze(delegated);
    Object.freeze(this);
  }

  /** The reach harness's targets, from the registry itself: every registered tool, with the domain
   *  parsed from the gate's frozen snapshot and the corpus given for it. A registered tool with no
   *  corpus is an error, so no tool escapes the harness by being left off a list. */
  reachTargets(corpora: Readonly<Record<string, readonly Record<string, unknown>[]>>): HarnessTool[] {
    return this.list().map((t) => {
      const corpus = corpora[t.definition.name];
      if (corpus === undefined || corpus.length === 0) throw new Error(`the registered tool ${t.definition.name} has no harness corpus`);
      const capabilityClass = this.#classes.get(t.definition.name);
      if (capabilityClass === undefined) throw new Error(`the registered tool ${t.definition.name} has no capability class`);
      return { name: t.definition.name, domain: this.#domains.get(t.definition.name) ?? null, capabilityClass, handler: t.handler, corpus };
    });
  }

  /** True only for an instance this class constructed: the private field is the brand, and the
   *  prototype must be this class's own, frozen one. */
  static isGenuine(value: unknown): value is PinnedRegistry {
    return typeof value === "object" && value !== null && #tools in value && Object.getPrototypeOf(value) === PinnedRegistry.prototype;
  }

  /** The registry's own frozen tools, in name order, in a frozen array of their own. */
  list(): readonly RegisteredTool[] {
    return Object.freeze([...this.#tools.values()].sort((a, b) => (a.definition.name < b.definition.name ? -1 : a.definition.name > b.definition.name ? 1 : 0)));
  }

  get(name: string): RegisteredTool | undefined {
    return this.#tools.get(name);
  }
}

/** CSR-WO-2009 §1.1, §1.11: the cage factory for a resource, template or prompt. Every one is read_only
 *  and not elevated, checked here from the gate's frozen snapshot rather than assumed: the ceiling and
 *  approval do not apply to them, so nothing that would need either may be registered. Its domain is
 *  parsed as a tool's, and the capability obligations are the tools' own. */
function readOnlyCage(kind: string, entry: string, tag: Readonly<CapabilityTag>, approvalBackend: ApprovalBackend, cageFor: (domain: Domain, policy: CagePolicy) => (onRefused?: (reach: Reach) => void) => Cage): (onRefused?: (reach: Reach) => void) => Cage {
  if (tag.capability_class !== "read_only") throw new PrimitiveConstructionError(kind, entry, `capability_class must be read_only, not ${tag.capability_class}: a ${kind} reads, and the ceiling and approval do not apply to it`);
  if (tag.elevated) throw new PrimitiveConstructionError(kind, entry, "elevated is refused: a resource, template or prompt is never gated by approval, so nothing that needs it may be registered");
  const unmet = unmetObligations(tag, obligationOf(tag), approvalBackend);
  if (unmet.length > 0) throw new ObligationError(entry, unmet);
  let domain: Domain;
  try {
    domain = parseDomain(tag.containment_domain);
  } catch (err) {
    if (err instanceof DomainError) throw new PrimitiveConstructionError(kind, entry, err.message);
    throw err;
  }
  return cageFor(domain, cagePolicy("read_only"));
}

/** The registered resources, templates and prompts, each list in manifest order and deep-frozen. */
// readOnlyCage returns cageFor's own factory, so the service hook dispatch passes (SYS-9) reaches a primitive's
// cage as it reaches a tool's, whatever the narrower type above says.
function buildPrimitives(admission: Admission, options: PinnedRegistryOptions, approvalBackend: ApprovalBackend, cageFor: (domain: Domain, policy: CagePolicy) => CageFactory): Primitives {
  const resources: RegisteredResource[] = admission.resources.map((r) => ({
    definition: { uri: r.uri, name: r.name, description: r.description, mimeType: r.mimeType },
    handler: r.handler,
    newCage: readOnlyCage("resource", r.uri, r.capability, approvalBackend, cageFor),
  }));
  const templates: RegisteredTemplate[] = admission.templates.map((t) => {
    const newCage = readOnlyCage("resource template", t.name, t.capability, approvalBackend, cageFor);
    let parsed;
    try {
      parsed = parseTemplate(t.uriTemplate, Object.keys(t.variables));
    } catch (err) {
      if (err instanceof TemplateError) throw new PrimitiveConstructionError("resource template", t.name, err.message);
      throw err;
    }
    const variables: [string, VariableCheck][] = [];
    for (const [name, v] of Object.entries(t.variables)) {
      let validate: VariableCheck["validate"];
      try {
        // TR-6: the pattern must be a whole regular expression on its own. Only then does the group in
        // ^(?:p)$ hold all of it: an unbalanced `)` would close the group early and let an alternation
        // escape the anchors (adversarial pass F2).
        compileSchema({ type: "string", pattern: v.pattern });
        validate = options.compile({ type: "string", pattern: anchoredPattern(v.pattern) });
      } catch (err) {
        throw new PrimitiveConstructionError("resource template", t.name, `the pattern of ${name} does not compile in the core's validator: ${err instanceof Error ? err.message : String(err)}`);
      }
      variables.push([name, { maxLength: v.maxLength, validate }]);
    }
    // Own members by Object.fromEntries, so a variable named `__proto__` is a member, not a prototype.
    const maxUriLength = parsed.literals.reduce((n, l) => n + l.length, 0) + variables.reduce((n, [, v]) => n + v.maxLength * MAX_ESCAPED_CHARS_PER_CODE_POINT, 0);
    return { definition: { uriTemplate: t.uriTemplate, name: t.name, description: t.description, mimeType: t.mimeType }, parsed, variables: Object.fromEntries(variables), maxUriLength, handler: t.handler, newCage };
  });
  // R7: two templates with one literal skeleton could each match the same URIs; which one a URI reaches
  // must never depend on their order (or on one being dropped by its length bound), so they refuse the node.
  const skeletons = new Map<string, string>();
  for (const t of templates) {
    const skeleton = JSON.stringify(t.parsed.literals);
    const other = skeletons.get(skeleton);
    if (other !== undefined) throw new PrimitiveConstructionError("resource template", t.definition.name, `its literal skeleton is the same as ${other}'s, so a URI either could match would be decided by order`);
    skeletons.set(skeleton, t.definition.name);
  }
  const prompts: RegisteredPrompt[] = admission.prompts.map((p) => ({
    definition: { name: p.name, description: p.description, arguments: p.arguments },
    handler: p.handler,
    newCage: readOnlyCage("prompt", p.name, p.capability, approvalBackend, cageFor),
  }));
  return deepFreeze({
    resources: resources.sort((a, b) => byIdentity(a.definition.uri, b.definition.uri)),
    templates: templates.sort((a, b) => byIdentity(a.definition.name, b.definition.name)),
    prompts: prompts.sort((a, b) => byIdentity(a.definition.name, b.definition.name)),
  });
}

// A patched prototype could serve an unpinned tool from every instance.
Object.freeze(PinnedRegistry.prototype);
Object.freeze(PinnedRegistry);

/** Under the strict default, any refusal stops the node before it binds. */
export class PinRefusedError extends Error {
  override name = "PinRefusedError";
  readonly refused: PinningStatus["refused"];
  constructor(refused: PinningStatus["refused"]) {
    super(`the pin gate refused ${String(refused.length)} tool(s): ${refused.map((r) => `${r.name} (${r.reason}${r.rule === undefined ? "" : ` ${r.rule}`})`).join(", ")}; PIN_STRICT is on, so the node does not start`);
    this.refused = refused;
  }
}

/** PIN_STRICT from the environment: strict unless the value is exactly "false". */
export function pinStrictFromEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["PIN_STRICT"] !== "false";
}

/** The node's start-up path: read the manifest file, load the gate, admit the definitions, build
 *  the registry. A missing or unparseable manifest throws ManifestError whatever `strict` says. */
export function loadPinnedRegistry(manifestPath: string | URL, definitions: DefinitionsInput, options: PinnedRegistryOptions): PinnedRegistry {
  let text: string;
  try {
    text = readFileSync(manifestPath, "utf8");
  } catch (err) {
    throw new ManifestError(`the manifest cannot be read (${err instanceof Error && "code" in err ? String(err.code) : "error"}): a node without a manifest does not start`);
  }
  return new PinnedRegistry(PinGate.load(text).admit(definitions), options);
}

export type { PinRefusal };

/**
 * The core's own cage factory (CSR-WO-3003 §1; containment/RULES.md SYS-2). A served entry whose pinned domain names
 * an svc: unit reaches it through the core's systemd binding, opened here, once, at construction. Where it cannot
 * open (no systemd running, a program that fails its checks, another platform), construction is refused naming
 * every such entry: a node never serves a tool whose units it cannot reach, and never fakes them. With no unit
 * named, nothing is opened and the cage's service effect stays the default refusal.
 *
 * CSR-WO-3004 item 4 (SYS-16): it builds a live effect only for what the pin gate admitted. It takes only
 * PinGate.admit's own Admission (an admission-shaped object is refused before any binding opens), and the factory it
 * returns refuses a domain and class that no admitted entry pinned, comparing the caller's entries by index and `===`
 * against each admitted entry's own parsed domain; the cage is then built from that admitted domain and the core's own
 * policy for the class, never from the caller's objects. It is not on the package entry (index.ts): the registry is
 * its one caller.
 */
export function defaultCageFor(admission: Admission, openBinding: () => SystemdBinding = () => SystemdBinding.open()): (domain: Domain, policy: CagePolicy) => CageFactory {
  if (!isIssuedAdmission(admission)) throw new TypeError("the core's cage factory is built only from PinGate.admit's Admission");
  const entries = [...admission.admitted, ...admission.resources, ...admission.templates, ...admission.prompts];
  // Each admitted entry's (domain, class), parsed from the gate's frozen snapshot. A domain that does not parse is the
  // registry's own refusal (ContainmentConstructionError, PrimitiveConstructionError), made when it parses it there.
  const pinned: Readonly<{ domain: Domain; capabilityClass: string }>[] = [];
  for (const e of entries) {
    try {
      pinned.push(Object.freeze({ domain: parseDomain(e.capability.containment_domain), capabilityClass: e.capability.capability_class }));
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
    }
  }
  const naming = entries.filter((e) => (e.capability.containment_domain ?? []).some((d) => d.startsWith("svc:"))).map((e) => e.name);
  let binding: SystemdBinding | undefined;
  if (naming.length > 0) {
    try {
      binding = openBinding();
    } catch (err) {
      if (!(err instanceof SystemdUnavailable)) throw err;
      throw new ContainmentConstructionError(naming.join(", "), `names an svc: unit, and the systemd binding cannot open: ${err.message}`);
    }
  }
  return (domain, policy) => {
    const own = admittedDomain(pinned, domain, policy);
    if (own === undefined) throw new ContainmentConstructionError("(not admitted)", "the core's cage factory builds a cage only for a domain and class the pin gate admitted (SYS-16)");
    const ownPolicy = cagePolicy(own.capabilityClass);
    return recordingCageFactory(own.domain, ownPolicy, binding === undefined || own.domain.services.length === 0 ? undefined : withService(systemdService(binding, ownPolicy, own.domain.services)));
  };
}

/** SYS-16: the admitted (domain, class) whose pinned entries are, by index and `===`, the caller's, or undefined. */
function admittedDomain(pinned: readonly Readonly<{ domain: Domain; capabilityClass: string }>[], domain: Domain, policy: CagePolicy): Readonly<{ domain: Domain; capabilityClass: string }> | undefined {
  const given = domain.entries;
  const capabilityClass = policy.capabilityClass;
  for (const p of pinned) {
    if (p.capabilityClass !== capabilityClass || p.domain.entries.length !== given.length) continue;
    let same = true;
    for (let i = 0; i < given.length && same; i++) same = p.domain.entries[i] === given[i];
    if (same) return p;
  }
  return undefined;
}
