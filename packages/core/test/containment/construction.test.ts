// CSR-WO-1002 §1.1, §1.4, §3.2: construction refusals. The domain is parsed from the gate's frozen
// snapshot; a malformed or non-canonical entry, and any arbitrary_exec definition under the default
// flag, stop the registry from being built, naming the tool and the entry.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DomainError, EMPTY_DOMAIN, parseDomain } from "../../src/containment/domain.ts";
import * as canonicalModule from "../../src/pinning/canonical.ts";
import type { CapabilityTag, PinnableTool } from "../../src/pinning/manifest.ts";
import { ContainmentConstructionError, execToolsForbiddenFromEnv } from "../../src/pinning/registry.ts";
import { SystemdBinding, SystemdUnavailable } from "../../src/containment/systemd.ts";
import { DEFAULT_LIMITS } from "../../src/transport/config.ts";
import { compileSchema } from "../../src/transport/schema.ts";
import { pinForTest } from "../fixtures/pin.ts";
import { tag } from "../fixtures/tools.ts";

const rows: string[] = [];
// Whether the real systemd binding opens here (SYS-2, SYS-3), by its own start checks: where it does not, an svc:
// entry refuses construction, and the tests below assert that refusal (R2).
const OPENS = ((): boolean => {
  try {
    SystemdBinding.open();
    return true;
  } catch (err) {
    if (err instanceof SystemdUnavailable) return false;
    throw err;
  }
})();
const tool = (overrides: Partial<CapabilityTag>): PinnableTool => ({ name: "t", description: "", inputSchema: { type: "object" }, handler: () => Promise.resolve({ content: [] }), capability: tag("t", overrides) });
const build = (overrides: Partial<CapabilityTag>, extra: { execToolsForbidden?: boolean } = {}) => pinForTest([tool(overrides)], compileSchema, DEFAULT_LIMITS, true, extra);
const refusedAt = (label: string, overrides: Partial<CapabilityTag>, why: RegExp, extra: { execToolsForbidden?: boolean } = {}): void => {
  let caught: unknown;
  try {
    build(overrides, extra);
  } catch (err) {
    caught = err;
  }
  assert.ok(caught instanceof ContainmentConstructionError, `${label}: ${String(caught)}`);
  assert.match(caught.message, why, label);
  rows.push(`| ${label} | \`${JSON.stringify(overrides.containment_domain ?? null)}\`${overrides.capability_class === undefined ? "" : ` (${overrides.capability_class})`} | ${caught.message} |`);
};

