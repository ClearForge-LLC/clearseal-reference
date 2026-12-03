// CSR-WO-2009 §3: property tests over the new hashed objects and the template matcher, in the style of
// properties.test.ts. Every canonical-form input a property generates is also sent through the Python
// oracle, so agreement is two implementations agreeing (N3).
//
//   1. A resource's, a template's and a prompt's canonical bytes are stable under key reordering
//      (members, variables, and the order the arguments are given in).
//   2. A change to any hashed field changes the hash (or is refused): no field is outside the bytes.
//   3. The template matcher never accepts a URI whose re-expansion from the extracted values differs
//      from the input.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import fc from "fast-check";

import { agreement, oracleAnswers, typescriptAnswer, type Request, type Result } from "./harness.ts";
import { decodeValue, expandValue, matchShape, parseTemplate } from "../../src/transport/primitives.ts";

const RUNS = 200;

function crossCheck(label: string, requests: readonly Request[]): void {
  const oracle = oracleAnswers(requests);
  const mismatches = requests.filter((r, i) => agreement(typescriptAnswer(r)) !== agreement(oracle[i] as Result));
  assert.deepEqual(mismatches.slice(0, 3).map((r) => JSON.stringify(r).slice(0, 300)), [], `${label}: ${String(mismatches.length)} disagreement(s) with the oracle`);
  console.log(`PROPERTY ${label}: ${String(requests.length)} inputs, ${String(oracle.filter((o) => o.ok).length)} canonical, ${String(mismatches.length)} mismatches`);
}

/** The object with its members (and those of every nested object) in an order the seed picks. */
function shuffled(v: unknown, seed: number): unknown {
  let a = seed >>> 0;
  const rand = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const walk = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(walk);
    if (x === null || typeof x !== "object") return x;
    const entries = Object.entries(x);
    for (let i = entries.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [entries[i], entries[j]] = [entries[j] as [string, unknown], entries[i] as [string, unknown]];
    }
    return Object.fromEntries(entries.map(([k, y]) => [k, walk(y)]));
  };
  return walk(v);
}

const name = fc.stringMatching(/^[a-z0-9][a-z0-9._-]{0,20}$/);
const varName = fc.stringMatching(/^[A-Za-z0-9_]{1,12}$/);
const text = fc.string({ maxLength: 20 });
const tagArb = fc.record({
  capability_class: fc.constantFrom("read_only", "owned_state", "state_change", "arbitrary_exec"),
  untrusted_input_facing: fc.boolean(),
  scope: text,
  privacy_sensitive: fc.boolean(),
  recoverability_basis: fc.option(text, { nil: null }),
  elevated: fc.boolean(),
  containment_domain: fc.option(fc.array(text, { maxLength: 3 }), { nil: null }),
});
const mime = fc.constantFrom("text/plain", "application/json", "image/png");
const resource = fc.record({ uri: fc.stringMatching(/^test:\/\/[a-z0-9/._-]{1,30}$/), name, description: text, mime_type: mime }).chain((r) => tagArb.map((t) => ({ ...r, ...t })));
const variables = fc.dictionary(varName, fc.record({ pattern: fc.constantFrom("[0-9]+", ".*", "[a-z]{1,4}", "ab|cd"), max_length: fc.integer({ min: 1, max: 2048 }) }), { minKeys: 1, maxKeys: 4 });
const template = fc.record({ uri_template: fc.constant("test://t/{x}"), name, description: text, mime_type: mime, variables }).chain((r) => tagArb.map((t) => ({ ...r, ...t })));
const args = fc.uniqueArray(fc.record({ name: varName, description: text, required: fc.boolean() }), { selector: (a) => a.name, maxLength: 4 });
const prompt = fc.record({ name, description: text, arguments: args }).chain((r) => tagArb.map((t) => ({ ...r, ...t })));

const KINDS = [
  ["resource", resource],
  ["resource_template", template],
  ["prompt", prompt],
] as const;

const bytesOf = (r: Request): string => agreement(typescriptAnswer(r));

