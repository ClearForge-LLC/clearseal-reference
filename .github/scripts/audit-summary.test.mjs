// CSR-WO-2014 §A.3: the dependency audit gate's rules, from fixture audit reports, with no network. The
// fixtures under audit-fixtures/ are real `npm audit --json` output: both trees at main 14b8ffe, and npm's
// report when the registry cannot be reached. Each case asserts the exact set of rules that failed, so one
// rule cannot stand in for another's deletion. "Today" is an input, never the clock.
//
// The deletion proof (northstar N5; the control-deletion harness does not reach .github/scripts, CSR-WO-2014
// FEEDBACK §1 Q2): every guard of the gate has a stub below, an exact text replacement in audit-summary.mjs.
// For each, the stubbed source is imported (from a data: URL; nothing is written) and its cases must fail
// BY ASSERTION. A stub whose text no longer occurs exactly once, a case that stays green, and a case that
// fails by any other error each fail the run. Every `fail("…",` call in the gate must be deleted by a stub.
//
// Run by CI's audit job, before the audit: `node scripts/test.mjs ".github/scripts/audit-summary.test.mjs"`.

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
const HARNESS = fixture("dev-as-harness.json");
const UNREACHABLE = fixture("registry-unreachable.json");

const REASON =
  "Windows-only; never loaded on any path this repository runs (the MCP SDK's stdio client); the fixed 7.1.1 is under the two-week dependency floor until 2026-12-12.";
/** @param {string} advisory @param {string} severity */
const entry = (advisory, severity) => ({ advisory, package: "cross-spawn", severity, reason: REASON, expires: "2026-12-13" });
const THREE = [entry("GHSA-ghv9-86vm-4v8m", "critical"), entry("GHSA-m6qr-m48x-3xhh", "high"), entry("GHSA-w3gc-668g-rf8f", "high")];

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
/** A copy of the root report with its cross-spawn advisory `i` changed. @param {number} i @param {Record<string, unknown>} change */
function rootAdvisoryWith(i, change) {
  const r = structuredClone(ROOT);
  const via = crossSpawnVia(r);
  via[i] = Object.fromEntries(Object.entries({ ...via[i], ...change }).filter(([, v]) => v !== undefined));
  return r;
}

/** The harness report with GHSA-ghv9 also on a second package, `other-pkg`. */
const OTHER = withPackage(HARNESS, "other-pkg", { name: "other-pkg", severity: "critical", via: [advisory("GHSA-ghv9-86vm-4v8m", "critical", "other-pkg")] });

/**
 * The sorted, distinct rules that failed.
 * @param {Gate} gate @param {{ root?: unknown, harness?: unknown, exceptions?: unknown, today?: string }} over
 */
function rules(gate, over) {
  const pick = (/** @type {"root" | "harness" | "exceptions"} */ k, /** @type {unknown} */ d) => (Object.hasOwn(over, k) ? over[k] : d);
  const { failures } = gate.evaluate({
    reports: { root: pick("root", ROOT), "dev/as-harness": pick("harness", HARNESS) },
    exceptions: pick("exceptions", { exceptions: THREE }),
    today: over.today ?? "2026-12-06",
  });
  return [...new Set(failures.map((f) => f.rule))].sort();
}

/** @typedef {{ name: string, run: (gate: Gate) => void }} Case */
/** @param {string} name @param {Parameters<typeof rules>[1]} over @param {string[]} expected @returns {Case} */
const expect = (name, over, expected) => ({ name, run: (gate) => assert.deepEqual(rules(gate, over), [...expected].sort()) });
const MALFORMED = ["entry-malformed", "finding-uncovered"];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "audit-gate-"));
process.on("exit", () => fs.rmSync(TMP, { recursive: true, force: true }));

