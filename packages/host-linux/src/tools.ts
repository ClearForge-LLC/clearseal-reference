// The edition's tools, as one list built from its settings (CSR-WO-3000 "The tools"): the list the exported
// definitions are, so what is pinned is what is served.
//
// ClearSeal clauses it serves:
// - N1, the supply boundary: the edition is these definitions and a configuration schema, and assembles nothing; the
//   core admits each only if the operator's manifest pins its hash (N2).
// - N7, no exec: no tool here is `arbitrary_exec`, and none takes a program or an argument vector.
// - Fine-grained (the roadmap's 2026-12-16 amendment): one action per tool, so a caller can be granted one action
//   without another.

import type { PinnableTool } from "@clearseal/core";

import type { HostSettings } from "./config.ts";
import { diskMounts } from "./disk.ts";
import { dirList, fileCreate, fileRead } from "./files.ts";
import { hostStatus } from "./host.ts";
import { networkSummary } from "./network.ts";
import { processList } from "./processes.ts";
import { serviceJournal, serviceRestart, serviceStatus } from "./services.ts";

/** The tools for a set of settings: the service tools only when their unit list is set. */
export function toolsFor(settings: HostSettings): PinnableTool[] {
  const tools = [hostStatus(), networkSummary(), diskMounts(), processList(), fileRead(settings.root), fileCreate(settings.root), dirList(settings.root)];
  if (settings.units.length > 0) tools.push(serviceStatus(settings.units), serviceJournal(settings.units));
  if (settings.restartUnits.length > 0) tools.push(serviceRestart(settings.restartUnits));
  return tools;
}
