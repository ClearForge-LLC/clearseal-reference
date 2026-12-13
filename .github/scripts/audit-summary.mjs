// The dependency audit gate (CSR-WO-2014; the gate's rulings of 2026-12-06 and 2026-12-08, architecture §10).
// It FAILS the build, replacing CSR-WO-0002 §1.8's "reports and never fails": this is a public reference other
// builders copy. It reads three `npm audit --json` reports (version 2), each with the exit status npm gave
// it: the root tree in full, the root tree's runtime dependencies alone (`--omit=dev`), and dev/as-harness.
// It also reads the written exceptions in .github/audit-exceptions.json.
//
// Thresholds by what ships (B.1). An advisory is RUNTIME when npm lists it in the `--omit=dev` report, wherever
// else it also appears; every other advisory is DEV (the root's dev-only tools, and the whole of
// dev/as-harness, a development harness that is a dependency of nothing). A runtime High or Critical fails;
// a dev Critical fails; a dev High does not. Without a complete runtime report, every advisory is runtime.
//
// It fails when:
//   - a gated advisory, in either tree, is not covered by an unexpired exception entry naming that
//     advisory on that package (an exception is per advisory, never per package);
//   - a report is missing or incomplete (the audit did not run, the registry was unreachable): it fails
//     closed, and a re-run is the answer to a registry outage;
//   - an exit status is missing, or the report does not explain it. Every `npm audit` line passes
//     `--audit-level=info`, so npm exits 1 exactly when the report counts an advisory at any level, and 0
//     when it counts none. A failed audit also exits 1, with an incomplete report, which fails above;
//   - a report contradicts itself or another: its counts disagree with its packages, an advisory cannot be
//     read, a package is High or Critical with no advisory that explains it, or the runtime report lists
//     an advisory the full root report does not;
//   - the exception file is missing, unreadable or not {"exceptions": [...]};
//   - an entry is malformed (a field missing, extra or invalid; a date that is not a calendar day; a dev
//     entry for a High, which excuses nothing that fails), has expired (it is valid through the end of its
//     `expires` day, UTC), matches no advisory in either tree, or names an advisory whose package,
//     severity or scope differs from the entry's.
// The summary is on every run. It says what failed, which entries applied, and plainly when a report could
// not be read. Only the command-line wrapper at the end reads the clock; `evaluate` takes today.
//
// Every guard whose deletion leaves the gate running has a deletion stub in audit-summary.test.mjs
// (northstar N5). The rest are type narrowing: deleting one makes the gate throw, which exits non-zero.
//
// Usage (from the repository root, after the `audit` job writes the three reports and their statuses):
//   node .github/scripts/audit-summary.mjs   (appends to $GITHUB_STEP_SUMMARY when it is set)

import { appendFileSync, readFileSync } from "node:fs";

/** The three reports, and the files the `audit` job writes each one's report and exit status to. */
export const TREES = [
  { name: "root", file: "audit-root.json", status: "audit-root.status" },
  { name: "root (runtime)", file: "audit-root-runtime.json", status: "audit-root-runtime.status" },
  { name: "dev/as-harness", file: "audit-dev-as-harness.json", status: "audit-dev-as-harness.status" },
];
const [ROOT, RUNTIME] = TREES.map((t) => t.name);
export const EXCEPTIONS = ".github/audit-exceptions.json";
const LEVELS = ["info", "low", "moderate", "high", "critical"];
/** What fails, by scope: in what the server ships, High and Critical; in the dev tools, Critical only. */
const FAILS = { runtime: ["high", "critical"], dev: ["critical"] };
const ADVISORY_URL = /^https:\/\/github\.com\/advisories\/(GHSA(?:-[0-9a-z]{4}){3})$/;

/** @typedef {{ tree: string, advisory: string, package: string, severity: string }} Advisory */
/** @typedef {{ advisory: string, package: string, severity: string, scope: "runtime" | "dev", reason: string, expires: string }} Entry */
/** @typedef {{ rule: string, text: string }} Failure */
/** @typedef {(rule: string, text: string) => void} Fail */

/** @param {unknown} o @returns {o is Record<string, unknown>} */
const isRecord = (o) => typeof o === "object" && o !== null && !Array.isArray(o);
/** @param {unknown} o @param {string} k @returns {unknown} */
const get = (o, k) => (isRecord(o) && Object.hasOwn(o, k) ? o[k] : undefined);

