// CSR-WO-2019 §1.1: the listing covers what the node loads (release/RULES.md RI-1, RI-9). The teaching edition
// is laid out as a production install (./tree.ts), and every module the core and the edition load from it is
// recorded by a resolve hook while the edition, the core's entry and the core's entry point are imported. Each
// must be a listed file. The core's loads that are not imports (its schema, its package.json, the schema
// worker) were enumerated from its source and are held to the listing by name. The budgets are measured here
// too, tagged [wall-clock] (no deletion row names them).

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { realpathSync } from "node:fs";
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