void describe("construction refusals (WO §3.2)", () => {
  void it("malformed entries are refused, naming the tool and the entry", () => {
    refusedAt("unknown scheme", { containment_domain: ["file:/tmp/x"] }, /tool "t": "file:\/tmp\/x": an unknown scheme/);
    refusedAt("relative path", { containment_domain: ["fs:data/notes"] }, /must be an absolute path/);
    refusedAt("path not normalized (..)", { containment_domain: ["fs:/tmp/a/../b"] }, /must be normalized/);
    refusedAt("path with a trailing slash", { containment_domain: ["fs:/tmp/a/"] }, /must be normalized/);
    refusedAt("the whole file system", { containment_domain: ["fs:/"] }, /whole file system/);
    refusedAt("host with a path", { containment_domain: ["host:example.invalid/api"] }, /lower-case name/);
    refusedAt("host with a scheme", { containment_domain: ["host:https://example.invalid"] }, /lower-case name|port/);
    refusedAt("host in upper case", { containment_domain: ["host:Example.invalid"] }, /lower-case name/);
    refusedAt("host as an address", { containment_domain: ["host:127.0.0.1"] }, /never an address/);
    refusedAt("port with a leading zero", { containment_domain: ["host:example.invalid:0443"] }, /leading zero/);
  });

  void it("CSR-WO-3003 §3: a service outside the unit-name grammar cannot be pinned (A14), and the domain parser refuses it too", () => {
    assert.throws(() => build({ containment_domain: ["svc:Mail Queue"] }), /A14: an svc: entry outside the unit-name grammar/);
    assert.throws(() => parseDomain(["svc:Mail Queue"]), (err: unknown) => err instanceof DomainError && /a service name is one systemd service by the canonical form's grammar \(A14\)/.test(err.message));
  });

  void it("arbitrary_exec is refused a domain, and refused outright under the default flag (N7)", () => {
    refusedAt("arbitrary_exec with a domain", { capability_class: "arbitrary_exec", containment_domain: ["fs:/tmp/x"] }, /refused a containment domain/, { execToolsForbidden: false });
    refusedAt("arbitrary_exec at all (default flag)", { capability_class: "arbitrary_exec" }, /EXEC_TOOLS_FORBIDDEN/);
    assert.equal(build({ capability_class: "arbitrary_exec" }, { execToolsForbidden: false }).get("t")?.definition.name, "t", "with the flag off and no domain it registers");
    assert.equal(execToolsForbiddenFromEnv({}), true);
    assert.equal(execToolsForbiddenFromEnv({ EXEC_TOOLS_FORBIDDEN: "0" }), true);
    assert.equal(execToolsForbiddenFromEnv({ EXEC_TOOLS_FORBIDDEN: "false" }), false);
  });

  void it("a non-canonical list (unsorted or duplicated) is refused by the parser; A7 canonicalizes a definition's list before the registry sees it", () => {
    assert.throws(() => parseDomain(["fs:/tmp/b", "fs:/tmp/a"]), (e: unknown) => e instanceof DomainError && /out of order/.test(e.message));
    assert.throws(() => parseDomain(["fs:/tmp/a", "fs:/tmp/a"]), (e: unknown) => e instanceof DomainError && /appears twice/.test(e.message));
    rows.push("| unsorted list (parser) | `[\"fs:/tmp/b\",\"fs:/tmp/a\"]` | \"fs:/tmp/a\" is out of order: the domain is not canonical (A7) |");
    rows.push("| duplicated list (parser) | `[\"fs:/tmp/a\",\"fs:/tmp/a\"]` | \"fs:/tmp/a\" appears twice: the domain is not canonical (A7) |");
    const registry = build({ containment_domain: ["fs:/tmp/b", "fs:/tmp/a", "fs:/tmp/a"] });
    assert.ok(registry.get("t") !== undefined, "through the gate, the frozen snapshot is already sorted and deduplicated by A7");
  });

  void it("well-formed domains of all three schemes register", () => {
    const domains = ["fs:/tmp/clearseal-reach/notes", "host:status.example.invalid:443", "host:api.example.invalid"];
    if (OPENS) {
      assert.ok(build({ containment_domain: [...domains, "svc:mail-queue.service"] }).get("t") !== undefined);
    } else {
      // SYS-2: where the systemd binding cannot open, an svc: entry refuses construction; the other two register.
      assert.throws(() => build({ containment_domain: [...domains, "svc:mail-queue.service"] }), /systemd binding cannot open/);
      assert.ok(build({ containment_domain: domains }).get("t") !== undefined);
    }
    console.log(`CONSTRUCTION-REFUSALS\n| Case | Domain | Refusal |\n|---|---|---|\n${rows.join("\n")}`);
  });
});

void describe("CSR-WO-3003 R1: an svc: entry is one service; a domain is frozen to its leaves", () => {
  void it("A14 (R1): an svc: entry names exactly one .service unit: each of the ten other unit types is refused by the canonical form and by the domain parser", () => {
    const others = ["slice", "target", "scope", "socket", "timer", "mount", "path", "device", "swap", "automount"];
    for (const type of others) {
      const entry = `svc:x.${type}`;
      assert.throws(() => build({ containment_domain: [entry] }), /A14: an svc: entry outside the unit-name grammar/, entry);
      assert.throws(() => parseDomain([entry]), (err: unknown) => err instanceof DomainError && /exactly one systemd service|one systemd service by the canonical form's grammar/.test(err.message), entry);
    }
    assert.deepEqual(parseDomain(["svc:x.service"]).services, ["x.service"]);
    // The grammar's pattern is no object another module can hold: RegExp.prototype.compile would rewrite it.
    assert.equal(Object.hasOwn(canonicalModule, "UNIT_NAME"), false, "the pattern is module-private; isUnitName is the way in");
    // A .service instance passes the grammar everywhere; only where the binding opens is it served (SYS-2).
    assert.deepEqual(parseDomain(["svc:x@inst_1.service"]).services, ["x@inst_1.service"]);
    const served = (): void => {
      build({ capability_class: "state_change", containment_domain: ["svc:x@inst_1.service"] });
    };
    if (OPENS) assert.doesNotThrow(served);
    else assert.throws(served, /the systemd binding cannot open/, "where the binding cannot open, it refuses the entry, never the grammar");
  });

  void it("R1: the empty domain and every parsed domain are frozen to their leaves: a push into services, fs, hosts or entries throws, and a host entry cannot be rewritten", () => {
    const parsed = parseDomain(["fs:/srv/notes", "host:status.example.invalid:443", "svc:web.service"]);
    for (const [label, d] of [["EMPTY_DOMAIN", EMPTY_DOMAIN], ["parsed", parsed]] as const) {
      for (const field of ["services", "fs", "hosts", "entries"] as const) {
        const list = d[field] as unknown[];
        assert.ok(Object.isFrozen(list), `${label}.${field} is frozen`);
        assert.throws(() => list.push("svc:evil.service"), TypeError, `${label}.${field}`);
      }
    }
    assert.deepEqual([EMPTY_DOMAIN.services, EMPTY_DOMAIN.fs, EMPTY_DOMAIN.hosts, EMPTY_DOMAIN.entries], [[], [], [], []]);
    const host = parsed.hosts[0] as { host: string; port: number | undefined };
    assert.ok(Object.isFrozen(host));
    assert.throws(() => {
      host.host = "evil.example.invalid";
    }, TypeError);
  });
});
