// CSR-WO-3004a round 2 (FEEDBACK F115): the sweep test/node/lockdown.test.ts runs over instances of the permitted
// globals' classes, written apart from the lockdown's own walk (node/lockdown.ts instancePrototypes) so that a walk
// the lockdown shortened is not the one that checks it. A prototype counts when two separate builds of the instances
// both reach it: that one is shared by every instance of its kind, the edition's and the core's alike.

const isObject = (v: unknown): v is object => (typeof v === "object" && v !== null) || typeof v === "function";

/** Every unfrozen prototype reachable from `made`, through prototype chains, own data values and getters (called on
 *  the instance), to a depth of four, by a label. */
function unfrozenFrom(made: Record<string, unknown[]>): Map<object, string> {
  const found = new Map<object, string>();
  const seen = new Set<object>();
  for (const [name, values] of Object.entries(made)) {
    const pending: [object, number][] = values.filter(isObject).map((v) => [v, 0]);
    for (let i = 0; i < pending.length; i++) {
      const [o, depth] = pending[i] as [object, number];
      if (seen.has(o) || depth > 4) continue;
      seen.add(o);
      for (let p = Object.getPrototypeOf(o) as object | null; p !== null; p = Object.getPrototypeOf(p) as object | null) {
        if (!Object.isFrozen(p) && !found.has(p)) {
          const ctor = (Object.getOwnPropertyDescriptor(p, "constructor")?.value as { name?: unknown } | undefined)?.name;
          found.set(p, `${name}: ${typeof ctor === "string" ? ctor : "?"} [${Object.getOwnPropertyNames(p).slice(0, 5).join(",")}]`);
        }
        for (const key of Reflect.ownKeys(p)) {
          const getter = (Object.getOwnPropertyDescriptor(p, key) as { get?: unknown } | undefined)?.get;
          if (typeof getter !== "function") continue;
          try {
            const v: unknown = Reflect.apply(getter, o, []);
            if (isObject(v)) pending.push([v, depth + 1]);
          } catch {
            // A getter that refuses this receiver.
          }
        }
      }
      for (const key of Reflect.ownKeys(o)) {
        const d = Object.getOwnPropertyDescriptor(o, key);
        if (d !== undefined && "value" in d && isObject(d.value)) pending.push([d.value, depth + 1]);
      }
    }
  }
  return found;
}

/** The labels of the unfrozen prototypes both builds reach. */
export function sharedUnfrozen(first: Record<string, unknown[]>, second: Record<string, unknown[]>): string[] {
  const a = unfrozenFrom(first);
  const b = unfrozenFrom(second);
  return [...a].filter(([p]) => b.has(p)).map(([, label]) => label);
}
