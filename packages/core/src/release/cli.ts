// The operator's release command (CSR-WO-2019 §1.3), beside `pin` and `audit` and the same shape:
//
//   npm run release -- digest --root <dir> --edition <package> --manifest <file> [--listing]
//   npm run release -- sign   --root <dir> --edition <package> --manifest <file> --keys <keyset.json>
//                             --kid <kid> --key <private.pem> --commit <id>
//   npm run release -- verify --root <dir> --edition <package> --manifest <file> --keys <keyset.json> [--at <time>]
//
// `digest` prints the distribution digest of a built tree (and with --listing, every listed file, for
// `diff` between two trees). `sign` computes it and writes the signed `build` block into the manifest in
// place; nothing else in the manifest changes, and the block is outside manifest_hash, so no pin changes.
// `verify` checks a tree offline, the same check a node will run at start (part B).
//
// The manifest is replaced atomically (RI-16): the signed text is written to a new file beside it, and renamed
// over it only if the manifest's bytes are still the ones `sign` read, so a `pin approve` in between is never
// reverted and a crash never leaves a torn manifest.
//
// The private key: the operator names its path; it is read once, never printed, never written, and refused
// when it lies inside the distribution root (RI-15). Exits 0 on success, 1 when verify refuses or a tree
// cannot be listed or signed, 2 on a usage error.

import { randomBytes } from "node:crypto";
import { readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { parseManifest, serializeManifest } from "../pinning/manifest.ts";
import { parseAllowlist, signerFromPem, validTime } from "../audit/signer.ts";
import { distributionDigest, distributionListing, inside, listed, listingText, ReleaseError } from "./digest.ts";
import { signBuild, verifyBuild } from "./sign.ts";

/**
 * Replaces the manifest at `path` with `text`, atomically (RI-16): the text goes to a new file in the same
 * directory, and that file is renamed over the manifest only if the manifest's bytes still equal `read`, the
 * bytes `sign` parsed. Otherwise the new file is removed and nothing changes.
 */
export function replaceManifest(path: string, read: Buffer, text: string): void {
  const temporary = join(dirname(path), `.${basename(path)}.release-${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(temporary, text, { flag: "wx", mode: statSync(path).mode & 0o777 });
  try {
    if (!readFileSync(path).equals(read)) throw new ReleaseError("the manifest changed after sign read it (a pin approve in between, say): nothing was written; sign again (RI-16)");
    renameSync(temporary, path);
  } catch (err) {
    rmSync(temporary, { force: true });
    throw err;
  }
}

const USAGE = [
  "usage: npm run release -- digest --root <dir> --edition <package> --manifest <file> [--listing]",
  "       npm run release -- sign   --root <dir> --edition <package> --manifest <file> --keys <keyset.json> --kid <kid> --key <private.pem> --commit <id>",
  "       npm run release -- verify --root <dir> --edition <package> --manifest <file> --keys <keyset.json> [--at <time>]",
].join("\n");

const FLAGS: Readonly<Record<string, { required: readonly string[]; optional: readonly string[] }>> = {
  digest: { required: ["--root", "--edition", "--manifest"], optional: ["--listing"] },
  sign: { required: ["--root", "--edition", "--manifest", "--keys", "--kid", "--key", "--commit"], optional: [] },
  verify: { required: ["--root", "--edition", "--manifest", "--keys"], optional: ["--at"] },
};

/** Is `p` inside `root`, both resolved through links? A path that does not exist yet is not inside. */
function within(root: string, p: string): boolean {
  try {
    return inside(realpathSync(root), realpathSync(p));
  } catch {
    return false;
  }
}

export function runRelease(argv: readonly string[], out: (line: string) => void = console.log, err: (line: string) => void = console.error): number {
  const [command, ...rest] = argv;
  const spec = command === undefined || !Object.hasOwn(FLAGS, command) ? undefined : FLAGS[command];
  const opts = new Map<string, string>();
  let ok = spec !== undefined;
  for (let i = 0; ok && spec !== undefined && i < rest.length; i++) {
    const flag = rest[i] as string;
    if (flag === "--listing" && spec.optional.includes(flag) && !opts.has(flag)) {
      opts.set(flag, "");
      continue;
    }
    const value = rest[i + 1];
    if ((!spec.required.includes(flag) && !spec.optional.includes(flag)) || value === undefined || opts.has(flag)) ok = false;
    else opts.set(flag, value);
    i++;
  }
  if (!ok || spec === undefined || spec.required.some((f) => !opts.has(f))) {
    err(USAGE);
    return 2;
  }
  const get = (f: string): string => opts.get(f) as string;
  try {
    const manifestPath = get("--manifest");
    const manifestBytes = readFileSync(manifestPath);
    const manifest = parseManifest(manifestBytes.toString("utf8"));
    const listing = distributionListing(get("--root"), get("--edition"));
    // RI-15: a manifest inside the covered set would change what its own signature covers.
    const root = realpathSync(get("--root"));
    const manifestListed = listed(root, realpathSync(manifestPath));
    if (listing.entries.some((e) => e.path === manifestListed)) throw new ReleaseError(`the manifest ${manifestListed} is a listed file: writing its build block would change the digest it signs; keep it outside the covered set (RI-15)`);
    const digest = distributionDigest(listing, manifest.manifest_hash);

    if (command === "digest") {
      if (opts.has("--listing")) for (const line of listingText(listing).split("\n").filter((l) => l !== "")) out(line);
      out(`release digest: ${digest} (${String(listing.entries.length)} files in ${String(listing.packages.length)} packages)`);
      return 0;
    }

    const keys = parseAllowlist(readFileSync(get("--keys"), "utf8"));
    if (command === "sign") {
      const keyPath = get("--key");
      if (within(root, keyPath)) throw new ReleaseError("the private key lies inside the distribution root: it never touches the tree a node runs (RI-15)");
      // A second name for the key's bytes could lie inside the tree; one name only, so the check above is whole.
      if (statSync(keyPath).nlink > 1) throw new ReleaseError("the private key file has more than one name (a hard link): give the key one name, outside the distribution root (RI-15)");
      const signer = signerFromPem(get("--kid"), readFileSync(keyPath, "utf8"));
      const build = signBuild({ commit: get("--commit"), distributionDigest: digest, signer, keys });
      replaceManifest(manifestPath, manifestBytes, serializeManifest({ ...manifest, build }));
      out(`release sign: signed ${digest} at commit ${build.commit as string} under kid ${build.kid as string}; manifest_hash unchanged`);
      return 0;
    }

    const atGiven = opts.get("--at");
    const at = atGiven === undefined ? new Date() : new Date(atGiven);
    if (atGiven !== undefined && !validTime(atGiven)) {
      err(USAGE);
      return 2;
    }
    const check = verifyBuild(manifest, keys, digest, at);
    if (!check.ok) {
      out(`release verify: REFUSED — ${check.reason}: ${check.detail}`);
      return 1;
    }
    out(`release verify: ok — ${check.digest} at commit ${check.commit} under kid ${check.kid}`);
    return 0;
  } catch (e) {
    // Messages name paths and reasons; none carries key material (signerFromPem's do not quote the key).
    err(`release ${command}: ${e instanceof Error ? e.message : "cannot read its inputs"}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = runRelease(process.argv.slice(2));
}
