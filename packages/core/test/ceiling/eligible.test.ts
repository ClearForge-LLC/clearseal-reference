// CSR-WO-2003 §1.1 (ceiling/RULES.md WIN-1…WIN-4): the ceiling, over every tag the ladder admits as a
// shape. Pure: the 4 rungs × 2 × 2 × 2 booleans, each with its expected answer written out.

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { CAPABILITY_CLASSES, CEILING_READ_FIELDS, GATE_READ_FIELDS } from "../../src/capability/fields.ts";
import { type CeilingInput, windowEligible } from "../../src/ceiling/eligible.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});

/** What the ceiling should say, from the standard's sentence alone. */
function expected(t: CeilingInput): boolean {
  if (!t.elevated) return false; // WIN-3: nothing to lift
  if (t.capability_class === "arbitrary_exec") return false; // WIN-2
  if (t.untrusted_input_facing && t.capability_class === "state_change") return false; // WIN-1: CAP-2
  return true;
}

function every(): CeilingInput[] {
  const out: CeilingInput[] = [];
  for (const capability_class of CAPABILITY_CLASSES) for (const untrusted_input_facing of [false, true]) for (const privacy_sensitive of [false, true]) for (const elevated of [false, true]) out.push({ capability_class, untrusted_input_facing, privacy_sensitive, elevated });
  return out;
}

void describe("CSR-WO-2003 the capability ceiling: windowEligible", () => {
  void it("WIN-1…WIN-3: all 32 tags, each as the standard says", () => {
    const tags = every();
    assert.equal(tags.length, 32);
    const table: string[] = [];
    for (const t of tags) {
      assert.equal(windowEligible(t), expected(t), JSON.stringify(t));
      table.push(`| ${t.capability_class} | ${String(t.untrusted_input_facing)} | ${String(t.privacy_sensitive)} | ${String(t.elevated)} | ${windowEligible(t) ? "eligible" : "—"} |`);
    }
    assert.equal(tags.filter(windowEligible).length, 10, "elevated: read_only and owned_state on either flag (4 + 4), and trusted-facing state_change (2), each times privacy_sensitive");
    pastes.push(`CEILING\n| class | untrusted | privacy | elevated | window |\n|---|---|---|---|---|\n${table.join("\n")}`);
  });

  void it("WIN-1: an untrusted-facing state_change tool is above the ceiling, elevated or not", () => {
    assert.equal(windowEligible({ capability_class: "state_change", untrusted_input_facing: true, privacy_sensitive: false, elevated: true }), false);
  });

  void it("WIN-2: arbitrary_exec is never eligible, trusted-facing and elevated included", () => {
    assert.equal(windowEligible({ capability_class: "arbitrary_exec", untrusted_input_facing: false, privacy_sensitive: false, elevated: true }), false);
    assert.equal(windowEligible({ capability_class: "arbitrary_exec", untrusted_input_facing: true, privacy_sensitive: false, elevated: true }), false);
  });

  void it("WIN-3: a tool that is not elevated is never eligible", () => {
    for (const t of every().filter((x) => !x.elevated)) assert.equal(windowEligible(t), false, JSON.stringify(t));
    assert.equal(windowEligible({ capability_class: "state_change", untrusted_input_facing: false, privacy_sensitive: false, elevated: true }), true, "the trusted elevated state_change tool is the one below the ceiling");
  });

  void it("WIN-4: eligibility reads only CEILING_READ_FIELDS, each a gate-read field", () => {
    for (const t of every()) {
      const read = new Set<string>();
      const watched = new Proxy({ ...t, scope: "s", recoverability_basis: null, containment_domain: null, name: "n", description: "d", input_schema: {} }, {
        get(target, key, receiver) {
          if (typeof key === "string") read.add(key);
          return Reflect.get(target, key, receiver) as unknown;
        },
      });
      windowEligible(watched);
      for (const k of read) assert.ok(CEILING_READ_FIELDS.includes(k as (typeof CEILING_READ_FIELDS)[number]), `read ${k}`);
    }
    assert.deepEqual(CEILING_READ_FIELDS.filter((f) => !GATE_READ_FIELDS.includes(f)), []);
  });
});
