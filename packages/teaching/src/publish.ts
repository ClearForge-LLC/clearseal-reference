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
// - CSR-WO-2013 §1.6: it writes the copy whole through the core's `cage.replace` (containment/RULES.md
//   CNT-4…CNT-10), which creates it or renames a new file over an earlier copy, so nothing is truncated or
//   written in place, and a hard link planted in the publish root keeps its other name's bytes.
// - CSR-WO-2005 §1.2: it publishes no source note that has a second link, whose bytes may be another
//   file's (README, known limits).
// - Fix round 2 (F1): it holds the copy's path (src/write.ts `serialised`) over the read and compare too,
//   not the write alone, so two publishes of one copy never interleave: a publish that compared earlier
//   never overwrites a later one's copy (test/one-writer.test.ts).
// - The architect's ruling D4 (CSR-WO-2013a): it holds the note's path too, as notes.replace does, so in
//   this node a publish never races a replace of the note (test/note-lock.test.ts). The two paths are taken
//   in one order, sorted, so two calls that each hold both never wait on each other.

import type { PinnableTool } from "@clearseal/core";

import { APPROVABLE_TEXT_SCHEMA, nameOf, NOTE_NAME, openNote, readUpTo, refusal, textOf } from "./notes.ts";
import { serialised } from "./write.ts";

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
      const [first, second] = [`${root}/${name}`, target].sort();
      const holdingBoth = <T>(work: () => Promise<T>): Promise<T> => serialised(first ?? target, () => (second === undefined || second === first ? work() : serialised(second, work)));
      return holdingBoth(async () => {
        const source = await openNote(ctx.cage, root, name);
        if (source === undefined) return refusal(`There is no note named ${name}.`);
        let bytes: Buffer;
        try {
          const links = (await source.stat()).nlink;
          // No name left: notes.replace renamed a new note over this one after it was opened.
          if (links === 0) return refusal(`The note ${name} was replaced while it was being published, so it is not published; try again.`);
          // A second name for the note may lie outside the root: its bytes are then another file's.
          if (links !== 1) return refusal(`The note ${name} has more than one link, so it is not published.`);
          bytes = await readUpTo(source, approved.length);
        } finally {
          await source.close();
        }
        // What is published is what was approved: the note's bytes, only when they are the call's text.
        if (!bytes.equals(approved)) return refusal(`The note ${name} does not hold exactly the text this call gives, so nothing is published.`);
        await ctx.cage.replace(target, bytes);
        return { content: [{ type: "text", text: `Published ${name} (${String(bytes.length)} bytes).` }] };
      });
    },
  };
}
