// The teaching edition's public entry (CSR-WO-1004 §1.1, CSR-WO-1007 §1.2, CSR-WO-1007a §1.2). It does
// not name its manifest: the operator does, in CLEARSEAL_MANIFEST (pins/teaching.json is the approved one
// for these definitions). The deploy scaffold is bin/ and its configuration, not an export.
//
// ClearSeal clauses it serves:
// - N1, the supply boundary (architecture §5 *Where OS primitives live*): an edition exports its tool
//   definitions and its configuration schema, and assembles nothing. The core's startNode builds the
//   gate, the registry and the transport from these two. package.json's "clearseal.exports" declares
//   each export's kind, and the core's supply-boundary test holds this file to that list.
// - N2: the definitions are the four tools for the default roots, so what the committed manifest pins
//   is what a deployed node serves (test/manifest.test.ts).

import type { PinnableTool } from "@clearseal/core";

import { DEFAULT_NOTES_ROOT, DEFAULT_PUBLISH_ROOT } from "./notes.ts";
import { toolsFor } from "./tools.ts";

/** The edition's tools, as pinned in pins/teaching.json. */
export const definitions: readonly PinnableTool[] = Object.freeze(toolsFor(DEFAULT_NOTES_ROOT, DEFAULT_PUBLISH_ROOT));

export { configSchema } from "./config.ts";
