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

/** Every line of the workflow outside its step's script, comments and blank lines left out, exactly: so any key a
 *  reader would have to judge (an action in any spelling, a condition that skips the job or the step, an error let
 *  through, a container, a service, a second job or step, a shell or runner changed, another trigger, a permission, a
 *  secret, an expression over untrusted text) is a visible change to this test. */
const STRUCTURE = [
  "name: author",
  "on:",
  "  pull_request_target:",
  "    types: [opened, reopened, synchronize, edited, labeled, unlabeled]",
  "    branches: [main]",
  "permissions: {}",
  "jobs:",
  "  author:",
  "    name: pull-request author",
  "    runs-on: ubuntu-latest",
  "    permissions: {}",
  "    timeout-minutes: 5",
  "    steps:",
  "      - name: the author is one of the project's apps, or the gate has read the pull request",
  "        shell: bash",
  "        env:",
  "          AUTHOR_LOGIN: ${{ github.event.pull_request.user.login }}",
  "          AUTHOR_TYPE: ${{ github.event.pull_request.user.type }}",
  "          LABELS: ${{ toJSON(github.event.pull_request.labels.*.name) }}",
  "          EVENT_ACTION: ${{ github.event.action }}",
  "          EVENT_LABEL: ${{ github.event.label.name }}",
  "        run: |",
];

/** The workflow's lines outside its step's script, comments and blank lines left out. */
function structureOf(yaml: string): string[] {
  const out: string[] = [];
  let inRun = false;
  for (const line of yaml.split("\n")) {
    if (inRun && (line.trim() === "" || line.search(/\S/) > 8)) continue;
    inRun = line === "        run: |";
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    out.push(line.replace(/\s+$/, ""));
  }
  return out;
}

