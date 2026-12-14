// CSR-WO-2014 §A.3 and §B.1: the dependency audit gate's rules, from fixture audit reports, with no network.
// The fixtures under audit-fixtures/ are real `npm audit --json` output: both trees at main 14b8ffe (root.json,
// dev-as-harness.json); the root's `--omit=dev` report at main 2f64be8, before the re-lock (root-runtime.json);
// the root after the re-lock (root-relocked.json, one Low); a tree with no advisory (clean.json, the harness
// after the re-lock); and npm's report when the registry cannot be reached. Each case asserts the exact set of
// rules that failed, so one rule cannot stand in for another's deletion. "Today" is an input, never the clock.
//
// The deletion proof (northstar N5; the control-deletion harness does not reach .github/scripts, CSR-WO-2014
// FEEDBACK §1 Q2): every guard of the gate whose deletion leaves it running has a stub below, an exact
// text replacement in audit-summary.mjs.
// For each, the stubbed source is imported (from a data: URL; nothing is written) and its cases must fail
// BY ASSERTION. A stub whose text no longer occurs exactly once, a case that stays green, and a case that
// fails by any other error each fail the run. Every `fail("…",` call in the gate must be deleted by a stub.
//
// The last block holds ci.yml's three `npm audit` lines to their text (CSR-WO-2014 D4), and shows that check red
// on each flag dropped; and the lockfile check's step (CSR-WO-2021) to its text and its place before them.
//
// Run by CI's audit job, before the audit: `node scripts/test.mjs ".github/scripts/*.test.mjs"`.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import * as real from "./audit-summary.mjs";

/** @typedef {typeof import("./audit-summary.mjs")} Gate */

const GATE = path.join(import.meta.dirname, "audit-summary.mjs");
const SOURCE = fs.readFileSync(GATE, "utf8");
const FIXTURES = path.join(import.meta.dirname, "audit-fixtures");
/** @typedef {{ vulnerabilities: Record<string, Record<string, unknown>>, metadata: { vulnerabilities: Record<string, number> } }} Report */
/** An audit report as the fixtures hold it; the cases edit copies of it. @param {string} f @returns {Report} */
function fixture(f) {
  const parsed = /** @type {unknown} */ (JSON.parse(fs.readFileSync(path.join(FIXTURES, f), "utf8")));
  return /** @type {Report} */ (parsed);
}
/** The advisory list of a report's cross-spawn package. @param {Report} r @returns {Record<string, unknown>[]} */
function crossSpawnVia(r) {
  const via = /** @type {Record<string, unknown>[] | undefined} */ (r.vulnerabilities["cross-spawn"]?.via);
  assert.ok(Array.isArray(via), "the fixture lists cross-spawn's advisories");
  return via;
}
const ROOT = fixture("root.json");
const RUNTIME = fixture("root-runtime.json");
const HARNESS = fixture("dev-as-harness.json");
const RELOCKED = fixture("root-relocked.json");
const CLEAN = fixture("clean.json");
const UNREACHABLE = fixture("registry-unreachable.json");

const REASON =
  "Windows-only; never loaded on any path this repository runs (the MCP SDK's stdio client); the fixed 7.1.1 is under the two-week dependency floor until 2026-12-12.";
/** @param {string} advisory @param {string} severity */
const entry = (advisory, severity) => ({ advisory, package: "cross-spawn", severity, scope: "runtime", reason: REASON, expires: "2026-12-13" });
const THREE = [entry("GHSA-ghv9-86vm-4v8m", "critical"), entry("GHSA-m6qr-m48x-3xhh", "high"), entry("GHSA-w3gc-668g-rf8f", "high")];
/** The three, valid past the dates the dev cases test. */
const LATER = THREE.map((e) => ({ ...e, expires: "2026-12-31" }));

/** The three entries with the first one replaced by `first`. @param {unknown} first */
const firstIs = (first) => ({ exceptions: [first, ...THREE.slice(1)] });
/** The first entry with `change` applied (a field set to undefined is removed). @param {Record<string, unknown>} change */
const firstWith = (change) => firstIs(Object.fromEntries(Object.entries({ ...THREE[0], ...change }).filter(([, v]) => v !== undefined)));

/**
 * A copy of `report` with `pkg` added under `name`, and the metadata count for its severity raised by one.
 * @param {Report} report @param {string} name @param {Record<string, unknown>} pkg
 */
function withPackage(report, name, pkg) {
  const r = structuredClone(report);
  r.vulnerabilities[name] = pkg;
  if (typeof pkg.severity === "string" && pkg.severity in r.metadata.vulnerabilities) r.metadata.vulnerabilities[pkg.severity] = (r.metadata.vulnerabilities[pkg.severity] ?? 0) + 1;
  return r;
}
/** @param {string} id @param {string} severity @param {string} name */
const advisory = (id, severity, name = "example-pkg") => ({ source: 1, name, dependency: name, title: "fixture", url: `https://github.com/advisories/${id}`, severity, range: "<2.0.0" });
/** A copy of the harness report with its cross-spawn advisory `i` changed. @param {number} i @param {Record<string, unknown>} change */
function harnessAdvisoryWith(i, change) {
  const r = structuredClone(HARNESS);
  const via = crossSpawnVia(r);
  via[i] = Object.fromEntries(Object.entries({ ...via[i], ...change }).filter(([, v]) => v !== undefined));
  return r;
}

