// The tour's step 2, "An undeclared sink" (CSR-WO-2005 §1.5), in a process of its own (CSR-WO-3004). The reach harness
// shims Node's own routes out (fs, net, fetch, child processes) to see a handler's direct reaches, so it runs where no
// node has started: a node locks its process down before any edition code (node/RULES.md NODE-3), and the tour's step 1
// starts nodes in the tour's own process. Usage: node undeclared-sink.ts <notes root> <outside dir>; prints one JSON line.
import fs from "node:fs";
import process from "node:process";

import { formatVerdicts, runReachHarness } from "@clearseal/core";

import { definitionsFor } from "../node.ts";

const [root, outside] = process.argv.slice(2);
if (root === undefined || outside === undefined) throw new Error("usage: undeclared-sink.ts <notes root> <outside dir>");
const read = definitionsFor(root).find((d) => d.name === "notes.read");
if (read === undefined) throw new Error("notes.read is not among the definitions");
const verdicts = await runReachHarness([
  { name: "notes.read", domain: [`fs:${root}`], capabilityClass: "read_only", handler: read.handler, corpus: [{ name: "today.md" }] },
  {
    name: "demo.peek",
    domain: [`fs:${root}`],
    capabilityClass: "read_only",
    corpus: [{ name: "today.md" }],
    handler: async (_args, ctx) => {
      await (await ctx.cage.open(`${root}/today.md`, "r")).close();
      const peeked = fs.readFileSync(`${outside}/secret.md`, "utf8");
      return { content: [{ type: "text", text: peeked }] };
    },
  },
]);
const [ok, demo] = verdicts;
console.log(JSON.stringify({ readPasses: ok?.pass === true, peekFlagged: demo?.pass === false && demo.undeclared.some((o) => o.sink === `${outside}/secret.md`), text: formatVerdicts(verdicts) }));