/** @type {Case[]} */
const CASES = [
  // §A.3's eight, in its order.
  expect("a High fails", { root: withPackage(ROOT, "example-pkg", { name: "example-pkg", severity: "high", via: [advisory("GHSA-0000-0000-0001", "high")] }) }, ["finding-uncovered"]),
  expect("a Critical fails", { harness: withPackage(HARNESS, "example-pkg", { name: "example-pkg", severity: "critical", via: [advisory("GHSA-0000-0000-0002", "critical")] }) }, ["finding-uncovered"]),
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
    { harness: (() => { const r = structuredClone(HARNESS); crossSpawnVia(r).push(advisory("GHSA-0000-0000-0003", "high", "cross-spawn")); return r; })() },
    ["finding-uncovered"],
  ),
  expect("an incomplete report fails: the registry unreachable", { root: UNREACHABLE }, ["report-incomplete"]),
  expect("an incomplete report fails: no report for either tree, and no entry is called unused", { root: undefined, harness: undefined }, ["report-incomplete"]),
  expect("an incomplete report fails: a version-1 report", { root: { advisories: {}, metadata: ROOT.metadata } }, ["report-incomplete"]),
  expect("an incomplete report fails: packages given as a list", { root: { ...ROOT, vulnerabilities: [], metadata: { vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0 } } } }, ["report-incomplete"]),
  expect("an incomplete report fails: counts missing a level", { root: { ...ROOT, metadata: { vulnerabilities: { critical: 1, low: 1 } } } }, ["report-incomplete"]),
  // Shapes that would otherwise read as clean.
  expect("a report whose counts disagree with its packages fails", { root: { ...ROOT, vulnerabilities: {} } }, ["report-counts"]),
  expect("a package with an unknown severity fails", { root: (() => { const r = structuredClone(ROOT); r.vulnerabilities["example-pkg"] = { name: "example-pkg", severity: "CRITICAL", via: [] }; return r; })() }, ["report-counts"]),
  expect("a package with no advisory list fails", { root: withPackage(ROOT, "example-pkg", { name: "example-pkg", severity: "low" }) }, ["advisory-unreadable"]),
  expect("an advisory without a GHSA url fails", { root: rootAdvisoryWith(0, { url: "https://example.invalid/advisory/1" }) }, ["advisory-unreadable"]),
  expect("an advisory without a package name fails", { root: rootAdvisoryWith(0, { name: undefined }) }, ["advisory-unreadable"]),
  expect("an advisory with an unknown severity fails", { root: rootAdvisoryWith(1, { severity: "severe" }) }, ["advisory-unreadable"]),
  expect("a High package that no advisory explains fails", { root: withPackage(ROOT, "example-pkg", { name: "example-pkg", severity: "high", via: [] }) }, ["severity-unattributed"]),
  expect("a Critical package that no advisory explains fails", { root: withPackage(ROOT, "example-pkg", { name: "example-pkg", severity: "critical", via: [] }) }, ["severity-unattributed"]),
  expect("the exception file missing or unreadable fails", { exceptions: undefined }, ["exceptions-file", "finding-uncovered"]),
  expect("the exception file a bare list fails", { exceptions: THREE }, ["exceptions-file", "finding-uncovered"]),
  expect("the exception file with a second key fails", { exceptions: { exceptions: THREE, scope: "all" } }, ["exceptions-file", "finding-uncovered"]),
  expect("an empty exception list is valid, and excuses nothing", { exceptions: { exceptions: [] } }, ["finding-uncovered"]),
  {
    name: "main returns 1 on a failure and 0 on a pass, and writes the summary",
    run: (gate) => {
      const summary = path.join(TMP, `summary-${String(Math.random()).slice(2)}.md`);
      const reportFiles = { root: path.join(FIXTURES, "root.json"), "dev/as-harness": path.join(FIXTURES, "registry-unreachable.json") };
      const exceptionsFile = path.join(FIXTURES, "exceptions.json");
      assert.equal(gate.main({ reportFiles, exceptionsFile, summaryFile: summary, today: "2026-12-06" }), 1);
      const text = fs.readFileSync(summary, "utf8");
      assert.match(text, /^## Dependency audit: \*\*FAILED\*\*/);
      assert.match(text, /`dev\/as-harness`: \*\*the audit did not complete\*\*/);
      assert.match(text, /- GHSA-ghv9-86vm-4v8m \(`cross-spawn`, critical, expires 2026-12-13\): Windows-only/);
      reportFiles["dev/as-harness"] = path.join(FIXTURES, "dev-as-harness.json");
      assert.equal(gate.main({ reportFiles, exceptionsFile, summaryFile: undefined, today: "2026-12-06" }), 0);
    },
  },
];

void describe("the audit gate's rules", () => {
  for (const c of CASES) void it(c.name, () => c.run(real));
});

/** @typedef {{ guard: string, old: string, new: string, cases: string[] }} Stub */
/** @param {string} rule @param {string[]} cases @returns {Stub} */
const deleteFail = (rule, cases) => ({ guard: `the ${rule} failure`, old: `fail("${rule}",`, new: `void ("${rule}",`, cases });
const MALFORMED_CASES = CASES.map((c) => c.name).filter((n) => n.startsWith("malformed: "));

