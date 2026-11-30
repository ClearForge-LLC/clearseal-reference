// CSR-WO-2012 §1.7: the property-based tests architecture §8 lists for `provenance` ("a key-order
// permutation or a Unicode form that changes the hash → red"), in the style of
// test/pinning/properties.test.ts. The signature covers canonical bytes recomputed from the parsed fields,
// so the wire's key order and white space never matter, and any change to a signed value's bytes, a
// Unicode normalization form or a number's spelling included, changes the verdict.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import fc from "fast-check";

import { ALERT_SCHEMA, type Alert, canonicalBytes, EFFECT_ORDER } from "../../src/provenance/envelope.ts";
import { signMessage } from "../../src/provenance/signer.ts";
import { ProvenanceVerifier, type ProvenanceVerdict } from "../../src/provenance/verify.ts";
import { CHANNEL, entry, fixtureSigner, NOW, SENDER } from "./fixture.ts";

const RUNS = 150;
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const channel = { ...CHANNEL, floor: EFFECT_ORDER[EFFECT_ORDER.length - 1] ?? CHANNEL.floor };

const verify = (wire: Uint8Array): ProvenanceVerdict<Alert> => new ProvenanceVerifier<Alert>({ allowlist: [entry()], audit: () => undefined }).verify(wire, channel, NOW);

const alert = fc.record({ severity: fc.constantFrom(...EFFECT_ORDER), text: fc.string({ unit: "grapheme", maxLength: 40 }) });

/** The value as JSON text with every object's members in a random order and random white space. */
function shuffled(v: unknown, rand: () => number): string {
  const ws = (): string => [" ", "", "\n", "\t"][Math.floor(rand() * 4)] ?? "";
  if (Array.isArray(v)) return `[${v.map((x) => shuffled(x, rand)).join(`,${ws()}`)}]`;
  if (v !== null && typeof v === "object") {
    const entries = Object.entries(v);
    for (let i = entries.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [entries[i], entries[j]] = [entries[j] as [string, unknown], entries[i] as [string, unknown]];
    }
    return `{${ws()}${entries.map(([k, x]) => `${JSON.stringify(k)}${ws()}:${ws()}${shuffled(x, rand)}`).join(`,${ws()}`)}${ws()}}`;
  }
  return JSON.stringify(v);
}

void describe("CSR-WO-2012 provenance properties (architecture §8)", () => {
  void it("property: the verdict is stable under any key order and white space of the wire, and the canonical bytes are the signed ones", async () => {
    await fc.assert(
      fc.asyncProperty(alert, fc.integer(), async (payload, seed) => {
        const wire = await signMessage({ sender_id: SENDER, issued_at: NOW, nonce: "AAAABBBBCCCCDDDD", payload }, fixtureSigner);
        let s = seed;
        const rand = (): number => ((s = (s * 1103515245 + 12345) >>> 0) % 1_000_000) / 1_000_000;
        const parsed = JSON.parse(decoder.decode(wire)) as { envelope: Record<string, unknown> };
        const reordered = encoder.encode(shuffled(parsed, rand));
        const v = verify(reordered);
        assert.equal(v.accepted, true, JSON.stringify(v));
        if (v.accepted) assert.deepEqual(canonicalBytes(v.message, ALERT_SCHEMA), canonicalBytes({ v: 1, sender_id: SENDER, origin_class: "system", key_id: "test-fixture-key", issued_at: NOW, nonce: "AAAABBBBCCCCDDDD", payload }, ALERT_SCHEMA));
      }),
      { numRuns: RUNS },
    );
  });

  void it("property: a Unicode normalization form that changes a signed value's bytes changes the verdict", async () => {
    const composable = fc.string({ unit: fc.constantFrom("é", "ñ", "Å", "ﬁ", "ö", "a", " ", "x"), minLength: 1, maxLength: 12 });
    await fc.assert(
      fc.asyncProperty(composable, fc.constantFrom<"NFD" | "NFKC" | "NFKD">("NFD", "NFKC", "NFKD"), async (text, form) => {
        const other = text.normalize(form);
        fc.pre(other !== text);
        const wire = await signMessage({ sender_id: SENDER, issued_at: NOW, nonce: "AAAABBBBCCCCDDDD", payload: { severity: "info", text } }, fixtureSigner);
        const parsed = JSON.parse(decoder.decode(wire)) as { envelope: { alert: { text: string } } };
        parsed.envelope.alert.text = other;
        const v = verify(encoder.encode(JSON.stringify(parsed)));
        assert.deepEqual(v.accepted ? "accepted" : `${v.gate}/${v.check}`, "signature/bad-signature");
      }),
      { numRuns: RUNS },
    );
  });

  void it("property: a number written in another form is refused, never read as the signed value", async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom((n: number) => `${String(n)}.0`, (n: number) => `${String(n / 1000)}e3`, (n: number) => `${String(n)}e0`), async (spell) => {
        const wire = decoder.decode(await signMessage({ sender_id: SENDER, issued_at: NOW, nonce: "AAAABBBBCCCCDDDD", payload: { severity: "info", text: "x" } }, fixtureSigner));
        const respelled = wire.replace(`"issued_at":${String(NOW)}`, `"issued_at":${spell(NOW)}`);
        assert.notEqual(respelled, wire);
        const v = verify(encoder.encode(respelled));
        assert.deepEqual(v.accepted ? "accepted" : `${v.gate}/${v.check}`, "structure/non-shortest-number");
      }),
      { numRuns: 30 },
    );
  });
});
