// CSR-WO-2017 §1.1 item 2 (audit/RULES.md AU-26): every event name the core emits is in the event table, read
// from the source by the TypeScript parser (emitters.ts says why a scan and not a registry, and what closes it).

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { EVENTS } from "../../src/audit/policy.ts";
import { scanSources, scanText } from "./emitters.ts";

/** The names a regex over the same files missed (FEEDBACK §0): the scan must keep finding them. */
const CALIBRATION = ["audit-resumed", "tool-call", "resource-read", "prompt-get", "client-disconnect", "handler-timeout"];

/** Spreads of a variable the scan cannot read through, and the keys each carries (resolved by hand, FEEDBACK §0). A
 *  new one is a finding until it is resolved here. `target.subject` is dispatch's subject, whose keys depend on the
 *  row (`{tool}` for a tool-call, `{method, resource}`, `{method, template, uri}` or `{method, prompt}` for the others),
 *  so it is resolved to no keys here: every event that spreads it lists its subject's keys (TOOL_FIELDS,
 *  PRIMITIVE_FIELDS), and the dispatch tests assert those rows. */
const OPAQUE: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "target.subject": [],
  who: ["sender", "kid"],
  fields: ["principal", "window", "policy"],
  r: ["fromSeq", "unanchored"],
  recorded: ["shown"],
  "sinkRedacted(r.sink, target.values, (inResponses ??= responseMatcher(inputResponsesGiven)), ctx)": ["sinkDigest", "sinkLength", "variables"],
});

/** What is wrong with a scan, against the table: every problem by name. */
function problems(scan: ReturnType<typeof scanText>): string[] {
  const out = [...scan.findings];
  for (const e of scan.emits) {
    for (const name of e.names) {
      if (!Object.hasOwn(EVENTS, name)) {
        out.push(`${e.file}:${String(e.line)}: ${name} is not in the event table`);
        continue;
      }
      const rule = EVENTS[name];
      const keys = [...e.keys];
      for (const o of e.opaque) {
        const resolved = OPAQUE[o];
        if (resolved === undefined) out.push(`${e.file}:${String(e.line)}: ${name} spreads ${o}, which the scan cannot read: resolve it in OPAQUE`);
        else keys.push(...resolved);
      }
      for (const k of new Set(keys)) {
        // principal is the column for every rule but node's; a node row's fields have no principal.
        if (k === "principal" ? rule?.principal === "node" : rule === undefined || !Object.hasOwn(rule.fields, k)) out.push(`${e.file}:${String(e.line)}: ${name} passes ${k}, which the table does not list for it`);
      }
    }
  }
  return out;
}

void describe("CSR-WO-2017 §1.1: the table is the contract for every core event (AU-26)", () => {
  void it("AU-26: every event name the core emits is in the table", () => {
    const scan = scanSources();
    const names = new Set(scan.emits.flatMap((e) => e.names));
    for (const n of CALIBRATION) assert.ok(names.has(n), `the scan finds ${n}`);
    assert.ok(names.size >= 60, `the scan finds every name (${String(names.size)})`);
    assert.deepEqual(problems(scan), []);
    // No event of the core is written as unlisted, and none is attributed to nobody.
    assert.deepEqual([...names].filter((n) => !Object.hasOwn(EVENTS, n)), []);
  });

  void it("the scan can fail: an unlisted name, a computed name, a seam under a new name, an unlisted field, an unread spread", () => {
    const planted = scanText(
      "planted.ts",
      `
      function emit(audit: (event: string, fields: Record<string, string>) => void, x: string, extra: Record<string, string>) {
        audit("window-opened", { window: "w1", colour: "red" });
        audit("planted-unlisted-event", {});
        audit(\`window-\${x}\`, {});
        audit(x === "a" ? "window-closed" : "planted-other", {});
        audit("window-expired", { ...extra });
      }
      const log = (event: string, fields: object): void => void [event, fields];
      `,
    );
    const found = problems(planted);
    assert.ok(found.some((p) => p.includes("planted-unlisted-event is not in the event table")), found.join("\n"));
    assert.ok(found.some((p) => p.includes("planted-other is not in the event table")), found.join("\n"));
    assert.ok(found.some((p) => p.includes("names its event by a computed value")), found.join("\n"));
    assert.ok(found.some((p) => p.includes("as log is not a known seam")), found.join("\n"));
    assert.ok(found.some((p) => p.includes("window-opened passes colour")), found.join("\n"));
    assert.ok(found.some((p) => p.includes("spreads extra")), found.join("\n"));
  });

  void it("the scan passes an event through a seam's own parameter, and reads a `row` union and a `#event` wrapper's fields", () => {
    const planted = scanText(
      "planted.ts",
      `
      interface Target { row: "tool-call" | "planted-row" }
      class Book {
        #event(event: string, e: object, fields: Record<string, string> = {}): void { this.onEvent(event, { window: String(e), ...fields }); }
        onEvent(event: string, fields: Record<string, string>): void { void [event, fields]; }
        go(t: Target): void { this.#event("window-expired", this, { phase: "proposal", planted: "x" }); audit(t.row, {}); }
      }
      `,
    );
    assert.deepEqual(planted.findings, []);
    const found = problems(planted);
    assert.ok(found.some((p) => p.includes("planted-row is not in the event table")), found.join("\n"));
    assert.ok(found.some((p) => p.includes("window-expired passes planted")), found.join("\n"));
    assert.ok(!found.some((p) => p.includes("window-expired passes window")), found.join("\n"));
  });
});
