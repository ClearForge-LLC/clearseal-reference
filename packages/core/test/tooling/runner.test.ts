// CSR-WO-3003 R3: scripts/test.mjs counts a skip only where DECLARED_SKIPS names its file, and only while its
// condition holds: there the real-manager tests skip, saying why, and the run passes with them counted by name. Any
// other skip still fails the run (N5). The runner is run as the suite runs it, from the repository's root.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import process from "node:process";

import { npmCli } from "../../src/release/bundle-tool.ts";
import { removeAtExit } from "../fixtures/tmp.ts";

/** Where the compile-cache cases name a cache; a node started with one makes it. */
const CACHE_DIR = join(removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-cache-"))), "cache");

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
type Run = { nodeOptions?: string; execArgv?: string[]; args?: string[]; cwd?: string; env?: Record<string, string>; relative?: boolean };
/** The environment the runner is started with: this process's, without what a test process of its own carries. */
const baseEnv = (extra: Record<string, string> = {}): Record<string, string | undefined> => {
  // A fresh run, as from a shell: no NODE_* variable (Node's test runner sets its own in this process), and none of
  // the job's CLEARSEAL_* settings (its real devices, its must-run list), then `extra`.
  const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NODE_/i.test(name) && !name.startsWith("CLEARSEAL_")));
  return { ...env, ...extra };
};
const runner = (glob: string, o: Run = {}): { status: number | null; out: string } => {
  const env = baseEnv(o.env);
  if (o.nodeOptions !== undefined) env["NODE_OPTIONS"] = o.nodeOptions;
  const elsewhere = o.cwd !== undefined && o.relative !== true;
  const r = spawnSync(process.execPath, [...(o.execArgv ?? []), o.cwd === undefined ? "scripts/test.mjs" : join(ROOT, "scripts/test.mjs"), elsewhere ? join(ROOT, glob) : glob, ...(o.args ?? [])], { cwd: o.cwd ?? ROOT, env, encoding: "utf8", timeout: 120_000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
};
/** The first `test: FAIL` line, for the transcript. */
const failLine = (out: string): string => /test: FAIL — .*/.exec(out)?.[0] ?? "(no failure line)";

void describe("CSR-WO-3003 R3: the runner's declared skips", () => {
  void it("a skip in a file no declaration names fails the run", () => {
    const r = runner("packages/core/test/fixtures/runner-skip.ts");
    console.log(`RUNNER an undeclared skip → exit ${String(r.status)}: ${/test: FAIL — .*/.exec(r.out)?.[0] ?? "(no failure line)"}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — 1 of 2 passed \(0 cancelled, 1 skipped, 0 todo\)/);
  });

  void it("the real-manager tests, declared, skip where CLEARSEAL_SYSTEMD_TESTS is not 1: the run passes, and counts them by name", () => {
    const r = runner("packages/core/test/{fixtures/runner-pass.ts,containment/systemd-real.test.ts}");
    console.log(`RUNNER declared skips → exit ${String(r.status)}: ${/test: 2 file\(s\).*/.exec(r.out)?.[0] ?? "(no summary)"}`);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /test: 2 file\(s\), 1 test\(s\) passed, 2 skipped as declared/);
    assert.equal(r.out.match(/test: skipped as declared — packages\/core\/test\/containment\/systemd-real\.test\.ts :: .* \(not run: /g)?.length, 2);
  });
});

/** A fresh directory whose node.config.json, which --experimental-default-config-file reads, holds a test filter. */
const configured = (): string => {
  const dir = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-")));
  writeFileSync(join(dir, "node.config.json"), '{ "nodeOptions": { "test-skip-pattern": "fails" } }\n');
  return dir;
};

void describe("CSR-WO-3003 R4: the runner counts skipped suites and refuses test filters", () => {
  void it("a skipped suite in a file no declaration names fails the run, naming each suite, though Node's summary counts neither", () => {
    const r = runner("packages/core/test/fixtures/runner-suite-skip.ts");
    console.log(`RUNNER undeclared skipped suites → exit ${String(r.status)}: ${(r.out.match(/test: FAIL — .*/g) ?? ["(no failure line)"]).join(" | ")}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — a skipped suite, declared nowhere: packages\/core\/test\/fixtures\/runner-suite-skip\.ts :: suite a skipped suite \(no reason given\)/);
    assert.match(r.out, /test: FAIL — a skipped suite, declared nowhere: packages\/core\/test\/fixtures\/runner-suite-skip\.ts :: suite a suite skipped by its option \(a fixture's skip, declared nowhere\)/);
  });

  // R5: each is refused by the rule it breaks (only what the runner sets), so each asserts that rule's own refusal.
  const viaNodeOptions = /test: FAIL — refusing to run: NODE_OPTIONS is set \(.*\); the runner runs only with what it sets itself/;
  const viaNode = /test: FAIL — refusing to run: Node was given options \(.*\); the runner runs only with what it sets itself/;
  for (const [name, o, refusal] of [
    ["NODE_OPTIONS --test-skip-pattern", { nodeOptions: "--test-skip-pattern=fails" }, viaNodeOptions],
    ["NODE_OPTIONS --test_name_pattern, Node's other spelling", { nodeOptions: "--test_name_pattern=passes" }, viaNodeOptions],
    ["NODE_OPTIONS --test-only", { nodeOptions: "--test-only" }, viaNodeOptions],
    ["Node's own --test-skip-pattern", { execArgv: ["--test-skip-pattern", "fails"] }, viaNode],
    ["Node's own --test-only", { execArgv: ["--test-only"] }, viaNode],
    ["the runner's arguments", { args: ["--test-skip-pattern=fails"] }, /test: FAIL — refusing to run: it takes one glob and nothing else \(.*--test-skip-pattern=fails\); the runner runs only with what it sets itself/],
    ["Node's own --experimental-config-file, whose nodeOptions can hold one", { execArgv: ["--experimental-config-file=packages/core/test/fixtures/runner-filter.config.json"] }, viaNode],
    ["Node's own --experimental-default-config-file, from a directory whose node.config.json holds one", { execArgv: ["--experimental-default-config-file"], cwd: configured() }, viaNode],
  ] as [string, Run, RegExp][]) {
    void it(`a test filter in ${name} is refused, and nothing runs`, () => {
      const r = runner("packages/core/test/fixtures/runner-filter.ts", o);
      console.log(`RUNNER a filter in ${name} → exit ${String(r.status)}: ${failLine(r.out)}`);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, refusal);
      assert.doesNotMatch(r.out, /✔ passes/, "nothing ran");
    });
  }
});

const FIX = "packages/core/test/fixtures";
const ONLY = /the runner runs only with what it sets itself/;

/** A forged rerun state for runner-rerun.ts: both tests marked passed on an earlier attempt, so Node would run neither. */
const forgedRerunState = (): string => {
  const file = join(removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-"))), "state.json");
  const at = (line: number, name: string): [string, unknown] => [`${FIX}/runner-rerun.ts:${String(line)}:6`, { name, children: [], passed_on_attempt: 0, duration_ms: 1 }];
  writeFileSync(file, JSON.stringify([Object.fromEntries([at(6, "passes"), at(7, "fails")])]));
  return file;
};

void describe("CSR-WO-3003 R5: the runner runs only with what it sets, any failure fails the run, and only a plain pass passes", () => {
  void it("rule 1: NODE_OPTIONS holding anything is refused, however it is spelled or set, and nothing runs", () => {
    const state = forgedRerunState();
    for (const [route, nodeOptions, glob] of [
      ["a rerun state", `--test-rerun-failures=${state}`, "runner-rerun.ts"],
      ["a quoted filter", '"--test-skip-pattern=fails"', "runner-filter.ts"],
      ["a filter quoted inside its name", '--test-skip-"pat"tern=fails', "runner-filter.ts"],
      ["a filter with a backslash inside its name", '"--test-skip-pa\\ttern=fails"', "runner-filter.ts"],
    ] as const) {
      const r = runner(`${FIX}/${glob}`, { nodeOptions });
      console.log(`RUNNER NODE_OPTIONS, ${route} → exit ${String(r.status)}: ${failLine(r.out)}`);
      assert.equal(r.status, 1, `${route}: ${r.out}`);
      assert.match(r.out, /test: FAIL — refusing to run: NODE_OPTIONS is set/, route);
      assert.doesNotMatch(r.out, /✔ passes/, `${route}: nothing ran`);
    }
    // npm's node-options setting reaches Node as NODE_OPTIONS. `exec -c` runs a command line and resolves no package,
    // so `node` is found on the path on every platform (`exec -- node` looks for a package named node on Windows).
    const r = spawnSync(process.execPath, [npmCli(), "exec", "--offline", "-c", `node scripts/test.mjs ${FIX}/runner-rerun.ts`], { cwd: ROOT, env: baseEnv({ npm_config_node_options: `--test-rerun-failures=${state}` }), encoding: "utf8", timeout: 120_000, shell: false });
    const out = `${r.stdout}${r.stderr}`;
    console.log(`RUNNER npm's node-options → exit ${String(r.status)}: ${failLine(out)}`);
    assert.notEqual(r.status, 0, out);
    assert.match(out, /test: FAIL — refusing to run: NODE_OPTIONS is set/);
    assert.doesNotMatch(out, /✔ passes/, "nothing ran");
  });

  void it("rule 1: any option given to Node itself is refused, and nothing runs", () => {
    const r = runner(`${FIX}/runner-rerun.ts`, { execArgv: [`--test-rerun-failures=${forgedRerunState()}`] });
    console.log(`RUNNER an option of Node's → exit ${String(r.status)}: ${failLine(r.out)}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — refusing to run: Node was given options/);
    assert.match(r.out, ONLY);
    assert.doesNotMatch(r.out, /✔ passes/, "nothing ran");
  });

  void it("rule 1: anything but one glob is refused, and nothing runs", () => {
    for (const args of [["another-glob"], ["--an-option"]]) {
      const r = runner(`${FIX}/runner-pass.ts`, { args });
      console.log(`RUNNER arguments ${JSON.stringify(args)} → exit ${String(r.status)}: ${failLine(r.out)}`);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /test: FAIL — refusing to run: it takes one glob and nothing else/);
      assert.doesNotMatch(r.out, /✔ passes/, "nothing ran");
    }
  });

  void it("rule 1: a Node config file in the working directory is refused, though nothing names it, and nothing runs", () => {
    const r = runner(`${FIX}/runner-pass.ts`, { cwd: configured() });
    console.log(`RUNNER a config file present → exit ${String(r.status)}: ${failLine(r.out)}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — refusing to run: a Node config file \(node\.config\.json\) is in the working directory/);
    assert.doesNotMatch(r.out, /✔ passes/, "nothing ran");
  });

  void it("rule 1: no NODE_* variable the runner was started with reaches a test process", () => {
    const r = runner(`${FIX}/runner-env.ts`, { env: { NODE_DISABLE_COMPILE_CACHE: "1" } });
    console.log(`RUNNER a NODE_* variable → exit ${String(r.status)}: ${/test: 1 file.*/.exec(r.out)?.[0] ?? failLine(r.out)}`);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /test: 1 file\(s\), 1 test\(s\) passed/);
  });

  void it("rule 2: any failure Node reports, of a suite, a hook or a nested suite, fails the run, though the counts are clean", () => {
    for (const [fixture, failed] of [
      ["runner-suite-throws.ts", "suite failed: .*runner-suite-throws\\.ts :: a suite whose body throws"],
      ["runner-suite-rejects.ts", "suite failed: .*runner-suite-rejects\\.ts :: a suite whose body rejects"],
      ["runner-after-throws.ts", "suite failed: .*runner-after-throws\\.ts :: a suite whose after hook throws"],
      ["runner-aftereach-throws.ts", "test failed: .*runner-aftereach-throws\\.ts :: passes"],
      ["runner-nested-fails.ts", "suite failed: .*runner-nested-fails\\.ts :: a nested suite whose body throws"],
      ["runner-todo-throws.ts", "suite failed: .*runner-todo-throws\\.ts :: a todo suite whose body throws"],
    ] as const) {
      const r = runner(`${FIX}/${fixture}`);
      console.log(`RUNNER ${fixture} → exit ${String(r.status)}: ${failLine(r.out)}`);
      assert.equal(r.status, 1, `${fixture}: ${r.out}`);
      assert.match(r.out, new RegExp(`test: FAIL — a ${failed}`), fixture);
    }
  });

  void it("rule 3: a suite marked todo fails the run, though no count holds it", () => {
    const r = runner(`${FIX}/runner-todo-suite.ts`);
    console.log(`RUNNER a todo suite → exit ${String(r.status)}: ${failLine(r.out)}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — a suite marked todo: .*runner-todo-suite\.ts :: an empty todo suite/);
  });

  void it("rule 3: a test expected to fail fails the run, though it passed as expected", () => {
    const r = runner(`${FIX}/runner-expect-failure.ts`);
    console.log(`RUNNER expected failures → exit ${String(r.status)}: ${(r.out.match(/test: FAIL — .*/g) ?? []).join(" | ")}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — a test expected to fail: .*runner-expect-failure\.ts :: a test expected to fail/);
    assert.match(r.out, /test: FAIL — a test expected to fail: .*runner-expect-failure\.ts :: fails inside/);
  });

  void it("rule 3: a skip counts as declared only from the declared file the runner ran, whatever file the event names", () => {
    for (const fixture of ["runner-forged-vm.ts", "runner-forged-sourceurl.ts"]) {
      const r = runner(`${FIX}/${fixture}`);
      console.log(`RUNNER ${fixture} → exit ${String(r.status)}: ${failLine(r.out)}`);
      assert.equal(r.status, 1, `${fixture}: ${r.out}`);
      assert.match(r.out, /test: FAIL — a skipped test, declared nowhere: .* :: show, restart and journal a transient unit/, fixture);
      assert.doesNotMatch(r.out, /skipped as declared/, fixture);
    }
  });

  void it("rule 3: in the declared file, a skip passes only under a name declared exactly", () => {
    // The declared file's path, under another root: the runner keys DECLARED_SKIPS by the path it passed, from its
    // working directory. One test skips under a declared name, one under a name that is not.
    const dir = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-")));
    const file = join(dir, "packages/core/test/containment/systemd-real.test.ts");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `import { it } from "node:test";
void it("passes", () => undefined);
void it("show, restart and journal a transient unit the test made, through the real programs; the unit is stopped after", (t) => { t.skip("not run: declared"); });
void it("show, restart and journal a transient unit the test made", (t) => { t.skip("not run: a name not declared"); });
`);
    const r = runner("packages/core/test/containment/systemd-real.test.ts", { cwd: dir, relative: true });
    console.log(`RUNNER a skip under an undeclared name → exit ${String(r.status)}: ${failLine(r.out)}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — a skipped test, declared nowhere: packages\/core\/test\/containment\/systemd-real\.test\.ts :: show, restart and journal a transient unit the test made \(not run: a name not declared\)/);
    assert.match(r.out, /test: skipped as declared — packages\/core\/test\/containment\/systemd-real\.test\.ts :: show, restart and journal a transient unit the test made, through the real programs; the unit is stopped after/);
  });
});

void describe("CSR-WO-3003 R6: the runner refuses its own risky environment", () => {
  for (const [name, extra] of [
    ["a compile cache", { NODE_COMPILE_CACHE: CACHE_DIR }],
    ["a NODE_* variable no allowlist names", { NODE_PENDING_DEPRECATION: "1" }],
    ["one spelled in lower case", { node_compile_cache: CACHE_DIR }],
    ["npm's script-shell", { npm_config_script_shell: "/bin/sh" }],
    ["npm's node-options, its other spelling", { "npm_config_node-options": "--no-warnings" }],
  ] as [string, Record<string, string>][]) {
    void it(`rule 1: ${name} in the runner's own environment is refused, and nothing runs`, () => {
      const r = runner(`${FIX}/runner-pass.ts`, { env: extra });
      console.log(`RUNNER ${name} in its own environment → exit ${String(r.status)}: ${failLine(r.out)}`);
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, new RegExp(`refusing to run: its environment carries ${Object.keys(extra)[0] ?? ""}`, "i"));
      assert.doesNotMatch(r.out, /✔ passes/, "nothing ran");
    });
  }

  void it("R6-4: a test of another platform's behaviour is counted as skipped by name, with its reason, and never as a pass", () => {
    const file = process.platform === "win32" ? "packages/core/test/containment/regular-files.test.ts" : "packages/core/test/containment/adversary-windows.test.ts";
    // With a file that passes: a run that passes nothing fails whatever it skipped.
    const r = runner(`packages/core/test/{fixtures/runner-pass.ts,${file.slice("packages/core/test/".length)}}`);
    const counted = r.out.split("\n").filter((l) => l.startsWith("test: skipped as declared"));
    console.log(`RUNNER ${file} off its platform → exit ${String(r.status)}: ${/test: \d+ file.*/.exec(r.out)?.[0] ?? failLine(r.out)}; ${String(counted.length)} counted by name`);
    assert.equal(r.status, 0, r.out);
    assert.ok(counted.length > 0, "the platform's tests are counted as skipped");
    // The reason the file's own condition gives (test/fixtures/platform.ts): Windows by name, any other by Node's.
  const here = process.platform === "win32" ? "Windows" : process.platform;
  for (const l of counted) assert.match(l, new RegExp(`^test: skipped as declared — ${file.replaceAll(".", "\\.")} :: .* \\(not run on ${here}: `));
  });

  void it("R6-4: a declared skip counts only while its own condition holds: a test of this platform's that skips fails the run", () => {
    // A declared file's path under another root, whose declared test skips here, where its condition does not hold.
    const [file, name] = process.platform === "win32"
      ? ["packages/core/test/containment/adversary-windows.test.ts", "CSR-WO-1006 §5.3: links, junctions, short names, case, devices, streams and trailing dots on Windows"]
      : ["packages/core/test/containment/regular-files.test.ts", "a socket and a device are refused naming their type"];
    const dir = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-")));
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `import { it } from "node:test";
void it("passes", () => undefined);
void it(${JSON.stringify(name)}, (t) => { t.skip("not run: whatever the platform"); });
`);
    const r = runner(file, { cwd: dir, relative: true });
    console.log(`RUNNER a declared test of this platform's skipped → exit ${String(r.status)}: ${failLine(r.out)}`);
    assert.equal(r.status, 1, r.out);
    assert.ok(r.out.includes(`test: FAIL — a skipped test, declared nowhere: ${file} :: ${name} (not run: whatever the platform)`), r.out);
  });
});

