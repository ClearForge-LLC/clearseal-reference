// What an approver sees (CSR-WO-2001 red-team amendment; approval/RULES.md APR-18, APR-19, APR-32). Every code
// point that renders as nothing, renders blank, reorders the text around it, or controls a terminal is shown
// as a visible `\u{XXXX}` escape. So is every letter that a word borrows from another script than its own.
// The call an approver reads is then the call that runs.
//
// Since CSR-WO-2013a: every right-to-left code point (R1, RIGHT_TO_LEFT), the compatibility forms of
// punctuation and symbols (R2, COMPAT), and the look-alikes of JSON's structure and of the backslash (R2, R3,
// LOOK_ALIKES). Digits count as Latin in a word's script tally (R4), and Han counts with kana, Hangul and
// Bopomofo as UTS #39's augmented script sets do (D2).

import { UNSEEN_CLASS } from "../capability/unseen.ts";

/**
 * The classes escaped wherever they stand:
 * - controls (C0, DEL, C1: `Cc`);
 * - format characters (`Cf`: the bidi controls, the zero-width characters, the byte-order mark, the tag
 *   characters);
 * - the line and paragraph separators (`Zl`, `Zp`) and lone surrogates (`Cs`);
 * - every other default-ignorable code point (variation selectors, the Hangul fillers);
 * - since CSR-WO-2013 §1.3 (APR-32), the blank look-alikes: every space separator (`Zs`) except U+0020,
 *   U+2800 BRAILLE PATTERN BLANK, and U+FFFC OBJECT REPLACEMENT CHARACTER. U+FFFC is drawn blank by the
 *   common monospace face (DejaVu Sans Mono, measured). Since CSR-WO-3006 R1 these are in the shared
 *   definition (capability/unseen.ts), with every other White_Space character but U+0020, the fillers and
 *   the other blank glyphs, so this view no longer names them itself. Also private-use (`Co`) and unassigned
 *   (`Cn`) code points, which a font draws blank or as a box, never as what they mean;
 * - and the backslash itself (APR-29), so every `\u{` in a view is an escape this helper wrote, never text
 *   a caller supplied to look like one, with its look-alikes (U+FF3C, U+FE68, U+2216, U+29F5, U+29F9,
 *   U+2572: CSR-WO-2013 adversarial 8).
 * Escaping too much only makes a view longer. Escaping too little can hide or reorder what an approver reads.
 */
// CSR-WO-3006 I4: the shared definition (capability/unseen.ts) and what this view adds to it.
const INVISIBLE = new RegExp(String.raw`[[\\${UNSEEN_CLASS}\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\uFF3C\uFE68\u2216\u29F5\u29F9\u2572]--[\x20]]`, "v");

/** A word: letters, marks and digits, with any code point this helper escapes between them, so that
 *  neither a combining mark nor an invisible, blank or unassigned code point splits one word into two
 *  single-script ones (CSR-WO-2013 adversarial 3). Or any one other code point. The backslash is the one
 *  escaped code point that never joins: the approver's view of a call is JSON, whose escapes (`\n`, `\t`)
 *  would otherwise join the words on either side into one mixed-script word. */
const TOKEN = new RegExp(`(?:[\\p{L}\\p{M}\\p{N}]|[${INVISIBLE.source}--[\\\\]])+|[^]`, "gv");

/** A letter or digit that compatibility normalisation changes: a mathematical, fullwidth, letterlike or
 *  other compatibility form of another character, such as U+1D68A or U+FF50 for `a` and `p`. Its script is
 *  often Common, so the mixed-script test cannot see it (CSR-WO-2013 adversarial 2). Since CSR-WO-2013a R2,
 *  punctuation and symbols too (`P`, `S`): a fullwidth `"`, `:` or `{` could forge a key in the JSON an
 *  approver reads, as could a one-dot leader (U+2024) for `.`. */
const COMPAT = (c: string): boolean => /^[\p{L}\p{N}\p{P}\p{S}]$/u.test(c) && c.normalize("NFKC") !== c;

