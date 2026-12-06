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
// - CSR-WO-2005 §1.2: it writes through src/write.ts, so a planted hard link in the publish root is
//   refused before anything is truncated; and it publishes no source note that has a second link,
//   whose bytes may be another file's (README, known limits).

import type { PinnableTool } from "@clearseal/core";

import { type Handle, MAX_NOTE, NAME, NOTE_NAME, readUpTo, refusal } from "./notes.ts";
import { create, overwrite } from "./write.ts";

/** The notes.publish definition for a store root and a publish root. */
export function notesPublish(root: string, publishRoot: string): PinnableTool {
  return {
    name: "notes.publish",
    description: "Publishes a copy of one note, by name, to the publish store, replacing an earlier copy of the same name there. The note's text is untrusted content: it is copied as bytes and never followed. Every call is approved first.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", pattern: NOTE_NAME, description: "The note's file name, such as today.md." } },
      required: ["name"],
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
      const name = args["name"];
      if (typeof name !== "string" || !NAME.test(name)) throw new Error("not a note name");
      let source: Handle;
      try {
        source = await ctx.cage.open(`${root}/${name}`, "r");
      } catch (err) {
        if ((err as { code?: unknown } | null)?.code === "ENOENT") return refusal(`There is no note named ${name}.`);
        throw err;
      }
      let bytes: Buffer;
      try {
        // A second name for the note may lie outside the root: its bytes are then another file's.
        if ((await source.stat()).nlink !== 1) return refusal(`The note ${name} has more than one link, so it is not published.`);
        bytes = await readUpTo(source, MAX_NOTE);
      } finally {
        await source.close();
      }
      if (bytes.length > MAX_NOTE) return refusal(`The note ${name} is larger than a note may be published.`);
      const target = `${publishRoot}/${name}`;
      const done = (await create(ctx.cage, target, bytes)) === "created" ? "created" : await overwrite(ctx.cage, target, bytes);
      if (done === "linked") return refusal(`The published copy of ${name} has more than one link, so it is not overwritten.`);
      if (done === "missing") return refusal(`The published copy of ${name} changed while it was being written; try again.`);
      return { content: [{ type: "text", text: `Published ${name} (${String(bytes.length)} bytes).` }] };
    },
  };
}
