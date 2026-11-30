// CSR-WO-2012: the red team's lows on provenance (provenance/RULES.md PV-3, PV-4, PV-6, PV-7). Each test
// is the repro of one item, failing on 0840823 and passing after.

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";

import { AllowlistError, loadAllowlist, type ProvenanceKeyData } from "../../src/provenance/allowlist.ts";
import { ALERT_SCHEMA, type Alert, type PayloadSchema } from "../../src/provenance/envelope.ts";
import { type MessageInput, signMessage } from "../../src/provenance/signer.ts";
import { ProvenanceVerifier, type ProvenanceVerdict } from "../../src/provenance/verify.ts";
import { CHANNEL, entry, FIXTURE_PUBLIC_KEY, fixtureSigner, keySigner, NOW, OTHER_KID, OTHER_SENDER, SENDER } from "./fixture.ts";

const input = (over: Partial<MessageInput<Alert>> = {}): MessageInput<Alert> => ({ sender_id: SENDER, issued_at: NOW, nonce: "AAAABBBBCCCCDDDD", payload: { severity: "info", text: "all clear" }, ...over });
const signed = (over: Partial<MessageInput<Alert>> = {}): Promise<Uint8Array> => signMessage(input(over), fixtureSigner);

function verifier(allowlist: readonly ProvenanceKeyData[], extra: { maxNonces?: number; maxNoncesPerSender?: number } = {}): ProvenanceVerifier<Alert> {
  return new ProvenanceVerifier<Alert>({ allowlist, audit: () => undefined, ...extra });
}
function refused(v: ProvenanceVerdict<unknown>, gate: string, check: string): void {
  assert.equal(v.accepted, false, `expected ${gate}/${check}, got acceptance`);
  if (!v.accepted) assert.deepEqual({ gate: v.gate, check: v.check }, { gate, check });
}
const accepted = (v: ProvenanceVerdict<unknown>): void => assert.equal(v.accepted, true, v.accepted ? "" : `refused ${v.gate}/${v.check}`);

const other = (): { data: ProvenanceKeyData; sign: (over: Partial<MessageInput<Alert>>) => Promise<Uint8Array> } => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    data: entry({ kid: OTHER_KID, sender_id: OTHER_SENDER, publicKey: publicKey.export({ format: "pem", type: "spki" }).toString(), notBefore: NOW - 86_400, notAfter: NOW + 86_400 }),
    sign: (over) => signMessage(input({ sender_id: OTHER_SENDER, ...over }), keySigner(OTHER_KID, privateKey)),
  };
};
const both = { ...CHANNEL, authors: [SENDER, OTHER_SENDER] };

void describe("CSR-WO-2012 L1: the key window against the held clock", () => {
  void it("L1: a key expired by the held clock stays expired after the clock steps back", async () => {
    const o = other();
    const v = verifier([entry({ notAfter: NOW + 100 }), o.data]);
    // Another author's message moves the held clock past the first key's notAfter.
    accepted(v.verify(await o.sign({ issued_at: NOW + 150, nonce: "AAAABBBBCCCCDDD1" }), both, NOW + 150));
    // The clock steps back to NOW, inside the key's window by the raw clock.
    refused(v.verify(await signed(), both, NOW), "signature", "key-window");
  });

  void it("L1: a key not yet valid by the raw now stays not yet valid, whatever the held clock says", async () => {
    const o = other();
    const v = verifier([entry({ notBefore: NOW + 100, notAfter: NOW + 86_400 }), o.data]);
    accepted(v.verify(await o.sign({ issued_at: NOW + 150, nonce: "AAAABBBBCCCCDDD1" }), both, NOW + 150));
    refused(v.verify(await signed(), both, NOW), "signature", "key-window");
    accepted(v.verify(await signed({ issued_at: NOW + 150, nonce: "AAAABBBBCCCCDDD2" }), both, NOW + 150));
  });
});

