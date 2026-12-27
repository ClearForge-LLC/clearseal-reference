// CSR-WO-3006 group C (R1 item 10; the gate's option (b), 2026-12-27): the pull-request author check. The workflow's
// one step is inline, since a pull_request_target job with no checkout has no file of the repository to run, so this
// test reads .github/workflows/author.yml itself: its shape, and the step's own text run on each case.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { describe, it } from "node:test";
import { ONLY_POSIX } from "../fixtures/platform.ts";

const REPO = join(import.meta.dirname, "..", "..", "..", "..");
const WORKFLOW = join(REPO, ".github", "workflows", "author.yml");
/** The project's apps, exactly, and the label the gate adds. */
const APPS = ["clearforgekey[bot]", "clearforge-builders[bot]", "dependabot[bot]"];
const LABEL = "outside-author-reviewed";

/** The text of every `run:` of `yaml`, each block dedented to its first line. */
export function runBlocks(yaml: string): string[] {
  const lines = yaml.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(?:-\s+)?run:\s*(.*)$/.exec(lines[i] ?? "");
    if (m === null) continue;
    const head = (m[2] ?? "").trim();
    if (head !== "|" && head !== ">") {
      out.push(head);
      continue;
    }
    const indent = (m[1] ?? "").length;
    const body: string[] = [];
    let at: number | undefined;
    for (i += 1; i < lines.length; i++) {
      const line = lines[i] ?? "";
      const lead = line.search(/\S/);
      if (line.trim() !== "" && lead <= indent) break;
      at ??= line.trim() === "" ? undefined : lead;
      body.push(at === undefined ? line.trim() : line.slice(at));
    }
    i -= 1;
    out.push(body.join("\n").replace(/\n+$/, "\n"));
  }
  return out;
}

/** What the workflow's shape gets wrong, against the gate's spec; none when it holds. */
export function shapeProblems(yaml: string): string[] {
  const problems: string[] = [];
  const has = (re: RegExp, what: string): void => {
    if (!re.test(yaml)) problems.push(`${what} is not as the gate specified`);
  };
  has(/^on:\n {2}pull_request_target:\n {4}types: \[opened, reopened, synchronize, edited, labeled, unlabeled\]\n {4}branches: \[main\]\n\n/m, "the trigger");
  has(/^permissions: \{\}$/m, "the workflow's permissions");
  has(/^jobs:\n {2}author:\n {4}name: pull-request author\n {4}runs-on: ubuntu-latest\n {4}permissions: \{\}\n/m, "the job's name and permissions");
  if ((yaml.match(/^\s*permissions:/gm) ?? []).length !== 2) problems.push("permissions are granted somewhere other than the workflow's and the job's empty sets");
  if (/^\s*(?:-\s+)?uses:/m.test(yaml)) problems.push("an action is used");
  if (/secrets\./.test(yaml)) problems.push("a secret is named");
  const runs = runBlocks(yaml);
  if (runs.length !== 1) problems.push(`${String(runs.length)} run steps, not one`);
  if (runs.some((r) => r.includes("${{"))) problems.push("an expression is written inside the step's script: its inputs come through env only");
  const script = runs[0] ?? "";
  const apps = /^apps=\((.*)\)$/m.exec(script)?.[1];
  if (apps !== APPS.map((a) => `"${a}"`).join(" ")) problems.push(`the apps are not exactly ${APPS.join(", ")}`);
  if (!new RegExp(`^label='${LABEL}'$`, "m").test(script)) problems.push(`the label is not ${LABEL}`);
  for (const [name, value] of [["AUTHOR_LOGIN", "github.event.pull_request.user.login"], ["AUTHOR_TYPE", "github.event.pull_request.user.type"], ["LABELS", "toJSON(github.event.pull_request.labels.*.name)"]]) {
    if (!yaml.includes(`\n          ${String(name)}: \${{ ${String(value)} }}\n`)) problems.push(`${String(name)} does not come in through env from ${String(value)}`);
  }
  return problems;
}

