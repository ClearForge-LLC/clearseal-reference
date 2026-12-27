// CSR-WO-3006 I4: one definition of the characters a reader does not see, shared by every check that keeps them out
// of what a person reads and decides on: the approver's view (approval/visible.ts), a recoverability basis
// (capability/ladder.ts) and an edition's own settings (the Linux edition's root). Each user adds what its own reader
// needs and keeps its own refusal.

/** A character class's body, for a pattern with the `u` or `v` flag: Unicode's default-ignorable code points
 *  (zero-width characters, variation selectors, the Hangul fillers, the grapheme joiner), and the line and paragraph
 *  separators. The bidirectional controls (embeddings, overrides, isolates and marks) are among the default-ignorable
 *  ones, as format characters, so they are not named again; a test holds every one of them to this definition. */
export const UNSEEN_CLASS = String.raw`\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}`;

/** One code point of UNSEEN_CLASS. */
export const UNSEEN = new RegExp(`[${UNSEEN_CLASS}]`, "u");
