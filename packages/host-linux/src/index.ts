// The Linux host edition's public entry (CSR-WO-3000). It does not name its manifest: the operator does, in
// CLEARSEAL_MANIFEST (pins/host-linux.json is the approved one for the default settings).
//
// ClearSeal clauses it serves:
// - N1, the supply boundary (architecture §5 *Where OS primitives live*): an edition exports its tool definitions and
//   its configuration schema, and assembles nothing. package.json's "clearseal.exports" declares each export's kind.
// - NODE-1 (the first run's F4): the definitions are a function of the edition's validated settings, called once by
//   the core before the pin gate hashes them, so the operator's root and unit lists are in what is pinned.

import type { PinnableTool } from "@clearseal/core";

import { settingsOf } from "./config.ts";
import { toolsFor } from "./tools.ts";

/** The edition's tools for its validated settings; with none set, the tools pins/host-linux.json pins. */
export function definitions(settings: Readonly<Record<string, string>>): PinnableTool[] {
  return toolsFor(settingsOf(settings));
}

export { configSchema } from "./config.ts";