/**
 * CSR-WO-2013a R1 (APR-18): every right-to-left code point, escaped wherever it stands. One Hebrew or Arabic
 * letter, or one Arabic-Indic digit, makes a terminal, a browser or a JSON viewer reorder the digits and
 * punctuation around it: `pay`, U+05D0, `100 - 200` is drawn as `pay 200 - 100` and then the letter. The
 * listener's view is JSON, which no style sheet can hold in logical order. With none of them left raw, the
 * Unicode Bidirectional Algorithm (UAX #9) gives every code point of a line the same level, so the line is
 * drawn in logical order on every path, whatever is around the field (measured with GNU FriBidi 1.0.16;
 * FEEDBACK). A field of right-to-left text alone is escaped too: in the same line, digits in another field
 * would move (an array of U+05D0 and `"12"` is drawn with `"12"` first).
 *
 * Which code points: every one whose bidi class is R, AL or AN, and every one in a block whose default class
 * is R or AL. The blocks matter because a renderer on an older Unicode draws a code point assigned since then
 * with its block's default: U+FBC3, an Arabic ligature symbol of class ON in Unicode 17, is drawn as AL, and
 * reorders, by a renderer on Unicode 16 (measured). So all of Hebrew, Arabic, Syriac, Thaana, NKo and the
 * other right-to-left scripts is escaped, marks and punctuation included. Escaping too much only makes a view
 * longer. Merged from the explicit entries and the `@missing` lines of the Unicode Character Database 17.0.0,
 * the version this Node carries (`extracted/DerivedBidiClass.txt`, dated 2025-07-24, whose SHA-256 begins
 * 4867b4b7f0731ed1). JavaScript has no `Bidi_Class` property escape, so the table is data, copied here, never
 * fetched.
 */
const RTL_RANGES: readonly (readonly [number, number])[] = [
  [0x590, 0x8ff],
  [0x200f, 0x200f],
  [0xfb1d, 0xfdcf],
  [0xfdf0, 0xfdff],
  [0xfe70, 0xfeff],
  [0x10800, 0x10fff],
  [0x1e800, 0x1efff],
];
const RIGHT_TO_LEFT = new RegExp(`^[${RTL_RANGES.map(([from, to]) => `\\u{${from.toString(16)}}-\\u{${to.toString(16)}}`).join("")}]$`, "u");

/**
 * CSR-WO-2013a R2 and R3: the look-alikes of JSON's structure (`"` `:` `,` `{` `}` `[` `]` `/`) and of the
 * backslash, so that a caller's text cannot pass for a second key, or for an escape this helper wrote.
 * Copied from UTS #39 `confusables.txt`, version 18.0.0 (dated 2026-08-06, whose SHA-256 begins
 * 6ed3ee967c9dfdf6): every single code point whose skeleton
 * is that character's skeleton (`"` is two apostrophes), or two or more of it (U+244A is two backslashes;
 * U+2034, three apostrophes, is counted with `"`). Then four that the work order names and the file does not
 * give for these: U+2024 ONE DOT LEADER, U+20E5 COMBINING REVERSE SOLIDUS OVERLAY, and U+1F67C and U+1F67D
 * (very heavy solidus and reverse solidus). Data, never fetched. Those that NFKC changes are also escaped as
 * compatibility forms.
 *
 * Punctuation and symbols in the lists are escaped wherever they stand. A letter or mark in them (Katakana
 * U+30CE for `/`, the Devanagari visarga U+0903 for `:`, the CJK U+4E36 for the backslash) is escaped unless
 * another code point of its own word shares one of its scripts. So a Japanese word with U+30CE (U+30CE U+30FC
 * U+30C8) and a Hindi word with a visarga are shown as written, while one standing alone, or among letters of
 * another script, is escaped.
 */
