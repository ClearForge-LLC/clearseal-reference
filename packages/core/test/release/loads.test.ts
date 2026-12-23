// CSR-WO-2019 §1.1: the listing covers what the node loads (release/RULES.md RI-1, RI-9). The teaching edition
// is laid out as a production install (./tree.ts), and every module the core and the edition load from it is
// recorded by a resolve hook while the edition, the core's entry and the core's entry point are imported. Each
// must be a listed file. The core's loads that are not imports (its schema, its package.json, the schema
// worker) were enumerated from its source and are held to the listing by name. The budgets are measured here
// too, tagged [wall-clock] (no deletion row names them).

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { distributionDigest, distributionListing } from "../../src/release/digest.ts";
import { withinBound } from "../fixtures/wall-clock.ts";
import { cleanup, largeTree, teachingTree } from "./tree.ts";

after(cleanup);

void describe("the listing covers what the node loads (RI-1, RI-9)", () => {
  void it("every module the core and the teaching edition load lies in the listing, and so do the core's other reads", async () => {
    const root = realpathSync(teachingTree());
    const listed = new Set(distributionListing(root, "@clearseal/teaching").entries.map((e) => e.path));
    const loaded = new Set<string>();
    const hooks = registerHooks({
      resolve(specifier, context, next) {
        const r = next(specifier, context);
        if (r.url.startsWith("file:")) loaded.add(r.url);
        return r;
      },
    });
    try {
      const core = pathToFileURL(join(root, "node_modules", "@clearseal", "core", "dist", "node", "cli.js")).href;
      await import(core);
      await import(pathToFileURL(join(root, "node_modules", "@clearseal", "teaching", "dist", "index.js")).href);
      await import(pathToFileURL(join(root, "node_modules", "@clearseal", "core", "dist", "transport", "schema-worker.js")).href);
    } finally {
      hooks.deregister();
    }
    const inTree = [...loaded].map((u) => relative(root, realpathSync(fileURLToPath(u))).split(sep).join("/"));
    assert.ok(inTree.length > 20, `the hook saw the loads (${String(inTree.length)})`);
    assert.ok(inTree.some((p) => p.startsWith("node_modules/z-schema/")), "a production dependency was loaded and seen");
    const outside = inTree.filter((p) => !listed.has(p));
    assert.deepEqual(outside, [], "every loaded file is listed");
    for (const read of ["node_modules/@clearseal/core/schemas/manifest.schema.json", "node_modules/@clearseal/core/package.json", "node_modules/@clearseal/core/dist/transport/schema-worker.js"]) assert.ok(listed.has(read), `${read} is listed`);
  });
});

void describe("no worker or child process outside the pool, on the start path (RI-37, a CI tripwire)", () => {
  void it("no module the node loads at start but the pool, the check and the worker's own module names worker_threads, and none names child_process", async () => {
    const root = realpathSync(teachingTree());
    const loaded = new Set<string>();
    const hooks = registerHooks({
      resolve(specifier, context, next) {
        const r = next(specifier, context);
        if (r.url.startsWith("file:")) loaded.add(r.url);
        return r;
      },
    });
    const core = join(root, "node_modules", "@clearseal", "core", "dist");
    try {
      // The start path: the entry, the rest of the core it imports after the check, the edition, and the worker.
      for (const f of [join(core, "node", "cli.js"), join(core, "node", "settings.js"), join(core, "node", "start.js"), join(root, "node_modules", "@clearseal", "teaching", "dist", "index.js"), join(core, "transport", "schema-worker.js")]) await import(pathToFileURL(f).href);
    } finally {
      hooks.deregister();
    }
    const files = [...loaded].map((u) => realpathSync(fileURLToPath(u)));
    assert.ok(files.some((f) => f.endsWith(join("dist", "node", "start.js"))), "the start path was recorded");
    // CSR-WO-3004 (NODE-3): the lockdown names worker_threads and child_process to freeze Worker's and ChildProcess's
    // prototypes; it starts neither.
    const allowed = new Set(["release/start-check.js", "transport/schema-pool.js", "transport/schema-worker.js", "node/lockdown.js"].map((p) => join(core, ...p.split("/"))));
    const workers = files.filter((f) => !allowed.has(f) && /worker_threads/.test(readFileSync(f, "utf8")));
    // CSR-WO-3003 §1 (G1): the systemd binding is the one module that names child_process. It spawns only the two
    // fixed, root-owned systemd programs (containment/RULES.md SYS-3), never node: no JavaScript loads in the child.
    const childAllowed = new Set(["containment/systemd.js", "node/lockdown.js"].map((p) => join(core, ...p.split("/"))));
    assert.ok(files.some((f) => childAllowed.has(f)), "the binding is on the start path, so its exception is live");
    const children = files.filter((f) => !childAllowed.has(f) && /["'](?:node:)?child_process["']/.test(readFileSync(f, "utf8")));
    assert.deepEqual(workers.map((f) => relative(root, f).split(sep).join("/")), [], "a module outside the pool may start a Worker without the release's hooks");
    assert.deepEqual(children.map((f) => relative(root, f).split(sep).join("/")), [], "a module on the start path may start a child process, which no hook reaches");
  });
});

void describe("the digest's time, measured (§1.1 budget)", () => {
  const time = (root: string, edition: string): number => {
    const t0 = performance.now();
    distributionDigest(distributionListing(root, edition), "ab".repeat(32));
    return performance.now() - t0;
  };

  void it("the teaching edition's production tree is digested in under 250 ms [wall-clock]", () => {
    const root = teachingTree();
    const ms = Math.min(time(root, "@clearseal/teaching"), time(root, "@clearseal/teaching"));
    // The evidence that the production dependencies digest the same on every runner: their listing alone,
    // which no checkout or build touches, printed on each leg of the CI matrix for comparison (FEEDBACK §7).
    const listing = distributionListing(root, "@clearseal/teaching");
    const deps = { ...listing, entries: listing.entries.filter((e) => !e.path.startsWith("node_modules/@clearseal/")) };
    console.log(`release digest: teaching production tree ${ms.toFixed(1)} ms; whole ${distributionDigest(listing, "ab".repeat(32)).slice(0, 16)}; production dependencies alone (${String(deps.entries.length)} files) ${distributionDigest(deps, "ab".repeat(32)).slice(0, 16)}`);
    withinBound(ms < 250, `the teaching tree took ${ms.toFixed(1)} ms`);
  });

  void it("a large production-shaped tree with no link, every registry package of this repository's install, is digested in under 2 s [wall-clock]", () => {
    const root = largeTree();
    const ms = time(root, "@clearseal/teaching");
    const listing = distributionListing(root, "@clearseal/teaching");
    console.log(`release digest: large production-shaped tree ${String(listing.entries.length)} files in ${String(listing.packages.length)} packages, ${ms.toFixed(1)} ms`);
    withinBound(ms < 2000, `the large tree took ${ms.toFixed(1)} ms`);
  });
});
