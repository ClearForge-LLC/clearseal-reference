// CSR-WO-3006 I4: one definition of the characters a reader does not see, shared by every check that keeps them out
// of what a person reads and decides on: the approver's view (approval/visible.ts), a recoverability basis
// (capability/ladder.ts) and an edition's own settings (the Linux edition's root). Each user adds what its own reader
// needs and keeps its own refusal.

/** A character class's body, for a pattern with the `u` or `v` flag: Unicode's default-ignorable code points
 *  (zero-width characters, variation selectors, the Hangul fillers, the grapheme joiner), and the line and paragraph
 *  separators. The bidirectional controls (embeddings, overrides, isolates and marks) are among the default-ignorable
 *  ones, as format characters, so they are not named again; a test holds every one of them to this definition.
 *
 *  CSR-WO-3006 R1, measured from the Unicode data (17.0, as Node 24.21 carries it):
 *  - every White_Space character but U+0020: the C0 controls U+0009 to U+000D, U+0085, and every space separator;
 *  - every character Unicode names a filler that is not default-ignorable already: the gap fillers (Devanagari, Newa,
 *    Dives Akuru, Bhaiksuki's two), the Manichaean line filler, the Kawi space filler, the Khitan small-script filler;
 *  - the characters drawn blank: U+2800 BRAILLE PATTERN BLANK, U+FFFC OBJECT REPLACEMENT CHARACTER, the Egyptian
 *    hieroglyph full and half blanks (U+13441, U+13442) and U+1D159 MUSICAL SYMBOL NULL NOTEHEAD.
 *  Private-use and unassigned code points are each user's own to add (the approver's view, a basis and the edition's
 *  root add both). A test holds this definition to a fixed list of the code points it matches. */
export const UNSEEN_CLASS = String.raw`\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}\u{16FE4}\t-\r\x85\xA0\u1680\u2000-\u200A\u202F\u205F\u3000\uA8F9\u{10AF6}\u{1144E}\u{11945}\u{11C44}\u{11C45}\u{11F48}\u2800\uFFFC\u{13441}\u{13442}\u{1D159}`;

/** One code point of UNSEEN_CLASS. */
export const UNSEEN = new RegExp(`[${UNSEEN_CLASS}]`, "u");
