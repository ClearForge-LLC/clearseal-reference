// CSR-WO-3004 R10: the core's child loader's own layers, alone. The loader (node/edition-loader.ts) runs the static rules
// first and starts no child while they find anything, so an edition they refuse never reaches the child's layers: the
// report's nonce, the requirement of one report, the one import and its load hook, the export rules' refusal of what
// they cannot read, and Node's permission model. Each of those is a second layer, and a second layer is proved by
// running it with the first taken away. This harness does exactly what the loader does but that: the loader's own
// placement (`placeEdition`) and its own start of the child (`runChild`), handed the copy's digests as the rules record
// them, their findings left out (R11: one placement and one start, not a copy of them). Test code only; never shipped.

import { cpSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { checkTree } from "../../src/node/edition-check.ts";
import { type Loaded, type Placed, placeEdition, runChild } from "../../src/node/edition-loader.ts";

/** Runs the core's child for `purpose` on the edition in `dir`, with no static rule before it. `alter`, if given, changes
 *  the digests the child is handed (a test of the child's hold to them). */
export function childAlone(dir: string, purpose: "exports" | "pin" = "exports", alter?: (digests: Record<string, string>) => Record<string, string>): Loaded {
  const placed = placeEdition(dir);
  if (!("child" in placed)) return placed;
  try {
    // The digests the rules record; their findings are what this harness takes away.
    const digests = Object.fromEntries(checkTree(placed.target).digests);
    return runChild(placed, purpose, alter === undefined ? digests : alter(digests));
  } finally {
    rmSync(placed.scratch, { recursive: true, force: true });
  }
}

/**
 * CSR-WO-3004 R11 (F85): the edition in `dir`, placed as the loader places it but with its name not judged, so the
 * separate roots are proved with the name refusal taken away. A copy under a name the refusal admits goes through the
 * loader's own placement, then moves, within the edition's root, to where its own name would put it. The caller removes
 * `scratch`.
 */
export function placedUnjudged(dir: string): Placed {
  const name = (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { name: string }).name;
  const admitted = mkdtempSync(join(tmpdir(), "clearseal-unjudged-"));
  try {
    cpSync(dir, admitted, { recursive: true });
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    writeFileSync(join(admitted, "package.json"), JSON.stringify({ ...pkg, name: "clearseal-r11-unjudged" }));
    const placed = placeEdition(admitted);
    if (!("child" in placed)) throw new Error(`the admitted copy was not placed: ${placed.detail}`);
    const target = join(placed.edition, "node_modules", ...name.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    renameSync(placed.target, target);
    cpSync(join(dir, "package.json"), join(target, "package.json"));
    return { ...placed, name, target };
  } finally {
    rmSync(admitted, { recursive: true, force: true });
  }
}

/** The child for `purpose` on the edition in `dir`, placed unjudged, with no static rule before it. */
export function childUnjudged(dir: string, purpose: "exports" | "pin" = "exports"): Loaded {
  const placed = placedUnjudged(dir);
  try {
    return runChild(placed, purpose, Object.fromEntries(checkTree(placed.target).digests));
  } finally {
    rmSync(placed.scratch, { recursive: true, force: true });
  }
}
