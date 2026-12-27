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
  // CSR-WO-3006 R1: what renders blank and was not yet named.
  ["a space other than U+0020 (U+3000 IDEOGRAPHIC SPACE)", 0x3000],
  ["a no-break space (U+00A0)", 0xa0],
  ["a filler (U+A8F9 DEVANAGARI GAP FILLER)", 0xa8f9],
  ["a filler (U+16FE4 KHITAN SMALL SCRIPT FILLER)", 0x16fe4],
  ["the braille blank (U+2800)", 0x2800],
  ["the object replacement character (U+FFFC)", 0xfffc],
  ["an Egyptian hieroglyph blank (U+13441 FULL BLANK)", 0x13441],
  ["an Egyptian hieroglyph blank (U+13442 HALF BLANK)", 0x13442],
  ["a musical symbol drawn blank (U+1D159 MUSICAL SYMBOL NULL NOTEHEAD)", 0x1d159],
];

/** CSR-WO-3006 R1: every code point the definition matches, measured over all 1,114,112 with Node 24.21's Unicode 17.0
 *  data, as ranges in hex. The definition is held to this list, not only to itself: a change to it, or to the Unicode
 *  data under it, shows here. */
const MEASURED = ["9-d", "85", "a0", "ad", "34f", "61c", "115f-1160", "1680", "17b4-17b5", "180b-180f", "2000-200f", "2028-202f", "205f-206f", "2800", "3000", "3164", "a8f9", "fe00-fe0f", "feff", "ffa0", "fff0-fff8", "fffc", "10af6", "1144e", "11945", "11c44-11c45", "11f48", "13441-13442", "16fe4", "1bca0-1bca3", "1d159", "1d173-1d17a", "e0000-e0fff"];

void describe("CSR-WO-3006 I4: the characters a reader does not see, one definition", () => {
  void it("the definition holds one case of each class, and no letter, digit or ordinary space", () => {
    for (const [name, cp] of CLASSES) assert.ok(UNSEEN.test(String.fromCodePoint(cp)), name);
    for (const ch of ["a", "Ж", "7", " ", "-", "é"]) assert.equal(UNSEEN.test(ch), false, ch);
  });

  void it("red-proof (CSR-WO-3006 R1): the definition matches exactly the measured list: every White_Space character but U+0020, the default-ignorables, the fillers and the blank glyphs", () => {
    const ranges: string[] = [];
    let start = -1;
    for (let cp = 0; cp <= 0x110000; cp++) {
      const inside = cp <= 0x10ffff && UNSEEN.test(String.fromCodePoint(cp));
      if (inside && start < 0) start = cp;
      if (!inside && start >= 0) {
        ranges.push(start === cp - 1 ? start.toString(16) : `${start.toString(16)}-${(cp - 1).toString(16)}`);
        start = -1;
      }
    }
    assert.deepEqual(ranges, MEASURED);
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      const ch = String.fromCodePoint(cp);
      if (cp !== 0x20 && (/\p{White_Space}/u.test(ch) || /\p{Default_Ignorable_Code_Point}/u.test(ch))) assert.ok(UNSEEN.test(ch), `U+${cp.toString(16).toUpperCase()}`);
    }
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
