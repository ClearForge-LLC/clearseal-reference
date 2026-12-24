// host.status: uptime, load and memory, from three kernel files (CSR-WO-3000 "The tools", FEEDBACK §0.1).
//
// ClearSeal clauses it serves:
// - Capability class `read_only` (N7): it changes nothing, and its cage opens files for reading only.
// - `containment_domain`: one `fs:` root per file it reads, never `fs:/proc` (the WO's 2026-12-17 amendment):
//   under these roots the cage refuses every other file, the node's own `/proc/self/environ` included.
// - Architecture §3.1: it reaches the host only through `ctx.cage`.

import type { PinnableTool } from "@clearseal/core";

import { answer, decimal, fieldsOf, linesOf, readKernelText } from "./read.ts";

export const UPTIME = "/proc/uptime";
export const LOADAVG = "/proc/loadavg";
export const MEMINFO = "/proc/meminfo";

/** `/proc/uptime`: seconds up, and seconds idle summed over every processor. */
export function parseUptime(text: string): { uptime_seconds: number; idle_seconds: number } {
  const [up, idle] = fieldsOf(text);
  return { uptime_seconds: decimal(up, "uptime"), idle_seconds: decimal(idle, "idle time") };
}

/** `/proc/loadavg`: the three load averages, and the runnable and total scheduling entities. */
export function parseLoadavg(text: string): { load_1m: number; load_5m: number; load_15m: number; runnable: number; entities: number } {
  const [one, five, fifteen, ratio] = fieldsOf(text);
  const [runnable, entities] = (ratio ?? "").split("/");
  return {
    load_1m: decimal(one, "load_1m"),
    load_5m: decimal(five, "load_5m"),
    load_15m: decimal(fifteen, "load_15m"),
    runnable: decimal(runnable, "runnable"),
    entities: decimal(entities, "entities"),
  };
}

/** The `/proc/meminfo` fields answered, each in KiB. */
export const MEMINFO_FIELDS = ["MemTotal", "MemFree", "MemAvailable", "Buffers", "Cached", "SwapTotal", "SwapFree"] as const;

/** `/proc/meminfo`'s fields above, in KiB. A field the kernel does not write is null. */
export function parseMeminfo(text: string): Record<string, number | null> {
  const values = new Map<string, string>();
  for (const line of linesOf(text)) {
    const colon = line.indexOf(":");
    if (colon > 0) values.set(line.slice(0, colon), line.slice(colon + 1).trim());
  }
  const memory: Record<string, number | null> = {};
  for (const name of MEMINFO_FIELDS) {
    const value = values.get(name);
    if (value === undefined) {
      memory[`${name}_kib`] = null;
      continue;
    }
    const [amount, unit] = fieldsOf(value);
    if (unit !== "kB") throw new Error(`${name}: not in kB`);
    memory[`${name}_kib`] = decimal(amount, name);
  }
  return memory;
}

/** The host.status definition. */
export function hostStatus(): PinnableTool {
  return {
    name: "host.status",
    description: "Reports the host's uptime, load averages and memory, read from the kernel's /proc files. It changes nothing.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    capability: {
      capability_class: "read_only",
      untrusted_input_facing: false,
      scope: "host",
      privacy_sensitive: false,
      recoverability_basis: null,
      elevated: false,
      // In canonical order (A7: sorted by UTF-16 code unit), as the core parses a domain.
      containment_domain: [`fs:${LOADAVG}`, `fs:${MEMINFO}`, `fs:${UPTIME}`],
    },
    handler: async (_args, ctx) => {
      const uptime = parseUptime(await readKernelText(ctx.cage, UPTIME));
      const load = parseLoadavg(await readKernelText(ctx.cage, LOADAVG));
      const memory = parseMeminfo(await readKernelText(ctx.cage, MEMINFO));
      return answer({ ...uptime, ...load, memory });
    },
  };
}
