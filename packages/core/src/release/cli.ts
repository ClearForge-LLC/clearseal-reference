// The operator's release command (CSR-WO-2019 §1.3, §2.7), beside `pin` and `audit` and the same shape:
//
//   npm run release -- digest  --root <dir> --edition <package> --manifest <file> [--listing]
//   npm run release -- sign    --root <dir> --edition <package> --manifest <file> --keys <keyset.json>
//                              --kid <kid> --key <private.pem> --commit <id>
//   npm run release -- payload --root <dir> --edition <package> --manifest <file> --keys <keyset.json>
//                              --kid <kid> --commit <id> --out <file>
//   npm run release -- attach  --root <dir> --edition <package> --manifest <file> --keys <keyset.json>
//                              --kid <kid> --commit <id> --signature <file>
//   npm run release -- verify  --root <dir> --edition <package> --manifest <file> --keys <keyset.json> [--at <time>]
//   npm run release -- enroll  --public <public.pem> --not-before <time> --not-after <time>
//   npm run release -- bundle  --package <edition directory> --out <new directory> [--tarballs <dir>]
//
// `digest` prints the distribution digest of a built tree (and with --listing, every listed file, for
// `diff` between two trees). `sign` computes it and writes the signed `build` block into the manifest in
// place, from a private key file: for tests and development. `payload` and `attach` are the hardware path
// (RI-30): `payload` writes the exact bytes to be signed, the key signs them where it is plugged in, and `attach`
// takes the detached 64-byte signature, verifies it, and only then writes the block. `verify` checks a tree
// offline, the check a node runs at start (RI-18). `enroll` prints a key set entry for a public key, with its
// derived kid (RI-24). Nothing else in the manifest changes, and the block is outside manifest_hash, so no pin
// changes. `bundle` writes the checked bundle a node is installed from (RI-41, bundle-tool.ts), from this repository's
// core and lockfile and the edition's directory.
//
// Exits 0 on success, 1 when verify refuses or a tree cannot be listed or signed, 2 on a usage error.

import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

import { parseManifest, serializeManifest } from "../pinning/manifest.ts";
import { signerFromPem, type Signer, validTime } from "../audit/signer.ts";
import { distributionDigest, distributionListing, listingText, printable, ReleaseError, resolved, whereInRoot } from "./digest.ts";
import { parseReleaseKeys, releaseKeyEntry } from "./keys.ts";
import { buildPayload, signBuild, verifyBuild } from "./sign.ts";
import { buildBundle } from "./bundle-tool.ts";

/**
 * Replaces the manifest at `path` with `text`, atomically (RI-16): the text goes to a new file in the same
 * directory, and that file is renamed over the manifest only if the manifest's bytes still equal `read`, the
 * bytes `sign` parsed. Otherwise the new file is removed and nothing changes.
 */
export function replaceManifest(path: string, read: Buffer, text: string): void {
  const temporary = join(dirname(path), `.${basename(path)}.release-${randomBytes(6).toString("hex")}.tmp`);
  const fd = openSync(temporary, "wx", statSync(path).mode & 0o777);
  try {
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (!readFileSync(path).equals(read)) throw new ReleaseError("the manifest changed after sign read it (a pin approve in between, say): nothing was written; sign again (RI-16)");
    renameSync(temporary, path);
  } catch (err) {
    rmSync(temporary, { force: true });
    throw err;
  }
}

/** The largest input file the tool reads: a manifest, a key set, a key, a signature or a public key. */
const MAX_INPUT_BYTES = 16 * 1024 * 1024;

/**
 * An operator's input file, read only when it is a regular file of at most MAX_INPUT_BYTES (RI-15): a device or a pipe
 * named by mistake is refused by name, never read without end.
 */
function readInput(path: string, what: string): Buffer {
  const st = statSync(path);
  if (!st.isFile()) throw new ReleaseError(`${what} ${path} is not a regular file`);
  if (st.size > MAX_INPUT_BYTES) throw new ReleaseError(`${what} ${path} is larger than ${String(MAX_INPUT_BYTES)} bytes`);
  return readFileSync(path);
}

