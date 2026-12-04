// CSR-WO-2009 §1.1, §1.4, §1.9, §3: resources, resource templates and prompts at the pin gate and at
// construction. Unpinned and drifted entries are refused as tools are; a refused entry is never
// listed or served; any class but read_only, an elevated tag, a template outside RFC 6570 level 1 and
// a pattern the core's validator will not compile each refuse the node when it is built.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { keyedDigester } from "../../src/audit/digest.ts";
import { shapeRow } from "../../src/audit/policy.ts";
import { PinGate } from "../../src/pinning/gate.ts";
import { buildManifest, type CapabilityTag, type Definitions, type PinnableResourceTemplate, serializeManifest } from "../../src/pinning/manifest.ts";
import { PinnedRegistry, PinRefusedError, PrimitiveConstructionError } from "../../src/pinning/registry.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { parseTemplate, TemplateError } from "../../src/transport/primitives.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { startTransport } from "../../src/transport/server.ts";
import { primitives, type Ran } from "../fixtures/primitives.ts";
import { definitions, tag } from "../fixtures/tools.ts";
import { PrincipalVerifier } from "../transport/principals.ts";

const all = (ran: Ran[] = [], capability: Partial<CapabilityTag> = {}): Required<Definitions> => ({ tools: definitions, ...primitives(ran, capability) });
const registry = (admitted: ReturnType<PinGate["admit"]>, strict = true): PinnedRegistry => new PinnedRegistry(admitted, { compile: compileSchema, limits: DEFAULT_LIMITS, strict });

void describe("CSR-WO-2009 §1.4: the pin gate treats resources, templates and prompts as it treats tools", () => {
  void it("a pinned manifest admits every kind, and the registry serves each in manifest order", () => {
    const d = all();
    const admission = PinGate.load(serializeManifest(buildManifest(d))).admit(d);
    assert.deepEqual(admission.refused, []);
    const r = registry(admission);
    assert.deepEqual(r.primitives.resources.map((x) => x.definition.uri), ["test://static-binary", "test://static-text"]);
    assert.deepEqual(r.primitives.templates.map((x) => x.definition.name), ["item-data", "open-view"]);
    assert.deepEqual(r.primitives.prompts.map((x) => x.definition.name), ["greeting", "plain"]);
  });

  void it("an unpinned resource, template and prompt are each refused at registration, named with their kind", () => {
    const manifest = serializeManifest(buildManifest({ tools: definitions }));
    const admission = PinGate.load(manifest).admit(all());
    assert.deepEqual(admission.refused, [
      { name: "test://static-text", kind: "resource", reason: "unpinned" },
      { name: "test://static-binary", kind: "resource", reason: "unpinned" },
      { name: "item-data", kind: "resource template", reason: "unpinned" },
      { name: "open-view", kind: "resource template", reason: "unpinned" },
      { name: "plain", kind: "prompt", reason: "unpinned" },
      { name: "greeting", kind: "prompt", reason: "unpinned" },
    ]);
    assert.deepEqual([admission.resources, admission.templates, admission.prompts], [[], [], []]);
  });

  void it("a pinned entry whose descriptor was edited after pinning is refused as drift, for each kind and each served field", () => {
    const manifest = serializeManifest(buildManifest(all()));
    const edits: [string, (d: Required<Definitions>) => void, string][] = [
      ["resource description", (d) => void ((d.resources[0] as { description: string }).description = "Edited."), "test://static-text"],
      ["resource mimeType", (d) => void ((d.resources[0] as { mimeType: string }).mimeType = "text/html"), "test://static-text"],
      ["template pattern", (d) => void ((d.resourceTemplates[0] as PinnableResourceTemplate).variables = { id: { pattern: ".*", maxLength: 9 } }), "item-data"],
      ["template maxLength", (d) => void ((d.resourceTemplates[0] as PinnableResourceTemplate).variables = { id: { pattern: "[0-9]{1,9}", maxLength: 10 } }), "item-data"],
      ["template uriTemplate", (d) => void ((d.resourceTemplates[0] as { uriTemplate: string }).uriTemplate = "test://items/{id}"), "item-data"],
      ["prompt argument required", (d) => void ((d.prompts[1] as { arguments: unknown }).arguments = [{ name: "who", description: "Whom to greet", required: false }, { name: "tone", description: "How", required: false }]), "greeting"],
      ["prompt tag", (d) => void ((d.prompts[0] as { capability: unknown }).capability = tag("prompts", { untrusted_input_facing: true })), "plain"],
    ];
    for (const [what, edit, entry] of edits) {
      const d = all();
      edit(d);
      const refused = PinGate.load(manifest).admit(d).refused;
      assert.deepEqual(refused.map((r) => [r.name, r.reason]), [[entry, "drifted"]], what);
    }
  });

  void it("a pinned entry with no definition is reported removed; two definitions of one identity are both refused", () => {
    const manifest = serializeManifest(buildManifest(all()));
    const d = all();
    d.prompts = [d.prompts[0] as never];
    assert.deepEqual(PinGate.load(manifest).admit(d).refused, [{ name: "greeting", kind: "prompt", reason: "removed" }]);
    const twice = all();
    twice.resources = [twice.resources[0] as never, twice.resources[0] as never, twice.resources[1] as never];
    assert.deepEqual(PinGate.load(manifest).admit(twice).refused.slice(0, 2), [
      { name: "test://static-text", kind: "resource", reason: "duplicate" },
      { name: "test://static-text", kind: "resource", reason: "duplicate" },
    ]);
  });

  void it("a refused entry is never listed and never served: strict refuses the start naming it, non-strict serves the rest without it", async () => {
    const ran: Ran[] = [];
    const d = all(ran);
    const manifest = serializeManifest(buildManifest(d));
    (d.resources[1] as { description: string }).description = "Drifted.";
    (d.prompts[0] as { description: string }).description = "Drifted.";
    const strict = registry(PinGate.load(manifest).admit(d), true);
    // A transport that starts anyway is closed, so a missing refusal fails the test rather than hanging it.
    await assert.rejects(startTransport({ registry: strict, serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier() }).then((t) => t.close()), (err: unknown) => err instanceof PinRefusedError && /test:\/\/static-binary \(drifted\)/.test(err.message) && /plain \(drifted\)/.test(err.message));
    const lenient = registry(PinGate.load(manifest).admit(d), false);
    assert.deepEqual(lenient.primitives.resources.map((x) => x.definition.uri), ["test://static-text"]);
    assert.deepEqual(lenient.primitives.prompts.map((x) => x.definition.name), ["greeting"]);
    assert.equal(lenient.pinning.isRefused("plain"), false, "a refused prompt is not named on tools/call: its kind keeps it out of the tool namespace");
  });
});

