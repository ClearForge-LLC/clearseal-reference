// CSR-WO-3004 R4 (release/RULES.md RI-40; the supply boundary's rule (g)): installing an edition runs no install-time
// code, on both sides. The repository's documented installs disable it on their own command line, and the boundary
// refuses an edition that would bring any, by an allowlist of what its package.json may declare.
//
// The reproduction is an edition the boundary admitted before R4: it declares other packages, each carrying a script npm
// runs on install. It is installed offline, from tarballs, with a private cache and empty npm configuration, by the
// README's own install command (none of it runs) and by the same command with scripts left on (all of it runs: the
// red-proof that the boundary's refusal is needed for an operator who installs by a command of their own).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { after, describe, it } from "node:test";
import process from "node:process";

import { checkSource, type Finding } from "./supply-boundary.ts";
import { cleanEnv, REPO } from "../node/process.ts";
import { npmCli } from "../node/release-root.ts";
import { BUNDLE_INSTALL } from "../../src/release/bundle-tool.ts";

const DIR = mkdtempSync(join(tmpdir(), "clearseal-install-time-"));
const show = (fs: readonly Finding[]): string => fs.map((f) => `${f.file}: ${f.rule}: ${f.detail}`).join("\n");

after(() => {
  rmSync(DIR, { recursive: true, force: true });
});

/** The commands npm runs that install or pack, and so may run a package's scripts. */
const INSTALLS = /\bnpm\s+(ci|clean-install|ic|install|i|add|pack|rebuild|link|update|install-test|it|install-ci-test|cit|dedupe|exec|x)(?=\s|$)/;

/** The documents and workflows that tell anyone how to install: every Markdown file outside the records (docs/, with the
 *  published work orders, the rulings and the roadmap; the changelog; the feedback), the workflows and the shell scripts
 *  they run, and the programs of the development harness and the spikes, whose comments say how to install them. */
function documents(): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of readdirSync(join(REPO, d), { withFileTypes: true })) {
      const rel = d === "" ? e.name : `${d}/${e.name}`;
      if (e.isDirectory()) {
        // A dot directory but the workflows' is no document of the repository's (a tool's scratch, a worktree).
        if (!["node_modules", "docs", "dist"].includes(e.name) && (!e.name.startsWith(".") || rel === ".github" || rel === ".github/workflows" || rel === ".github/scripts")) walk(rel);
      } else if ((/\.md$/.test(e.name) && !["CHANGELOG.md", "FEEDBACK.md"].includes(rel)) || /^\.github\/workflows\/.*\.yml$/.test(rel) || /^\.github\/scripts\/.*\.sh$/.test(rel) || (/^(dev|spikes)\/.*\.ts$/.test(rel) && !rel.includes("/node_modules/"))) out.push(rel);
    }
  };
  walk("");
  return out.sort();
}

/** A workflow's run commands: a `run:` line's own command, and every line of a `run: |` block. */
function runLines(text: string): string[] {
  const out: string[] = [];
  let block: number | undefined;
  for (const line of text.split("\n")) {
    const indent = line.length - line.trimStart().length;
    if (block !== undefined && (line.trim() === "" || indent > block)) {
      out.push(line.trim());
      continue;
    }
    block = undefined;
    const m = /^(\s*)(-\s*)?run:\s*(.*)$/.exec(line);
    if (m === null) continue;
    if ((m[3] ?? "").startsWith("|")) block = (m[1] ?? "").length + (m[2] ?? "").length;
    else out.push(m[3] ?? "");
  }
  return out;
}

/** Each command a document gives: a workflow's run commands; a shell script's lines; elsewhere, code spans and fenced
 *  lines; each split at
 *  `&&`, `||`, `;` and `|`. */