/** The harness report with GHSA-ghv9 also on a second package, `other-pkg`. */
const OTHER = withPackage(HARNESS, "other-pkg", { name: "other-pkg", severity: "critical", via: [advisory("GHSA-ghv9-86vm-4v8m", "critical", "other-pkg")] });
/** `report` with a new `example-pkg` carrying advisory `id` at `severity`. @param {Report} report @param {string} id @param {string} severity */
const plus = (report, id, severity) => withPackage(report, "example-pkg", { name: "example-pkg", severity, via: [advisory(id, severity)] });
/** A dev entry for a Critical on example-pkg. @param {string} id @param {string} expires */
const devEntry = (id, expires) => ({ advisory: id, package: "example-pkg", severity: "critical", scope: "dev", reason: "fixture", expires });

/**
 * The status npm exits with for a report, by npm's own rule (npm-audit-report's exit-code.js, with
 * --audit-level=info): 1 when any count is above zero, else 0. An oracle independent of the gate's code.
 * @param {unknown} report @returns {string}
 */
const npmStatus = (report) => {
  const counts = /** @type {{ metadata?: { vulnerabilities?: Record<string, unknown> } } | undefined} */ (report)?.metadata?.vulnerabilities ?? {};
  return Object.values(counts).some((n) => typeof n === "number" && n > 0) ? "1\n" : "0\n";
};

/** @typedef {{ root?: unknown, runtime?: unknown, harness?: unknown, statuses?: Record<string, unknown>, exceptions?: unknown, today?: string }} Over */
/** The gate's verdict on a case: today's reports, with `over` applied. @param {Gate} gate @param {Over} over */
function verdict(gate, over) {
  const pick = (/** @type {"root" | "runtime" | "harness" | "exceptions"} */ k, /** @type {unknown} */ d) => (Object.hasOwn(over, k) ? over[k] : d);
  const reports = { root: pick("root", ROOT), "root (runtime)": pick("runtime", RUNTIME), "dev/as-harness": pick("harness", HARNESS) };
  return gate.evaluate({
    reports,
    statuses: { ...Object.fromEntries(Object.entries(reports).map(([k, r]) => [k, npmStatus(r)])), ...over.statuses },
    exceptions: pick("exceptions", { exceptions: THREE }),
    today: over.today ?? "2026-12-06",
  });
}
/** The sorted, distinct rules that failed. @param {Gate} gate @param {Over} over */
const rules = (gate, over) => [...new Set(verdict(gate, over).failures.map((f) => f.rule))].sort();

/** @typedef {{ name: string, run: (gate: Gate) => void }} Case */
/** @param {string} name @param {Over} over @param {string[]} expected @returns {Case} */
const expect = (name, over, expected) => ({ name, run: (gate) => assert.deepEqual(rules(gate, over), [...expected].sort()) });
const MALFORMED = ["entry-malformed", "finding-uncovered"];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "audit-gate-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