/** A file that may not exist yet, by the one resolver: its directory's real path and its name (RI-15). */
function resolvedNew(p: string): string {
  return join(resolved(dirname(p)), basename(p));
}

const USAGE = [
  "usage: npm run release -- digest  --root <dir> --edition <package> --manifest <file> [--listing]",
  "       npm run release -- sign    --root <dir> --edition <package> --manifest <file> --keys <keyset.json> --kid <kid> --key <private.pem> --commit <id>",
  "       npm run release -- payload --root <dir> --edition <package> --manifest <file> --keys <keyset.json> --kid <kid> --commit <id> --out <file>",
  "       npm run release -- attach  --root <dir> --edition <package> --manifest <file> --keys <keyset.json> --kid <kid> --commit <id> --signature <file>",
  "       npm run release -- verify  --root <dir> --edition <package> --manifest <file> --keys <keyset.json> [--at <time>]",
  "       npm run release -- enroll  --public <public.pem> --not-before <time> --not-after <time>",
  "       npm run release -- bundle  --package <edition directory> --out <new directory> [--tarballs <dir>]",
].join("\n");

const TREE = ["--root", "--edition", "--manifest"];
const FLAGS: Readonly<Record<string, { required: readonly string[]; optional: readonly string[] }>> = {
  digest: { required: TREE, optional: ["--listing"] },
  sign: { required: [...TREE, "--keys", "--kid", "--key", "--commit"], optional: [] },
  payload: { required: [...TREE, "--keys", "--kid", "--commit", "--out"], optional: [] },
  attach: { required: [...TREE, "--keys", "--kid", "--commit", "--signature"], optional: [] },
  verify: { required: [...TREE, "--keys"], optional: ["--at"] },
  enroll: { required: ["--public", "--not-before", "--not-after"], optional: [] },
  bundle: { required: ["--package", "--out"], optional: ["--tarballs"] },
};

