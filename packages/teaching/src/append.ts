// notes.append: the second lesson, `owned_state` (CSR-WO-2005 §1.1, tool 2).
//
// ClearSeal clauses it serves:
// - Capability class `owned_state` (N7, the four rungs): a call adds a new note and never overwrites or
//   removes one, so what it did is recoverable by the operator, who can remove the note.
// - CAP-5: it pins a one-line `recoverability_basis` stating that structural fact, and CAP-4: that basis
//   discharges Rule-of-Two, so it needs no approval although it is `untrusted_input_facing`.
// - CSR-WO-2005 §1.2: it opens with mode `wx` only (src/write.ts `create`), so the basis is true of the
//   code: an existing note, a hard link and a symlink included, is never opened for writing.
// - `containment_domain`: the notes root, and nothing else (architecture §5 *Containment matching*).

import type { PinnableTool } from "@clearseal/core";

import { NAME, NOTE_NAME, refusal } from "./notes.ts";
import { create } from "./write.ts";

/** The most text a writing tool takes: 64 KiB of UTF-8. The pinned schema's maxLength bounds code
 *  points; the handler bounds the bytes. */
export const MAX_TEXT = 64 * 1024;

/** The `text` input of the two tools that write a caller's text. */
export const TEXT_SCHEMA = { type: "string", maxLength: MAX_TEXT, description: "The note's text: at most 64 KiB of UTF-8." } as const;

/** The text as the bytes to write; undefined unless it is a string of at most MAX_TEXT bytes. */
export function textBytes(text: unknown): Buffer | undefined {
  if (typeof text !== "string") return undefined;
  const bytes = Buffer.from(text, "utf8");
  return bytes.length > MAX_TEXT ? undefined : bytes;
}

/** The notes.append definition for a store root. */
export function notesAppend(root: string): PinnableTool {
  return {
    name: "notes.append",
    description: "Adds a new note to the teaching notes store, with the given name and text. It never overwrites or removes a note: a name already in use is refused. The text may be untrusted content; it is stored as data.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", pattern: NOTE_NAME, description: "The new note's file name, such as today.md." }, text: TEXT_SCHEMA },
      required: ["name", "text"],
      additionalProperties: false,
    },
    capability: {
      capability_class: "owned_state",
      untrusted_input_facing: true,
      scope: "notes",
      privacy_sensitive: false,
      recoverability_basis: "create-only: a call adds a new note and never overwrites or removes one",
      elevated: false,
      containment_domain: [`fs:${root}`],
    },
    handler: async (args, ctx) => {
      // The core validated both against the pinned schema; repeated so the path and the bytes come from
      // nothing but values that passed.
      const name = args["name"];
      if (typeof name !== "string" || !NAME.test(name)) throw new Error("not a note name");
      const bytes = textBytes(args["text"]);
      if (bytes === undefined) return refusal(`The text for ${name} is larger than 64 KiB of UTF-8.`);
      const done = await create(ctx.cage, `${root}/${name}`, bytes);
      return done === "created" ? { content: [{ type: "text", text: `Added the note ${name}.` }] } : refusal(`There is already a note named ${name}; notes.append never overwrites one.`);
    },
  };
}