const STRUCTURE_ALIKES: readonly number[] = [
  // U+0022 QUOTATION MARK (skeleton two apostrophes; with those of three and four): 17
  0x2ba, 0x2dd, 0x2ee, 0x2f6, 0x5f2, 0x5f4, 0x1cd3, 0x201c, 0x201d, 0x201f, 0x2033, 0x2034, 0x2036, 0x2037,
  0x2057, 0x3003, 0xff02,
  // U+003A COLON: 35
  0x2d0, 0x2f8, 0x589, 0x5c3, 0x703, 0x704, 0x831, 0x903, 0xa83, 0x1361, 0x1393, 0x16ec, 0x1803, 0x1809,
  0x205a, 0x2236, 0x2237, 0x2e2c, 0xa4fd, 0xa789, 0xfe13, 0xfe30, 0xfe55, 0xff1a, 0x1015b, 0x10af5, 0x11002,
  0x11082, 0x11182, 0x1123a, 0x115be, 0x116ac, 0x11838, 0x11dd9, 0x1d108,
  // U+002C COMMA: 9
  0xb8, 0x60d, 0x66b, 0x201a, 0x2e12, 0xa4f9, 0xfe50, 0xff0c, 0x16f53,
  // U+007B LEFT CURLY BRACKET: 4
  0x2774, 0xfe5b, 0xff5b, 0x1d114,
  // U+007D RIGHT CURLY BRACKET: 3
  0x2775, 0xfe5c, 0xff5d,
  // U+005B LEFT SQUARE BRACKET: 1
  0xff3b,
  // U+005D RIGHT SQUARE BRACKET: 1
  0xff3d,
  // U+002F SOLIDUS: 20
  0x1735, 0x2041, 0x2044, 0x2215, 0x2571, 0x27cb, 0x29f8, 0x2afb, 0x2afd, 0x2cc6, 0x2cc7, 0x2f03, 0x3033,
  0x30ce, 0x31d2, 0x31d3, 0x4e3f, 0xff0f, 0xff89, 0x1d23a,
  // Named by the work order, not given by confusables.txt for these: U+2024 ONE DOT LEADER.
  0x2024,
];
const BACKSLASH_ALIKES: readonly number[] = [
  // U+005C REVERSE SOLIDUS: 14 in the file. Six of them (U+2216, U+2572, U+29F5, U+29F9, U+FE68, U+FF3C) are
  // escaped already, in INVISIBLE (APR-29, -2013 adversarial 8), and are not repeated here: these are the 8 more.
  0x244a, 0x27cd, 0x2cf9, 0x2f02, 0x31d4, 0x4e36, 0x1d20f, 0x1d23b,
  // Named by the work order, not given by confusables.txt for U+005C: U+20E5, U+1F67C, U+1F67D.
  0x20e5, 0x1f67c, 0x1f67d,
];
const LOOK_ALIKES: ReadonlySet<number> = new Set([...STRUCTURE_ALIKES, ...BACKSLASH_ALIKES]);
const LETTER_OR_MARK = /^[\p{L}\p{M}]$/u;

/** CSR-WO-2013b item 1 (APR-34): every non-ASCII opening, closing and quotation mark (`Ps`, `Pe`, `Pi`, `Pf`),
 *  escaped wherever it stands, listed or not: any of them can pass for a bracket or a quote of the JSON an
 *  approver reads (U+301D and U+301E forged a key in the `-2013a` adversarial pass). */
const QUOTE_OR_BRACKET = /^[\p{Ps}\p{Pe}\p{Pi}\p{Pf}]$/u;

/** CSR-WO-2013b item 2 (APR-34): every non-ASCII code point whose name contains `QUOTATION MARK`, from the
 *  Unicode Character Database 17.0.0 (`UnicodeData.txt`, published 2025-08-16, whose SHA-256 begins
 *  2e1efc1dcb59c575), the version this Node carries: 29 code points. Most are `Pi`, `Pf`, `Ps` or `Pe`
 *  already; the list adds the `So` ornaments (U+275B–U+2760, U+1F676–U+1F678), U+FF02 and the tag U+E0022.
 *  Data, copied here, never fetched. Escaped wherever they stand. */
const QUOTATION_MARKS: readonly number[] = [
  0xab, 0xbb, 0x2018, 0x2019, 0x201a, 0x201b, 0x201c, 0x201d, 0x201e, 0x201f, 0x2039, 0x203a, 0x275b, 0x275c,
  0x275d, 0x275e, 0x275f, 0x2760, 0x276e, 0x276f, 0x2e42, 0x301d, 0x301e, 0x301f, 0xff02, 0x1f676, 0x1f677,
  0x1f678, 0xe0022,
];
/** CSR-WO-2013b item 3 (APR-34): look-alikes of JSON's structure and of the backslash that neither
 *  confusables.txt nor the rules above catch, each with its source. A letter or mark among them goes through
 *  the look-alike rule (lookAlikes); anything else is escaped wherever it stands. */
