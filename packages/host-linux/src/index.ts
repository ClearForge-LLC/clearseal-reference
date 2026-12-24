// The Linux host edition's public entry (CSR-WO-3000). It does not name its manifest: the operator does, in
// CLEARSEAL_MANIFEST (pins/host-linux.json is the approved one for the default settings).
//
// ClearSeal clauses it serves:
// - N1, the supply boundary (architecture §5 *Where OS primitives live*): an edition exports its tool definitions and
//   its configuration schema, and assembles nothing. package.json's "clearseal.exports" declares each export's kind.
// - NODE-1 (the first run's F4): the definitions are a function of the edition's validated settings, called once by
//   the core before the pin gate hashes them, so the operator's root and unit lists are in what is pinned.
// - N7, no exec: no tool here is `arbitrary_exec`, and none takes a program or an argument vector.
// - Fine-grained (the roadmap's 2026-12-16 amendment): one action per tool, so a caller can be granted one action
//   without another.

import type { PinnableTool } from "@clearseal/core";

import { settingsOf } from "./config.ts";
import { diskMounts } from "./disk.ts";
import { dirList, fileCreate, fileRead } from "./files.ts";
import { hostStatus } from "./host.ts";
import { networkSummary } from "./network.ts";
import { processList } from "./processes.ts";
import { serviceJournal, serviceRestart, serviceStatus } from "./services.ts";

/** The edition's tools for its validated settings: the service tools only when their unit list is set. With no
 *  setting, the tools pins/host-linux.json pins. */
export function definitions(settings: Readonly<Record<string, string>>): PinnableTool[] {
  const { root, units, restartUnits } = settingsOf(settings);
  const tools = [hostStatus(), networkSummary(), diskMounts(), processList(), fileRead(root), fileCreate(root), dirList(root)];
  if (units.length > 0) tools.push(serviceStatus(units), serviceJournal(units));
  if (restartUnits.length > 0) tools.push(serviceRestart(restartUnits, units));
  return tools;
}

export { configSchema } from "./config.ts";