/** @type {Case[]} */
const CASES = [
  // §A.3's eight, in its order, with §B.1's thresholds: a High fails in what ships (runtime), and only a
  // Critical fails in the dev tools.
  expect("a runtime High fails", { root: plus(ROOT, "GHSA-0000-0000-0001", "high"), runtime: plus(RUNTIME, "GHSA-0000-0000-0001", "high") }, ["finding-uncovered"]),
  expect("a dev Critical fails (dev/as-harness)", { harness: plus(HARNESS, "GHSA-0000-0000-0002", "critical") }, ["finding-uncovered"]),
  expect("an excepted Critical passes", {}, []),
  expect("an excepted Critical passes on the last day of its expiry (UTC)", { today: "2026-12-13" }, []),
  expect("the same, one day after expiry, fails", { today: "2026-12-14" }, ["entry-expired", "finding-uncovered"]),
  expect("an expired entry fails when its advisory no longer appears", { exceptions: { exceptions: [...THREE, { ...entry("GHSA-0000-0000-0009", "high"), expires: "2026-12-01" }] } }, ["entry-expired", "entry-unused"]),
  expect("an unused entry fails", { exceptions: { exceptions: [...THREE, entry("GHSA-0000-0000-0009", "high")] } }, ["entry-unused"]),
  expect("malformed: an advisory that is not a GHSA id", { exceptions: firstWith({ advisory: "CVE-2026-0001" }) }, MALFORMED),
  expect("malformed: a missing package", { exceptions: firstWith({ package: undefined }) }, MALFORMED),
  expect("malformed: a severity the gate does not gate", { exceptions: firstWith({ severity: "moderate" }) }, MALFORMED),
  expect("malformed: a package that is not an npm name", { exceptions: firstWith({ package: "cross-spawn\n::stop-commands::zz" }) }, MALFORMED),
  expect("malformed: a blank reason", { exceptions: firstWith({ reason: "  " }) }, MALFORMED),
  expect("malformed: a reason on two lines", { exceptions: firstWith({ reason: "line one\nline two" }) }, MALFORMED),
  expect("malformed: a reason with a DEL character", { exceptions: firstWith({ reason: `${REASON}\x7f` }) }, MALFORMED),
  expect("malformed: an expiry that is not a calendar day", { exceptions: firstWith({ expires: "2026-02-30" }) }, MALFORMED),
  expect("malformed: an expiry with a time of day", { exceptions: firstWith({ expires: "2026-12-13T23:59Z" }) }, MALFORMED),
  expect("malformed: an extra field (an entry excuses only what it names)", { exceptions: firstWith({ also: ["GHSA-0000-0000-0001"] }) }, MALFORMED),
  expect("malformed: an entry that is not an object", { exceptions: firstIs("GHSA-ghv9-86vm-4v8m") }, MALFORMED),
  expect("an entry whose package differs from its advisory's fails", { exceptions: firstWith({ package: "cross-spawn-fork" }) }, ["entry-package", "finding-uncovered"]),
  expect("an advisory reported at two severities fails", { harness: (() => { const r = structuredClone(HARNESS); crossSpawnVia(r).push(advisory("GHSA-ghv9-86vm-4v8m", "high", "cross-spawn")); return r; })() }, ["entry-severity"]),
  expect("the same advisory on another package fails", { harness: OTHER }, ["finding-uncovered"]),
  expect("an advisory on two packages, with an entry for each, passes", { harness: OTHER, exceptions: { exceptions: [...THREE, { ...THREE[0], package: "other-pkg" }] } }, []),
  expect("an entry whose severity differs from its advisory's fails", { exceptions: firstWith({ severity: "high" }) }, ["entry-severity"]),
  expect(
    "a same-package, different-advisory finding fails",
    { harness: (() => { const r = structuredClone(HARNESS); crossSpawnVia(r).push(advisory("GHSA-0000-0000-0003", "critical", "cross-spawn")); return r; })() },
    ["finding-uncovered"],
  ),
  expect("an incomplete report fails: the registry unreachable", { root: UNREACHABLE }, ["report-incomplete"]),
  expect("an incomplete report fails: no report for either tree, and no entry is called unused", { root: undefined, harness: undefined }, ["report-incomplete"]),
  expect("an incomplete report fails: a version-1 report", { root: { advisories: {}, metadata: ROOT.metadata } }, ["report-incomplete"]),
  expect("an incomplete report fails: packages given as a list", { root: { ...ROOT, vulnerabilities: [], metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } } } }, ["report-incomplete"]),
  expect("an incomplete report fails: counts missing a level", { root: { ...ROOT, metadata: { vulnerabilities: { critical: 1, low: 1 } } } }, ["report-incomplete"]),
  // Shapes that would otherwise read as clean.
  expect("a report whose counts disagree with its packages fails", { root: { ...ROOT, vulnerabilities: {} } }, ["report-counts", "reports-disagree"]),
  expect("a package with an unknown severity fails", { root: (() => { const r = structuredClone(ROOT); r.vulnerabilities["example-pkg"] = { name: "example-pkg", severity: "CRITICAL", via: [] }; return r; })() }, ["report-counts"]),
  expect("a package with no advisory list fails", { root: withPackage(ROOT, "example-pkg", { name: "example-pkg", severity: "low" }) }, ["advisory-unreadable"]),
  expect("an advisory without a GHSA url fails", { harness: harnessAdvisoryWith(0, { url: "https://example.invalid/advisory/1" }) }, ["advisory-unreadable"]),
  expect("an advisory without a package name fails", { harness: harnessAdvisoryWith(0, { name: undefined }) }, ["advisory-unreadable"]),
  expect("an advisory with an unknown severity fails", { harness: harnessAdvisoryWith(1, { severity: "severe" }) }, ["advisory-unreadable"]),
  expect("a High package that no advisory explains fails", { root: withPackage(ROOT, "example-pkg", { name: "example-pkg", severity: "high", via: [] }) }, ["severity-unattributed"]),
  expect("a Critical package that no advisory explains fails", { root: withPackage(ROOT, "example-pkg", { name: "example-pkg", severity: "critical", via: [] }) }, ["severity-unattributed"]),
  expect("the exception file missing or unreadable fails", { exceptions: undefined }, ["exceptions-file", "finding-uncovered"]),
  expect("the exception file a bare list fails", { exceptions: THREE }, ["exceptions-file", "finding-uncovered"]),
  expect("the exception file with a second key fails", { exceptions: { exceptions: THREE, scope: "all" } }, ["exceptions-file", "finding-uncovered"]),
  expect("an empty exception list is valid, and excuses nothing", { exceptions: { exceptions: [] } }, ["finding-uncovered"]),
  // §B.1: thresholds by what ships, decided per advisory from npm's --omit=dev report.
  expect("a dev High passes: the root's dev-only tools", { root: plus(ROOT, "GHSA-0000-0000-0004", "high") }, []),
  expect("a dev High passes: dev/as-harness", { harness: plus(HARNESS, "GHSA-0000-0000-0004", "high") }, []),
  expect("an excepted dev Critical passes until its date", { harness: plus(HARNESS, "GHSA-0000-0000-0005", "critical"), exceptions: { exceptions: [...LATER, devEntry("GHSA-0000-0000-0005", "2026-12-20")] }, today: "2026-12-20" }, []),
  expect("an excepted dev Critical fails the day after its date", { harness: plus(HARNESS, "GHSA-0000-0000-0005", "critical"), exceptions: { exceptions: [...LATER, devEntry("GHSA-0000-0000-0005", "2026-12-20")] }, today: "2026-12-21" }, ["entry-expired", "finding-uncovered"]),
  {
    name: "a High npm reports in both trees counts as runtime, in each tree",
    run: (gate) => {
      const over = { root: plus(ROOT, "GHSA-0000-0000-0006", "high"), runtime: plus(RUNTIME, "GHSA-0000-0000-0006", "high"), harness: plus(HARNESS, "GHSA-0000-0000-0006", "high") };
      assert.deepEqual(rules(gate, over), ["finding-uncovered"]);
      const found = verdict(gate, over).findings.filter((f) => f.finding.advisory === "GHSA-0000-0000-0006").map((f) => `${f.finding.tree} ${f.scope}`);
      assert.deepEqual(found, ["root runtime", "dev/as-harness runtime"]);
    },
  },
  expect("a missing --omit=dev report fails", { runtime: undefined }, ["report-incomplete"]),
  expect("without a --omit=dev report, a High in dev/as-harness counts as runtime", { runtime: undefined, harness: plus(HARNESS, "GHSA-0000-0000-0004", "high") }, ["finding-uncovered", "report-incomplete"]),
  expect("the --omit=dev report listing an advisory the full root report does not fails", { runtime: withPackage(RUNTIME, "example-pkg", { name: "example-pkg", severity: "low", via: [advisory("GHSA-0000-0000-0007", "low")] }) }, ["reports-disagree"]),
  expect("malformed: a missing scope", { exceptions: firstWith({ scope: undefined }) }, MALFORMED),
  expect("malformed: a scope that is neither runtime nor dev", { exceptions: firstWith({ scope: "test" }) }, MALFORMED),
  expect("malformed: a dev entry for a High (a dev High does not fail)", { harness: plus(HARNESS, "GHSA-0000-0000-0004", "high"), exceptions: { exceptions: [...THREE, { ...devEntry("GHSA-0000-0000-0004", "2026-12-20"), severity: "high" }] } }, ["entry-malformed"]),
  expect("an entry that calls a runtime advisory dev fails", { exceptions: firstWith({ scope: "dev" }) }, ["entry-scope"]),
  expect("an entry that calls a dev advisory runtime fails", { harness: plus(HARNESS, "GHSA-0000-0000-0005", "critical"), exceptions: { exceptions: [...THREE, { ...devEntry("GHSA-0000-0000-0005", "2026-12-20"), scope: "runtime" }] } }, ["entry-scope"]),
  expect("scope is not judged without a --omit=dev report", { runtime: undefined, harness: plus(HARNESS, "GHSA-0000-0000-0005", "critical"), exceptions: { exceptions: [...THREE, devEntry("GHSA-0000-0000-0005", "2026-12-20")] } }, ["report-incomplete"]),
  // §B.1 item 2: npm's exit status, captured in the workflow and handed to the gate.
  expect("a missing exit status fails", { statuses: { root: undefined } }, ["status-unexplained"]),
  expect("an exit status of 0 beside a report that counts an advisory fails", { statuses: { "root (runtime)": "0\n" } }, ["status-unexplained"]),
  expect("an exit status of 1 beside a report that counts none fails", { harness: CLEAN, statuses: { "dev/as-harness": "1\n" } }, ["status-unexplained"]),
  expect("an exit status npm does not give for a report (130, a signal) fails", { statuses: { "dev/as-harness": "130\n" } }, ["status-unexplained"]),
  {
    name: "main returns 1 on a failure and 0 on a pass, and writes the summary",
    run: (gate) => {
      const dir = fs.mkdtempSync(path.join(TMP, "main-"));
      const summary = path.join(dir, "summary.md");
      fs.writeFileSync(path.join(dir, "1.status"), "1\n");
      /** @param {string} report */
      const at = (report) => ({ report: path.join(FIXTURES, report), status: path.join(dir, "1.status") });
      const files = { root: at("root.json"), "root (runtime)": at("root-runtime.json"), "dev/as-harness": at("registry-unreachable.json") };
      const exceptionsFile = path.join(dir, "exceptions.json");
      fs.writeFileSync(exceptionsFile, JSON.stringify({ exceptions: THREE }));
      assert.equal(gate.main({ files, exceptionsFile, summaryFile: summary, today: "2026-12-06" }), 1);
      const text = fs.readFileSync(summary, "utf8");
      assert.match(text, /^## Dependency audit: \*\*FAILED\*\*/);
      assert.match(text, /`dev\/as-harness`: \*\*the audit did not complete\*\*/);
      assert.match(text, /- GHSA-ghv9-86vm-4v8m \(`cross-spawn`, critical, runtime, expires 2026-12-13\): Windows-only/);
      files["dev/as-harness"] = at("dev-as-harness.json");
      assert.equal(gate.main({ files, exceptionsFile, summaryFile: undefined, today: "2026-12-06" }), 0);
    },
  },
];

