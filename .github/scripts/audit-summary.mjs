// The dependency audit gate (CSR-WO-2014; the gate's ruling of 2026-12-06, architecture §10). It FAILS the
// build, replacing CSR-WO-0002 §1.8's "reports and never fails": this is a public reference other builders
// copy. It reads `npm audit --json` (report version 2) for both lockfiles, the root and dev/as-harness, and
// the written exceptions in .github/audit-exceptions.json, and it fails when:
//   - a High or Critical advisory, in either tree, is not covered by an unexpired exception entry naming
//     that advisory (an exception is per advisory, never per package);
//   - a report is missing or incomplete (the audit did not run, the registry was unreachable): it fails
//     closed, and a re-run is the answer to a registry outage. `npm audit` exits 1 both for findings and
//     for a failed audit, so its exit code is never read; the report is judged instead;
//   - a report contradicts itself: its counts disagree with its packages, an advisory cannot be read, or
//     a package is High or Critical with no advisory that explains it (a shape misread as clean);
//   - the exception file is missing, unreadable or not {"exceptions": [...]};
//   - an entry is malformed (a field missing, extra or invalid; a date that is not a calendar day), has
//     expired (it is valid through the end of its `expires` day, UTC), matches no advisory in either tree,
//     or names an advisory whose package or severity differs from the entry's.
// The summary is on every run. It says what failed, which entries applied, and plainly when a tree's
// audit could not run. Only the command-line wrapper at the end reads the clock; `evaluate` takes today.
//
// Every guard below is a `fail(...)` call or a condition, and each has a stub in audit-summary.test.mjs
// that deletes it and a test that must then fail by assertion (northstar N5; the repository's
// control-deletion harness does not reach this directory, CSR-WO-2014 FEEDBACK §1 Q2).
//
// Usage (from the repository root, after writing the two reports):
//   node .github/scripts/audit-summary.mjs   (appends to $GITHUB_STEP_SUMMARY when it is set)

import { appendFileSync, readFileSync } from "node:fs";

/** The two trees, and the file each one's report is written to by the `audit` job. */
export const TREES = [
  { name: "root", file: "audit-root.json" },
  { name: "dev/as-harness", file: "audit-dev-as-harness.json" },
];
export const EXCEPTIONS = ".github/audit-exceptions.json";
const LEVELS = ["info", "low", "moderate", "high", "critical"];
const GATED = ["high", "critical"];
const ADVISORY_URL = /^https:\/\/github\.com\/advisories\/(GHSA(?:-[0-9a-z]{4}){3})$/;

/** @typedef {{ tree: string, advisory: string, package: string, severity: string }} Advisory */
/** @typedef {{ advisory: string, package: string, severity: string, reason: string, expires: string }} Entry */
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
  /** @param {unknown} v */ severity: (v) => typeof v === "string" && GATED.includes(v),
  /** @param {unknown} v */ reason: (v) => typeof v === "string" && v.trim() !== "" && [...v].every((c) => (c.codePointAt(0) ?? 0) >= 0x20 && c !== "\x7f"),
  expires: isDay,
};

/**
 * One tree's advisories, at every severity, from its `npm audit --json` report.
 * @param {string} tree @param {unknown} report @param {Fail} fail
 * @returns {Advisory[] | undefined} undefined when the report is missing or incomplete
 */
function readReport(tree, report, fail) {
  const counts = get(get(report, "metadata"), "vulnerabilities");
  const packages = get(report, "vulnerabilities");
  const complete = LEVELS.every((l) => Number.isInteger(get(counts, l))) && isRecord(packages);
  if (!complete) {
    fail("report-incomplete", `${tree}: the audit did not complete (no complete report); this run has no audit result for this tree`);
    return undefined;
  }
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
    return Math.max(-1, ...(Array.isArray(via) ? via : []).map((v) => (typeof v === "string" ? (Object.hasOwn(packages, v) ? reach(v, seen) : -1) : LEVELS.indexOf(String(get(v, "severity"))))));
  };
  for (const [name, p] of listed) {
    const severity = get(p, "severity");
    if (typeof severity === "string" && GATED.includes(severity) && reach(name, new Set()) !== LEVELS.indexOf(severity))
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
    if (wrong.length > 0 || extra.length > 0)
      fail("entry-malformed", `${EXCEPTIONS}, entry ${String(i + 1)}: ${[...wrong.map((k) => `${k} missing or invalid`), ...extra.map((k) => `unknown field ${k}`)].join("; ")}`);
    else entries.push(/** @type {Entry} */ (e));
  });
  return entries;
}

/**
 * The verdict. `reports` maps each tree's name to its parsed report (undefined when there is none);
 * `today` is a UTC calendar day, `YYYY-MM-DD`.
 * @param {{ reports: Record<string, unknown>, exceptions: unknown, today: string }} input
 */