/** What the workflow's shape gets wrong, against the gate's spec; none when it holds. */
export function shapeProblems(yaml: string): string[] {
  const problems: string[] = [];
  const structure = structureOf(yaml);
  if (structure.join("\n") !== STRUCTURE.join("\n")) problems.push(`the workflow's lines outside its script are not exactly the pinned ones: ${JSON.stringify(structure.filter((l) => !STRUCTURE.includes(l)).concat(STRUCTURE.filter((l) => !structure.includes(l)).map((l) => `missing: ${l}`))).slice(0, 400)}`);
  const has = (re: RegExp, what: string): void => {
    if (!re.test(yaml)) problems.push(`${what} is not as the gate specified`);
  };
  has(/^on:\n {2}pull_request_target:\n {4}types: \[opened, reopened, synchronize, edited, labeled, unlabeled\]\n {4}branches: \[main\]\n\n/m, "the trigger");
  has(/^permissions: \{\}$/m, "the workflow's permissions");
  has(/^jobs:\n {2}author:\n {4}name: pull-request author\n {4}runs-on: ubuntu-latest\n {4}permissions: \{\}\n/m, "the job's name and permissions");
  if ((yaml.match(/^\s*permissions:/gm) ?? []).length !== 2) problems.push("permissions are granted somewhere other than the workflow's and the job's empty sets");
  if (/\buses\b/.test(yaml.replace(/^\s*#.*$/gm, ""))) problems.push("an action is used");
  if (/\bsecrets\b/i.test(yaml.replace(/^\s*#.*$/gm, ""))) problems.push("a secret is named");
  const runs = runBlocks(yaml);
  if (runs.length !== 1) problems.push(`${String(runs.length)} run steps, not one`);
  if (runs.some((r) => r.includes("${{"))) problems.push("an expression is written inside the step's script: its inputs come through env only");
  const script = runs[0] ?? "";
  const apps = /^apps=\((.*)\)$/m.exec(script)?.[1];
  if (apps !== APPS.map((a) => `"${a}"`).join(" ")) problems.push(`the apps are not exactly ${APPS.join(", ")}`);
  if (!new RegExp(`^label='${LABEL}'$`, "m").test(script)) problems.push(`the label is not ${LABEL}`);
  for (const [name, value] of [["AUTHOR_LOGIN", "github.event.pull_request.user.login"], ["AUTHOR_TYPE", "github.event.pull_request.user.type"], ["LABELS", "toJSON(github.event.pull_request.labels.*.name)"], ["EVENT_ACTION", "github.event.action"], ["EVENT_LABEL", "github.event.label.name"]]) {
    if (!yaml.includes(`\n          ${String(name)}: \${{ ${String(value)} }}\n`)) problems.push(`${String(name)} does not come in through env from ${String(value)}`);
  }
  return problems;
}

/** The step's verdict for an author, the labels' JSON and the event (its action, and the label a label event names), by
 *  running its own text through bash. The default is the event of the gate adding the label. */
function verdict(script: string, login: string, type: string, labels: string, action = "labeled", label: string = LABEL): { status: number | null; out: string } {
  const at = mkdtempSync(join(tmpdir(), "clearseal-author-"));
  try {
    const file = join(at, "step.sh");
    writeFileSync(file, script);
    const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", file], { env: { PATH: process.env["PATH"] ?? "", AUTHOR_LOGIN: login, AUTHOR_TYPE: type, LABELS: labels, EVENT_ACTION: action, EVENT_LABEL: label }, encoding: "utf8", timeout: 10_000 });
    return { status: r.status, out: `${r.stdout}${r.stderr}` };
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}

void describe("CSR-WO-3006 group C: the pull-request author check", () => {
  // A Windows checkout may write the file with CRLF line ends; YAML reads both alike.
  const yaml = readFileSync(WORKFLOW, "utf8").replace(/\r\n/g, "\n");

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
      ["          EVENT_ACTION: ${{ github.event.action }}\n", "", "EVENT_ACTION does not come in through env"],
      ["          EVENT_LABEL: ${{ github.event.label.name }}\n", "", "EVENT_LABEL does not come in through env"],
      // Spellings a line-by-line reader misses, each a change to the pinned lines.
      ["    steps:\n", "    steps:\n      - {uses: actions/checkout@v4}\n", "an action is used"],
      ["          AUTHOR_TYPE:", "          TOKEN: ${{ SECRETS['X'] }}\n          AUTHOR_TYPE:", "a secret is named"],
      ["    timeout-minutes: 5\n", "    timeout-minutes: 5\n    if: false\n", "the workflow's lines outside its script"],
      ["    timeout-minutes: 5\n", "    timeout-minutes: 5\n    continue-on-error: true\n", "the workflow's lines outside its script"],
      ["        shell: bash\n", "        shell: bash {0}\n", "the workflow's lines outside its script"],
      ["        shell: bash\n", "        shell: bash\n        continue-on-error: true\n", "the workflow's lines outside its script"],
      ["          LABELS:", "          TITLE: ${{ github.event.pull_request.title }}\n          LABELS:", "the workflow's lines outside its script"],
      ["    steps:\n", "    steps:\n      - {run: 'echo ${{ github.head_ref }}'}\n", "the workflow's lines outside its script"],
      ["    runs-on: ubuntu-latest\n", "    runs-on: self-hosted\n", "the workflow's lines outside its script"],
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
    for (const like of ["clearforgekey", "ClearForgeKey[bot]", "clearforgekey[bot]x", "clearforgekey[bot] ", "dependabot[bot][bot]", "clearforge-builders", "clearforgekeyb", "dependabott"]) assert.equal(verdict(script, like, "Bot", none).status, 1, like);
    for (const app of APPS) assert.equal(verdict(script, app, "User", none).status, 1, `${app} as a User`);
    const failed = verdict(script, "someone", "User", none);
    assert.equal(failed.status, 1);
    assert.match(failed.out, /not one of the project's apps.*CSR-WO-3005.*docs\/roadmap\.md.*adds the label outside-author-reviewed after reading it/s);
    // The label, as toJSON writes the names (an indented array) and compact, passes any author.
    for (const labels of [`[\n  "bug",\n  "${LABEL}"\n]`, `["${LABEL}"]`, `[\n  "${LABEL}"\n]`]) assert.equal(verdict(script, "someone", "User", labels).status, 0, labels);
    // A name that only holds the label's text is not the label: a quote inside a name is escaped in the JSON.
    for (const labels of [`["x\\",\\"${LABEL}\\"]"]`, `["a\\"${LABEL}"]`, `[\n  "a\\"${LABEL}"\n]`, `["${LABEL}x"]`, `["x${LABEL}"]`, `["${LABEL.toUpperCase()}"]`, "", "null"]) assert.equal(verdict(script, "someone", "User", labels).status, 1, labels);
  });

  // The change review's option for its second Medium (the architect, before the gate): the label survived new commits.
  void it("red-proof: an outsider's labelled pull request fails on new commits and on every event but the label's own adding, which the message says to repeat; an app's new commits pass", { skip: ONLY_POSIX }, () => {
    const script = runBlocks(yaml)[0] ?? "";
    const labelled = `[\n  "bug",\n  "${LABEL}"\n]`;
    const pushed = verdict(script, "someone", "User", labelled, "synchronize", "");
    assert.equal(pushed.status, 1);
    assert.match(pushed.out, /After new commits, or any other change once it is added, the gate removes the label and adds it again after reading them\./);
    assert.equal(verdict(script, "someone", "User", labelled, "labeled", LABEL).status, 0, "the label's own adding");
    for (const app of APPS) assert.equal(verdict(script, app, "Bot", "[]", "synchronize", "").status, 0, `${app}'s new commits`);
    // Every other event fails for an outsider, the label on it or not: an edit, a reopen, another label added or
    // removed, the label added but gone again from the names.
    for (const [action, label] of [["edited", ""], ["reopened", ""], ["opened", ""], ["labeled", "bug"], ["unlabeled", "bug"], ["unlabeled", LABEL], ["", ""]]) assert.equal(verdict(script, "someone", "User", labelled, action, label).status, 1, `${action} ${label}`);
    assert.equal(verdict(script, "someone", "User", `["bug"]`, "labeled", LABEL).status, 1, "the label named by the event but not on the pull request");
    assert.equal(verdict(script, "someone", "User", labelled, "LABELED", LABEL).status, 1, "the action exactly");
    assert.equal(verdict(script, "someone", "User", labelled, "labeled", `${LABEL} `).status, 1, "the event's label exactly");
  });
});