void describe("the audit gate's rules", () => {
  for (const c of CASES) void it(c.name, () => c.run(real));
});

/**
 * The gate with `old` (which must occur exactly once) replaced, imported from a data: URL; nothing is written.
 * @param {string} old @param {string} replacement @returns {Promise<Gate>}
 */
async function stubbed(old, replacement) {
  assert.equal(SOURCE.split(old).length - 1, 1, `the stub's text must occur exactly once in audit-summary.mjs (stale stub): ${old}`);
  const loaded = /** @type {unknown} */ (await import(`data:text/javascript;base64,${Buffer.from(SOURCE.replace(old, () => replacement)).toString("base64")}`));
  return /** @type {Gate} */ (loaded);
}

/** @typedef {{ guard: string, old: string, new: string, cases: string[] }} Stub */
/** @param {string} rule @param {string[]} cases @returns {Stub} */
const deleteFail = (rule, cases) => ({ guard: `the ${rule} failure`, old: `fail("${rule}",`, new: `void ("${rule}",`, cases });

/** @type {Stub[]} */
const STUBS = [
  deleteFail("report-incomplete", [...CASES.map((c) => c.name).filter((n) => n.startsWith("an incomplete report fails")), "a missing --omit=dev report fails"]),
  deleteFail("report-counts", ["a report whose counts disagree with its packages fails", "a package with an unknown severity fails"]),
  deleteFail("advisory-unreadable", ["a package with no advisory list fails", "an advisory without a GHSA url fails", "an advisory without a package name fails", "an advisory with an unknown severity fails"]),
  deleteFail("severity-unattributed", ["a High package that no advisory explains fails", "a Critical package that no advisory explains fails"]),
  deleteFail("exceptions-file", ["the exception file missing or unreadable fails", "the exception file a bare list fails", "the exception file with a second key fails"]),
  deleteFail("entry-malformed", CASES.map((c) => c.name).filter((n) => n.startsWith("malformed: "))),
  deleteFail("finding-uncovered", [
    "a runtime High fails",
    "a same-package, different-advisory finding fails",
    "the same advisory on another package fails",
    "an empty exception list is valid, and excuses nothing",
    "a dev Critical fails (dev/as-harness)",
    "a High npm reports in both trees counts as runtime, in each tree",
    "without a --omit=dev report, a High in dev/as-harness counts as runtime",
  ]),
  deleteFail("entry-expired", ["the same, one day after expiry, fails", "an expired entry fails when its advisory no longer appears", "an excepted dev Critical fails the day after its date"]),
  deleteFail("status-unexplained", CASES.map((c) => c.name).filter((n) => n.includes("exit status"))),
  deleteFail("reports-disagree", ["the --omit=dev report listing an advisory the full root report does not fails", "a report whose counts disagree with its packages fails"]),
  deleteFail("entry-scope", ["an entry that calls a runtime advisory dev fails", "an entry that calls a dev advisory runtime fails"]),
  deleteFail("entry-unused", ["an unused entry fails"]),
  deleteFail("entry-package", ["an entry whose package differs from its advisory's fails"]),
  deleteFail("entry-severity", ["an entry whose severity differs from its advisory's fails", "an advisory reported at two severities fails"]),
  { guard: "every level counted", old: "LEVELS.every((l) => Number.isInteger(get(counts, l))) && ", new: "", cases: ["an incomplete report fails: counts missing a level"] },
  { guard: "packages must be an object", old: "&& isRecord(packages);", new: "&& packages !== undefined;", cases: ["an incomplete report fails: packages given as a list"] },
  { guard: "every package at a known severity", old: "tally.reduce((a, b) => a + b, 0) !== listed.length || ", new: "", cases: ["a package with an unknown severity fails"] },
  { guard: "counts equal per level", old: "LEVELS.some((l, i) => tally[i] !== get(counts, l))", new: "false", cases: ["a report whose counts disagree with its packages fails"] },
  { guard: "a missing advisory list is unreadable", old: ': [undefined]))', new: ": []))", cases: ["a package with no advisory list fails"] },
  { guard: "an advisory needs a GHSA url", old: "advisory === undefined || typeof pkg", new: "typeof pkg", cases: ["an advisory without a GHSA url fails"] },
  { guard: "an advisory needs a package name", old: 'typeof pkg !== "string" || ', new: "", cases: ["an advisory without a package name fails"] },
  { guard: "an advisory needs a known severity", old: 'typeof severity !== "string" || !LEVELS.includes(severity)', new: "false", cases: ["an advisory with an unknown severity fails"] },
  { guard: "High is gated as well as Critical", old: 'typeof severity === "string" && FAILS.runtime.includes(severity) && reach', new: 'severity === "critical" && reach', cases: ["a High package that no advisory explains fails"] },
  { guard: "the exception file has one key", old: " || Object.keys(/** @type {object} */ (doc)).length !== 1", new: "", cases: ["the exception file with a second key fails"] },
  { guard: "advisory is a GHSA id", old: "/^GHSA(?:-[0-9a-z]{4}){3}$/.test(v)", new: "true", cases: ["malformed: an advisory that is not a GHSA id"] },
  { guard: "package is an npm name", old: "/^(?:@[a-z0-9-*~][a-z0-9-*._~]*\\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(v)", new: "true", cases: ["malformed: a package that is not an npm name"] },
  { guard: "severity is high or critical", old: 'typeof v === "string" && FAILS.runtime.includes(v)', new: "true", cases: ["malformed: a severity the gate does not gate"] },
  { guard: "scope is runtime or dev", old: 'scope: (v) => v === "runtime" || v === "dev",', new: "scope: () => true,", cases: ["malformed: a missing scope", "malformed: a scope that is neither runtime nor dev"] },
  { guard: "a dev entry is for a Critical", old: 'get(e, "scope") === "dev" && get(e, "severity") === "high"', new: "false", cases: ["malformed: a dev entry for a High (a dev High does not fail)"] },
  { guard: "a runtime High fails", old: 'runtime: ["high", "critical"], dev', new: 'runtime: ["critical"], dev', cases: ["a runtime High fails"] },
  { guard: "a dev High does not fail", old: 'dev: ["critical"] }', new: 'dev: ["high", "critical"] }', cases: ["a dev High passes: the root's dev-only tools", "a dev High passes: dev/as-harness"] },
  { guard: "a dev Critical fails", old: 'dev: ["critical"] }', new: "dev: [] }", cases: ["a dev Critical fails (dev/as-harness)"] },
  { guard: "an advisory in the --omit=dev report is runtime", old: "runtime.some((r) => r.advisory === a.advisory)", new: "false", cases: ["a High npm reports in both trees counts as runtime, in each tree"] },
  { guard: "without a runtime report every advisory is runtime", old: "runtime === undefined || runtime.some", new: "runtime !== undefined && runtime.some", cases: ["without a --omit=dev report, a High in dev/as-harness counts as runtime"] },
  { guard: "the runtime report is checked only against a complete root report", old: "if (root !== undefined && !root.some", new: "if (!(root ?? []).some", cases: ["an incomplete report fails: no report for either tree, and no entry is called unused"] },
  { guard: "scope is judged only with a runtime report", old: "if (runtime !== undefined && named.some", new: "if (named.some", cases: ["scope is not judged without a --omit=dev report"] },
  { guard: "a status of 1 needs an advisory counted", old: "status.trim() !== counted)", new: 'status.trim() !== counted && status.trim() !== "1")', cases: ["an exit status of 1 beside a report that counts none fails"] },
  { guard: "a status of 0 needs no advisory counted", old: "status.trim() !== counted)", new: 'status.trim() !== counted && status.trim() !== "0")', cases: ["an exit status of 0 beside a report that counts an advisory fails"] },
  { guard: "reason is not blank", old: 'v.trim() !== "" && ', new: "", cases: ["malformed: a blank reason"] },
  { guard: "reason has no control character", old: " && [...v].every((c) => (c.codePointAt(0) ?? 0) >= 0x20 && c !== \"\\x7f\")", new: "", cases: ["malformed: a reason on two lines", "malformed: a reason with a DEL character"] },
  { guard: "reason has no DEL", old: " && c !== \"\\x7f\"", new: "", cases: ["malformed: a reason with a DEL character"] },
  { guard: "expires is a calendar day", old: "expires: isDay,", new: "expires: () => true,", cases: ["malformed: an expiry that is not a calendar day", "malformed: an expiry with a time of day"] },
  { guard: "a day is the day it parses to", old: "t.toISOString().slice(0, 10) === v", new: "true", cases: ["malformed: an expiry that is not a calendar day"] },
  { guard: "no field beyond the five", old: " || extra.length > 0", new: "", cases: ["malformed: an extra field (an entry excuses only what it names)"] },
  { guard: "coverage is per advisory", old: "e.advisory === a.advisory && ", new: "", cases: ["a same-package, different-advisory finding fails"] },
  { guard: "coverage is per package", old: " && e.package === a.package && today", new: " && today", cases: ["the same advisory on another package fails"] },
  { guard: "a severity is judged on its own package", old: "named.some((a) => a.package === e.package && a.severity !== e.severity)", new: "named.every((a) => a.package === e.package && a.severity !== e.severity)", cases: ["an advisory reported at two severities fails"] },
  { guard: "an unused entry is not also a package mismatch", old: "named.length > 0 && !named.some", new: "!named.some", cases: ["an unused entry fails"] },
  { guard: "an expired entry covers nothing", old: " && today <= e.expires)", new: ")", cases: ["the same, one day after expiry, fails"] },
  { guard: "unused is judged only on complete reports", old: " && trees.every((t) => t.advisories !== undefined)", new: "", cases: ["an incomplete report fails: no report for either tree, and no entry is called unused"] },
  { guard: "the exit code", old: "return result.failures.length === 0 ? 0 : 1;", new: "return 0;", cases: ["main returns 1 on a failure and 0 on a pass, and writes the summary"] },
];