export function evaluate({ reports, exceptions, today }) {
  /** @type {Failure[]} */
  const failures = [];
  /** @type {Fail} */
  const fail = (rule, text) => {
    failures.push({ rule, text });
  };
  const trees = TREES.map(({ name }) => ({ name, advisories: readReport(name, reports[name], fail) }));
  const advisories = trees.flatMap((t) => t.advisories ?? []);
  const entries = readExceptions(exceptions, fail);

  /** @type {{ finding: Advisory, entry: Entry | undefined }[]} */
  const findings = [];
  for (const a of advisories.filter((x) => GATED.includes(x.severity))) {
    const entry = entries.find((e) => e.advisory === a.advisory && e.package === a.package && today <= e.expires);
    if (entry === undefined) fail("finding-uncovered", `${a.tree}: ${a.advisory} (${a.package}, ${a.severity}) is not covered by an unexpired exception entry`);
    findings.push({ finding: a, entry });
  }
  for (const e of entries) {
    const named = advisories.filter((a) => a.advisory === e.advisory);
    if (today > e.expires) fail("entry-expired", `${e.advisory}: the exception expired at the end of ${e.expires} (UTC); today is ${today}`);
    // Judged only on complete reports: an advisory in a tree that was not read is not known to be absent.
    if (named.length === 0 && trees.every((t) => t.advisories !== undefined)) fail("entry-unused", `${e.advisory}: the exception matches no advisory in either tree; remove it`);
    if (named.length > 0 && !named.some((a) => a.package === e.package)) fail("entry-package", `${e.advisory}: the exception names package ${e.package}, but the advisory is on ${named.map((a) => a.package).join(", ")}`);
    if (named.some((a) => a.package === e.package && a.severity !== e.severity)) fail("entry-severity", `${e.advisory}: the exception excuses ${e.severity}, but the advisory is ${named.map((a) => a.severity).join(", ")}`);
  }
  const applied = entries.filter((e) => findings.some((f) => f.entry === e));
  return { failures, trees: trees.map((t) => ({ name: t.name, complete: t.advisories !== undefined })), findings, applied };
}

/** @param {ReturnType<typeof evaluate>} result @param {string} today */
export function render({ failures, trees, findings, applied }, today) {
  const lines = [
    `## Dependency audit: ${failures.length === 0 ? "passed" : "**FAILED**"}`,
    "",
    `Fails on a High or Critical advisory in the root or dev/as-harness tree that \`${EXCEPTIONS}\` does not cover with an unexpired entry, and on an exception that is expired, unused or malformed. Today (UTC): ${today}.`,
    "",
  ];
  for (const t of trees)
    lines.push(t.complete ? `- \`${t.name}\`: audited.` : `- \`${t.name}\`: **the audit did not complete** (no complete report). This run has no audit result for this tree.`);
  if (findings.length > 0) {
    lines.push("", "| Tree | Package | Advisory | Severity | Exception |", "|---|---|---|---|---|");
    for (const { finding: a, entry } of findings)
      lines.push(`| \`${a.tree}\` | \`${a.package}\` | ${a.advisory} | ${a.severity} | ${entry === undefined ? "**none**" : `expires ${entry.expires}`} |`);
  }
  lines.push("", applied.length === 0 ? "Exception entries applied: none." : "Exception entries applied:");
  for (const e of applied) lines.push(`- ${e.advisory} (\`${e.package}\`, ${e.severity}, expires ${e.expires}): ${e.reason}`);
  if (failures.length > 0) {
    lines.push("", "### What failed");
    for (const f of failures) lines.push(`- ${f.text} (\`${f.rule}\`)`);
  }
  lines.push("");
  return lines.join("\n");
}

/** @param {string} file @returns {unknown} undefined when the file is missing or is not JSON */
function readJson(file) {
  try {
    return /** @type {unknown} */ (JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return undefined;
  }
}

/**
 * Reads the reports and the exception file, prints and appends the summary, and returns the exit code.
 * @param {{ reportFiles: Record<string, string>, exceptionsFile: string, summaryFile: string | undefined, today: string }} options
 */
export function main({ reportFiles, exceptionsFile, summaryFile, today }) {
  const reports = Object.fromEntries(TREES.map(({ name }) => [name, reportFiles[name] === undefined ? undefined : readJson(reportFiles[name])]));
  const result = evaluate({ reports, exceptions: readJson(exceptionsFile), today });
  const text = render(result, today);
  console.log(text);
  for (const f of result.failures) console.log(`::error title=Dependency audit::${f.text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
  if (summaryFile !== undefined) appendFileSync(summaryFile, `${text}\n`);
  return result.failures.length === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = main({
    reportFiles: Object.fromEntries(TREES.map(({ name, file }) => [name, file])),
    exceptionsFile: EXCEPTIONS,
    summaryFile: process.env.GITHUB_STEP_SUMMARY,
    today: new Date().toISOString().slice(0, 10),
  });
}