function commands(rel: string): string[] {
  const text = readFileSync(join(REPO, rel), "utf8").replace(/\r\n/g, "\n");
  const spans = rel.endsWith(".yml")
    ? runLines(text)
    : rel.endsWith(".sh")
      ? text.split("\n").filter((l) => !l.trimStart().startsWith("#"))
    : [...[...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].flatMap((m) => (m[1] ?? "").split("\n")), ...[...text.replace(/```[\s\S]*?```/g, "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1] ?? "")];
  return spans.flatMap((s) => s.split(/&&|\|\||;|\|/)).map((c) => c.trim());
}

/** The README's install command (the release recipe's step 3), as the operator copies it. */
function recipeInstall(): string {
  const readme = readFileSync(join(REPO, "README.md"), "utf8").replaceAll("\r\n", "\n");
  const m = /^3\. Copy the bundle's `package\.json`, `package-lock\.json` and `tarballs\/` into an empty directory, and install there with `(npm ci [^`]+)`\.$/m.exec(readme);
  assert.ok(m?.[1] !== undefined, "the README's release recipe names its install command in step 3");
  return m[1];
}

/** The bundle's documented install (RI-42), as the bundle tool and the tests run it. */
const DOCUMENTED = `npm ${BUNDLE_INSTALL.join(" ")}`;

/** The repository's own install: its lockfile, for building and testing the repository, never a node's tree. */
const TOOLCHAIN = /^npm ci(?= )(?: (?:--ignore-scripts|--engine-strict|--prefix \S+))+$/;

void describe("CSR-WO-3004 R4 (RI-40): every documented install runs no install-time code", () => {
  void it("every install and pack command the repository documents carries --ignore-scripts on its own command line", () => {
    const found: string[] = [];
    const missing: string[] = [];
    for (const rel of documents()) {
      for (const c of commands(rel)) {
        // A lockfile-only update installs nothing, so it runs nothing.
        if (!INSTALLS.test(c) || /--package-lock-only\b/.test(c)) continue;
        found.push(`${rel}: ${c}`);
        if (!/(^|\s)--ignore-scripts(\s|$)/.test(c)) missing.push(`${rel}: ${c}`);
      }
    }
    console.log(`RI-40 documented install and pack commands (${String(found.length)}):\n  ${found.join("\n  ")}`);
    assert.ok(found.some((c) => c.startsWith("README.md: npm ci ")) && found.some((c) => c.startsWith(".github/workflows/ci.yml: npm ci")), "the scan reads the README's recipe and CI's installs");
    assert.deepEqual(missing, [], "each runs with scripts disabled on its own command line, so a copy keeps it");
  });

  void it("every install the repository documents is the repository's own toolchain install or the bundle's documented install: none installs a node any other way (RI-42)", () => {
    const other: string[] = [];
    for (const rel of documents()) {
      for (const c of commands(rel)) {
        if (!INSTALLS.test(c) || /--package-lock-only\b/.test(c) || /\bnpm\s+pack\b/.test(c)) continue;
        if (c !== DOCUMENTED && !TOOLCHAIN.test(c)) other.push(`${rel}: ${c}`);
      }
    }
    assert.equal(recipeInstall(), DOCUMENTED, "the README's recipe installs as the bundle tool does");
    assert.deepEqual(other, [], "a node is installed from its bundle, offline, and by nothing else");
  });

  void it("the release rules state the README's recipe command", () => {
    // The recipe's own step, not any line of the rules: RI-42 restates the command, and a copy there must not stand in
    // for the recipe's.
    const rules = readFileSync(join(REPO, "packages", "core", "src", "release", "RULES.md"), "utf8").replaceAll("\r\n", "\n");
    const step = /^3\. Copy the bundle's [^\n]*\n\s+with `(npm ci [^`]+)`\.$/m.exec(rules)?.[1];
    assert.equal(step, recipeInstall(), "release/RULES.md's recipe, step 3, installs as the README's does");
  });

});

/** A package that writes `marker` when npm runs its `script`, as a file of its own (no shell quoting, on every runner). */
function scripted(dir: string, name: string, script: string, marker: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "mark.cjs"), `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name, version: "1.0.0", scripts: { [script]: "node mark.cjs" } }));
  return dir;
}

void describe("CSR-WO-3004 R4: the reproduction, an edition that brings install-time code", () => {
  const marks = join(DIR, "marks");
  const packs = join(DIR, "packs");
  const cache = join(DIR, "cache");
  const config = join(DIR, "npmrc");
  const globalConfig = join(DIR, "npmrc-global");
  mkdirSync(marks);
  mkdirSync(packs);
  writeFileSync(config, "");
  writeFileSync(globalConfig, "");
  // npm with nothing of this machine's: a private cache, empty configuration, offline; the tarballs are local files.
  const npm = (args: readonly string[], cwd: string): string =>
    execFileSync(process.execPath, [npmCli(), ...args, "--cache", cache, "--userconfig", config, "--globalconfig", globalConfig, "--offline", "--no-audit", "--no-fund"], { cwd, env: cleanEnv(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const pack = (dir: string): string => {
    const [report] = JSON.parse(npm(["pack", "--ignore-scripts", "--json", "--pack-destination", packs, dir], packs)) as { filename: string }[];
    assert.ok(report !== undefined, `npm packed ${dir}`);
    return join(packs, report.filename).split(sep).join("/");
  };

  // Each route the measurement found, one marker each: a runtime, an optional and a peer dependency with a postinstall,
  // and a bundled one with an install script.
  const routes = { dependency: "postinstall", optional: "postinstall", peer: "postinstall", bundled: "install" } as const;
  const marker = (route: string): string => join(marks, route);
  const tarball = (route: keyof typeof routes): string => `file:${pack(scripted(join(DIR, "deps", route), `brought-${route}`, routes[route], marker(route)))}`;
  const edition = join(DIR, "edition");
  mkdirSync(join(edition, "dist"), { recursive: true });
  writeFileSync(join(edition, "dist", "index.js"), "export const definitions = [];\n");
  scripted(join(edition, "node_modules", "brought-bundled"), "brought-bundled", routes.bundled, marker("bundled"));
  writeFileSync(
    join(edition, "package.json"),
    JSON.stringify({
      name: "@clearseal-planted/brings",
      version: "1.0.0",
      private: true,
      type: "module",
      exports: { ".": { default: "./dist/index.js" } },
      files: ["dist"],
      dependencies: { "brought-dependency": tarball("dependency"), "brought-bundled": "1.0.0" },
      bundleDependencies: ["brought-bundled"],
      optionalDependencies: { "brought-optional": tarball("optional") },
      peerDependencies: { "brought-peer": tarball("peer") },
      clearseal: { exports: { definitions: "tool-definitions" }, builtins: [] },
    }),
  );
  const ran = (): string[] => readdirSync(marks).sort();

  /** The operator's install of the edition's tarball into an empty directory, by `command`. */
  const install = (label: string, command: string): string[] => {
    const root = join(DIR, label);
    mkdirSync(root);
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "operator", private: true, dependencies: { "@clearseal-planted/brings": `file:${packed}` } }));
    npm(["install", "--package-lock-only", "--ignore-scripts"], root);
    for (const m of readdirSync(marks)) rmSync(join(marks, m));
    const [, ...args] = command.split(" ");
    npm(args, root);
    const brought = Object.keys(routes).map((r) => `brought-${r}`);
    const installed = brought.filter((p) => existsSync(join(root, "node_modules", "@clearseal-planted", "brings", "node_modules", p, "package.json")) || existsSync(join(root, "node_modules", p, "package.json")));
    assert.deepEqual(installed, brought, `${label}: npm installed every package the edition brings`);
    return ran();
  };
  const packed = pack(edition);

  void it("the supply boundary refuses the edition before it is installed, naming each field that brings a package", () => {
    const findings = checkSource(edition).filter((f) => f.rule === "install-time");
    console.log(`INSTALL-TIME the reproduction: ${show(findings)}`);
    for (const field of ["dependencies", "bundleDependencies", "optionalDependencies"]) assert.match(show(findings), new RegExp(`package\\.json: install-time: ${field}: not a field an edition's package.json may declare`));
    assert.match(show(findings), /package\.json: install-time: peerDependencies: an edition's one peer is @clearseal\/core/);
  });

  void it("installed by the README's own install command, none of what it brings runs", () => {
    const command = recipeInstall();
    const marked = install("documented", command);
    console.log(`INSTALL-TIME ${command}: installed every brought package; markers written: ${JSON.stringify(marked)}`);
    assert.deepEqual(marked, [], "no install-time code ran");
  });

  void it("red-proof: installed by the same command with scripts left on, every route runs, so the boundary's refusal is needed", () => {
    const command = recipeInstall().split(" ").filter((a) => a !== "--ignore-scripts").join(" ");
    const marked = install("plain", command);
    console.log(`INSTALL-TIME ${command}: markers written: ${JSON.stringify(marked)} (${relative(DIR, marks)})`);
    assert.deepEqual(marked, Object.keys(routes).sort(), "each route ran its code at install, before any node exists");
  });
});
