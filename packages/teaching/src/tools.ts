// The teaching edition's four tools, as one list (CSR-WO-2005 §1.1): the list the exported definitions
// are built from, so what is pinned is what is served. Tests and the tour build it for temporary roots
// and pin that.
//
// ClearSeal clauses it serves:
// - N1, the supply boundary: the edition is these definitions and a configuration schema, and assembles
//   nothing; the core admits each only if the operator's manifest pins its hash (N2).
// - N7, the four rungs, one lesson each: `read_only` (notes.read), `owned_state` (notes.append),
//   `state_change` under Rule-of-Two (notes.publish) and plain `elevated` `state_change` (notes.replace).
//   `arbitrary_exec` is not here: it exists only as a test fixture, refused (architecture §3.3).

import type { PinnableTool } from "@clearseal/core";

import { notesAppend } from "./append.ts";
import { notesRead } from "./notes.ts";
import { notesPublish } from "./publish.ts";
import { notesReplace } from "./replace.ts";

/** The edition's tools for a notes root and a publish root. */
export function toolsFor(root: string, publishRoot: string): PinnableTool[] {
  return [notesRead(root), notesAppend(root), notesPublish(root, publishRoot), notesReplace(root)];
}
