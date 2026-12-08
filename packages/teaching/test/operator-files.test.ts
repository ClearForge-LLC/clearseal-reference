// CSR-WO-2017 §1.3 on the teaching edition: an operator who puts the audit digest key inside the notes root would
// let any caller read it through notes.read, and so forge the keyed digests that keep argument values out of the
// log. The node refuses to start, naming the setting, the file and the root.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import { cleanup, definitionsFor, mcp, type Node, notesRoot, pin, startNode, TestIssuer } from "./node.ts";

let issuer: TestIssuer | undefined;
let root: string;
const pastes: string[] = [];

before(async () => {
  issuer = await TestIssuer.start();
  root = notesRoot();
});
after(async () => {
  try {
    await issuer?.close();
  } finally {
    cleanup(root);
    console.log(pastes.join("\n"));
  }
});

void describe("CSR-WO-2017 §1.3: the audit key inside the notes root refuses start", () => {
  void it("AUDIT_DIGEST_KEY_FILE inside the notes root: start is refused, and the key is never served through notes.read", async () => {
    if (issuer === undefined) throw new Error("no issuer");
    const key = `${root}/audit-key.txt`;
    const secret = randomBytes(32).toString("base64url");
    writeFileSync(key, `${secret}\n`, { mode: 0o600 });
    let node: Node | undefined;
    let refused: unknown;
    try {
      node = await startNode(issuer, root, pin(definitionsFor(root), root), { AUDIT_DIGEST_KEY_FILE: key });
    } catch (err) {
      refused = err;
    }
    if (node !== undefined) {
      // Without the check: what any caller of notes.read gets.
      const read = await mcp(node.t, "tools/call", { name: "notes.read", arguments: { name: "audit-key.txt" } }, { token: issuer.mint(TestIssuer.claims(Math.floor(Date.now() / 1000))), name: "notes.read" });
      await node.close();
      assert.fail(`the node started with its audit key in the notes root, and notes.read ${read.text.includes(secret) ? "returned the key" : `answered ${String(read.status)}`}`);
    }
    assert.ok(refused instanceof Error && refused.name === "NodeStartError", String(refused));
    assert.ok(refused.message.startsWith(`AUDIT_DIGEST_KEY_FILE (${key}`), refused.message);
    assert.ok(refused.message.includes(`is inside "notes.read"'s containment root ${root}`), refused.message);
    pastes.push(`OPERATOR FILE teaching: AUDIT_DIGEST_KEY_FILE in the notes root → ${refused.name}: ${refused.message}`);
  });
});
