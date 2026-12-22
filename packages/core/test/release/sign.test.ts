// CSR-WO-2019 §1.2, §1.3: the `build` block signed under an operator key set, and the release tool
// (release/RULES.md RI-11…RI-16). Keys are generated at run time (./tree.ts); none is committed.

import assert from "node:assert/strict";
import fs, { copyFileSync, linkSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join, sep } from "node:path";
import { after, describe, it } from "node:test";
import process from "node:process";

import { canonicalJson } from "../../src/pinning/canonical.ts";
import { type Manifest, parseManifest, serializeManifest } from "../../src/pinning/manifest.ts";
import { signerFromPem } from "../../src/audit/signer.ts";
import { distributionDigest, distributionListing } from "../../src/release/digest.ts";
import { replaceManifest, runRelease } from "../../src/release/cli.ts";
import { buildPayload, signBuild, verifyBuild } from "../../src/release/sign.ts";
import { cleanup, releaseKeys, REPO, smallTree, teachingTree, tempDir } from "./tree.ts";

after(cleanup);

const PINNED = readFileSync(join(REPO, "pins", "teaching.json"), "utf8");
const COMMIT = "1f".repeat(20);

/** A small tree, its digest, a manifest whose build block is signed over it, and the keys. */
function signed(): { root: string; manifest: Manifest; digest: string; k: ReturnType<typeof releaseKeys> } {
  const root = smallTree();
  const manifest = parseManifest(PINNED);
  const digest = distributionDigest(distributionListing(root, "edition"), manifest.manifest_hash);
  const k = releaseKeys();
  const build = signBuild({ commit: COMMIT, distributionDigest: digest, signer: signerFromPem(k.kid, k.pem), keys: k.keys });
  return { root, manifest: { ...manifest, build }, digest, k };
}

const reason = (check: ReturnType<typeof verifyBuild>): string => (check.ok ? "ok" : check.reason);

void describe("the build block's signature (RI-11…RI-14)", () => {
  void it("an honest signed block verifies, and signing leaves manifest_hash and every pin unchanged", () => {
    const { manifest, digest, k } = signed();
    assert.equal(reason(verifyBuild(manifest, k.keys, digest)), "ok");
    const reparsed = parseManifest(serializeManifest(manifest));
    const pinned = parseManifest(PINNED);
    assert.deepEqual({ ...reparsed, build: null }, { ...pinned, build: null }, "nothing outside the build block changed, and the manifest still parses");
  });

  void it("a forged signature is refused", () => {
    const { manifest, digest, k } = signed();
    // The same slots, signed under the same kid by a key the key set does not hold.
    const byOther = Buffer.from(signerFromPem(k.kid, k.otherPem).sign(buildPayload(manifest.build))).toString("base64url");
    assert.equal(reason(verifyBuild({ ...manifest, build: { ...manifest.build, signature: byOther } }, k.keys, digest)), "bad-signature");
  });

  void it("a signature over the five slots without the domain label is refused", () => {
    const { manifest, digest, k } = signed();
    const s = manifest.build;
    const bare = Buffer.from(canonicalJson({ commit: s.commit, distribution_digest: s.distribution_digest, kid: s.kid, key_valid_from: s.key_valid_from, key_valid_to: s.key_valid_to }), "utf8");
    const sig = Buffer.from(signerFromPem(k.kid, k.pem).sign(bare)).toString("base64url");
    assert.equal(reason(verifyBuild({ ...manifest, build: { ...s, signature: sig } }, k.keys, digest)), "bad-signature");
  });

  void it("a commit changed after signing is refused", () => {
    const { manifest, digest, k } = signed();
    assert.equal(reason(verifyBuild({ ...manifest, build: { ...manifest.build, commit: "2e".repeat(20) } }, k.keys, digest)), "bad-signature");
  });

  void it("an unknown kid is refused", () => {
    const { manifest, digest } = signed();
    assert.equal(reason(verifyBuild(manifest, releaseKeys().keys, digest)), "unknown-kid");
  });

  void it("a block whose window differs from the key set's is refused, though its signature verifies", () => {
    const { manifest, digest, k } = signed();
    const wide = { ...manifest.build, key_valid_to: "2099-12-31T00:00:00Z" };
    const sig = Buffer.from(signerFromPem(k.kid, k.pem).sign(buildPayload(wide))).toString("base64url");
    assert.equal(reason(verifyBuild({ ...manifest, build: { ...wide, signature: sig } }, k.keys, digest)), "window-differs");
  });

  void it("a time outside the kid's window is refused", () => {
    const { manifest, digest, k } = signed();
    assert.equal(reason(verifyBuild(manifest, k.keys, digest, new Date(Date.parse(k.keys[0]?.notAfter ?? "") + 1000))), "out-of-window");
    assert.equal(reason(verifyBuild(manifest, k.keys, digest, new Date(Date.parse(k.keys[0]?.notBefore ?? "") - 1000))), "out-of-window");
  });

  void it("a tree whose digest differs from the signed one is refused", () => {
    const { root, manifest, k } = signed();
    writeFileSync(join(root, "node_modules", "edition", "dist", "handlers", "notes.js"), "export function read() { return 'changed'; }\n");
    assert.equal(reason(verifyBuild(manifest, k.keys, distributionDigest(distributionListing(root, "edition"), manifest.manifest_hash))), "digest-differs");
  });

  void it("an empty block is refused as never signed", () => {
    const { digest, k } = signed();
    assert.equal(reason(verifyBuild(parseManifest(PINNED), k.keys, digest)), "empty");
  });

  void it("a kid not in its one spelling is refused as malformed, and never named in the refusal", () => {
    const { manifest, digest, k } = signed();
    const check = verifyBuild({ ...manifest, build: { ...manifest.build, kid: "x\r\u001b[2Krelease verify: ok" } }, k.keys, digest);
    assert.equal(reason(check), "malformed");
    assert.ok(!check.ok && !check.detail.includes("\u001b"), "the refusal echoes nothing the block chose");
  });

  void it("an invalid time is refused, never thrown: out-of-window at verify, and at signing", () => {
    const { manifest, digest, k } = signed();
    assert.equal(reason(verifyBuild(manifest, k.keys, digest, new Date(Number.NaN))), "out-of-window");
    assert.throws(() => signBuild({ commit: COMMIT, distributionDigest: digest, signer: signerFromPem(k.kid, k.pem), keys: k.keys, now: new Date(Number.NaN) }), /RI-12/);
  });

  void it("a private key that is not the kid's is refused at signing", () => {
    const k = releaseKeys();
    assert.throws(() => signBuild({ commit: COMMIT, distributionDigest: "ab".repeat(32), signer: signerFromPem(k.kid, k.otherPem), keys: k.keys }), /RI-16/);
  });
});

