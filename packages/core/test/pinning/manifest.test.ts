// CSR-WO-1001 §1.1, §3.2, §3.6: the manifest's load refusals, and the invariance of manifest_hash
// under the fields outside it. CSR-WO-2009 §1.2: manifest_version 2, four arrays; version 1 refused.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { manifestHash } from "../../src/pinning/canonical.ts";
import { buildManifest, canonicalInput, type Manifest, ManifestError, manifestHashOf, parseManifest, promptInput, resourceInput, serializeManifest, templateInput, VERSION_1_REFUSED, VERSION_2_REFUSED } from "../../src/pinning/manifest.ts";
import { definitions } from "../fixtures/tools.ts";
import { primitives } from "../fixtures/primitives.ts";

const approved = (): Manifest => buildManifest(definitions, new Date("2026-09-26T00:00:00Z"));
const text = (m: unknown): string => JSON.stringify(m);
const refusedWith = (m: unknown, why: RegExp): void => {
  assert.throws(() => parseManifest(text(m)), (err: unknown) => err instanceof ManifestError && why.test(err.message));
};

void describe("the manifest format (manifest_version 2, canonical form version 3)", () => {
  void it("an approved manifest loads, and its hash is -1000's manifestHash over the same tools (A9)", () => {
    const m = approved();
    assert.deepEqual(parseManifest(serializeManifest(m)), m);
    assert.deepEqual([m.resources, m.resource_templates, m.prompts], [[], [], []], "a kind with no entries is an empty array, present (A8)");
    assert.equal(m.manifest_hash, manifestHash({ canonical_form_version: 3, tools: definitions.map(canonicalInput), resources: [], resource_templates: [], prompts: [] }));
    assert.deepEqual(m.build, { commit: null, distribution_digest: null, signature: null, kid: null, key_valid_from: null, key_valid_to: null });
  });

  void it("a hand-edited tool_hash: manifest_hash no longer recomputes, and the load is refused", () => {
    const m = approved();
    const first = m.tools[0];
    assert.ok(first !== undefined);
    first.tool_hash = first.tool_hash.replace(/^./, (c) => (c === "0" ? "1" : "0"));
    refusedWith(m, /manifest_hash does not recompute/);
  });

  void it("an unknown top-level field is refused", () => {
    refusedWith({ ...approved(), note: "hello" }, /unknown top-level field\(s\): note/);
  });

  void it("canonical_form_version 4, or manifest_version 3, is refused", () => {
    refusedWith({ ...approved(), canonical_form_version: 4 }, /canonical_form_version this implementation does not implement/);
    refusedWith({ ...approved(), manifest_version: 3 }, /manifest_version this implementation does not implement/);
  });

  void it("CSR-WO-2009 §1.2: a version-1 manifest is refused (A10-1), and the refusal names how to regenerate the pins", () => {
    const v1 = { manifest_version: 1, canonical_form_version: 1, generated_at: "2026-09-26T18:37:07.037Z", tools: approved().tools, manifest_hash: "0".repeat(64), build: approved().build };
    assert.throws(() => parseManifest(text(v1)), (err: unknown) => err instanceof ManifestError && err.message === VERSION_1_REFUSED);
    assert.match(VERSION_1_REFUSED, /npm run pin -- approve/);
  });

  void it("CSR-WO-3003 §3: a version-2 manifest is refused (A10-3), whatever its tools, and the refusal names how to re-pin", () => {
    const v2 = { ...approved(), canonical_form_version: 2 };
    assert.throws(() => parseManifest(text(v2)), (err: unknown) => err instanceof ManifestError && err.message === VERSION_2_REFUSED);
    assert.match(VERSION_2_REFUSED, /npm run pin -- approve/);
  });

  void it("CSR-WO-2009 §1.2: a manifest pinning every kind loads, each array sorted by its identity, and the hash is the canonical form's (A9-4's shape)", () => {
    const m = buildManifest({ tools: definitions, ...primitives() }, new Date("2026-12-03T00:00:00Z"));
    assert.deepEqual(parseManifest(serializeManifest(m)), m);
    const p = primitives();
    assert.equal(m.manifest_hash, manifestHash({ canonical_form_version: 3, tools: definitions.map(canonicalInput), resources: p.resources.map(resourceInput), resource_templates: p.resourceTemplates.map(templateInput), prompts: p.prompts.map(promptInput) }));
    assert.ok(m.resources.length >= 2 && m.resource_templates.length >= 1 && m.prompts.length >= 2);
    assert.deepEqual(m.resources.map((e) => e.uri), [...m.resources.map((e) => e.uri)].sort());
  });

  void it("CSR-WO-2009 §1.2: in every array, an entry out of order or an identity twice is refused; an array left out is refused", () => {
    const m = buildManifest({ tools: definitions, ...primitives() }, new Date("2026-12-03T00:00:00Z"));
    for (const array of ["resources", "resource_templates", "prompts"] as const) {
      const entries = m[array] as object[];
      const swapped = { ...m, [array]: [...entries].reverse() };
      refusedWith({ ...swapped, manifest_hash: manifestHashOf(swapped) }, new RegExp(`${array} are not sorted`));
      const twice = { ...m, [array]: [entries[0], ...entries] };
      refusedWith({ ...twice, manifest_hash: manifestHashOf(twice) }, /appears twice/);
      const without: Record<string, unknown> = { ...m };
      delete without[array];
      refusedWith(without, /manifest\.schema\.json/);
    }
  });

  void it("CSR-WO-2009 §1.2: approve refuses two definitions of one identity in a kind", () => {
    const p = primitives();
    assert.throws(() => buildManifest({ tools: [], prompts: [p.prompts[0], p.prompts[0]] as never }), (err: unknown) => err instanceof ManifestError && /two prompt definitions/.test(err.message));
    assert.throws(() => buildManifest({ tools: [], resources: [p.resources[0], p.resources[0]] as never }), (err: unknown) => err instanceof ManifestError && /two resource definitions/.test(err.message));
  });

  void it("tools out of order, or a name twice, is refused (A9)", () => {
    const m = approved();
    const swapped = { ...m, tools: [m.tools[1], m.tools[0], ...m.tools.slice(2)] };
    refusedWith({ ...swapped, manifest_hash: manifestHashOf(swapped as Manifest) }, /not sorted/);
    const twice = { ...m, tools: [m.tools[0], ...m.tools] };
    refusedWith({ ...twice, manifest_hash: manifestHashOf(twice as Manifest) }, /appears twice/);
  });

  void it("WO §5.2: code-point order for an astral name is refused (A9 is UTF-16 order); approve never writes it", () => {
    // U+1F600 is D83D DE00 in UTF-16, so it sorts before U+FB01; code-point order reverses them.
    // Names are ASCII (A5), so the case is built with the entries directly.
    const codePoint = [
      { name: "ﬁ", tool_hash: "a".repeat(64) },
      { name: "\u{1f600}", tool_hash: "b".repeat(64) },
    ];
    refusedWith({ ...approved(), tools: codePoint, manifest_hash: manifestHashOf({ ...approved(), tools: codePoint }) }, /does not match manifest\.schema\.json|not sorted/);
  });

  void it("an extra build slot, a non-null hash-shaped mistake, or a bad generated_at is refused", () => {
    refusedWith({ ...approved(), build: { ...approved().build, extra: null } }, /manifest\.schema\.json/);
    refusedWith({ ...approved(), generated_at: "yesterday" }, /manifest\.schema\.json|RFC 3339/);
    refusedWith({ ...approved(), generated_at: "2026-09-26T00:00:00" }, /RFC 3339/);
    assert.throws(() => parseManifest('{"manifest_version":1,"manifest_version":1}'), ManifestError);
    assert.throws(() => parseManifest("not json"), ManifestError);
  });

  void it("a generated_at the RFC 3339 pattern admits but the calendar does not (month 13) is refused (CSR-WO-2008c)", () => {
    refusedWith({ ...approved(), generated_at: "2026-13-01T00:00:00Z" }, /RFC 3339/);
  });

  void it("WO §3.6 N3: generated_at and build are outside the hash: changing them leaves manifest_hash unchanged and the load valid", () => {
    const m = approved();
    const changed = { ...m, generated_at: "2031-01-01T12:34:56.789+02:00", build: { commit: "c", distribution_digest: "d", signature: null, kid: null, key_valid_from: "2026-01-01T00:00:00Z", key_valid_to: null } };
    const loaded = parseManifest(text(changed));
    console.log(`INVARIANCE manifest_hash before=${m.manifest_hash.slice(0, 12)} after=${loaded.manifest_hash.slice(0, 12)} (generated_at and build changed)`);
    assert.equal(loaded.manifest_hash, m.manifest_hash);
    assert.equal(manifestHashOf(loaded), m.manifest_hash);
  });
});
