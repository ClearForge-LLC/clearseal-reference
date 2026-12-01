// The window policy (CSR-WO-2003 §1.5; ceiling/RULES.md WIN-6…WIN-10): the deployer's choice below the
// ceiling, a second pinned artifact. Read once at start by the manifest's own reader (node/start.ts),
// parsed here, checked against the manifest's names when read and against the gate's admission at start.
// Every refusal names what it refuses; nothing is dropped silently.

import { identityOf } from "../approval/book.ts";
import { PRINCIPAL } from "../approval/settings.ts";
import type { CapabilityTag } from "../pinning/manifest.ts";
import { JsonParseError, parseJsonStrict } from "../transport/json.ts";
import { windowEligible } from "./eligible.ts";

/** A window policy that refuses start (N4), naming the key or the tool. */
export class WindowPolicyError extends Error {
  override name = "WindowPolicyError";
}

export interface WindowPolicy {
  readonly v: 1;
  /** The longest window a person may open, in seconds. The core sets no upper bound (call 2). */
  readonly maxSeconds: number;
  /** A window with no honoured call for this long closes. */
  readonly idleSeconds: number;
  /** The `sub` values a window may name. */
  readonly principals: readonly string[];
  /** The tools a window may cover, each pinned and window-eligible. */
  readonly tools: readonly string[];
}

/** WIN-7: exactly these keys. */
const KEYS: readonly string[] = ["v", "max_seconds", "idle_seconds", "principals", "tools"];


/** The longest list the policy (or a proposal) may hold, and the longest tool name (the protocol's 128). */
export const MAX_ENTRIES = 1_000;
const MAX_TOOL_NAME = 128;

function names(o: Record<string, unknown>, key: "principals" | "tools"): string[] {
  const list = o[key];
  if (!Array.isArray(list) || list.length === 0) throw new WindowPolicyError(`the window policy's ${key} must be a non-empty list`);
  if (list.length > MAX_ENTRIES) throw new WindowPolicyError(`the window policy's ${key} lists at most ${String(MAX_ENTRIES)} names`);
  const seen = new Set<string>();
  for (const name of list as unknown[]) {
    if (typeof name !== "string") throw new WindowPolicyError(`the window policy's ${key} must list strings`);
    if (key === "principals" ? !PRINCIPAL.test(name) : name.length === 0 || name.length > MAX_TOOL_NAME) throw new WindowPolicyError(`the window policy's ${key} lists ${JSON.stringify(name.slice(0, 64))}, which is not a ${key === "principals" ? "principal" : "tool"} name`);
    // WIN-7: no wildcard, anywhere in a name: a window names what it covers.
    if (name.includes("*")) throw new WindowPolicyError(`the window policy's ${key} lists ${JSON.stringify(name.slice(0, 64))}: no wildcard; a window names exactly who and what it covers`);
    const id = key === "principals" ? identityOf(name) : name;
    if (seen.has(id)) throw new WindowPolicyError(`the window policy's ${key} lists ${JSON.stringify(name.slice(0, 64))} twice${key === "principals" ? " (compared as identities)" : ""}`);
    seen.add(id);
  }
  return list as string[];
}

/** The sanity cap on max_seconds and idle_seconds: one year. */
export const MAX_POLICY_SECONDS = 31_536_000;

function seconds(o: Record<string, unknown>, key: "max_seconds" | "idle_seconds"): number {
  const value = o[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new WindowPolicyError(`the window policy's ${key} must be a whole number of seconds, at least 1`);
  // CSR-WO-2012 §1.14, the architect's reading of the no-core-cap ruling: a window longer than a year is a typo.
  if (value > MAX_POLICY_SECONDS) throw new WindowPolicyError(`the window policy's ${key} is over a year (${String(MAX_POLICY_SECONDS)} s): a window that long is a typo, not a choice`);
  return value;
}

/** Parses and checks a policy's text (WIN-7). Throws WindowPolicyError naming the key. */
export function parseWindowPolicy(text: string): Readonly<WindowPolicy> {
  let v: unknown;
  try {
    v = parseJsonStrict(text, 4);
  } catch (err) {
    if (err instanceof JsonParseError) throw new WindowPolicyError(`the window policy is not strict JSON (${err.kind})`);
    throw err;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new WindowPolicyError("the window policy must be a JSON object");
  const o = v as Record<string, unknown>;
  const unknown = Object.keys(o).filter((k) => !KEYS.includes(k));
  if (unknown.length > 0) throw new WindowPolicyError(`the window policy has keys it may not: ${unknown.map((k) => JSON.stringify(k.slice(0, 32))).join(", ")}; it holds exactly ${KEYS.join(", ")}`);
  const missing = KEYS.filter((k) => !Object.hasOwn(o, k));
  if (missing.length > 0) throw new WindowPolicyError(`the window policy lacks ${missing.join(", ")}`);
  if (o["v"] !== 1) throw new WindowPolicyError("the window policy's v must be 1");
  const maxSeconds = seconds(o, "max_seconds");
  const idleSeconds = seconds(o, "idle_seconds");
  if (idleSeconds > maxSeconds) throw new WindowPolicyError("the window policy's idle_seconds must be at most its max_seconds");
  return Object.freeze({ v: 1, maxSeconds, idleSeconds, principals: Object.freeze(names(o, "principals")), tools: Object.freeze(names(o, "tools")) });
}

/** WIN-8, when the policy is read: every listed tool is pinned in the approved manifest. */
export function checkPolicyPinned(policy: Readonly<WindowPolicy>, pinnedNames: readonly string[]): void {
  const pinned = new Set(pinnedNames);
  for (const tool of policy.tools) if (!pinned.has(tool)) throw new WindowPolicyError(`the window policy lists ${JSON.stringify(tool)}, which the approved manifest does not pin`);
}

/**
 * WIN-8, at start: every listed tool is admitted, and window-eligible from the gate's frozen, hashed
 * snapshot of its tag. The windowable set: listed AND eligible, always both (§1.1).
 */
export function windowableTools(policy: Readonly<WindowPolicy>, admitted: readonly { readonly name: string; readonly capability: Readonly<CapabilityTag> }[]): ReadonlySet<string> {
  const byName = new Map(admitted.map((t) => [t.name, t.capability]));
  for (const tool of policy.tools) {
    const tag = byName.get(tool);
    if (tag === undefined) throw new WindowPolicyError(`the window policy lists ${JSON.stringify(tool)}, which the pin gate did not admit`);
    if (!windowEligible(tag)) throw new WindowPolicyError(`the window policy lists ${JSON.stringify(tool)}, which no window may cover: only an elevated tool with no Rule-of-Two obligation, and never arbitrary_exec, may be windowed (ceiling/RULES.md WIN-1…WIN-3)`);
  }
  return new Set(policy.tools);
}
