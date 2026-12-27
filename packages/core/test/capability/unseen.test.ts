// CSR-WO-3006 I4: one shared definition of the characters a reader does not see (capability/unseen.ts), and each user
// still refusing or escaping each class: the approver's view (visible), a recoverability basis (basisProblem). The
// Linux edition's root is the third user; its cases are in packages/host-linux/test/definitions.test.ts.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { visible } from "../../src/approval/visible.ts";
import { basisProblem } from "../../src/capability/ladder.ts";
import { UNSEEN } from "../../src/capability/unseen.ts";

/** One code point of each class the definition names. U+115F is a letter (Lo), default-ignorable only, so no other
 *  class a user adds catches it. */
const CLASSES: readonly [string, number][] = [
  ["a default-ignorable code point (U+115F HANGUL CHOSEONG FILLER)", 0x115f],
  ["a bidirectional control (U+202E RIGHT-TO-LEFT OVERRIDE)", 0x202e],
  ["the line separator (U+2028)", 0x2028],
  ["the paragraph separator (U+2029)", 0x2029],
];

void describe("CSR-WO-3006 I4: the characters a reader does not see, one definition", () => {
  void it("the definition holds one case of each class, and no letter, digit or ordinary space", () => {
    for (const [name, cp] of CLASSES) assert.ok(UNSEEN.test(String.fromCodePoint(cp)), name);
    for (const ch of ["a", "Ж", "7", " ", "-", "é"]) assert.equal(UNSEEN.test(ch), false, ch);
  });

  void it("every bidirectional control is in the definition, by Unicode's own property, though it names none of them", () => {
    const missing: string[] = [];
    let controls = 0;
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      const ch = String.fromCodePoint(cp);
      if (!/\p{Bidi_Control}/u.test(ch)) continue;
      controls += 1;
      if (!UNSEEN.test(ch)) missing.push(`U+${cp.toString(16).toUpperCase()}`);
    }
    assert.ok(controls >= 12, `${String(controls)} bidirectional controls`);
    assert.deepEqual(missing, []);
  });

  void it("red-proof: the approver's view escapes each class", () => {
    for (const [name, cp] of CLASSES) {
      const hex = cp.toString(16).toUpperCase().padStart(4, "0");
      assert.ok(visible(`a${String.fromCodePoint(cp)}b`).includes(`\\u{${hex}}`), name);
    }
  });

  void it("red-proof: a recoverability basis with each class is not one line", () => {
    for (const [name, cp] of CLASSES) assert.equal(basisProblem(`append-only${String.fromCodePoint(cp)}log`), "it is not one line (a line break, control, format, invisible or unassigned character)", name);
    assert.equal(basisProblem("append-only log"), undefined);
  });
});
