// CSR-WO-2003 §1.5 (ceiling/RULES.md WIN-7, WIN-8): the window policy's exact schema, and its checks
// against the manifest's names and the gate's admission. Every refusal names what it refuses.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, it } from "node:test";

import { checkPolicyPinned, parseWindowPolicy, WindowPolicyError, windowableTools } from "../../src/ceiling/policy.ts";
import { buildManifest, serializeManifest } from "../../src/pinning/manifest.ts";
import { PinGate } from "../../src/pinning/gate.ts";
import { windowTools } from "./harness.ts";

const pastes: string[] = [];
after(() => {
  console.log(pastes.join("\n"));
});

const GOOD = { v: 1, max_seconds: 3600, idle_seconds: 900, principals: ["agent-a"], tools: ["deploy"] };

function refused(text: string, message: RegExp, label: string): void {
  assert.throws(() => parseWindowPolicy(text), (err: unknown) => err instanceof WindowPolicyError && message.test(err.message), label);
  try {
    parseWindowPolicy(text);
  } catch (err) {
    pastes.push(`POLICY ${label} → ${(err as Error).message}`);
  }
}

const with_ = (over: Record<string, unknown>, drop: string[] = []): string => {
  const o: Record<string, unknown> = { ...GOOD, ...over };
  for (const k of drop) Reflect.deleteProperty(o, k);
  return JSON.stringify(o);
};

void describe("CSR-WO-2003 the window policy", () => {
  void it("WIN-7: the example shape parses, and a long max_seconds is accepted: the core sets no cap", () => {
    const p = parseWindowPolicy(JSON.stringify(GOOD));
    assert.deepEqual({ ...p, principals: [...p.principals], tools: [...p.tools] }, { v: 1, maxSeconds: 3600, idleSeconds: 900, principals: ["agent-a"], tools: ["deploy"] });
    assert.equal(parseWindowPolicy(with_({ max_seconds: 30 * 86_400 })).maxSeconds, 2_592_000);
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.tools) && Object.isFrozen(p.principals));
  });

  void it("WIN-7: exact keys: an unknown key, or a missing one, refuses", () => {
    refused(with_({ extra: true }), /keys it may not: "extra"/, "unknown key");
    refused(with_({}, ["idle_seconds"]), /lacks idle_seconds/, "missing key");
    refused("[]", /must be a JSON object/, "not an object");
    refused('{"v":1,"v":1}', /not strict JSON \(duplicate-key\)/, "duplicate key");
  });

  void it("WIN-7: v must be 1", () => {
    refused(with_({ v: 2 }), /v must be 1/, "v 2");
    refused(with_({ v: "1" }), /v must be 1/, "v as a string");
  });

  void it("WIN-7: lengths are positive safe integers", () => {
    for (const bad of [0, -1, 1.5, "60", 2 ** 53, null]) refused(with_({ max_seconds: bad }), /max_seconds must be a whole number of seconds, at least 1/, `max_seconds ${JSON.stringify(bad)}`);
    refused(with_({ idle_seconds: 0 }), /idle_seconds must be a whole number of seconds, at least 1/, "idle_seconds 0");
  });

  void it("WIN-7: idle_seconds is at most max_seconds", () => {
    refused(with_({ idle_seconds: 3601 }), /idle_seconds must be at most its max_seconds/, "idle over max");
    assert.equal(parseWindowPolicy(with_({ idle_seconds: 3600 })).idleSeconds, 3600, "equal is allowed");
  });

  void it("WIN-7: principals and tools are non-empty lists of names", () => {
    refused(with_({ principals: [] }), /principals must be a non-empty list/, "empty principals");
    refused(with_({ tools: [] }), /tools must be a non-empty list/, "empty tools");
    refused(with_({ principals: "agent-a" }), /principals must be a non-empty list/, "principals as a string");
    refused(with_({ principals: [7] }), /principals must list strings/, "a principal that is a number");
    refused(with_({ principals: ["agent a"] }), /not a principal name/, "a principal with a space");
    refused(with_({ tools: [""] }), /not a tool name/, "an empty tool name");
    refused(with_({ tools: ["t".repeat(129)] }), /not a tool name/, "a tool name over 128 characters");
    refused(with_({ principals: Array.from({ length: 1_001 }, (_, i) => `agent-${String(i)}`) }), /principals lists at most 1000 names/, "1,001 principals");
  });

  void it("WIN-7: no wildcard, anywhere in a principal or a tool", () => {
    refused(with_({ principals: ["*"] }), /no wildcard/, "wildcard principal");
    refused(with_({ principals: ["agent-*"] }), /no wildcard/, "wildcard in a principal");
    refused(with_({ tools: ["*"] }), /no wildcard/, "wildcard tool");
  });

  void it("WIN-7: no duplicate; principals compared as identities", () => {
    refused(with_({ tools: ["deploy", "deploy"] }), /lists "deploy" twice/, "duplicate tool");
    refused(with_({ principals: ["agent-a", "agent-a"] }), /twice \(compared as identities\)/, "duplicate principal");
    refused(with_({ principals: ["agent-a", "AGENT-A"] }), /twice \(compared as identities\)/, "a case alias");
    refused(with_({ principals: ["agent-a", "agent-a\u200B"] }), /twice \(compared as identities\)/, "a zero-width alias");
  });

  void it("the shipped example policy (pins/window-policy.example.json) parses, with fake-looking principals", () => {
    const p = parseWindowPolicy(readFileSync(new URL("../../../../pins/window-policy.example.json", import.meta.url), "utf8"));
    assert.deepEqual([p.maxSeconds, p.idleSeconds], [3600, 900]);
    for (const principal of p.principals) assert.match(principal, /NOT-REAL/);
  });

  const tools = windowTools([]);
  const gate = PinGate.load(serializeManifest(buildManifest(tools)));

  void it("WIN-8: a listed tool the manifest does not pin refuses, naming it", () => {
    assert.throws(() => checkPolicyPinned(parseWindowPolicy(with_({ tools: ["deploy", "nope"] })), gate.pinnedNames()), /lists "nope", which the approved manifest does not pin/);
    checkPolicyPinned(parseWindowPolicy(JSON.stringify(GOOD)), gate.pinnedNames());
  });

  void it("WIN-8: a listed tool above the ceiling refuses, naming it; so does one the gate did not admit", () => {
    const admitted = gate.admit(tools).admitted;
    for (const name of ["publish", "contained", "read"]) assert.throws(() => windowableTools(parseWindowPolicy(with_({ tools: [name] })), admitted), new RegExp(`lists "${name}", which no window may cover`), name);
    assert.throws(() => windowableTools(parseWindowPolicy(with_({ tools: ["deploy"] })), admitted.filter((t) => t.name !== "deploy")), /lists "deploy", which the pin gate did not admit/);
    assert.deepEqual([...windowableTools(parseWindowPolicy(with_({ tools: ["deploy", "restart"] })), admitted)], ["deploy", "restart"]);
  });
});
