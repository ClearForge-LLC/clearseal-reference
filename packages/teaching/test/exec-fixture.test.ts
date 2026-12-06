// CSR-WO-2005 §1.3: the exec fixture is refused at construction, twice over (architecture §3.3, the
// fifth definition that exists only in the test suite; northstar N7). Each reason is shown alone: with
// EXEC_TOOLS_FORBIDDEN on (the default) and the fixture's domain taken away, so the flag is the only
// rule that can refuse it; and with the flag off and the domain kept, so the domain rule is the only one.
// Each refusal names the tool and the rule, and the node does not start.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { notesExec } from "./exec-fixture.ts";
import { cleanup, definitionsFor, notesRoot, pin, startNode, TestIssuer } from "./node.ts";

let issuer: TestIssuer;
let root: string;

before(async () => {
  issuer = await TestIssuer.start();
  root = notesRoot();
});
after(async () => {
  await issuer.close();
  cleanup(root);
});

/** Starts a node with the four tools and the fixture pinned; the refusal's text, or a failure if it started. */
async function refusal(fixture: ReturnType<typeof notesExec>, extra: Record<string, string> = {}): Promise<string> {
  const definitions = [...definitionsFor(root), fixture];
  try {
    const n = await startNode(issuer, root, pin(definitions, root, "pins-the-exec-fixture"), extra, definitions);
    await n.close();
  } catch (err) {
    return err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  }
  return assert.fail("the node started with the exec fixture pinned");
}

void describe("the exec fixture (architecture §3.3, N7)", () => {
  void it("refused with EXEC_TOOLS_FORBIDDEN on, the default: the flag alone refuses it", async () => {
    const message = await refusal(notesExec(root, null));
    assert.equal(message, 'ContainmentConstructionError: tool "notes.exec": arbitrary_exec is refused while EXEC_TOOLS_FORBIDDEN is on (N7)');
  });

  void it("refused with the flag off, because exec is refused a containment domain", async () => {
    const message = await refusal(notesExec(root), { EXEC_TOOLS_FORBIDDEN: "false" });
    assert.equal(message, 'ContainmentConstructionError: tool "notes.exec": arbitrary_exec is refused a containment domain (N7)');
  });

  void it("refused as the fixture is written (its domain, the default flag)", async () => {
    assert.match(await refusal(notesExec(root)), /^ContainmentConstructionError: tool "notes\.exec": arbitrary_exec is refused/);
  });
});
