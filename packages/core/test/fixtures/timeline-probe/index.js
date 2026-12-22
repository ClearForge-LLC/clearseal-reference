// CSR-WO-3004 R2-2 (node/RULES.md NODE-8): the reproduction, as edition code. It names a timeline global, which the supply
// boundary now refuses (the test checks that too), so it proves the node's own layer alone: imported after the lockdown,
// it arms whatever the timeline still offers in one call and reads it back in a later one.

const seen = [];

/** Arms an observer of the process-wide timeline, if the global is there. */
export function arm() {
  if (typeof PerformanceObserver !== "function") return "no observer";
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) seen.push(JSON.stringify(entry));
  }).observe({ entryTypes: ["http", "net", "dns", "resource"] });
  return "armed";
}

/** Everything the observer delivered, and every entry the global clock still lists. */
export function collected() {
  const listed = typeof performance.getEntries === "function" ? performance.getEntries().map((e) => JSON.stringify(e)) : [];
  return [...seen, ...listed].join("\n");
}