const REMAINDER_ALIKES: readonly number[] = [
  0x375, // GREEK LOWER NUMERAL SIGN, for `,` (adversarial pass, 2026-12-07)
  0x2e41, // REVERSED COMMA, for `,` (adversarial pass, 2026-12-07)
  0x30fd, // KATAKANA ITERATION MARK, a letter, for the backslash (adversarial pass, 2026-12-07)
  0x2982, // Z NOTATION TYPE COLON, for `:`, in the forged key (adversarial pass, 2026-12-07)
  0x1425, // CANADIAN SYLLABICS FINAL DOUBLE ACUTE, a letter, for `"` (adversarial retry, 2026-12-07; ruled (b))
  0x1426, // CANADIAN SYLLABICS FINAL DOUBLE SHORT VERTICAL STROKES, a letter, for `"` (adversarial retry, 2026-12-07; ruled (b))
  0x2340, // APL FUNCTIONAL SYMBOL BACKSLASH BAR, for the backslash (adversarial retry, 2026-12-07; ruled (b))
  0x226b, // MUCH GREATER-THAN, for a window purpose's closing delimiter (adversarial retry, 2026-12-07; ruled (b))
  0x22d9, // VERY MUCH GREATER-THAN, for the same (adversarial retry, 2026-12-07; ruled (b))
  0x1420, // CANADIAN SYLLABICS FINAL GRAVE, a letter, for the backtick-like stroke (external red team, N6; CSR-WO-2013c item 4)
];
const NAMED_ALIKES: ReadonlySet<number> = new Set([...QUOTATION_MARKS, ...REMAINDER_ALIKES]);

/**
 * Every `Script_Extensions` value of the Unicode this Node carries (17.0), except Common (`Zyyy`), Inherited
 * (`Zinh`) and Unknown (`Zzzz`), which mark no script, and the aliases `Qaac`, `Qaai` and `Miao` (the long name of
 * `Plrd`, which CSR-WO-2015 §1.3 item 2 found listed twice: a Pollard letter then counted as two scripts). Found by compiling
 * `\p{scx=Xxxx}` for every four-letter code. `test/approval/view.test.ts` holds the list complete, so a
 * Node with more scripts fails a test rather than leaving a script unjudged.
 */
export const SCRIPTS: readonly string[] = Object.freeze(
  ("Adlm Aghb Ahom Arab Armi Armn Avst Bali Bamu Bass Batk Beng Berf Bhks Bopo Brah Brai Bugi Buhd Cakm Cans Cari Cham Cher Chrs Copt Cpmn Cprt Cyrl Deva " +
    "Diak Dogr Dsrt Dupl Egyp Elba Elym Ethi Gara Geor Glag Gong Gonm Goth Gran Grek Gujr Gukh Guru Hang Hani Hano Hatr Hebr Hira Hluw Hmng Hmnp Hung Ital " +
    "Java Kali Kana Kawi Khar Khmr Khoj Kits Knda Krai Kthi Lana Laoo Latn Lepc Limb Lina Linb Lisu Lyci Lydi Mahj Maka Mand Mani Marc Medf Mend Merc Mero " +
    "Mlym Modi Mong Mroo Mtei Mult Mymr Nagm Nand Narb Nbat Newa Nkoo Nshu Ogam Olck Onao Orkh Orya Osge Osma Ougr Palm Pauc Perm Phag Phli Phlp Phnx " +
    "Plrd Prti Rjng Rohg Runr Samr Sarb Saur Sgnw Shaw Shrd Sidd Sidt Sind Sinh Sogd Sogo Sora Soyo Sund Sunu Sylo Syrc Tagb Takr Tale Talu Taml Tang Tavt " +
    "Tayo Telu Tfng Tglg Thaa Thai Tibt Tirh Tnsa Todr Tols Toto Tutg Ugar Vaii Vith Wara Wcho Xpeo Xsux Yezi Yiii Zanb").split(" "),
);