void describe("each guard, deleted, turns its tests red (N5)", () => {
  void it("every fail() call in the gate is deleted by a stub, and every case is named by one", () => {
    const calls = [...SOURCE.matchAll(/\bfail\("([a-z-]+)",/g)].map((m) => m[1]).sort();
    const deleted = STUBS.filter((s) => s.old.startsWith("fail(")).map((s) => /"([a-z-]+)"/.exec(s.old)?.[1]).sort();
    assert.deepEqual(calls, deleted);
    const named = new Set(STUBS.flatMap((s) => s.cases));
    const passing = new Set(["an excepted Critical passes", "an excepted Critical passes on the last day of its expiry (UTC)", "an advisory on two packages, with an entry for each, passes", "an excepted dev Critical passes until its date"]);
    assert.deepEqual(CASES.map((c) => c.name).filter((n) => !named.has(n) && !passing.has(n)), []);
  });
  for (const s of STUBS) {
    void it(`deleted: ${s.guard}`, async () => {
      const gate = await stubbed(s.old, s.new);
      for (const name of s.cases) {
        const c = CASES.find((x) => x.name === name);
        assert.ok(c, `no case named "${name}"`);
        /** @type {unknown} */
        let error;
        try {
          c.run(gate);
        } catch (e) {
          error = e;
        }
        assert.ok(error !== undefined, `"${name}" stayed green with ${s.guard} deleted`);
        assert.equal(/** @type {{ code?: unknown }} */ (error).code, "ERR_ASSERTION", `"${name}" failed by ${error instanceof Error ? error.stack ?? error.message : typeof error}, not by assertion`);
      }
    });
  }
});

// B.1 item 2: the gate already failed closed after `|| true`, so capturing the status makes the rule visible and
// changes no outcome. On every report and status npm actually wrote, the verdict is the same with the status rule
// deleted. The statuses are as measured on 2026-12-13 (npm 11.19.0); an unreachable registry exits 1.
void describe("the exit status changes no outcome on what npm writes", () => {
  /** @type {[string, Over, string[]][]} */
  const RUNS = [
    ["before the re-lock, with the three entries", { statuses: { root: "1\n", "root (runtime)": "1\n", "dev/as-harness": "1\n" } }, []],
    ["before the re-lock, with no entry", { exceptions: { exceptions: [] }, statuses: { root: "1\n", "root (runtime)": "1\n", "dev/as-harness": "1\n" } }, ["finding-uncovered"]],
    ["after the re-lock (the root keeps one Low)", { root: RELOCKED, runtime: CLEAN, harness: CLEAN, exceptions: { exceptions: [] }, statuses: { root: "1\n", "root (runtime)": "0\n", "dev/as-harness": "0\n" } }, []],
    ["the registry unreachable", { root: UNREACHABLE, runtime: UNREACHABLE, harness: UNREACHABLE, statuses: { root: "1\n", "root (runtime)": "1\n", "dev/as-harness": "1\n" } }, ["report-incomplete"]],
  ];
  for (const [name, over, expected] of RUNS)
    void it(name, async () => {
      const without = await stubbed('fail("status-unexplained",', 'void ("status-unexplained",');
      assert.deepEqual(rules(real, over), expected);
      assert.deepEqual(rules(without, over), expected);
    });
});

void describe("the command line, as CI runs it", () => {
  /** @param {Record<string, string>} files @returns {{ status: number | null, out: string, summary: string }} */
  function cli(files) {
    const dir = fs.mkdtempSync(path.join(TMP, "cli-"));
    fs.mkdirSync(path.join(dir, ".github"));
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    const summary = path.join(dir, "summary.md");
    const r = spawnSync(process.execPath, [GATE], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: summary } });
    return { status: r.status, out: `${r.stdout}${r.stderr}`, summary: fs.existsSync(summary) ? fs.readFileSync(summary, "utf8") : "" };
  }
  // The clock is real here, so the entries expire far ahead.
  const later = (/** @type {unknown[]} */ list) => JSON.stringify({ exceptions: list.map((e) => ({ .../** @type {object} */ (e), expires: "2999-12-31" })) });
  /** The three reports and their statuses, as the audit job writes them. @param {unknown} root @param {unknown} runtime @param {unknown} harness */
  const written = (root, runtime, harness) =>
    Object.fromEntries(
      real.TREES.flatMap((t, i) => {
        const report = [root, runtime, harness][i];
        return [[t.file, JSON.stringify(report)], [t.status, npmStatus(report)]];
      }),
    );
  const committed = fs.readFileSync(path.join(import.meta.dirname, "..", "audit-exceptions.json"), "utf8");

  void it("exits 0 on the re-locked reports with the committed exception file", () => {
    const r = cli({ ...written(RELOCKED, CLEAN, CLEAN), [real.EXCEPTIONS]: committed });
    assert.equal(r.status, 0, r.out);
    assert.match(r.summary, /^## Dependency audit: passed/);
    assert.match(r.summary, /Exception entries applied: none\./);
  });
  void it("exits 0 on the reports before the re-lock with the three entries", () => {
    const r = cli({ ...written(ROOT, RUNTIME, HARNESS), [real.EXCEPTIONS]: later(THREE) });
    assert.equal(r.status, 0, r.out);
  });
  void it("exits 1, with an error annotation, on an unexcepted finding injected into a report", () => {
    const r = cli({ ...written(plus(RELOCKED, "GHSA-0000-0000-0001", "high"), plus(CLEAN, "GHSA-0000-0000-0001", "high"), CLEAN), [real.EXCEPTIONS]: committed });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^::error title=Dependency audit::root: GHSA-0000-0000-0001 \(example-pkg, high, runtime\) is not covered/m);
  });
  void it("exits 1 when a report's status file was not written", () => {
    const files = written(RELOCKED, CLEAN, CLEAN);
    delete files["audit-root-runtime.status"];
    const r = cli({ ...files, [real.EXCEPTIONS]: committed });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^::error title=Dependency audit::root \(runtime\): npm's exit status \(not captured\)/m);
  });
  void it("exits 1 when no report and no exception file were written", () => {
    const r = cli({});
    assert.equal(r.status, 1, r.out);
    assert.match(r.summary, /`root`: \*\*the audit did not complete\*\*/);
  });
});

