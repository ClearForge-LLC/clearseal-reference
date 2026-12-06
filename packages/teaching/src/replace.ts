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
// - CSR-WO-2005 §1.2: it writes through src/write.ts, so a planted hard link is refused before
//   anything is truncated; and inside `serialised` for the note's path, so two approved replaces of
//   one note never interleave (fix round 2, F1).
// - `containment_domain`: the notes root, and nothing else.

import type { PinnableTool } from "@clearseal/core";

import { APPROVABLE_TEXT_SCHEMA, nameOf, NOTE_NAME, refusal, textOf } from "./notes.ts";
import { overwrite, serialised } from "./write.ts";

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
      const done = await serialised(path, () => overwrite(ctx.cage, path, Buffer.from(textOf(args), "utf8")));
      if (done === "missing") return refusal(`There is no note named ${name}; notes.replace never creates one.`);
      if (done === "linked") return refusal(`The note ${name} has more than one link, so it is not overwritten.`);
      return { content: [{ type: "text", text: `Replaced the text of ${name}.` }] };
    },
  };
}
