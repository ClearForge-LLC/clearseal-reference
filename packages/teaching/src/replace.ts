// notes.replace: the fourth lesson, plain `elevated` (CSR-WO-2005 §1.1, tool 4).
//
// ClearSeal clauses it serves:
// - Capability class `state_change` (N7): it overwrites an existing note, and the old text cannot be
//   recovered. It never creates a note.
// - CAP-7: `elevated: true`, so every call is approved first, and the node refuses to start without an
//   approval backend (APPROVAL_BACKEND=listener). It is not `untrusted_input_facing` (its input is the
//   caller's own text, and it returns no note), so it carries no Rule-of-Two obligation: a delegated
//   approver may decide it (APR-6), and a ceiling window may cover it for one principal (WIN-3, WIN-19).
// - APR-2, APR-3: a grant binds this tool, this caller and these exact arguments, and is spent once.
// - APR-17: its text is bounded so that every call its pinned schema admits can be shown whole to the
//   person approving it, and so approved (src/notes.ts, APPROVABLE_TEXT).
// - CSR-WO-2013 §1.6: it writes the whole note through the core's `cage.replace` (containment/RULES.md
//   CNT-4…CNT-10): a new file renamed over the note, so nothing is truncated or written in place, and a
//   hard link planted in the root keeps its other name's bytes.
// - N2 and its pinned description ("It never creates a note"): `cage.replace` creates a file that is not
//   there, so the handler first opens the note through the cage to read. A missing note is refused here;
//   anything but a regular file inside the root is refused by the cage. README (known limits) states the
//   race this leaves: a note removed by something outside the edition between the check and the rename.
// - Fix round 2 (F1): the check and the replace run inside `serialised` for the note's path
//   (src/write.ts), so two approved replaces of one note in this node run one after the other.
// - `containment_domain`: the notes root, and nothing else.

import type { PinnableTool } from "@clearseal/core";

import { APPROVABLE_TEXT_SCHEMA, nameOf, NOTE_NAME, openNote, refusal, textOf } from "./notes.ts";
import { serialised } from "./write.ts";

/** The notes.replace definition for a store root. */
export function notesReplace(root: string): PinnableTool {
  return {
    name: "notes.replace",
    description: "Replaces the whole text of an existing note, by name, with the given text; the old text cannot be recovered. It never creates a note. Its input is the caller's own, and it returns no note text. Every call is approved first.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", pattern: NOTE_NAME, description: "The existing note's file name, such as today.md." }, text: APPROVABLE_TEXT_SCHEMA },
      required: ["name", "text"],
      additionalProperties: false,
    },
    capability: {
      capability_class: "state_change",
      untrusted_input_facing: false,
      scope: "notes",
      privacy_sensitive: false,
      recoverability_basis: null,
      elevated: true,
      containment_domain: [`fs:${root}`],
    },
    handler: async (args, ctx) => {
      const name = nameOf(args);
      const path = `${root}/${name}`;
      const bytes = Buffer.from(textOf(args), "utf8");
      return serialised(path, async () => {
        const note = await openNote(ctx.cage, root, name);
        // The control: it never creates a note, and the cage's replace would.
        if (note === undefined) return refusal(`There is no note named ${name}; notes.replace never creates one.`);
        // Closed before the rename: on Windows a rename over a file that a handle holds open fails.
        await note.close();
        await ctx.cage.replace(path, bytes);
        return { content: [{ type: "text", text: `Replaced the text of ${name}.` }] };
      });
    },
  };
}