// CSR-WO-2014 D4: ci.yml's `npm audit` lines, whose flags its audit job's comment explains, are held to their exact
// text (npm takes the last of a repeated flag): one per report, in TREES order, each writing the report and the
// status the gate reads. The oracle below is checked against the rule, and the workflow against the oracle.
const WORKFLOW = fs.readFileSync(path.join(import.meta.dirname, "..", "workflows", "ci.yml"), "utf8");
const COMMON = "--json --audit-level=info --offline=false --registry=https://registry.npmjs.org/";
const EXTRA = "--include=optional --include=peer --workspaces=false --package-lock=true";
const AUDIT_LINES = [
  `s=0; npm audit ${COMMON} --include=dev ${EXTRA} > audit-root.json || s=$?; echo "$s" > audit-root.status`,
  `s=0; npm audit ${COMMON} --omit=dev ${EXTRA} > audit-root-runtime.json || s=$?; echo "$s" > audit-root-runtime.status`,
  `s=0; npm audit ${COMMON} --include=dev ${EXTRA} --prefix dev/as-harness > audit-dev-as-harness.json || s=$?; echo "$s" > audit-dev-as-harness.status`,
];
/** Every line of a workflow that runs `npm audit`, trimmed; a comment line is not a command. @param {string} text */
const auditLines = (text) => text.split("\n").map((l) => l.trim()).filter((l) => /\bnpm\s+audit\b/.test(l) && !l.startsWith("#"));

