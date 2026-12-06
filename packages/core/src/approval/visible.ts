// What an approver sees (CSR-WO-2001 red-team amendment; approval/RULES.md APR-18, APR-19, APR-32). Every code
// point that renders as nothing, renders blank, reorders the text around it, or controls a terminal is shown
// as a visible `\u{XXXX}` escape. So is every letter that a word borrows from another script than its own.
// The call an approver reads is then the call that runs.

/**
 * The classes escaped wherever they stand:
 * - controls (C0, DEL, C1: `Cc`);
 * - format characters (`Cf`: the bidi controls, the zero-width characters, the byte-order mark, the tag
 *   characters);
 * - the line and paragraph separators (`Zl`, `Zp`) and lone surrogates (`Cs`);
 * - every other default-ignorable code point (variation selectors, the Hangul fillers);
 * - since CSR-WO-2013 §1.3 (APR-32), the blank look-alikes: every space separator (`Zs`) except U+0020,
 *   U+2800 BRAILLE PATTERN BLANK, and U+FFFC OBJECT REPLACEMENT CHARACTER. U+FFFC is drawn blank by the
 *   common monospace face (DejaVu Sans Mono, measured);
 * - and the backslash itself (APR-29), so every `\u{` in a view is an escape this helper wrote, never text
 *   a caller supplied to look like one.
 * Escaping too much only makes a view longer. Escaping too little can hide or reorder what an approver reads.
 */
const INVISIBLE = /[[\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}\p{Zs}⠀￼]--[\x20]]/v;

/** A word: letters, marks and digits, with any invisible code point between them, so that an invisible
 *  character or a combining mark cannot split one word into two single-script ones. Or any one other code
 *  point. */
const TOKEN = /[\p{L}\p{M}\p{N}\p{Cf}\p{Default_Ignorable_Code_Point}]+|[^]/gu;

/**
 * Every `Script_Extensions` value of the Unicode this Node carries (17.0), except Common (`Zyyy`), Inherited
 * (`Zinh`) and Unknown (`Zzzz`), which mark no script, and the aliases `Qaac` and `Qaai`. Found by compiling
 * `\p{scx=Xxxx}` for every four-letter code. `test/approval/view.test.ts` holds the list complete, so a
 * Node with more scripts fails a test rather than leaving a script unjudged.
 */
export const SCRIPTS: readonly string[] = Object.freeze(
  ("Adlm Aghb Ahom Arab Armi Armn Avst Bali Bamu Bass Batk Beng Berf Bhks Bopo Brah Brai Bugi Buhd Cakm Cans Cari Cham Cher Chrs Copt Cpmn Cprt Cyrl Deva " +
    "Diak Dogr Dsrt Dupl Egyp Elba Elym Ethi Gara Geor Glag Gong Gonm Goth Gran Grek Gujr Gukh Guru Hang Hani Hano Hatr Hebr Hira Hluw Hmng Hmnp Hung Ital " +
    "Java Kali Kana Kawi Khar Khmr Khoj Kits Knda Krai Kthi Lana Laoo Latn Lepc Limb Lina Linb Lisu Lyci Lydi Mahj Maka Mand Mani Marc Medf Mend Merc Mero " +
    "Miao Mlym Modi Mong Mroo Mtei Mult Mymr Nagm Nand Narb Nbat Newa Nkoo Nshu Ogam Olck Onao Orkh Orya Osge Osma Ougr Palm Pauc Perm Phag Phli Phlp Phnx " +
    "Plrd Prti Rjng Rohg Runr Samr Sarb Saur Sgnw Shaw Shrd Sidd Sidt Sind Sinh Sogd Sogo Sora Soyo Sund Sunu Sylo Syrc Tagb Takr Tale Talu Taml Tang Tavt " +
    "Tayo Telu Tfng Tglg Thaa Thai Tibt Tirh Tnsa Todr Tols Toto Tutg Ugar Vaii Vith Wara Wcho Xpeo Xsux Yezi Yiii Zanb").split(" "),
);

const SCRIPT_TESTS: readonly (readonly [string, RegExp])[] = SCRIPTS.map((s) => [s, new RegExp(`^\\p{scx=${s}}$`, "u")] as const);
const NO_SCRIPT = /^[\p{scx=Zyyy}\p{scx=Zinh}]$/u;
const ASCII_LETTER = /^[A-Za-z]$/;

/** The scripts a code point belongs to, by Script_Extensions. Empty for Common and Inherited. A code point
 *  in a script this list does not name is its own script, so it is never judged to match another. */
function scriptsOf(c: string): readonly string[] {
  if (ASCII_LETTER.test(c)) return ["Latn"];
  const found = SCRIPT_TESTS.filter(([, re]) => re.test(c)).map(([s]) => s);
  if (found.length > 0 || NO_SCRIPT.test(c)) return found;
  return [`unlisted-${String(c.codePointAt(0))}`];
}

/**
 * For each code point of a word, whether it is a letter from outside the word's script (APR-32). A word is
 * mixed when no one script is shared by every code point that has a script (Common and Inherited are
 * ignored). In a mixed word, the script most of its code points belong to is the word's own. If two or more
 * tie, the word's own script is Latin. Every code point with a script and not in that one is marked. A word
 * that is not mixed marks nothing.
 */
function outsideItsScript(chars: readonly string[]): readonly boolean[] {
  const none = chars.map(() => false);
  if (chars.every((c) => c.charCodeAt(0) < 0x80)) return none;
  const scripts = chars.map(scriptsOf);
  const judged = scripts.filter((s) => s.length > 0);
  if (judged.length < 2 || judged.reduce((shared, s) => shared.filter((x) => s.includes(x))).length > 0) return none;
  const tally = new Map<string, number>();
  for (const s of judged) for (const x of s) tally.set(x, (tally.get(x) ?? 0) + 1);
  const most = Math.max(...tally.values());
  const leaders = [...tally].filter(([, n]) => n === most).map(([x]) => x);
  const own = leaders.length === 1 ? (leaders[0] ?? "Latn") : "Latn";
  return scripts.map((s) => s.length > 0 && !s.includes(own));
}

const escape = (c: string): string => `\\u{${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}}`;

/** `text` with every invisible, blank or control code point, every backslash, and every letter a word
 *  borrows from another script than its own, shown as `\u{XXXX}`. Plain ASCII text is unchanged. */
export function visible(text: string): string {
  return text.replace(TOKEN, (run) => {
    const chars = [...run];
    const marked = outsideItsScript(chars);
    return chars.map((c, i) => (INVISIBLE.test(c) || marked[i] === true ? escape(c) : c)).join("");
  });
}