/** A pure Ed25519 signature: 64 raw bytes, nothing around them (RI-30). */
const SIGNATURE_BYTES = 64;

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
    if (command === "bundle") {
      const tarballs = opts.get("--tarballs");
      const bundle = buildBundle({ repo: fileURLToPath(new URL("../../../../", import.meta.url)), editionDir: resolved(get("--package")), out: resolvedNew(get("--out")), ...(tarballs === undefined ? {} : { tarballs: resolved(tarballs) }) });
      out(`release bundle: ${bundle.edition}: ${String(bundle.packages.length)} packages, ${String(bundle.files.length)} files, written to ${resolvedNew(get("--out"))}`);
      return 0;
    }
    if (command === "enroll") {
      out(JSON.stringify(releaseKeyEntry(readInput(resolved(get("--public")), "the public key").toString("utf8"), get("--not-before"), get("--not-after"))));
      return 0;
    }
    // RI-15: one resolver, the kernel's, and the resolved path is the one checked, read and written.
    const root = resolved(get("--root"));
    const manifestReal = resolved(get("--manifest"));
    const manifestBytes = readInput(manifestReal, "the manifest");
    const manifest = parseManifest(manifestBytes.toString("utf8"));
    const listing = distributionListing(root, get("--edition"));
    // RI-15: a manifest inside the covered set would change what its own signature covers.
    const manifestListed = whereInRoot(root, manifestReal, listing.identities);
    if (manifestListed !== undefined && listing.entries.some((e) => e.path === manifestListed)) throw new ReleaseError(`the manifest ${manifestListed} is a listed file: writing its build block would change the digest it signs; keep it outside the covered set (RI-15)`);
    const digest = distributionDigest(listing, manifest.manifest_hash);

    if (command === "digest") {
      if (opts.has("--listing")) for (const line of listingText(listing).split("\n").filter((l) => l !== "")) out(printable(line));
      out(`release digest: ${digest} (${String(listing.entries.length)} files in ${String(listing.packages.length)} packages)`);
      return 0;
    }

    // RI-15: the key set is the trust anchor; one a root-writer can edit would let them re-sign under their own key.
    const keysReal = resolved(get("--keys"));
    if (whereInRoot(root, keysReal, listing.identities) !== undefined) throw new ReleaseError("the key set lies inside the distribution root: keep the trust anchor outside the tree it judges (RI-15)");
    const keys = parseReleaseKeys(readInput(keysReal, "the key set").toString("utf8"));
    if (command === "sign") {
      const keyPath = resolved(get("--key"));
      if (whereInRoot(root, keyPath, listing.identities) !== undefined) throw new ReleaseError("the private key lies inside the distribution root: it never touches the tree a node runs (RI-15)");
      // A second name for the key's bytes could lie inside the tree; one name only, so the check above is whole.
      if (statSync(keyPath).nlink > 1) throw new ReleaseError("the private key file has more than one name (a hard link): give the key one name, outside the distribution root (RI-15)");
      const signer = signerFromPem(get("--kid"), readInput(keyPath, "the private key").toString("utf8"));
      const build = signBuild({ commit: get("--commit"), distributionDigest: digest, signer, keys });
      replaceManifest(manifestReal, manifestBytes, serializeManifest({ ...manifest, build }));
      out(`release sign: signed ${digest} at commit ${build.commit as string} under kid ${build.kid as string}; manifest_hash unchanged`);
      return 0;
    }

    if (command === "payload" || command === "attach") {
      // RI-30: the hardware path. signBuild holds the slots to every rule of signing (the commit's form, the kid in the
      // key set, now inside its window); its signer here stands for the detached step, and hands back the signature
      // the key made (attach) or a placeholder (payload, which writes the bytes to be signed).
      const kid = get("--kid");
      const entry = keys.find((k) => k.kid === kid);
      let given: Uint8Array = new Uint8Array(SIGNATURE_BYTES);
      if (command === "attach") {
        given = readInput(resolved(get("--signature")), "the signature");
        if (given.length !== SIGNATURE_BYTES) throw new ReleaseError(`the signature file holds ${String(given.length)} bytes: a pure Ed25519 signature is ${String(SIGNATURE_BYTES)} raw bytes, with no encoding or wrapping (RI-30)`);
      }
      const detached: Signer = { kid, ...(entry === undefined ? {} : { publicKey: entry.key }), sign: () => given };
      const build = signBuild({ commit: get("--commit"), distributionDigest: digest, signer: detached, keys });
      if (command === "payload") {
        const outPath = resolvedNew(get("--out"));
        if (whereInRoot(root, outPath, listing.identities) !== undefined) throw new ReleaseError("the payload file lies inside the distribution root: write it outside the tree it describes (RI-30)");
        const bytes = buildPayload(build);
        writeFileSync(outPath, bytes, { flag: "wx" });
        out(`release payload: wrote ${String(bytes.length)} bytes to ${outPath} for ${digest} at commit ${build.commit as string} under kid ${build.kid as string}; sign them as pure Ed25519 with that key, then attach the 64-byte signature`);
        return 0;
      }
      // RI-30: verified before anything is written, by the check a node runs at start.
      const check = verifyBuild({ build }, keys, digest);
      if (!check.ok) throw new ReleaseError(`the signature does not verify (${check.reason}): it must be pure Ed25519 (RFC 8032) over the bytes release payload wrote for this tree, commit and kid, by the key kid ${kid} names; nothing was written (RI-30)`);
      replaceManifest(manifestReal, manifestBytes, serializeManifest({ ...manifest, build }));
      out(`release attach: verified and attached ${digest} at commit ${build.commit as string} under kid ${build.kid as string}; manifest_hash unchanged`);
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
    err(`release ${command}: ${e instanceof Error ? printable(e.message) : "cannot read its inputs"}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = runRelease(process.argv.slice(2));
}