void describe("ci.yml's npm audit lines (D4)", () => {
  void it("the oracle keeps every flag, and writes each report and its status where the gate reads them", () => {
    real.TREES.forEach((t, i) => {
      const line = AUDIT_LINES[i] ?? "";
      const words = line.split(" ");
      for (const flag of ["--offline=false", "--registry=https://registry.npmjs.org/", "--audit-level=info", "--include=optional", "--include=peer", "--workspaces=false", "--package-lock=true"]) assert.ok(words.includes(flag), `${t.name}: ${flag}`);
      // npm lets --include=dev win over --omit=dev, which would make the runtime report the whole tree.
      assert.deepEqual([words.includes("--include=dev"), words.includes("--omit=dev")], t.name === "root (runtime)" ? [false, true] : [true, false], t.name);
      assert.equal(words.includes("--prefix"), t.name === "dev/as-harness", t.name);
      assert.ok(line.endsWith(` > ${t.file} || s=$?; echo "$s" > ${t.status}`), t.name);
    });
  });
  void it("ci.yml runs exactly these three lines", () => {
    assert.deepEqual(auditLines(WORKFLOW), AUDIT_LINES);
  });
  void it("the check goes red on each flag dropped from each line", () => {
    const lines = WORKFLOW.split("\n").filter((l) => l.includes("s=0; npm audit"));
    assert.equal(lines.length, 3);
    for (const line of lines)
      for (const flag of line.split(/\s+/).filter((w) => w.startsWith("--"))) {
        assert.ok(line.includes(` ${flag} `), flag);
        assert.notDeepEqual(auditLines(WORKFLOW.replace(line, () => line.replace(` ${flag} `, " "))), AUDIT_LINES, `stayed green with ${flag} dropped from: ${line.trim()}`);
      }
  });
  void it("the check goes red on || true, on --include=dev in the runtime line, on a line moved, on a repeated flag, and on a fourth audit", () => {
    /** The workflow with `from` replaced by `to` in the audit line that holds `marker`, and nowhere else. @param {string} marker @param {string} from @param {string} to */
    const mutate = (marker, from, to) => {
      const line = WORKFLOW.split("\n").find((l) => l.includes("s=0; npm audit") && l.includes(marker)) ?? "";
      return WORKFLOW.replace(line, () => line.replace(from, to));
    };
    /** @type {[string, string][]} */
    const mutations = [
      ["|| true", mutate("> audit-root.json", "|| s=$?", "|| true")],
      ["the status discarded", mutate("> audit-root.json", 'echo "$s"', 'echo "0"')],
      ["--include=dev in the runtime line", mutate("--omit=dev", "--omit=dev", "--omit=dev --include=dev")],
      ["the runtime line written as the root's report", mutate("--omit=dev", "> audit-root-runtime.json", "> audit-root.json")],
      ["the harness audited at the root", mutate("--prefix", " --prefix dev/as-harness ", " ")],
      ["a fourth audit", `${WORKFLOW}\n      - run: npm audit --json > other.json || true\n`],
      ["a fourth audit, spelled with two spaces", `${WORKFLOW}\n      - run: npm  audit --json > other.json || true\n`],
      ["a repeated flag at the end (npm takes the last)", mutate("--omit=dev", "--package-lock=true >", "--package-lock=true --offline >")],
    ];
    for (const [what, text] of mutations) {
      assert.notEqual(text, WORKFLOW, `the mutation changed nothing: ${what}`);
      assert.notDeepEqual(auditLines(text), AUDIT_LINES, `stayed green with ${what}`);
    }
  });
});