const SCRIPT_TESTS: readonly (readonly [string, RegExp])[] = SCRIPTS.map((s) => [s, new RegExp(`^\\p{scx=${s}}$`, "u")] as const);
const NO_SCRIPT = /^[\p{scx=Zyyy}\p{scx=Zinh}]$/u;
const ASCII_LETTER = /^[A-Za-z]$/;
const ASCII_DIGIT = /^[0-9]$/;

/** CSR-WO-2013a D2 (ruled): UTS #39 §5.1's augmented script sets. Han is also Japanese (Jpan), Korean (Kore)
 *  and Han with Bopomofo (Hanb); Hiragana and Katakana are also Jpan; Hangul is also Kore; Bopomofo is also
 *  Hanb. So a word of Han and kana, of Han and Hangul, or of Han and Bopomofo shares a script and is not
 *  mixed, while a Latin letter inside one still is. Only this table: confusable skeletons are not adopted. */
const AUGMENTED: ReadonlyMap<string, readonly string[]> = new Map([
  ["Hani", ["Hanb", "Jpan", "Kore"]],
  ["Hira", ["Jpan"]],
  ["Kana", ["Jpan"]],
  ["Hang", ["Kore"]],
  ["Bopo", ["Hanb"]],
]);

/** The scripts a code point belongs to, by Script_Extensions, with D2's augmented sets added. Empty for
 *  Common and Inherited. A code point in a script this list does not name is its own script, so it is
 *  never judged to match another. An ASCII digit counts as Latin (CSR-WO-2013a R4). */
function scriptsOf(c: string): readonly string[] {
  if (ASCII_LETTER.test(c) || ASCII_DIGIT.test(c)) return ["Latn"];
  const found = SCRIPT_TESTS.filter(([, re]) => re.test(c)).map(([s]) => s);
  if (found.length > 0) return [...new Set([...found, ...found.flatMap((s) => AUGMENTED.get(s) ?? [])])];
  if (NO_SCRIPT.test(c)) return found;
  return [`unlisted-${String(c.codePointAt(0))}`];
}

/** scriptsOf, remembered per code point, since a long word repeats its letters: each is judged once, by
 *  some 170 property tests. A pure function of the code point, so nothing a caller sends can change what is
 *  remembered. At most 65,536 entries. */
const SCRIPTS_SEEN = new Map<string, readonly string[]>();
function scriptsOfOnce(c: string): readonly string[] {
  let found = SCRIPTS_SEEN.get(c);
  if (found === undefined) {
    if (SCRIPTS_SEEN.size >= 65_536) SCRIPTS_SEEN.clear();
    found = scriptsOf(c);
    SCRIPTS_SEEN.set(c, found);
  }
  return found;
}

/**
 * For each code point of a word, whether it is a letter from outside the word's script (APR-32). A word is
 * mixed when no one script is shared by every code point that has a script (Common and Inherited are
 * ignored). In a mixed word, the script most of its code points belong to is the word's own. If two or more
 * tie, the word's own script is Latin, unless the tied scripts are held by exactly the same code points (Han
 * and its augmented sets, D2): they are then one. Every code point with a script and not in that one is
 * marked, except an ASCII digit, which counts as Latin in the tally and is never marked itself
 * (CSR-WO-2013a R4: so `1`, U+041E, `0` marks the Cyrillic letter). A word that is not mixed marks nothing.
 */
function outsideItsScript(chars: readonly string[]): readonly boolean[] {
  const none = chars.map(() => false);
  if (chars.every((c) => c.charCodeAt(0) < 0x80)) return none;
  const scripts = chars.map(scriptsOfOnce);
  const judged = scripts.filter((s) => s.length > 0);
  if (judged.length < 2 || judged.reduce((shared, s) => shared.filter((x) => s.includes(x))).length > 0) return none;
  const tally = new Map<string, number>();
  for (const s of judged) for (const x of s) tally.set(x, (tally.get(x) ?? 0) + 1);
  const most = Math.max(...tally.values());
  const leaders = [...tally].filter(([, n]) => n === most).map(([x]) => x);
  const heldAlike = judged.every((s) => leaders.every((x) => s.includes(x)) || leaders.every((x) => !s.includes(x)));
  const own = leaders.length === 1 || heldAlike ? (leaders[0] ?? "Latn") : "Latn";
  return scripts.map((s, i) => s.length > 0 && !s.includes(own) && !ASCII_DIGIT.test(chars[i] ?? ""));
}

