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
// - CSR-WO-2005 §1.2: it writes through src/write.ts, so a planted hard link is refused before
//   anything is truncated.
// - `containment_domain`: the notes root, and nothing else.

import type { PinnableTool } from "@clearseal/core";

import { TEXT_SCHEMA, textBytes } from "./append.ts";
import { NAME, NOTE_NAME, refusal } from "./notes.ts";
import { overwrite } from "./write.ts";

/** The notes.replace definition for a store root. */
export function notesReplace(root: string): PinnableTool {
  return {
    name: "notes.replace",
    description: "Replaces the whole text of an existing note, by name, with the given text; the old text cannot be recovered. It never creates a note. Its input is the caller's own, and it returns no note text. Every call is approved first.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", pattern: NOTE_NAME, description: "The existing note's file name, such as today.md." }, text: TEXT_SCHEMA },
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
      const name = args["name"];
      if (typeof name !== "string" || !NAME.test(name)) throw new Error("not a note name");
      const bytes = textBytes(args["text"]);
      if (bytes === undefined) return refusal(`The text for ${name} is larger than 64 KiB of UTF-8.`);
      const done = await overwrite(ctx.cage, `${root}/${name}`, bytes);
      if (done === "missing") return refusal(`There is no note named ${name}; notes.replace never creates one.`);
      if (done === "linked") return refusal(`The note ${name} has more than one link, so it is not overwritten.`);
      return { content: [{ type: "text", text: `Replaced the text of ${name}.` }] };
    },
  };
}