void describe("CSR-WO-2009 §1.1, §1.11: read_only is checked at construction, never assumed", () => {
  for (const [what, override] of [["owned_state", { capability_class: "owned_state", recoverability_basis: "append-only" }], ["state_change", { capability_class: "state_change" }], ["arbitrary_exec", { capability_class: "arbitrary_exec" }], ["elevated", { elevated: true }]] as const) {
    void it(`a ${what} resource, template or prompt refuses the node, naming the entry`, () => {
      const d = all([], override);
      const admission = PinGate.load(serializeManifest(buildManifest(d))).admit(d);
      assert.deepEqual(admission.refused, [], "the canonical form hashes any class: construction refuses it");
      assert.throws(() => registry(admission), (err: unknown) => err instanceof PrimitiveConstructionError && err.entry === "test://static-text" && (what === "elevated" ? /elevated is refused/ : /capability_class must be read_only/).test(err.message));
      for (const kind of ["resources", "resourceTemplates", "prompts"] as const) {
        const one: Required<Definitions> = { ...all(), [kind]: all([], override)[kind] };
        const a = PinGate.load(serializeManifest(buildManifest(one))).admit(one);
        assert.throws(() => registry(a), PrimitiveConstructionError, `${what} ${kind}`);
      }
    });
  }
});