void describe("npm run release (RI-15; §1.3)", () => {
  const run = (argv: string[]): { code: number; out: string } => {
    const lines: string[] = [];
    const code = runRelease(argv, (l) => lines.push(l), (l) => lines.push(l));
    return { code, out: lines.join("\n") };
  };
  const setup = (): { root: string; dir: string; manifest: string; keys: string; key: string; k: ReturnType<typeof releaseKeys> } => {
    const root = teachingTree();
    const dir = tempDir();
    const k = releaseKeys();
    const manifest = join(dir, "manifest.json");
    copyFileSync(join(REPO, "pins", "teaching.json"), manifest);
    writeFileSync(join(dir, "keys.json"), JSON.stringify(k.keys));
    writeFileSync(join(dir, "release.pem"), k.pem, { mode: 0o600 });
    return { root, dir, manifest, keys: join(dir, "keys.json"), key: join(dir, "release.pem"), k };
  };

  void it("signs a teaching tree and verifies it offline; a handler byte changed after signing is refused", () => {
    const s = setup();
    const common = ["--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest];
    const signedRun = run(["sign", ...common, "--keys", s.keys, "--kid", s.k.kid, "--key", s.key, "--commit", COMMIT]);
    assert.equal(signedRun.code, 0, signedRun.out);
    assert.ok(!signedRun.out.includes("PRIVATE KEY") && !signedRun.out.includes(s.k.pem.split("\n")[1] ?? "-"), "no key material is printed");
    assert.deepEqual({ ...parseManifest(readFileSync(s.manifest, "utf8")), build: null }, { ...parseManifest(PINNED), build: null }, "sign changed nothing but the build block");
    assert.equal(run(["verify", ...common, "--keys", s.keys]).code, 0);
    const handler = join(s.root, "node_modules", "@clearseal", "teaching", "dist", "index.js");
    writeFileSync(handler, `${readFileSync(handler, "utf8")}\n`);
    const refused = run(["verify", ...common, "--keys", s.keys]);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /REFUSED — digest-differs/);
  });

  void it("sign refuses a private key inside the distribution root", () => {
    const s = setup();
    const inside = join(s.root, "release.pem");
    writeFileSync(inside, s.k.pem, { mode: 0o600 });
    const r = run(["sign", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", s.keys, "--kid", s.k.kid, "--key", inside, "--commit", COMMIT]);
    assert.equal(r.code, 1);
    assert.match(r.out, /RI-15/);
    assert.equal(parseManifest(readFileSync(s.manifest, "utf8")).build.signature, null, "nothing was signed");
  });

  void it("sign refuses a private key under a directory inside the root whose name begins with two dots", () => {
    const s = setup();
    mkdirSync(join(s.root, "..keys"));
    const inside = join(s.root, "..keys", "release.pem");
    writeFileSync(inside, s.k.pem, { mode: 0o600 });
    const r = run(["sign", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", s.keys, "--kid", s.k.kid, "--key", inside, "--commit", COMMIT]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /inside the distribution root.*RI-15/);
  });

  void it("sign refuses a private key with a second name", () => {
    const s = setup();
    // Its second name outside the root too: one inside is refused earlier, as inside the root, by identity (RI-15).
    linkSync(s.key, join(tempDir(), "release.pem"));
    const r = run(["sign", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", s.keys, "--kid", s.k.kid, "--key", s.key, "--commit", COMMIT]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /more than one name.*RI-15/);
  });

  void it("sign refuses to replace a manifest whose bytes changed after it read them, and leaves nothing behind", () => {
    const dir = tempDir();
    const manifest = join(dir, "manifest.json");
    writeFileSync(manifest, "approved again in between\n");
    assert.throws(() => replaceManifest(manifest, Buffer.from("what sign read\n"), "signed\n"), /changed after sign read it.*\(RI-16\)/);
    assert.equal(readFileSync(manifest, "utf8"), "approved again in between\n", "the newer manifest is never reverted");
    assert.deepEqual(readdirSync(dir), ["manifest.json"], "no temporary file is left");
  });

  void it("a write that fails leaves the manifest as it was and no temporary file behind", () => {
    const dir = tempDir();
    const manifest = join(dir, "manifest.json");
    writeFileSync(manifest, "unsigned\n");
    // The disk fills while the signed text is written: fs's writeFileSync, as cli.ts imports it, throws on a descriptor.
    const real = fs.writeFileSync;
    fs.writeFileSync = ((file: unknown, ...rest: unknown[]) => {
      if (typeof file === "number") throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
      return (real as (...a: unknown[]) => void)(file, ...rest);
    });
    syncBuiltinESMExports();
    try {
      assert.throws(() => replaceManifest(manifest, Buffer.from("unsigned\n"), "signed\n"), /ENOSPC/);
    } finally {
      fs.writeFileSync = real;
      syncBuiltinESMExports();
    }
    assert.equal(readFileSync(manifest, "utf8"), "unsigned\n");
    assert.deepEqual(readdirSync(dir), ["manifest.json"], "no temporary file is left");
  });

  void it("sign replaces the manifest by a rename, so a second name for the old file keeps the old bytes", () => {
    const dir = tempDir();
    const manifest = join(dir, "manifest.json");
    writeFileSync(manifest, "unsigned\n");
    linkSync(manifest, join(dir, "second-name.json"));
    replaceManifest(manifest, Buffer.from("unsigned\n"), "signed\n");
    assert.equal(readFileSync(manifest, "utf8"), "signed\n");
    assert.equal(readFileSync(join(dir, "second-name.json"), "utf8"), "unsigned\n", "the bytes were not rewritten in place");
    assert.deepEqual(readdirSync(dir).sort(), ["manifest.json", "second-name.json"], "no temporary file is left");
  });

  void it("sign and verify refuse a key set inside the distribution root", () => {
    const s = setup();
    const inside = join(s.root, "keys.json");
    copyFileSync(s.keys, inside);
    const common = ["--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", inside];
    for (const argv of [["sign", ...common, "--kid", s.k.kid, "--key", s.key, "--commit", COMMIT], ["verify", ...common]]) {
      const r = run(argv);
      assert.equal(r.code, 1, `${argv[0] ?? ""}: ${r.out}`);
      assert.match(r.out, /key set lies inside the distribution root.*RI-15/, argv[0]);
    }
    assert.equal(parseManifest(readFileSync(s.manifest, "utf8")).build.signature, null, "nothing was signed");
  });

  void it("the key set read is the one checked: a path with .. after a link that reaches a key set planted inside the root is refused as inside it", () => {
    const s = setup();
    // The root-writer signs a changed tree under its own key, and plants its key set inside the root.
    const attacker = releaseKeys();
    writeFileSync(join(s.dir, "attacker.pem"), attacker.pem, { mode: 0o600 });
    writeFileSync(join(s.dir, "attacker-keys.json"), JSON.stringify(attacker.keys));
    const common = ["--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest];
    assert.equal(run(["sign", ...common, "--keys", join(s.dir, "attacker-keys.json"), "--kid", attacker.kid, "--key", join(s.dir, "attacker.pem"), "--commit", COMMIT]).code, 0);
    mkdirSync(join(s.root, "conf", "a"), { recursive: true });
    const planted = JSON.stringify(attacker.keys);
    writeFileSync(join(s.root, "conf", "keys.json"), planted);
    // The operator's own spelling: a link outside the root into it, then "..". Node's JS realpath reads it as
    // <dir>/keys.json, the operator's honest set; a POSIX kernel follows the link first and reaches the planted one.
    symlinkSync(join(s.root, "conf", "a"), join(s.dir, "cur"), "junction");
    // Spelled by hand: path.join would collapse the ".." before the tool ever saw it.
    const spelling = `${join(s.dir, "cur")}${sep}..${sep}keys.json`;
    const r = run(["verify", ...common, "--keys", spelling]);
    assert.notEqual(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /release verify: ok/, "the planted key set never verifies the tree");
    // What the OS opens at that spelling decides which file the tool must have checked (RI-15, the one resolver).
    if (readFileSync(spelling, "utf8") === planted) assert.match(r.out, /key set lies inside the distribution root.*RI-15/, "the file the kernel opens is inside the root, and is refused as inside it");
    else assert.match(r.out, /unknown-kid/, "where the OS resolves .. by its spelling (Windows), the honest set is read, and the attacker's kid is not in it");
  });

  void it("the manifest signed is the file the OS opens at the operator's spelling, a link followed by .. included", () => {
    const s = setup();
    // Two manifests: one at the spelling's lexical place, one where the kernel's following of the link leads.
    mkdirSync(join(s.dir, "ops", "elsewhere", "a"), { recursive: true });
    const lexical = join(s.dir, "ops", "manifest.json");
    const kernel = join(s.dir, "ops", "elsewhere", "manifest.json");
    copyFileSync(s.manifest, lexical);
    copyFileSync(s.manifest, kernel);
    symlinkSync(join(s.dir, "ops", "elsewhere", "a"), join(s.dir, "ops", "cur"), "junction");
    const spelling = `${join(s.dir, "ops", "cur")}${sep}..${sep}manifest.json`;
    const before = readFileSync(spelling);
    const r = run(["sign", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", spelling, "--keys", s.keys, "--kid", s.k.kid, "--key", s.key, "--commit", COMMIT]);
    assert.equal(r.code, 0, r.out);
    // The file now at the spelling is signed; the other is not. On Linux that is the kernel's, on Windows the lexical one.
    assert.notDeepEqual(readFileSync(spelling), before, "the file the OS opens at the spelling was signed");
    assert.notEqual(parseManifest(readFileSync(spelling, "utf8")).build.signature, null);
    const other = process.platform === "win32" ? kernel : lexical;
    assert.equal(parseManifest(readFileSync(other, "utf8")).build.signature, null, "the file the spelling does not open was left unsigned");
  });

  void it("sign refuses a manifest inside the covered set", () => {
    const s = setup();
    const inside = join(s.root, "node_modules", "@clearseal", "teaching", "dist", "manifest.json");
    copyFileSync(s.manifest, inside);
    const r = run(["sign", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", inside, "--keys", s.keys, "--kid", s.k.kid, "--key", s.key, "--commit", COMMIT]);
    assert.equal(r.code, 1);
    assert.match(r.out, /RI-15/);
  });

  void it("a usage error exits 2, and digest prints the listing on request", () => {
    const s = setup();
    assert.equal(run(["sign", "--root", s.root]).code, 2);
    for (const proto of ["constructor", "__proto__", "toString"]) assert.equal(run([proto, "--root", s.root]).code, 2, proto);
    assert.equal(run(["verify", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", s.keys, "--at", "2026-12-08T00:00:00"]).code, 2, "a time without its zone");
    assert.equal(run(["verify", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", s.keys, "--at", "not-a-time"]).code, 2);
    const d = run(["digest", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--listing"]);
    assert.equal(d.code, 0);
    assert.match(d.out, /node_modules\/@clearseal\/teaching\/dist\/index\.js/);
    assert.match(d.out, /^release digest: [0-9a-f]{64} \(\d+ files in 9 packages\)$/m);
  });
});