// CSR-WO-2021: the lockfile check runs in the audit job as a step of its own, held to its text, with nothing
// attached to it (no `if:`, `continue-on-error:` or `env:` after it), before the audit lines.
const LOCKFILE_STEP = "      - run: node .github/scripts/lockfile-check.mjs";
/** Whether `text` runs the lockfile check so. @param {string} text */
function lockfileStepHolds(text) {
  const lines = text.split("\n");
  const at = lines.flatMap((l, i) => (l === LOCKFILE_STEP ? [i] : []));
  const job = lines.indexOf("  audit:");
  const end = lines.findIndex((l, i) => i > job && /^ {2}[a-z][\w-]*:$/.test(l));
  const audit = lines.findIndex((l) => l.includes("s=0; npm audit"));
  const i = at[0] ?? -1;
  const next = lines.slice(i + 1).map((l) => l.trimStart()).find((l) => !l.startsWith("#")) ?? "";
  return at.length === 1 && job >= 0 && i > job && (end < 0 || i < end) && i < audit && next.startsWith("- ");
}

void describe("ci.yml's lockfile check step (CSR-WO-2021)", () => {
  void it("the audit job runs the lockfile check as its own step, before the audit lines", () => {
    assert.ok(lockfileStepHolds(WORKFLOW));
  });
  void it("the check goes red on the step removed, moved, given || true, or given a condition", () => {
    const without = WORKFLOW.replace(`${LOCKFILE_STEP}\n`, "");
    const gate = "      - run: node .github/scripts/audit-summary.mjs\n";
    /** @type {[string, string][]} */
    const mutations = [
      ["the step removed", without],
      ["the step after the audit lines", without.replace(gate, () => `${gate}${LOCKFILE_STEP}\n`)],
      ["the step in another job", without.replace("  audit:\n", () => `    steps:\n${LOCKFILE_STEP}\n  audit:\n`)],
      ["|| true", WORKFLOW.replace(LOCKFILE_STEP, `${LOCKFILE_STEP} || true`)],
      ["continue-on-error", WORKFLOW.replace(LOCKFILE_STEP, `${LOCKFILE_STEP}\n        continue-on-error: true`)],
      ["an if: after it", WORKFLOW.replace(LOCKFILE_STEP, `${LOCKFILE_STEP}\n        if: false`)],
      ["continue-on-error after a comment", WORKFLOW.replace(LOCKFILE_STEP, `${LOCKFILE_STEP}\n        # a note\n        continue-on-error: true`)],
      ["an if: before it", WORKFLOW.replace(LOCKFILE_STEP, "      - if: false\n        run: node .github/scripts/lockfile-check.mjs")],
      ["the step run twice", WORKFLOW.replace(LOCKFILE_STEP, `${LOCKFILE_STEP}\n${LOCKFILE_STEP}`)],
    ];
    for (const [what, text] of mutations) {
      assert.notEqual(text, WORKFLOW, `the mutation changed nothing: ${what}`);
      assert.ok(!lockfileStepHolds(text), `stayed green with ${what}`);
    }
  });
});