void describe("CSR-WO-2009 §1.9: only RFC 6570 level 1, refused when the node is built", () => {
  const template = (uriTemplate: string, variables: PinnableResourceTemplate["variables"] = { x: { pattern: ".*", maxLength: 8 } }): PinnableResourceTemplate => ({ uriTemplate, name: "t", description: "", mimeType: "text/plain", variables, capability: tag("t"), handler: () => Promise.resolve({ contents: [{ text: "" }] }) });
  const build = (t: PinnableResourceTemplate): PinnedRegistry => {
    const d = { tools: [], resourceTemplates: [t] };
    return registry(PinGate.load(serializeManifest(buildManifest(d))).admit(d));
  };
  const refusedForms: [string, string, PinnableResourceTemplate["variables"]?][] = [
    ["+ (reserved expansion)", "test://a/{+x}"],
    ["# (fragment)", "test://a/{#x}"],
    [". (label)", "test://a/{.x}"],
    ["/ (path segment)", "test://a{/x}"],
    ["; (path parameter)", "test://a/{;x}"],
    ["? (query)", "test://a/{?x}"],
    ["& (query continuation)", "test://a/{&x}"],
    [":n (prefix)", "test://a/{x:3}"],
    ["* (explode)", "test://a/{x*}"],
    ["a list", "test://a/{x,y}", { x: { pattern: ".*", maxLength: 8 }, y: { pattern: ".*", maxLength: 8 } }],
    ["an unclosed brace", "test://a/{x"],
    ["a stray close brace", "test://a/x}{x}"],
    ["two adjacent variables", "test://a/{x}{y}", { x: { pattern: ".*", maxLength: 8 }, y: { pattern: ".*", maxLength: 8 } }],
    ["a repeated variable", "test://a/{x}/{x}"],
    ["no variable", "test://a/b"],
    ["a variable the pins do not declare", "test://a/{y}"],
    ["a declared variable the template does not use", "test://a/{x}", { x: { pattern: ".*", maxLength: 8 }, y: { pattern: ".*", maxLength: 8 } }],
    ["a pattern the validator will not compile", "test://a/{x}", { x: { pattern: "(", maxLength: 8 } }],
    ["a pattern whose ) would close the anchoring group early (adversarial F2)", "test://a/{x}", { x: { pattern: "[0-9]+)|(?:.*", maxLength: 8 } }],
    ["a pattern ending in a backslash, which would escape the anchoring group", "test://a/{x}", { x: { pattern: "a\\", maxLength: 8 } }],
    ["a literal holding a . path segment, which no URI could reach (N3)", "test://a/./{x}"],
    ["a literal holding a .. path segment, which no URI could reach (N3)", "test://a/{x}/../b"],
  ];
  for (const [what, uriTemplate, variables] of refusedForms) {
    void it(`${what}: ${uriTemplate} refuses the node, naming the template`, () => {
      assert.throws(() => build(template(uriTemplate, variables)), (err: unknown) => err instanceof PrimitiveConstructionError && err.entry === "t");
    });
  }

  void it("the parser refuses an operator, a modifier or a list on its own, even when the declared names would match (A12's variable-name rule is a second line, not the only one)", () => {
    for (const [t, declared] of [["test://a/{+x}", ["+x"]], ["test://a/{#x}", ["#x"]], ["test://a/{x:3}", ["x:3"]], ["test://a/{x*}", ["x*"]], ["test://a/{x,y}", ["x,y"]], ["test://a/{.x}", [".x"]]] as const) {
      assert.throws(() => parseTemplate(t, declared), (err: unknown) => err instanceof TemplateError && /only RFC 6570 level 1/.test(err.message), t);
    }
  });

  void it("a level-1 template with literals between its variables builds", () => {
    const r = build(template("test://a/{x}-{y}/z", { x: { pattern: "[a-z]+", maxLength: 8 }, y: { pattern: "[0-9]+", maxLength: 8 } }));
    assert.deepEqual(r.primitives.templates[0]?.parsed, { literals: ["test://a/", "-", "/z"], names: ["x", "y"] });
  });
});