void describe("CSR-WO-2012 L2: the per-sender default", () => {
  void it("L2: with a small maxNonces the default per-sender bound is a tenth of it, so one sender cannot fill the memory", async () => {
    const o = other();
    const v = verifier([entry(), o.data], { maxNonces: 10 });
    accepted(v.verify(await signed({ nonce: "AAAABBBBCCCCDDD1" }), both, NOW));
    refused(v.verify(await signed({ nonce: "AAAABBBBCCCCDDD2" }), both, NOW), "signature", "nonce-sender-full");
    accepted(v.verify(await o.sign({ nonce: "AAAABBBBCCCCDDD3" }), both, NOW));
  });

  void it("L2: an explicit per-sender bound above maxNonces is a construction error", () => {
    assert.throws(() => verifier([entry()], { maxNonces: 10, maxNoncesPerSender: 11 }), RangeError);
  });
});

void describe("CSR-WO-2012 L3: exactly one PUBLIC KEY block", () => {
  const pem = FIXTURE_PUBLIC_KEY.export({ format: "pem", type: "spki" }).toString();
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privatePem = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const otherPem = publicKey.export({ format: "pem", type: "spki" }).toString();
  const load = (text: string): unknown => loadAllowlist([entry({ publicKey: text })]);

  void it("L3: an empty public block before a private key, two public blocks, or text around the block is refused", () => {
    assert.ok(load(pem) instanceof Map, "one block loads");
    assert.ok(load(`\n${pem}\n\n`) instanceof Map, "blank lines around it load");
    for (const [label, text] of [
      ["an empty public block, then a private key", `-----BEGIN PUBLIC KEY-----\n-----END PUBLIC KEY-----\n${privatePem}`],
      ["two public blocks", `${pem}${otherPem}`],
      ["the public block, then a private key", `${pem}${privatePem}`],
      ["trailing text", `${pem}trailing`],
      ["leading text", `note\n${pem}`],
    ] as const) assert.throws(() => load(text), (err: unknown) => err instanceof AllowlistError && /not exactly one SPKI PEM block/.test(err.message), label);
  });
});

void describe("CSR-WO-2012 L4: the size cap counts bytes, and the wire is a Uint8Array", () => {
  void it("L4: a Uint16Array or a DataView is refused before decoding; a Buffer is a Uint8Array and is read", async () => {
    const v = verifier([entry()]);
    // 9,000 elements, 18,000 bytes: under the cap by length, over it by bytes.
    assert.throws(() => v.verify(new Uint16Array(9_000) as unknown as Uint8Array, CHANNEL, NOW), TypeError);
    assert.throws(() => v.verify(new DataView(new ArrayBuffer(1 << 20)) as unknown as Uint8Array, CHANNEL, NOW), TypeError);
    accepted(v.verify(Buffer.from(await signed()), CHANNEL, NOW));
  });
});

void describe("CSR-WO-2012 I1: validated at construction", () => {
  void it("I1: a verifier without an audit function, or with a malformed schema or allowlist, throws when constructed", () => {
    const build = (over: Record<string, unknown>): unknown => new ProvenanceVerifier<Alert>({ allowlist: [entry()], audit: () => undefined, ...over });
    assert.throws(() => build({ audit: undefined }), /audit must be a function/);
    assert.throws(() => build({ audit: "rows" }), /audit must be a function/);
    assert.throws(() => build({ schema: { ...ALERT_SCHEMA, effect: undefined } }), /schema effect must be a function/);
    assert.throws(() => build({ schema: { ...ALERT_SCHEMA, key: "Alert Key" } }), /schema key must be a short lower-case name/);
    assert.throws(() => build({ schema: { ...ALERT_SCHEMA, context: "" } }), /schema context must be a non-empty string/);
    assert.throws(() => build({ allowlist: [entry({ notBefore: NOW + 1, notAfter: NOW })] }), AllowlistError);
    assert.ok(build({}) instanceof ProvenanceVerifier);
  });
});