/** @type {Stub[]} */
const STUBS = [
  deleteFail("report-incomplete", CASES.map((c) => c.name).filter((n) => n.startsWith("an incomplete report fails"))),
  deleteFail("report-counts", ["a report whose counts disagree with its packages fails", "a package with an unknown severity fails"]),
  deleteFail("advisory-unreadable", ["a package with no advisory list fails", "an advisory without a GHSA url fails", "an advisory without a package name fails", "an advisory with an unknown severity fails"]),
  deleteFail("severity-unattributed", ["a High package that no advisory explains fails", "a Critical package that no advisory explains fails"]),
  deleteFail("exceptions-file", ["the exception file missing or unreadable fails", "the exception file a bare list fails", "the exception file with a second key fails"]),
  deleteFail("entry-malformed", MALFORMED_CASES),
  deleteFail("finding-uncovered", ["a High fails", "a Critical fails", "a same-package, different-advisory finding fails", "the same advisory on another package fails", "an empty exception list is valid, and excuses nothing"]),
  deleteFail("entry-expired", ["the same, one day after expiry, fails", "an expired entry fails when its advisory no longer appears"]),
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
  { guard: "High is gated as well as Critical", old: 'typeof severity === "string" && GATED.includes(severity) && reach', new: 'severity === "critical" && reach', cases: ["a High package that no advisory explains fails"] },
  { guard: "the exception file has one key", old: " || Object.keys(/** @type {object} */ (doc)).length !== 1", new: "", cases: ["the exception file with a second key fails"] },
  { guard: "advisory is a GHSA id", old: "/^GHSA(?:-[0-9a-z]{4}){3}$/.test(v)", new: "true", cases: ["malformed: an advisory that is not a GHSA id"] },
  { guard: "package is an npm name", old: "/^(?:@[a-z0-9-*~][a-z0-9-*._~]*\\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(v)", new: "true", cases: ["malformed: a package that is not an npm name"] },
  { guard: "severity is high or critical", old: 'typeof v === "string" && GATED.includes(v)', new: "true", cases: ["malformed: a severity the gate does not gate"] },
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

/** @param {string} s @param {string} sub */
const occurrences = (s, sub) => s.split(sub).length - 1;

void describe("each guard, deleted, turns its tests red (N5)", () => {
  void it("every fail() call in the gate is deleted by a stub, and every case is named by one", () => {
    const calls = [...SOURCE.matchAll(/\bfail\("([a-z-]+)",/g)].map((m) => m[1]).sort();
    const deleted = STUBS.filter((s) => s.old.startsWith("fail(")).map((s) => /"([a-z-]+)"/.exec(s.old)?.[1]).sort();
    assert.deepEqual(calls, deleted);
    const named = new Set(STUBS.flatMap((s) => s.cases));
    const passing = new Set(["an excepted Critical passes", "an excepted Critical passes on the last day of its expiry (UTC)", "an advisory on two packages, with an entry for each, passes"]);
    assert.deepEqual(CASES.map((c) => c.name).filter((n) => !named.has(n) && !passing.has(n)), []);
  });
  for (const s of STUBS) {
    void it(`deleted: ${s.guard}`, async () => {
      assert.equal(occurrences(SOURCE, s.old), 1, `the stub's text must occur exactly once in audit-summary.mjs (stale stub): ${s.old}`);
      const stubbed = SOURCE.replace(s.old, () => s.new);
      const loaded = /** @type {unknown} */ (await import(`data:text/javascript;base64,${Buffer.from(stubbed).toString("base64")}`));
      const gate = /** @type {Gate} */ (loaded);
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
  const reports = { "audit-root.json": JSON.stringify(ROOT), "audit-dev-as-harness.json": JSON.stringify(HARNESS) };

  void it("exits 0 on today's two reports with the three entries", () => {
    const r = cli({ ...reports, [real.EXCEPTIONS]: later(THREE) });
    assert.equal(r.status, 0, r.out);
    assert.match(r.summary, /^## Dependency audit: passed/);
  });
  void it("exits 1, with an error annotation, on an unexcepted finding injected into a report", () => {
    const r = cli({ ...reports, [real.EXCEPTIONS]: later(THREE.slice(1)) });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /^::error title=Dependency audit::root: GHSA-ghv9-86vm-4v8m \(cross-spawn, critical\) is not covered/m);
  });
  void it("exits 1 when no report and no exception file were written", () => {
    const r = cli({});
    assert.equal(r.status, 1, r.out);
    assert.match(r.summary, /`root`: \*\*the audit did not complete\*\*/);
  });
});
