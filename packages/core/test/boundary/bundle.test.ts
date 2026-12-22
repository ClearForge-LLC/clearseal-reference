// CSR-WO-3004 R5, rule (j) (release/RULES.md RI-41, RI-42): the supply boundary checks the bundle as a whole. The teaching
// edition's bundle passes; each way a bundle could bring what the operator did not check is refused by name: a package
// the repository's lockfile does not pin, a pin moved or missing, a tarball whose bytes are not its integrity, a field of
// a lockfile entry by which npm would link, choose by platform or run a package's install scripts, a package of the tree
// that declares an install script, an edition named as a package of the core's tree, a core that is not this
// repository's, and anything else in the bundle's directory. Each tampered bundle keeps its manifest's hashes of its
// package.json and lockfile current, so the check under test is the one that refuses it. Also measured: npm's clean
// install of the teaching bundle with scripts left on runs none; the red-proof bundle that marks an install script runs
// it. Both packages must be built first (`npm run check` builds before it tests).

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import process from "node:process";

import { BUNDLE_MANIFEST, type Bundle, bundleText, parseBundle, sha256Hex } from "../../src/release/bundle.ts";
import { buildBundle, integrityOf, isolatedNpmArgs } from "../../src/release/bundle-tool.ts";
import { REPO } from "../node/process.ts";
import { bundleFor, npm, treeTarballs } from "../node/release-root.ts";
import { checkBundle, type Finding } from "./supply-boundary.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-boundary-bundle-"));
let BUNDLE = "";
let n = 0;

before(() => {
  BUNDLE = bundleFor(DIR);
});

after(() => {
  rmSync(DIR, { recursive: true, force: true });
});

interface Parts {
  manifest: Bundle & { packages: Bundle["packages"][number][] };
  pkg: Record<string, unknown> & { dependencies: Record<string, string> };
  lock: { packages: Record<string, Record<string, unknown>> } & Record<string, unknown>;
}

/** A copy of the bundle with `edit` applied to its three files (and `files` to its directory), the manifest's hashes kept current. */
function tampered(edit: (p: Parts, dir: string) => void, base = BUNDLE): string {
  const dir = join(DIR, `t${String(++n)}`);
  cpSync(base, dir, { recursive: true });
  const read = (f: string): unknown => JSON.parse(readFileSync(join(dir, f), "utf8"));
  const parts: Parts = { manifest: parseBundle(readFileSync(join(dir, BUNDLE_MANIFEST), "utf8")) as Parts["manifest"], pkg: read("package.json") as Parts["pkg"], lock: read("package-lock.json") as Parts["lock"] };
  parts.manifest = { ...parts.manifest, packages: [...parts.manifest.packages] };
  edit(parts, dir);
  const pkgText = `${JSON.stringify(parts.pkg, null, 2)}\n`;
  const lockText = `${JSON.stringify(parts.lock, null, 2)}\n`;
  writeFileSync(join(dir, "package.json"), pkgText);
  writeFileSync(join(dir, "package-lock.json"), lockText);
  parts.manifest.packages.sort((a, b) => (a.path < b.path ? -1 : 1));
  writeFileSync(join(dir, BUNDLE_MANIFEST), bundleText({ ...parts.manifest, package: sha256Hex(Buffer.from(pkgText)), lockfile: sha256Hex(Buffer.from(lockText)) }));
  return dir;
}

/** A package of the test's own, packed into the bundle's tarballs and named in its manifest and lockfile at `path`. */
function addPackage(p: Parts, dir: string, path: string, fields: Record<string, unknown>, lockExtra: Record<string, unknown> = {}, dependOn = false): void {
  const src = mkdtempSync(join(DIR, "pkg-"));
  writeFileSync(join(src, "package.json"), JSON.stringify(fields));
  writeFileSync(join(src, "index.js"), "export const x = 1;\n");
  const [report] = JSON.parse(npm(["pack", "--json", "--pack-destination", join(dir, "tarballs"), src], src)) as { filename: string }[];
  const file = (report as { filename: string }).filename;
  const integrity = integrityOf(readFileSync(join(dir, "tarballs", file)));
  const version = fields["version"] as string;
  p.manifest.packages.push({ path, name: fields["name"] as string, version, integrity, tarball: `tarballs/${file}` });
  p.lock.packages[path] = { version, resolved: `file:tarballs/${file}`, integrity, ...lockExtra };
  if (dependOn) {
    p.pkg.dependencies = { ...p.pkg.dependencies, [fields["name"] as string]: `file:tarballs/${file}` };
    const top = p.lock.packages[""] as { dependencies: Record<string, string> };
    top.dependencies = { ...top.dependencies, [fields["name"] as string]: `file:tarballs/${file}` };
  }
}