void describe("CSR-WO-3003 R7: per job, the runner names the declared tests that ran, and a job can require them to run", () => {
  const file = "packages/core/test/audit/tmpfs-real.test.ts";
  const name = "on a small tmpfs the log fills, a row the disk cuts inside a character reads as a torn final line (exit 3)";
  /** The declared file's path under another root, holding its declared test: one that runs, or one that skips. */
  const planted = (skips: boolean): string => {
    const dir = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-")));
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    // With a test that passes: a run that passes nothing fails whatever it skipped.
    writeFileSync(join(dir, file), `import { it } from "node:test";
void it("passes", () => undefined);
void it(${JSON.stringify(name)}, ${skips ? `(t) => { t.skip("not run: no tmpfs here"); }` : "() => undefined"});
`);
    return dir;
  };

  void it("R7-4: a declared test that ran is named as run; one that must run on this job (CLEARSEAL_MUST_RUN) and skipped fails the run", () => {
    const ran = runner(file, { cwd: planted(false), relative: true, env: { CLEARSEAL_MUST_RUN: file } });
    const skipped = runner(file, { cwd: planted(true), relative: true });
    const required = runner(file, { cwd: planted(true), relative: true, env: { CLEARSEAL_MUST_RUN: file } });
    // A declared file this tree lacks, named alone: had it been removed, nothing but the existence check would judge it.
    const gone = runner(file, { cwd: planted(false), relative: true, env: { CLEARSEAL_MUST_RUN: "packages/core/test/audit/writeback-real.test.ts" } });
    console.log(`RUNNER a declared test that ran → exit ${String(ran.status)}; one that skipped → exit ${String(skipped.status)}; one required here that skipped → exit ${String(required.status)}: ${failLine(required.out)}`);
    assert.equal(ran.status, 0, ran.out);
    assert.ok(ran.out.includes(`test: declared, and ran here — ${file} :: ${name}`), ran.out);
    assert.equal(skipped.status, 0, "a declared skip, where its condition holds, is still allowed when no job requires it");
    assert.ok(skipped.out.includes(`test: skipped as declared — ${file} :: ${name}`), skipped.out);
    assert.equal(required.status, 1, required.out);
    assert.ok(required.out.includes(`test: FAIL — a test that must run on this job did not: ${file} :: ${name}`), required.out);
    assert.equal(gone.status, 1, gone.out);
    assert.ok(gone.out.includes("test: FAIL — CLEARSEAL_MUST_RUN names packages/core/test/audit/writeback-real.test.ts, which does not exist"), gone.out);
  });

  void it("R8-4: a must-run path spelled with ./, as an absolute path in the repository, or with backslashes is still enforced", () => {
    const dot = runner(file, { cwd: planted(true), relative: true, env: { CLEARSEAL_MUST_RUN: `./${file}` } });
    const absDir = planted(true);
    const absolute = runner(file, { cwd: absDir, relative: true, env: { CLEARSEAL_MUST_RUN: join(absDir, file) } });
    const back = runner(file, { cwd: planted(true), relative: true, env: { CLEARSEAL_MUST_RUN: file.split("/").join("\\") } });
    console.log(`RUNNER a must-run path spelled ./ → exit ${String(dot.status)}, absolute → exit ${String(absolute.status)}, backslashes → exit ${String(back.status)}: ${failLine(dot.out)}`);
    for (const [spelling, r] of [["./", dot], ["absolute", absolute], ["backslash", back]] as const) {
      assert.equal(r.status, 1, `${spelling} spelling lifted the rule: ${r.out}`);
      assert.ok(r.out.includes(`test: FAIL — a test that must run on this job did not: ${file} :: ${name}`), `${spelling}: ${r.out}`);
    }
  });

  void it("R9: a must-run path that names an existing file with no declared skip is refused, as nothing could hold it to run", () => {
    const dir = planted(false);
    const plain = "packages/core/test/audit/plain.test.ts";
    writeFileSync(join(dir, plain), `import { it } from "node:test";\nvoid it("passes", () => undefined);\n`);
    const r = runner(file, { cwd: dir, relative: true, env: { CLEARSEAL_MUST_RUN: plain } });
    console.log(`RUNNER a must-run path with no declared skip → exit ${String(r.status)}: ${failLine(r.out)}`);
    assert.equal(r.status, 1, `an entry no rule can judge passed silently: ${r.out}`);
    assert.ok(r.out.includes(`test: FAIL — CLEARSEAL_MUST_RUN names ${plain}, which declares no skip, so nothing could hold it to run`), r.out);
  });

  void it("R8-4: a must-run path that does not resolve inside the repository is refused", () => {
    // An existing file outside the working directory, by an absolute path and by a path that climbs out.
    const dir = planted(false);
    const absolute = runner(file, { cwd: dir, relative: true, env: { CLEARSEAL_MUST_RUN: `${file},${process.execPath}` } });
    const climbing = runner(file, { cwd: dir, relative: true, env: { CLEARSEAL_MUST_RUN: `${file},${relative(dir, process.execPath)}` } });
    console.log(`RUNNER a must-run path outside the repository → exit ${String(absolute.status)}, climbing out → exit ${String(climbing.status)}: ${failLine(absolute.out)}`);
    for (const [spelling, r] of [["absolute", absolute], ["climbing", climbing]] as const) {
      assert.equal(r.status, 1, `${spelling} outside path was accepted: ${r.out}`);
      assert.ok(/test: FAIL — CLEARSEAL_MUST_RUN names .*, which is outside the repository/.test(r.out), `${spelling}: ${r.out}`);
    }
  });
});