void describe("CSR-WO-2009 §3: property tests on A11–A13 and the template matcher", () => {
  for (const [kind, arb] of KINDS) {
    void it(`${kind}: canonical bytes are stable under key reordering, and the argument order given carries no meaning`, () => {
      const requests: Request[] = [];
      fc.assert(
        fc.property(arb, fc.integer(), fc.integer(), (value, s1, s2) => {
          const a: Request = { kind, input: shuffled(value, s1) };
          const reordered = shuffled(value, s2) as Record<string, unknown>;
          if (Array.isArray(reordered["arguments"])) reordered["arguments"] = [...(reordered["arguments"] as unknown[])].reverse();
          const b: Request = { kind, input: reordered };
          assert.equal(bytesOf(a), bytesOf(b));
          requests.push(a, b);
        }),
        { numRuns: RUNS },
      );
      crossCheck(`${kind} key order`, requests);
    });

    void it(`${kind}: a change to any hashed field changes the hash, or is refused`, () => {
      const requests: Request[] = [];
      fc.assert(
        fc.property(arb, (value) => {
          const base: Request = { kind, input: value };
          const before = bytesOf(base);
          if (before === "refused") return;
          for (const field of Object.keys(value)) {
            const changed = { ...value } as Record<string, unknown>;
            const v = changed[field];
            changed[field] = typeof v === "boolean" ? !v : typeof v === "string" ? `${v}z` : typeof v === "number" ? v + 1 : field === "variables" ? { ...(v as object), zz: { pattern: "z", max_length: 1 } } : field === "arguments" ? [...(v as object[]), { name: "zz_extra", description: "", required: true }] : field === "containment_domain" ? (v === null ? [] : null) : field === "recoverability_basis" ? (v === null ? "z" : null) : v;
            const r: Request = { kind, input: changed };
            assert.notEqual(bytesOf(r), before, `${kind}.${field}`);
            requests.push(r);
          }
          requests.push(base);
        }),
        { numRuns: RUNS / 2 },
      );
      crossCheck(`${kind} field change`, requests);
    });
  }

  void it("the matcher never accepts a URI whose re-expansion from its extracted values differs from the input", () => {
    const LIT = ["/", "-", ".", "_", "~", "%2F", "/b/", "a", "x.y", "="];
    const VALUE = fc.string({ unit: fc.constantFrom("a", "1", "/", "%", "-", ".", "~", "\\", "é", " ", "=", "\u0000", "b"), maxLength: 6 });
    const NOISE = ["%2f", "%41", "%C0%AF", "%", "/", "..", "%25", "-", "a", "é"];
    let accepted = 0;
    let tried = 0;
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...LIT), { minLength: 1, maxLength: 3 }), fc.boolean(), fc.array(VALUE, { minLength: 3, maxLength: 3 }), fc.option(fc.tuple(fc.nat(), fc.constantFrom(...NOISE)), { nil: undefined }), (lits, endsWithVariable, vals, noise) => {
        const names = lits.map((_, i) => `v${String(i)}`);
        let t = "test://a/";
        names.forEach((n, i) => {
          t += `{${n}}${i < lits.length - 1 || !endsWithVariable ? (lits[i] ?? "") : ""}`;
        });
        const parsed = parseTemplate(t, names);
        // A URI made by expanding values into the template, then perhaps disturbed at one point.
        let uri = parsed.literals[0] ?? "";
        parsed.names.forEach((_, i) => {
          uri += expandValue(vals[i] ?? "") + (parsed.literals[i + 1] ?? "");
        });
        if (noise !== undefined) {
          const at = 9 + (noise[0] % Math.max(1, uri.length - 8));
          uri = uri.slice(0, at) + noise[1] + uri.slice(at);
        }
        tried++;
        const raw = matchShape(parsed, uri);
        if (raw === undefined) return;
        const values = raw.map(decodeValue);
        if (values.some((v) => v === undefined)) return;
        let again = parsed.literals[0] ?? "";
        values.forEach((v, i) => {
          again += expandValue(v as string) + (parsed.literals[i + 1] ?? "");
        });
        assert.equal(again, uri, `${t} accepted ${uri}`);
        accepted++;
      }),
      { numRuns: RUNS * 10 },
    );
    console.log(`PROPERTY matcher: ${String(tried)} URIs tried, ${String(accepted)} accepted and decoded, each re-expanding to itself`);
    assert.ok(accepted > RUNS, "the generator reaches accepted URIs");
  });

  void it("decodeValue accepts exactly one spelling of each value: the expansion of it", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 16 }), (v) => {
        if (/[\uD800-\uDFFF]/.test(v) && !v.isWellFormed()) return;
        assert.equal(decodeValue(expandValue(v)), v);
        // Lower-case escapes are a second spelling of the same value, and refused.
        const lower = expandValue(v).replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase());
        assert.equal(decodeValue(lower), lower === expandValue(v) ? v : undefined);
      }),
      { numRuns: RUNS * 5 },
    );
  });
});