void describe("CSR-WO-2009 fix round 2 (the external red team, 2026-12-04): R4, R6, R7", () => {
  void it("R6: a definition's identity is read once, from the hashed snapshot, so a getter cannot admit two entries with one identity", () => {
    const d = all();
    const manifest = serializeManifest(buildManifest(d));
    const shifty = <T extends object>(base: T, key: string, real: string): T => {
      let reads = 0;
      const copy = { ...base };
      Object.defineProperty(copy, key, { enumerable: true, get: () => (++reads === 1 ? "decoy-first-read" : real) });
      return copy;
    };
    const tool = d.tools[0] as (typeof d.tools)[number];
    const prompt = d.prompts[0] as (typeof d.prompts)[number];
    const admission = PinGate.load(manifest).admit({ ...d, tools: [...d.tools, shifty(tool, "name", tool.name)], prompts: [...d.prompts, shifty(prompt, "name", prompt.name)] });
    for (const names of [admission.admitted.map((t) => t.name), admission.prompts.map((p) => p.name)]) {
      assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [], "no identity admitted twice");
    }
  });

  void it("R7: two templates with the same literal skeleton refuse the node at build, so no URI is decided by their order", () => {
    const t = (name: string, uriTemplate: string, v: string): PinnableResourceTemplate => ({ uriTemplate, name, description: "", mimeType: "text/plain", variables: { [v]: { pattern: ".*", maxLength: v === "a" ? 4 : 400 } }, capability: tag("t"), handler: () => Promise.resolve({ contents: [{ text: "" }] }) });
    const d = { tools: [], resourceTemplates: [t("short", "test://s/{a}/x", "a"), t("long", "test://s/{b}/x", "b")] };
    assert.throws(() => registry(PinGate.load(serializeManifest(buildManifest(d))).admit(d)), (err: unknown) => err instanceof PrimitiveConstructionError && /literal skeleton/.test(err.message));
  });

  void it("R4: a non-strict start names every refused resource, template and prompt in the store, by a kind token and its pinned identity; a tool's row is unchanged", async () => {
    const ran: Ran[] = [];
    const d = all(ran);
    const manifest = serializeManifest(buildManifest(d));
    (d.resources[0] as { description: string }).description = "Drifted.";
    (d.resourceTemplates[0] as { description: string }).description = "Drifted.";
    (d.prompts[0] as { description: string }).description = "Drifted.";
    const echo = d.tools.find((x) => x.name === "echo");
    assert.ok(echo !== undefined);
    d.tools = d.tools.map((x) => (x.name === "echo" ? { ...x, description: "Drifted." } : x));
    const rows: { event: string; fields: Record<string, unknown> }[] = [];
    const t = await startTransport({ registry: registry(PinGate.load(manifest).admit(d), false), serverInfo: { name: "x", version: "0" }, verifier: new PrincipalVerifier(), audit: (event, fields) => rows.push({ event, fields }) });
    await t.close();
    const digester = keyedDigester("test", new Uint8Array(32).fill(7));
    const pinRows = rows.filter((r) => r.event === "pin-refused").map((r) => shapeRow(r.event, r.fields, digester).fields);
    assert.deepEqual(pinRows, [
      { tool: "echo", reason: "drifted" },
      { kind: "resource", entry: "test://static-text", reason: "drifted" },
      { kind: "resource-template", entry: "item-data", reason: "drifted" },
      { kind: "prompt", entry: "plain", reason: "drifted" },
    ]);
  });
});

void describe("CSR-WO-2009 fix round 3: N4", () => {
  void it("N4: a definition the canonical form refuses is named by the one read of its identity, cut to 256 characters with a marker", () => {
    let reads = 0;
    const long = `bad-${"x".repeat(1000)}`;
    const base = (definitions[0] as (typeof definitions)[number]);
    const invalid = { ...base, capability: { ...base.capability, extra: true } };
    Object.defineProperty(invalid, "name", { enumerable: true, get: () => ((reads += 1), long) });
    const refused = PinGate.load(serializeManifest(buildManifest({ tools: definitions }))).admit({ tools: [...definitions, invalid] }).refused;
    const r = refused.find((x) => x.reason === "invalid");
    assert.ok(r !== undefined);
    assert.equal(reads, 1, "the identity is read once");
    assert.equal([...r.name].length, 256 + "…(truncated)".length);
    assert.ok(r.name.startsWith("bad-xxx") && r.name.endsWith("…(truncated)"));
    // And when the input is built but the canonical form then refuses it (a name outside A5), the refusal
    // reuses the input's own read of the identity.
    let reads2 = 0;
    const badName = { ...base };
    Object.defineProperty(badName, "name", { enumerable: true, get: () => ((reads2 += 1), "Not A5 Name") });
    const r2 = PinGate.load(serializeManifest(buildManifest({ tools: definitions }))).admit({ tools: [...definitions, badName] }).refused.find((x) => x.reason === "invalid");
    assert.equal(r2?.name, "Not A5 Name");
    assert.equal(reads2, 1, "the input's read names the refusal; the identity is not read again");
  });
});