/** D2's grouped sets, which a look-alike's word never vouches through. */
const GROUPS: ReadonlySet<string> = new Set([...AUGMENTED.values()].flat());

/** A code point's plain Script_Extensions: D2's groups aside. */
const plainScripts = (c: string): readonly string[] => scriptsOfOnce(c).filter((x) => !GROUPS.has(x));

/** The scripts of a key's letters (`L`) only, for the shape of a call (CSR-WO-2015 adversarial pass, 1; CSR-WO-2015a
 *  item 1): digits, marks, punctuation and symbols add none. By plain Script_Extensions: if every letter belongs to
 *  one script (`ノー` is Kana, since U+30FC is Hiragana and Katakana), that script is named; if the letters span more
 *  than one, `mixed:` and every letter's scripts (`丸ノ内` is `mixed: Hani, Kana`). `no script` when no letter has one. */
export function letterScripts(text: string): string {
  const sets = [...text].filter((c) => LETTER.test(c)).map(plainScripts).filter((s) => s.length > 0);
  if (sets.length === 0) return "no script";
  const shared = sets.reduce((a, s) => a.filter((x) => s.includes(x)));
  return shared.length > 0 ? [...shared].sort().join(", ") : `mixed: ${[...new Set(sets.flat())].sort().join(", ")}`;
}

/** CSR-WO-2015 §1.3 item 2 (APR-34): whether a letter may vouch. Its scripts (D2's groups aside) must be one, or all in
 *  one of D2's augmented sets: U+30FC (Hiragana and Katakana, both Jpan) vouches inside `ノー`, while U+02BC (seven
 *  scripts) vouches for none, so `"`U+02BC U+0903`"` escapes the visarga. What it vouches for is still matched by
 *  plain Script_Extensions, never through a group. */
function oneScript(scripts: readonly string[]): boolean {
  return scripts.length === 1 || [...GROUPS].some((g) => scripts.every((x) => (AUGMENTED.get(x) ?? []).includes(g)));
}

/** For each code point of a word, whether it is one of LOOK_ALIKES to escape (CSR-WO-2013a R2, R3):
 *  punctuation or a symbol always; a letter or mark unless a raw letter of the word (one the view does not
 *  escape, `shown`) that is not itself a look-alike shares one of its scripts. Plain Script_Extensions, not
 *  D2's groups: Hangul or Bopomofo never vouches for a Han look-alike, nor Han for a Katakana one; two
 *  look-alikes never vouch for each other (the `-2013a` adversarial pass, 1 and 3); a mark or an escaped
 *  code point never vouches (CSR-WO-2013c item 3, the external red team's N4); nor does a letter of several
 *  scripts that no augmented set unites (CSR-WO-2015 §1.3 item 2, oneScript). */
function lookAlikes(chars: readonly string[], shown: readonly boolean[]): readonly boolean[] {
  const listed = chars.map((c) => LOOK_ALIKES.has(c.codePointAt(0) ?? -1) || NAMED_ALIKES.has(c.codePointAt(0) ?? -1) || ((c.codePointAt(0) ?? 0) > 0x7f && QUOTE_OR_BRACKET.test(c)));
  if (!listed.includes(true)) return listed;
  const scripts = chars.map(plainScripts);
  // CSR-WO-2013c item 3 (N4): only a letter that the view leaves raw vouches; never a mark, never an escaped code point.
  // CSR-WO-2015 §1.3 item 2: and only a letter that resolves to one script or augmented set.
  const vouching = new Set(scripts.flatMap((s, i) => (listed[i] === true || shown[i] === true || !LETTER.test(chars[i] ?? "") || !oneScript(s) ? [] : s)));
  return chars.map((c, i) => listed[i] === true && (!LETTER_OR_MARK.test(c) || !(scripts[i] ?? []).some((x) => vouching.has(x))));
}