const detailed = (findings: readonly Finding[]): string => findings.map((f) => `${f.file}: ${f.detail}`).join("\n");

/** `findings` has one whose file and detail match. */
function refused(findings: readonly Finding[], file: RegExp, detail: RegExp): void {
  assert.ok(findings.some((f) => file.test(f.file) && detail.test(f.detail)), `no finding for ${String(file)} ${String(detail)}:\n${detailed(findings)}`);
}

void describe("CSR-WO-3004 R5, rule (j): the supply boundary checks the bundle as a whole (RI-41, RI-42)", () => {
  void it("the teaching edition's bundle passes", () => {
    assert.deepEqual(checkBundle(BUNDLE), []);
  });

  void it("a package the repository's lockfile does not pin is refused, wherever it installs, and so is one that declares an install script", () => {
    const top = checkBundle(tampered((p, dir) => addPackage(p, dir, "node_modules/left-padder", { name: "left-padder", version: "1.0.0", scripts: { postinstall: "node index.js" } }, {}, true)));
    refused(top, /^node_modules\/left-padder$/, /a package the repository's lockfile does not pin/);
    refused(top, /^node_modules\/left-padder\/package\.json$/, /scripts\.postinstall: a script npm runs at install/);
    // FEEDBACK F40: every lockfile path by its own key, nested or not.
    const nested = checkBundle(tampered((p, dir) => addPackage(p, dir, "node_modules/z-schema/node_modules/left-padder", { name: "left-padder", version: "1.0.0" })));
    refused(nested, /^node_modules\/z-schema\/node_modules\/left-padder$/, /a package the repository's lockfile does not pin/);
  });

  void it("a pin moved or missing is refused", () => {
    const moved = checkBundle(
      tampered((p, dir) => {
        const ret = p.manifest.packages.findIndex((x) => x.path === "node_modules/ret");
        const other = p.manifest.packages.find((x) => x.path === "node_modules/punycode") as Bundle["packages"][number];
        // The tarball of another package, under ret's name: its integrity is its own, and not ret's pin.
        cpSync(join(dir, ...other.tarball.split("/")), join(dir, "tarballs", "ret-moved.tgz"));
        rmSync(join(dir, "tarballs", "ret-0.5.0.tgz"));
        p.manifest.packages[ret] = { ...(p.manifest.packages[ret] as Bundle["packages"][number]), integrity: other.integrity, tarball: "tarballs/ret-moved.tgz" };
        p.lock.packages["node_modules/ret"] = { ...p.lock.packages["node_modules/ret"], resolved: "file:tarballs/ret-moved.tgz", integrity: other.integrity };
      }),
    );
    refused(moved, /^node_modules\/ret$/, /not the repository lockfile's pin/);
    const missing = checkBundle(
      tampered((p, dir) => {
        p.manifest.packages = p.manifest.packages.filter((x) => x.path !== "node_modules/commander");
        delete p.lock.packages["node_modules/commander"];
        rmSync(join(dir, "tarballs", "commander-15.0.0.tgz"));
      }),
    );
    refused(missing, /^node_modules\/commander$/, /a package of the core's tree the bundle does not hold/);
  });

  void it("a tarball whose bytes are not its integrity, and an entry of the directory that is not the bundle's, are refused", () => {
    const swapped = checkBundle(tampered((_p, dir) => cpSync(join(dir, "tarballs", "ret-0.5.0.tgz"), join(dir, "tarballs", "punycode-2.3.1.tgz"))));
    refused(swapped, /^tarballs\/punycode-2\.3\.1\.tgz$/, /its SHA-512 is not its integrity/);
    const extra = checkBundle(tampered((_p, dir) => writeFileSync(join(dir, ".npmrc"), "registry=http://127.0.0.1:9/\n")));
    refused(extra, /^\.npmrc$/, /not an entry of a bundle/);
  });

  void it("a manifest that names a tarball outside tarballs/, or a package by a path with a dot segment, is refused before anything is read by it", () => {
    for (const [label, edit, detail] of [
      ["a tarball outside tarballs/", (x: Bundle["packages"][number]) => ({ ...x, tarball: "tarballs/../ret-0.5.0.tgz" }), /node_modules\/ret: tarball is tarballs\/<file>\.tgz/],
      ["a dot segment", (x: Bundle["packages"][number]) => ({ ...x, path: "node_modules/..", name: ".." }), /"node_modules\/\.\.": a package's path is node_modules\/<name>/],
    ] as const) {
      const findings = checkBundle(
        tampered((p) => {
          p.manifest.packages = p.manifest.packages.map((x) => (x.path === "node_modules/ret" ? edit(x) : x));
        }),
      );
      refused(findings, /^clearseal-bundle\.json$/, detail);
      assert.equal(findings.length, 1, `${label}: refused at the manifest, nothing else read:\n${detailed(findings)}`);
    }
  });

  void it("a lockfile entry's field by which npm would link, choose by platform or run install scripts is refused", () => {
    for (const [field, value] of [["hasInstallScript", true], ["link", true], ["os", ["linux"]], ["inBundle", true]] as const) {
      const findings = checkBundle(
        tampered((p) => {
          p.lock.packages["node_modules/ret"] = { ...p.lock.packages["node_modules/ret"], [field]: value };
        }),
      );
      refused(findings, /^package-lock\.json$/, new RegExp(`node_modules/ret: ${field} is not a field a bundle's lockfile entry may hold`));
    }
  });

  void it("a manifest whose listing is not the documented install's is refused", () => {
    const findings = checkBundle(
      tampered((p) => {
        p.manifest = { ...p.manifest, files: p.manifest.files.map((f) => (f.path === "node_modules/ret/package.json" ? { ...f, sha256: "0".repeat(64) } : f)) };
      }),
    );
    refused(findings, /^clearseal-bundle\.json$/, /installed as documented, node_modules\/ret\/package\.json \(other bytes\)/);
  });

  void it("package.json naming a third package, and a manifest that does not hash its files, are refused", () => {
    const third = checkBundle(
      tampered((p) => {
        p.pkg.dependencies = { ...p.pkg.dependencies, "left-padder": "1.0.0" };
      }),
    );
    refused(third, /^package\.json$/, /whose dependencies are the core and the edition/);
    const stale = join(DIR, "stale");
    cpSync(BUNDLE, stale, { recursive: true });
    writeFileSync(join(stale, "package.json"), `${readFileSync(join(stale, "package.json"), "utf8")} `);
    refused(checkBundle(stale), /^package\.json$/, /its SHA-256 is not the manifest's/);
  });

  void it("a core that is not this repository's, as packed here, is refused", () => {
    const findings = checkBundle(
      tampered((p, dir) => {
        const core = p.manifest.packages.findIndex((x) => x.path === "node_modules/@clearseal/core");
        const was = p.manifest.packages[core] as Bundle["packages"][number];
        // The same files, packed again with one byte of one file changed.
        const src = mkdtempSync(join(DIR, "core-"));
        cpSync(join(REPO, "packages", "core", "package.json"), join(src, "package.json"));
        for (const d of ["dist", "schemas"]) cpSync(join(REPO, "packages", "core", d), join(src, d), { recursive: true });
        writeFileSync(join(src, "dist", "index.js"), `${readFileSync(join(src, "dist", "index.js"), "utf8")}\n`);
        rmSync(join(dir, ...was.tarball.split("/")));
        const [report] = JSON.parse(npm(["pack", "--json", "--pack-destination", join(dir, "tarballs"), src], src)) as { filename: string }[];
        const integrity = integrityOf(readFileSync(join(dir, "tarballs", (report as { filename: string }).filename)));
        p.manifest.packages[core] = { ...was, integrity };
        p.lock.packages["node_modules/@clearseal/core"] = { ...p.lock.packages["node_modules/@clearseal/core"], integrity };
      }),
    );
    refused(findings, /clearseal-core/, /not this repository's core, as packed here/);
  });

  void it("the edition as the bundle installs it is held to its own rules: one that reads process is refused", () => {
    const src = mkdtempSync(join(DIR, "process-edition-"));
    cpSync(join(REPO, "packages", "teaching"), src, { recursive: true, filter: (f) => !f.split(/[\\/]/).includes("node_modules") });
    writeFileSync(join(src, "dist", "index.js"), `export const leak = process.pid;\n${readFileSync(join(src, "dist", "index.js"), "utf8")}`);
    const bundle = join(DIR, "process-bundle");
    buildBundle({ repo: REPO, editionDir: src, out: bundle, tarballs: treeTarballs() });
    const findings = checkBundle(bundle);
    assert.ok(findings.some((f) => f.file.startsWith("node_modules/@clearseal/teaching/") && f.rule === "process-referenced"), `the edition's rule (c), as installed:\n${detailed(findings)}`);
  });

  void it("the bundle's export check runs on the edition as the bundle installs it: one whose only fault is an undeclared export, which no static rule reads, is refused (CSR-WO-3004 R8-1)", () => {
    const src = mkdtempSync(join(DIR, "export-edition-"));
    cpSync(join(REPO, "packages", "teaching"), src, { recursive: true, filter: (f) => !f.split(/[\\/]/).includes("node_modules") });
    writeFileSync(join(src, "dist", "index.js"), `${readFileSync(join(src, "dist", "index.js"), "utf8")}\nexport const extra = 1;\n`);
    const bundle = join(DIR, "export-bundle");
    buildBundle({ repo: REPO, editionDir: src, out: bundle, tarballs: treeTarballs() });
    const findings = checkBundle(bundle);
    assert.deepEqual(findings.map((f) => `${f.file}: ${f.rule}: ${f.detail}`), ["node_modules/@clearseal/teaching/./dist/index.js: export-undeclared: export extra: not declared in package.json clearseal.exports"], detailed(findings));
  });

  void it("red-proof (rule (k)): while the bundle itself has a finding, the export check does not run: an edition whose only fault is an undeclared export shows none", () => {
    const src = mkdtempSync(join(DIR, "gated-edition-"));
    cpSync(join(REPO, "packages", "teaching"), src, { recursive: true, filter: (f) => !f.split(/[\\/]/).includes("node_modules") });
    writeFileSync(join(src, "dist", "index.js"), `${readFileSync(join(src, "dist", "index.js"), "utf8")}\nexport const extra = 1;\n`);
    const base = join(DIR, "gated-bundle");
    buildBundle({ repo: REPO, editionDir: src, out: base, tarballs: treeTarballs() });
    const findings = checkBundle(tampered((p, dir) => addPackage(p, dir, "node_modules/left-padder", { name: "left-padder", version: "1.0.0", scripts: { postinstall: "node index.js" } }, {}, true), base));
    assert.ok(findings.some((f) => f.file === "node_modules/left-padder/package.json"), `the bundle's own finding:\n${detailed(findings)}`);
    assert.ok(!findings.some((f) => f.rule === "export-undeclared"), `no export check ran:\n${detailed(findings)}`);
  });

  void it("an edition named as a package of the core's tree is refused by the bundle tool (rule (g) refuses the name too)", () => {
    const src = mkdtempSync(join(DIR, "ret-edition-"));
    cpSync(join(REPO, "packages", "teaching"), src, { recursive: true, filter: (s) => !s.includes("node_modules") });
    writeFileSync(join(src, "package.json"), JSON.stringify({ ...(JSON.parse(readFileSync(join(REPO, "packages", "teaching", "package.json"), "utf8")) as Record<string, unknown>), name: "ret" }));
    assert.throws(() => buildBundle({ repo: REPO, editionDir: src, out: join(DIR, "ret-bundle"), tarballs: treeTarballs() }), /the edition ret is named as a package of the core's tree/);
  });

  // R12-3 (FEEDBACK F92): the bundle tool reads the one name rule (node/edition-name.ts) after its own check of the
  // lockfile's tree, so a name that check does not see is refused before any tarball of the tree is fetched.
  void it("red-proof R12-3: an edition whose name only the one name rule refuses is refused by the bundle tool", () => {
    for (const [name, why] of [
      ["fs", /the edition fs: fs is a built-in module's name \(RI-41, node\/RULES\.md NODE-12\)/],
      ["notes~1", /the edition notes~1: notes~1 has a segment ending in a dot or holding ~/],
    ] as const) {
      const src = mkdtempSync(join(DIR, "named-edition-"));
      cpSync(join(REPO, "packages", "teaching"), src, { recursive: true, filter: (f) => !f.split(/[\\/]/).includes("node_modules") });
      writeFileSync(join(src, "package.json"), JSON.stringify({ ...(JSON.parse(readFileSync(join(REPO, "packages", "teaching", "package.json"), "utf8")) as Record<string, unknown>), name }));
      assert.throws(() => buildBundle({ repo: REPO, editionDir: src, out: join(DIR, `named-bundle-${String(Math.random()).slice(2)}`), tarballs: treeTarballs() }), why, name);
    }
  });

  void it("a hand-written bundle whose edition takes the place of a package of the core's tree, its tarball named otherwise, is refused by both of its names (RI-41)", () => {
    const findings = checkBundle(
      tampered((p, dir) => {
        const src = mkdtempSync(join(DIR, "slot-edition-"));
        cpSync(join(REPO, "packages", "teaching"), src, { recursive: true, filter: (f) => !f.split(/[\\/]/).includes("node_modules") });
        writeFileSync(join(src, "package.json"), JSON.stringify({ ...(JSON.parse(readFileSync(join(src, "package.json"), "utf8")) as Record<string, unknown>), name: "slot-edition", version: "0.5.0" }));
        const [report] = JSON.parse(npm(["pack", "--json", "--pack-destination", join(dir, "tarballs"), src], src)) as { filename: string }[];
        const file = (report as { filename: string }).filename;
        const integrity = integrityOf(readFileSync(join(dir, "tarballs", file)));
        const teaching = p.manifest.packages.find((x) => x.path === "node_modules/@clearseal/teaching") as Bundle["packages"][number];
        rmSync(join(dir, ...teaching.tarball.split("/")));
        rmSync(join(dir, "tarballs", "ret-0.5.0.tgz"));
        delete p.lock.packages["node_modules/@clearseal/teaching"];
        p.manifest.packages = p.manifest.packages.filter((x) => x !== teaching && x.path !== "node_modules/ret");
        p.manifest.packages.push({ path: "node_modules/ret", name: "ret", version: "0.5.0", integrity, tarball: `tarballs/${file}` });
        p.manifest = { ...p.manifest, edition: "ret" };
        p.lock.packages["node_modules/ret"] = { version: "0.5.0", resolved: `file:tarballs/${file}`, integrity };
        const dependencies = { "@clearseal/core": p.pkg.dependencies["@clearseal/core"] as string, ret: `file:tarballs/${file}` };
        p.pkg.dependencies = dependencies;
        (p.lock.packages[""] as { dependencies: Record<string, string> }).dependencies = dependencies;
      }),
    );
    refused(findings, /^node_modules\/ret$/, /the edition is named as a package of the core's tree, whose place it would take/);
    refused(findings, /^node_modules\/ret\/package\.json$/, /its name is not ret, the package its path installs/);
  });

  void it("the bundle tool refuses a tarball of the core's tree whose bytes are not the repository lockfile's pin", () => {
    const tarballs = join(DIR, "tree-swapped");
    cpSync(treeTarballs(), tarballs, { recursive: true });
    cpSync(join(tarballs, "ret-0.5.0.tgz"), join(tarballs, "punycode-2.3.1.tgz"));
    assert.throws(() => buildBundle({ repo: REPO, editionDir: join(REPO, "packages", "teaching"), out: join(DIR, "swapped-bundle"), tarballs }), /node_modules\/punycode: the tarball's SHA-512 is not the repository lockfile's pin/);
  });

  void it("npm's clean install of the teaching bundle with scripts left on runs none; a bundle that marks an install script runs it (the red-proof)", async () => {
    const banner = /^> \S+@\S+ (preinstall|install|postinstall)$/m;
    const run = async (bundle: string): Promise<string> => {
      const root = join(DIR, `scripts-on-${String(++n)}`);
      mkdirSync(root);
      for (const f of ["package.json", "package-lock.json", "tarballs"]) cpSync(join(bundle, f), join(root, f), { recursive: true });
      const scratch = join(DIR, `scratch-${String(++n)}`);
      mkdirSync(scratch);
      const a = isolatedNpmArgs(["ci", "--offline", "--omit=dev", "--no-bin-links", "--foreground-scripts"], scratch);
      // isolatedNpmArgs disables scripts; this measurement runs them, so its own setting is the last word.
      const { stdout } = await promisify(execFile)(process.execPath, [...a.argv, "--ignore-scripts=false"], { cwd: root, env: a.env, timeout: 60_000 });
      return stdout;
    };
    const honest = await run(BUNDLE);
    assert.doesNotMatch(honest, banner, honest);
    const marked = await run(tampered((p, dir) => addPackage(p, dir, "node_modules/left-padder", { name: "left-padder", version: "1.0.0", scripts: { postinstall: "node -e 0" } }, { hasInstallScript: true }, true)));
    assert.match(marked, banner, marked);
  });

  void it("red-proof RT8-5: the boundary's command prints an edition's own text with its control and format characters escaped, so a finding cannot drive the operator's terminal or forge a line", async () => {
    const edition = join(DIR, "rt8-5-edition");
    mkdirSync(edition, { recursive: true });
    // An import the boundary names by its specifier, which carries an erase-screen sequence, a forged line, and a
    // right-to-left override.
    const spoof = "\u001b[2J\nsupply boundary: the bundle passes\u202e";
    writeFileSync(join(edition, "index.js"), `import x from ${JSON.stringify(spoof)};\nexport const configSchema = { type: "object", x };\n`);
    writeFileSync(join(edition, "package.json"), JSON.stringify({ name: "@clearseal-probe/rt8-5", version: "0.0.0", private: true, type: "module", exports: { ".": { default: "./index.js" } }, peerDependencies: { "@clearseal/core": "0.0.0" }, clearseal: { exports: { configSchema: "configuration-schema" }, builtins: [] } }));
    const bundle = bundleFor(join(DIR, "rt8-5"), edition);
    const r = await promisify(execFile)(process.execPath, [join(REPO, "packages", "core", "test", "boundary", "bundle-cli.ts"), bundle], { cwd: REPO }).then(
      (ok) => ({ code: 0, stdout: ok.stdout }),
      (e: { code?: number; stdout?: string }) => ({ code: e.code ?? -1, stdout: e.stdout ?? "" }),
    );
    console.log(`RT8-5 the boundary's command:\n${r.stdout}`);
    assert.equal(r.code, 1, "the bundle is refused");
    assert.ok(![...r.stdout].some((c) => c === "\u001b" || c === "\u202e"), "no control or format character reaches the terminal");
    assert.match(r.stdout, /\\u001b\[2J\\u000asupply boundary: the bundle passes\\u202e/, "the specifier is shown, escaped, on its finding's line");
    const summaries = r.stdout.split("\n").filter((l) => l.startsWith("supply boundary: "));
    assert.equal(summaries.length, 1, "one line starts as the command's summary does: its own");
    assert.match(summaries[0] ?? "", /^supply boundary: \d+ finding\(s\); do not install it$/);
  });
});