/** A calendar day written `YYYY-MM-DD`, and nothing else: the string must be the day it parses to. @param {unknown} v */
const isDay = (v) => {
  if (typeof v !== "string") return false;
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y ?? NaN, (m ?? NaN) - 1, d ?? NaN));
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === v;
};

/** Each field of an exception entry, and what it must be. No other field is allowed. */
const FIELDS = {
  /** @param {unknown} v */ advisory: (v) => typeof v === "string" && /^GHSA(?:-[0-9a-z]{4}){3}$/.test(v),
  /** @param {unknown} v */ package: (v) => typeof v === "string" && /^(?:@[a-z0-9-*~][a-z0-9-*._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(v),
  /** @param {unknown} v */ severity: (v) => typeof v === "string" && FAILS.runtime.includes(v),
  /** @param {unknown} v */ scope: (v) => v === "runtime" || v === "dev",
  /** @param {unknown} v */ reason: (v) => typeof v === "string" && v.trim() !== "" && [...v].every((c) => (c.codePointAt(0) ?? 0) >= 0x20 && c !== "\x7f"),
  expires: isDay,
};

/**
 * One report's advisories, at every severity, from `npm audit --json` and the exit status npm gave it.
 * @param {string} tree @param {unknown} report @param {unknown} status the status file's text @param {Fail} fail
 * @returns {Advisory[] | undefined} undefined when the report is missing or incomplete
 */
function readReport(tree, report, status, fail) {
  const counts = get(get(report, "metadata"), "vulnerabilities");
  const packages = get(report, "vulnerabilities");
  const complete = LEVELS.every((l) => Number.isInteger(get(counts, l))) && isRecord(packages);
  if (!complete) {
    fail("report-incomplete", `${tree}: the audit did not complete (no complete report); this run has no audit result for this tree`);
    return undefined;
  }
  // With --audit-level=info, npm exits 1 exactly when the report counts an advisory, and 0 when it counts none.
  const counted = LEVELS.some((l) => Number(get(counts, l)) > 0) ? "1" : "0";
  if (typeof status !== "string" || status.trim() !== counted)
    fail("status-unexplained", `${tree}: npm's exit status (${typeof status === "string" ? JSON.stringify(status.trim()) : "not captured"}) is not the ${counted} its report explains`);
  const listed = Object.entries(packages);
  const tally = LEVELS.map((l) => listed.filter(([, p]) => get(p, "severity") === l).length);
  if (tally.reduce((a, b) => a + b, 0) !== listed.length || LEVELS.some((l, i) => tally[i] !== get(counts, l)))
    fail("report-counts", `${tree}: the report's counts (${LEVELS.map((l) => `${l} ${String(get(counts, l))}`).join(", ")}) disagree with the packages it lists`);

  /** @type {Advisory[]} */
  const advisories = [];
  for (const [name, p] of listed) {
    for (const v of /** @type {unknown[]} */ (Array.isArray(get(p, "via")) ? get(p, "via") : [undefined])) {
      if (typeof v === "string") continue; // another package of this report, read in its own right
      const url = get(v, "url");
      const advisory = typeof url === "string" ? ADVISORY_URL.exec(url)?.[1] : undefined;
      const pkg = get(v, "name");
      const severity = get(v, "severity");
      if (advisory === undefined || typeof pkg !== "string" || typeof severity !== "string" || !LEVELS.includes(severity)) {
        fail("advisory-unreadable", `${tree}: ${name} lists an advisory the gate cannot read (a GHSA url, a package name and a known severity)`);
        continue;
      }
      if (!advisories.some((a) => a.advisory === advisory && a.package === pkg && a.severity === severity)) advisories.push({ tree, advisory, package: pkg, severity });
    }
  }

  /** The highest severity an advisory reachable from a package has, through the packages it names. @param {string} name @param {Set<string>} seen @returns {number} */
  const reach = (name, seen) => {
    if (seen.has(name)) return -1;
    seen.add(name);
    const via = get(packages[name], "via");
    return Math.max(-1, ...(Array.isArray(via) ? via : []).map((v) => (typeof v === "string" ? reach(v, seen) : LEVELS.indexOf(String(get(v, "severity"))))));
  };
  for (const [name, p] of listed) {
    const severity = get(p, "severity");
    if (typeof severity === "string" && FAILS.runtime.includes(severity) && reach(name, new Set()) !== LEVELS.indexOf(severity))
      fail("severity-unattributed", `${tree}: ${name} is ${severity}, but no advisory it lists or reaches is`);
  }
  return advisories;
}

/**
 * The exception entries, each checked field by field. A malformed entry covers nothing.
 * @param {unknown} doc @param {Fail} fail @returns {Entry[]}
 */
function readExceptions(doc, fail) {
  const list = get(doc, "exceptions");
  if (!Array.isArray(list) || Object.keys(/** @type {object} */ (doc)).length !== 1) {
    fail("exceptions-file", `${EXCEPTIONS}: missing, unreadable, or not {"exceptions": [...]}; no exception applies`);
    return [];
  }
  /** @type {Entry[]} */
  const entries = [];
  list.forEach((/** @type {unknown} */ e, i) => {
    const wrong = Object.entries(FIELDS).filter(([k, ok]) => !ok(get(e, k))).map(([k]) => k);
    const extra = isRecord(e) ? Object.keys(e).filter((k) => !Object.hasOwn(FIELDS, k)) : [];
    // A dev High does not fail, so an entry for one would excuse nothing: a dev entry is for a Critical.
    const devHigh = get(e, "scope") === "dev" && get(e, "severity") === "high" ? ["a dev entry for a High (a dev High does not fail)"] : [];
    if (wrong.length > 0 || extra.length > 0 || devHigh.length > 0)
      fail("entry-malformed", `${EXCEPTIONS}, entry ${String(i + 1)}: ${[...wrong.map((k) => `${k} missing or invalid`), ...extra.map((k) => `unknown field ${k}`), ...devHigh].join("; ")}`);
    else entries.push(/** @type {Entry} */ (e));
  });
  return entries;
}

/**
 * The verdict. `reports` maps each report's name (TREES) to its parsed report, and `statuses` to the text of
 * its exit-status file (undefined when there is none); `today` is a UTC calendar day, `YYYY-MM-DD`.
 * @param {{ reports: Record<string, unknown>, statuses: Record<string, unknown>, exceptions: unknown, today: string }} input
 */
export function evaluate({ reports, statuses, exceptions, today }) {
  /** @type {Failure[]} */
  const failures = [];
  /** @type {Fail} */
  const fail = (rule, text) => {
    failures.push({ rule, text });
  };
  const trees = TREES.map(({ name }) => ({ name, advisories: readReport(name, reports[name], statuses[name], fail) }));
  // The findings are the full reports' (the root and the harness); the runtime report decides only the scope.
  const runtime = trees.find((t) => t.name === RUNTIME)?.advisories;
  const root = trees.find((t) => t.name === ROOT)?.advisories;
  const advisories = trees.filter((t) => t.name !== RUNTIME).flatMap((t) => t.advisories ?? []);
  /** @param {Advisory} a @returns {"runtime" | "dev"} */
  const scopeOf = (a) => (runtime === undefined || runtime.some((r) => r.advisory === a.advisory) ? "runtime" : "dev");
  for (const r of runtime ?? [])
    if (root !== undefined && !root.some((a) => a.advisory === r.advisory))
      fail("reports-disagree", `${RUNTIME}: ${r.advisory} (${r.package}) is not in the full ${ROOT} report, which holds every runtime dependency`);
  const entries = readExceptions(exceptions, fail);

  /** @type {{ finding: Advisory, scope: "runtime" | "dev", entry: Entry | undefined }[]} */
  const findings = [];
  for (const a of advisories) {
    const scope = scopeOf(a);
    if (!FAILS[scope].includes(a.severity)) continue;
    const entry = entries.find((e) => e.advisory === a.advisory && e.package === a.package && today <= e.expires);
    if (entry === undefined) fail("finding-uncovered", `${a.tree}: ${a.advisory} (${a.package}, ${a.severity}, ${scope}) is not covered by an unexpired exception entry`);
    findings.push({ finding: a, scope, entry });
  }
  for (const e of entries) {
    const named = advisories.filter((a) => a.advisory === e.advisory);
    if (today > e.expires) fail("entry-expired", `${e.advisory}: the exception expired at the end of ${e.expires} (UTC); today is ${today}`);
    // Judged only on complete reports: an advisory in a tree that was not read is not known to be absent.
    if (named.length === 0 && trees.every((t) => t.advisories !== undefined)) fail("entry-unused", `${e.advisory}: the exception matches no advisory in either tree; remove it`);
    if (named.length > 0 && !named.some((a) => a.package === e.package)) fail("entry-package", `${e.advisory}: the exception names package ${e.package}, but the advisory is on ${named.map((a) => a.package).join(", ")}`);
    if (named.some((a) => a.package === e.package && a.severity !== e.severity)) fail("entry-severity", `${e.advisory}: the exception excuses ${e.severity}, but the advisory is ${named.map((a) => a.severity).join(", ")}`);
    // Judged only with a complete runtime report, without which every advisory reads as runtime.
    if (runtime !== undefined && named.some((a) => a.package === e.package && scopeOf(a) !== e.scope)) fail("entry-scope", `${e.advisory}: the exception says ${e.scope}, but npm's --omit=dev report makes the advisory ${e.scope === "dev" ? "runtime" : "dev"}`);
  }
  const applied = entries.filter((e) => findings.some((f) => f.entry === e));
  return { failures, trees: trees.map((t) => ({ name: t.name, complete: t.advisories !== undefined })), findings, applied };
}

/** @param {ReturnType<typeof evaluate>} result @param {string} today */
export function render({ failures, trees, findings, applied }, today) {
  const lines = [
    `## Dependency audit: ${failures.length === 0 ? "passed" : "**FAILED**"}`,
    "",
    `Fails on an advisory that \`${EXCEPTIONS}\` does not cover with an unexpired entry: a High or Critical in what the server ships (runtime: in npm's \`--omit=dev\` report of the root), and a Critical in the dev tools (the root's dev-only dependencies, and dev/as-harness). Fails on a report that is missing or incomplete or does not explain npm's exit status, and on an exception that is expired, unused or malformed. Today (UTC): ${today}.`,
    "",
  ];
  for (const t of trees)
    lines.push(t.complete ? `- \`${t.name}\`: audited.` : `- \`${t.name}\`: **the audit did not complete** (no complete report). This run has no audit result for this tree.`);
  if (findings.length > 0) {
    lines.push("", "| Tree | Package | Advisory | Severity | Scope | Exception |", "|---|---|---|---|---|---|");
    for (const { finding: a, scope, entry } of findings)
      lines.push(`| \`${a.tree}\` | \`${a.package}\` | ${a.advisory} | ${a.severity} | ${scope} | ${entry === undefined ? "**none**" : `expires ${entry.expires}`} |`);
  }
  lines.push("", applied.length === 0 ? "Exception entries applied: none." : "Exception entries applied:");
  for (const e of applied) lines.push(`- ${e.advisory} (\`${e.package}\`, ${e.severity}, ${e.scope}, expires ${e.expires}): ${e.reason}`);
  if (failures.length > 0) {
    lines.push("", "### What failed");
    for (const f of failures) lines.push(`- ${f.text} (\`${f.rule}\`)`);
  }
  lines.push("");
  return lines.join("\n");
}

/** @param {string | undefined} file @returns {string | undefined} undefined when there is no file or it cannot be read */
function readText(file) {
  try {
    return file === undefined ? undefined : readFileSync(file, "utf8");
  } catch {
    return undefined;
  }
}
/** @param {string | undefined} file @returns {unknown} undefined when the file is missing or is not JSON */
function readJson(file) {
  try {
    return /** @type {unknown} */ (JSON.parse(readText(file) ?? ""));
  } catch {
    return undefined;
  }
}

/**
 * Reads the reports, their statuses and the exception file, prints and appends the summary, and returns the
 * exit code. `files` maps each report's name to its report and status files.
 * @param {{ files: Record<string, { report: string, status: string }>, exceptionsFile: string, summaryFile: string | undefined, today: string }} options
 */
export function main({ files, exceptionsFile, summaryFile, today }) {
  const reports = Object.fromEntries(TREES.map(({ name }) => [name, readJson(files[name]?.report)]));
  const statuses = Object.fromEntries(TREES.map(({ name }) => [name, readText(files[name]?.status)]));
  const result = evaluate({ reports, statuses, exceptions: readJson(exceptionsFile), today });
  const text = render(result, today);
  console.log(text);
  for (const f of result.failures) console.log(`::error title=Dependency audit::${f.text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
  if (summaryFile !== undefined) appendFileSync(summaryFile, `${text}\n`);
  return result.failures.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = main({
    files: Object.fromEntries(TREES.map(({ name, file, status }) => [name, { report: file, status }])),
    exceptionsFile: EXCEPTIONS,
    summaryFile: process.env.GITHUB_STEP_SUMMARY,
    today: new Date().toISOString().slice(0, 10),
  });
}