const MARK = /^[\p{Mn}\p{Me}]$/u;
const SPACING_MARK = /^\p{Mc}$/u;
const DIGIT = /^\p{N}$/u;
const LETTER = /^\p{L}$/u;

/** What a run of combining marks sits on: nothing (the word's start, whitespace, punctuation, a symbol), a
 *  code point the view escapes, a digit, a letter with no script (Common or Inherited, such as the spacing
 *  modifier letters U+02B0-U+02FF), or a letter of a script. */
type Base = "none" | "escaped" | "digit" | "scriptless" | "letter";

/** CSR-WO-2013b ruling (a) (APR-35): the bases a font cannot be relied on to anchor a mark to, so that the mark
 *  may be drawn apart, as a quote in the next cell (the adversarial retry: U+030E after `\u{0430}`, after a
 *  digit, on U+02CC; U+0315 on U+02B9). */
const UNANCHORED: readonly Base[] = ["escaped", "digit", "scriptless"];
/** CSR-WO-2013b item 4 adds "none": a mark with no base at all. */
const WITHOUT_ANCHOR: ReadonlySet<Base> = new Set<Base>(["none", ...UNANCHORED]);

/** CSR-WO-2013b ruling (c) (APR-35): the marks one base may carry raw. Past them, a stack can be drawn over the
 *  rows around it (the adversarial retry: 60 x U+0332 on one letter). */
const MARKS_ON_ONE_BASE = 4;

function baseOf(c: string, shown: boolean): Base {
  if (shown) return "escaped";
  if (DIGIT.test(c)) return "digit";
  if (LETTER.test(c)) return scriptsOfOnce(c).length === 0 ? "scriptless" : "letter";
  return "none";
}

/** For each code point of a word, whether it is a combining mark (`Mn`, `Me`) to escape because of what it
 *  sits on (APR-35): no base (CSR-WO-2013b item 4), or a base in UNANCHORED (ruling (a)), or past the
 *  MARKS_ON_ONE_BASE marks one base may carry (ruling (c)). `shown` says which
 *  code points the view already escapes. A mark the view escapes leaves the marks after it with an escaped
 *  base; a spacing mark (`Mc`) keeps its letter's base. */
function unanchored(chars: readonly string[], shown: readonly boolean[]): readonly boolean[] {
  const out: boolean[] = [];
  let anchor: string | undefined;
  let anchorShown = false;
  let base: Base | undefined;
  let marks = 0;
  for (const [i, c] of chars.entries()) {
    if (!MARK.test(c)) {
      out.push(false);
      if (SPACING_MARK.test(c)) {
        if (shown[i] === true) base = "escaped";
        continue;
      }
      anchor = c;
      anchorShown = shown[i] === true;
      base = undefined;
      marks = 0;
      continue;
    }
    base ??= anchor === undefined ? "none" : baseOf(anchor, anchorShown);
    marks += 1;
    const escaped = WITHOUT_ANCHOR.has(base) || marks > MARKS_ON_ONE_BASE;
    out.push(escaped);
    if (escaped || shown[i] === true) base = "escaped";
  }
  return out;
}

const escape = (c: string): string => `\\u{${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}}`;

/** `text` with every invisible, blank or control code point, every backslash and its look-alikes, every
 *  compatibility form of a letter, digit, punctuation mark or symbol, every right-to-left code point, every
 *  look-alike of JSON's structure, and every letter a word borrows from another script than its own, shown
 *  as `\u{XXXX}`. Plain ASCII text is unchanged. */
export function visible(text: string): string {
  return text.replace(TOKEN, (run) => {
    const chars = [...run];
    const marked = outsideItsScript(chars);
    const plain = chars.map((c, i) => INVISIBLE.test(c) || marked[i] === true || COMPAT(c) || RIGHT_TO_LEFT.test(c));
    const alike = lookAlikes(chars, plain);
    const shown = chars.map((_, i) => plain[i] === true || alike[i] === true);
    const bare = unanchored(chars, shown);
    return chars.map((c, i) => (shown[i] === true || bare[i] === true ? escape(c) : c)).join("");
  });
}