/** The step's verdict for an author and the labels' JSON, by running its own text through bash. */
function verdict(script: string, login: string, type: string, labels: string): { status: number | null; out: string } {
  const at = mkdtempSync(join(tmpdir(), "clearseal-author-"));
  try {
    const file = join(at, "step.sh");
    writeFileSync(file, script);
    const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", file], { env: { PATH: process.env["PATH"] ?? "", AUTHOR_LOGIN: login, AUTHOR_TYPE: type, LABELS: labels }, encoding: "utf8", timeout: 10_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

void describe("CSR-WO-3006 group C: the pull-request author check", () => {
  const yaml = readFileSync(WORKFLOW, "utf8");

  void it("the workflow is pull_request_target into main, with no permissions, no action, no secret, and its inputs through env only", () => {
    assert.deepEqual(shapeProblems(yaml), []);
  });

  void it("red-proof: a workflow given a permission, an action, a secret, an expression in its script, another app or another label fails", () => {
    const cases: [string, string, string][] = [
      ["permissions: {}\n\njobs:", "permissions:\n  contents: read\n\njobs:", "the workflow's permissions"],
      ["    steps:\n", "    steps:\n      - uses: actions/checkout@v4\n", "an action is used"],
      ["          AUTHOR_TYPE:", "          TOKEN: ${{ secrets.GITHUB_TOKEN }}\n          AUTHOR_TYPE:", "a secret is named"],
      ['if [ "${AUTHOR_TYPE-}" = "Bot" ]', 'if [ "${{ github.event.pull_request.user.type }}" = "Bot" ]', "an expression is written inside the step's script"],
      [' "dependabot[bot]")', ' "dependabot[bot]" "renovate[bot]")', "the apps are not exactly"],
      ["label='outside-author-reviewed'", "label='reviewed'", "the label is not"],
      ["types: [opened, reopened, synchronize, edited, labeled, unlabeled]", "types: [opened]", "the trigger"],
    ];
    for (const [from, to, why] of cases) {
      assert.ok(yaml.includes(from), from);
      assert.ok(shapeProblems(yaml.replace(from, to)).some((p) => p.startsWith(why)), why);
    }
  });

  // The step runs on the runner's bash; Windows has no bash of its own to run it.
  void it("the step passes each of the project's apps and the label on any author, and fails a look-alike, a user with an app's login, and an author it does not know", { skip: ONLY_POSIX }, () => {
    const script = runBlocks(yaml)[0] ?? "";
    const none = "[]";
    for (const app of APPS) assert.equal(verdict(script, app, "Bot", none).status, 0, app);
    for (const like of ["clearforgekey", "ClearForgeKey[bot]", "clearforgekey[bot]x", "clearforgekey[bot] ", "dependabot[bot][bot]", "clearforge-builders"]) assert.equal(verdict(script, like, "Bot", none).status, 1, like);
    for (const app of APPS) assert.equal(verdict(script, app, "User", none).status, 1, `${app} as a User`);
    const failed = verdict(script, "someone", "User", none);
    assert.equal(failed.status, 1);
    assert.match(failed.out, /not one of the project's apps.*CSR-WO-3005.*docs\/roadmap\.md.*adds the label outside-author-reviewed after reading it/s);
    // The label, as toJSON writes the names (an indented array) and compact, passes any author.
    for (const labels of [`[\n  "bug",\n  "${LABEL}"\n]`, `["${LABEL}"]`, `[\n  "${LABEL}"\n]`]) assert.equal(verdict(script, "someone", "User", labels).status, 0, labels);
    // A name that only holds the label's text is not the label: a quote inside a name is escaped in the JSON.
    for (const labels of [`["x\\",\\"${LABEL}\\"]"]`, `["${LABEL}x"]`, `["x${LABEL}"]`, `["${LABEL.toUpperCase()}"]`, "", "null"]) assert.equal(verdict(script, "someone", "User", labels).status, 1, labels);
  });
});
