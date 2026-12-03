// CSR-WO-1000 §1.5: the TypeScript canonicalizer against the committed vectors, which the Python
// oracle generated (N3). The canonicalizer never writes the file; CI regenerates it from the
// oracle and fails on any difference.
//
// CSR-WO-2009 §1.3: version 2's vectors are canonical-v2.json. Version 1's file is frozen: no code
// writes it any more, and every vector of it that is not a manifest must hold, byte for byte, in
// version 2. That is how "tool hashes do not move" is checked against bytes the version-2 code did
// not produce.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { CANONICAL_FORM_VERSION } from "../../src/pinning/canonical.ts";
import { agreement, oracleAnswers, typescriptAnswer, type Request } from "./harness.ts";

type Vector = Request & { id: string; rule: string; expect: "canonical" | "refuse"; canonical_hex?: string; sha256?: string };

type VectorFile = { canonical_form_version: number; vectors: Vector[] };
const read = (name: string): VectorFile => JSON.parse(readFileSync(new URL(`../vectors/${name}`, import.meta.url), "utf8")) as VectorFile;
const file = read("canonical-v2.json");
const frozenV1 = read("canonical-v1.json");

void describe("the canonical-form vectors (docs/canonical-form.md A1–A13)", () => {
  void it("the file is version 2 and holds a vector for every rule", () => {
    assert.equal(file.canonical_form_version, CANONICAL_FORM_VERSION);
    assert.equal(CANONICAL_FORM_VERSION, 2);
    const rules = new Set(file.vectors.map((v) => v.rule));
    assert.deepEqual([...rules].sort(), ["A1", "A10", "A11", "A12", "A13", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9"]);
  });

  void it("CSR-WO-2009 §1.3: every version-1 vector that is not a manifest holds byte for byte in version 2, so no tool hash moved", () => {
    assert.equal(frozenV1.canonical_form_version, 1);
    const v2 = new Map(file.vectors.map((v) => [v.id, v]));
    const kept = frozenV1.vectors.filter((v) => v.kind !== "manifest");
    const moved = kept.filter((v) => {
      const now = v2.get(v.id);
      // The same vector, whole: input, expectation, bytes and hash. Each v2 vector is also run against
      // the code below, so this pins the code to version 1's tool bytes too.
      return now === undefined || JSON.stringify(now) !== JSON.stringify(v);
    });
    const tools = kept.filter((v) => v.kind === "tool" && v.expect === "canonical").length;
    console.log(`TOOL-HASHES ${String(kept.length)} version-1 vectors that are not manifests, ${String(tools)} of them tool hashes; moved: ${String(moved.length)}`);
    assert.deepEqual(moved.map((v) => v.id), []);
    assert.ok(tools >= 3);
  });

  void it("CSR-WO-2009 §1.3: only manifest-level vectors changed, and each is listed", () => {
    const v1 = new Map(frozenV1.vectors.map((v) => [v.id, v]));
    const changed = file.vectors.filter((v) => v1.has(v.id) && JSON.stringify(v1.get(v.id)) !== JSON.stringify(v)).map((v) => `${v.id}:${v.kind}`);
    assert.deepEqual(changed, ["A9-2:manifest", "A9-3:manifest", "A10-1:manifest", "A10-2:manifest"]);
  });

  for (const v of file.vectors) {
    void it(`${v.id} (${v.rule}, ${v.kind}): ${v.expect}`, () => {
      const got = typescriptAnswer(v);
      if (v.expect === "refuse") assert.equal(got.ok, false, `${v.id} must be refused`);
      else assert.deepEqual(got, { ok: true, hex: v.canonical_hex, sha256: v.sha256 });
    });
  }

  void it("the oracle, run now, agrees with the file on every vector", () => {
    const answers = oracleAnswers(file.vectors);
    const disagreements = file.vectors.filter((v, i) => agreement(answers[i] ?? { ok: false, rule: "none" }) !== (v.expect === "refuse" ? "refused" : `bytes ${v.canonical_hex ?? ""}`));
    console.log(`VECTORS ${String(file.vectors.length)} vectors; oracle disagreements: ${String(disagreements.length)}`);
    assert.deepEqual(disagreements.map((v) => v.id), []);
  });
});
