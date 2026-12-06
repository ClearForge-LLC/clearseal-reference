// notes.publish: the third lesson, Rule-of-Two (CSR-WO-2005 §1.1, tool 3).
//
// ClearSeal clauses it serves:
// - Capability class `state_change` (N7): it writes a note's bytes to a declared sink, and may replace an
//   earlier copy there, which cannot be undone.
// - CAP-2 (Rule-of-Two, CSR-WO-2001b M5b): it is `untrusted_input_facing` (the note's text is untrusted)
//   and `state_change`, so it must be `elevated`: every call is approved first, and containment alone no
//   longer discharges it. A copy pinned with `elevated: false` refuses start.
// - APR-6: its approvals are decided by a person only, unless the operator lists its exact tool_hash in
//   APPROVAL_DELEGATE_CONTAINED, which its non-empty containment domain makes possible. WIN-1: no
//   window ever covers it.
// - `containment_domain`: the notes root and the publish root, both pinned and hashed.
// - APR-2 and the architect's ruling on PR 117 (D3): the call gives the note's text as well as its name,
//   and the handler publishes only if the note holds exactly that text. A grant binds both arguments,
//   so the person approves the exact text that is published, and a note changed after the approval is
//   refused. APR-17: the text is bounded so that every call can be shown whole (APPROVABLE_TEXT).
// - CSR-WO-2005 §1.2: it writes through src/write.ts, so a planted hard link in the publish root is
//   refused before anything is truncated; and it publishes no source note that has a second link,
//   whose bytes may be another file's (README, known limits).
// - Fix round 2 (F1): it holds the copy's path (`serialised`) over the read, the compare and the whole
//   create-or-overwrite, so two publishes of one note run one after the other. Holding it over the
//   write alone would stop a hybrid copy but not a stale one: A compares, B compares and publishes, then
//   A writes, and the copy is a text the note no longer holds. Only a publish writes the copy, so each
//   publish takes effect at its compare; a replace of the note after that compare is a later change.

import type { PinnableTool } from "@clearseal/core";

import { APPROVABLE_TEXT_SCHEMA, nameOf, NOTE_NAME, openNote, readUpTo, refusal, textOf } from "./notes.ts";
import { create, overwrite, serialised } from "./write.ts";

/** The notes.publish definition for a store root and a publish root. */
export function notesPublish(root: string, publishRoot: string): PinnableTool {
  return {
    name: "notes.publish",
    description: "Publishes a copy of one note, by name, to the publish store, replacing an earlier copy of the same name there. The call also gives the note's text, and the note is published only if it holds exactly that text, so the person approving the call approves what is published. The note's text is untrusted content: it is copied as bytes and never followed. Every call is approved first.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", pattern: NOTE_NAME, description: "The note's file name, such as today.md." }, text: APPROVABLE_TEXT_SCHEMA },
      required: ["name", "text"],
      additionalProperties: false,
    },
    capability: {
      capability_class: "state_change",
      untrusted_input_facing: true,
      scope: "notes",
      privacy_sensitive: false,
      recoverability_basis: null,
      elevated: true,
      containment_domain: [`fs:${root}`, `fs:${publishRoot}`],
    },
    handler: async (args, ctx) => {
      const name = nameOf(args);
      const approved = Buffer.from(textOf(args), "utf8");
      const target = `${publishRoot}/${name}`;
      return serialised(target, async () => {
        const source = await openNote(ctx.cage, root, name);
        if (source === undefined) return refusal(`There is no note named ${name}.`);
        let bytes: Buffer;
        try {
          // A second name for the note may lie outside the root: its bytes are then another file's.
          if ((await source.stat()).nlink !== 1) return refusal(`The note ${name} has more than one link, so it is not published.`);
          bytes = await readUpTo(source, approved.length);
        } finally {
          await source.close();
        }
        // What is published is what was approved: the note's bytes, only when they are the call's text.
        if (!bytes.equals(approved)) return refusal(`The note ${name} does not hold exactly the text this call gives, so nothing is published.`);
        const done = (await create(ctx.cage, target, bytes)) === "created" ? "created" : await overwrite(ctx.cage, target, bytes);
        if (done === "linked") return refusal(`The published copy of ${name} has more than one link, so it is not overwritten.`);
        if (done === "missing") return refusal(`The published copy of ${name} changed while it was being written; try again.`);
        return { content: [{ type: "text", text: `Published ${name} (${String(bytes.length)} bytes).` }] };
      });
    },
  };
}