void describe("CSR-WO-3005a R4: a run leaves nothing in the system's temporary directory", () => {
  void it("a test that leaves a directory behind fails the run, naming it, and the run's own directory is gone after", () => {
    const parent = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-parent-")));
    const r = runner("packages/core/test/fixtures/runner-leaves-entry.ts", { env: { TMPDIR: parent, TEMP: parent, TMP: parent } });
    console.log(`RUNNER a left-behind directory → exit ${String(r.status)}: ${failLine(r.out)}`);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /test: FAIL — 1 entry left in the run's temporary directory by the tests: clearseal-left-behind-\w+\n/);
    assert.deepEqual(readdirSync(parent), [], "the run removed its directory, and what the test left with it");
  });

  void it("a directory the run cannot remove is reported after the tests' failures, never in place of them", { skip: process.platform === "win32" || process.getuid?.() === 0 ? "a directory's mode keeps its entries only off Windows, and not for root" : false }, () => {
    // CSR-WO-3005a R5: the removal's failure is one more problem, after the test's own; the run still names the entry.
    const parent = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-parent-")));
    try {
      const r = runner("packages/core/test/fixtures/runner-unremovable.ts", { env: { TMPDIR: parent, TEMP: parent, TMP: parent } });
      assert.equal(r.status, 1, r.out);
      assert.match(r.out, /test: FAIL — a test failed: [^\n]*runner-unremovable\.ts[^\n]*:: fails on purpose\ntest: FAIL — 1 of 2 passed [^\n]*\ntest: FAIL — 1 entry left in the run's temporary directory by the tests: clearseal-unremovable-\w+\ntest: FAIL — the run's temporary directory [^\n]+ could not be removed \(EACCES\)\n/, r.out);
    } finally {
      for (const run of readdirSync(parent)) for (const left of readdirSync(join(parent, run))) chmodSync(join(parent, run, left), 0o700);
    }
  });

  void it("a run whose tests clean up passes, and leaves nothing", () => {
    const parent = removeAtExit(mkdtempSync(join(tmpdir(), "clearseal-runner-parent-")));
    const r = runner("packages/core/test/fixtures/runner-pass.ts", { env: { TMPDIR: parent, TEMP: parent, TMP: parent } });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(readdirSync(parent), []);
  });
});
