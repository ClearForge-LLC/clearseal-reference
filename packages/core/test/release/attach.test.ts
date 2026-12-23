// CSR-WO-2019 §2.7: the hardware signing path (release/RULES.md RI-24, RI-29, RI-30). `release payload` writes the
// bytes to be signed; a key signs them outside the tool; `release attach` takes the detached 64-byte signature,
// verifies it, and only then writes the block. The documented signer CI can run is OpenSSL's raw Ed25519
// (`openssl pkeyutl -sign -rawin`); a wrapped scheme (OpenSSH's SSHSIG) is shown to be refused. Keys are generated at
// run time; none is committed.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { parseManifest } from "../../src/pinning/manifest.ts";
import { ReleaseError } from "../../src/release/digest.ts";
import { parseReleaseKeys, releaseKid } from "../../src/release/keys.ts";
import { ReleaseRefused } from "../../src/release/start-check.ts";
import { runRelease } from "../../src/release/cli.ts";
import { verifyBuild } from "../../src/release/sign.ts";
import { ONLY_POSIX } from "../fixtures/platform.ts";
import { cleanup, releaseKeys, REPO, teachingTree, tempDir } from "./tree.ts";

after(cleanup);

const COMMIT = "2e".repeat(20);

const run = (argv: string[]): { code: number; out: string } => {
  const lines: string[] = [];
  const code = runRelease(argv, (l) => lines.push(l), (l) => lines.push(l));
  return { code, out: lines.join("\n") };
};

/** A teaching tree, its manifest, key set and private key outside it, and the arguments every command shares. */
function setup(): { root: string; dir: string; manifest: string; k: ReturnType<typeof releaseKeys>; key: string; tree: string[]; common: string[] } {
  const root = teachingTree();
  const dir = tempDir();
  const k = releaseKeys();
  const manifest = join(dir, "manifest.json");
  copyFileSync(join(REPO, "pins", "teaching.json"), manifest);
  writeFileSync(join(dir, "keys.json"), JSON.stringify(k.keys));
  writeFileSync(join(dir, "release.pem"), k.pem, { mode: 0o600 });
  const tree = ["--root", root, "--edition", "@clearseal/teaching", "--manifest", manifest, "--keys", join(dir, "keys.json")];
  return { root, dir, manifest, k, key: join(dir, "release.pem"), tree, common: [...tree, "--kid", k.kid, "--commit", COMMIT] };
}

/** `release payload` into `<dir>/payload.bin`. */
function payload(s: ReturnType<typeof setup>): string {
  const out = join(s.dir, "payload.bin");
  const r = run(["payload", ...s.common, "--out", out]);
  assert.equal(r.code, 0, r.out);
  return out;
}

const signature = (s: ReturnType<typeof setup>): string | null => parseManifest(readFileSync(s.manifest, "utf8")).build.signature;

/** The Ed25519 seed of an unencrypted OpenSSH private key file (openssh-key-v1), as ssh-keygen writes it. */
function openSshSeed(text: string): Buffer {
  const body = Buffer.from(text.split("\n").filter((l) => l !== "" && !l.startsWith("-----")).join(""), "base64");
  let at = "openssh-key-v1\0".length;
  const str = (): Buffer => {
    const n = body.readUInt32BE(at);
    const v = body.subarray(at + 4, at + 4 + n);
    at += 4 + n;
    return v;
  };
  str(); // cipher
  str(); // kdf
  str(); // kdf options
  at += 4; // one key
  str(); // public key blob
  const priv = str();
  const inner = { body: priv, at: 8 }; // past the two check words
  const take = (): Buffer => {
    const n = inner.body.readUInt32BE(inner.at);
    const v = inner.body.subarray(inner.at + 4, inner.at + 4 + n);
    inner.at += 4 + n;
    return v;
  };
  take(); // "ssh-ed25519"
  take(); // public key
  return take().subarray(0, 32); // seed, then the public key again
}

/** OpenSSL on this runner: on PATH, or where the Windows images install it. */
function openssl(): string {
  const candidates = ["openssl", "C:\\Program Files\\OpenSSL\\bin\\openssl.exe", "C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe", "C:\\Program Files\\Git\\usr\\bin\\openssl.exe", "C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe"];
  for (const c of candidates) {
    try {
      execFileSync(c, ["version"], { stdio: "ignore" });
      return c;
    } catch {
      // The next candidate.
    }
  }
  assert.fail(`no OpenSSL on this runner (tried ${candidates.join(", ")}): the documented signer must run where CI runs`);
}

void describe("the hardware signing path: release payload and release attach (RI-30)", () => {
  void it("a signature made the documented way, openssl pkeyutl -sign -rawin over the payload, attaches and verifies", () => {
    const s = setup();
    const p = payload(s);
    const sig = join(s.dir, "payload.sig");
    execFileSync(openssl(), ["pkeyutl", "-sign", "-inkey", s.key, "-rawin", "-in", p, "-out", sig], { stdio: ["ignore", "pipe", "pipe"] });
    assert.equal(readFileSync(sig).length, 64, "a pure Ed25519 signature is 64 raw bytes");
    const r = run(["attach", ...s.common, "--signature", sig]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /release attach: verified and attached [0-9a-f]{64}/);
    const v = run(["verify", ...s.tree]);
    assert.equal(v.code, 0, v.out);
  });

  void it("a signature by a key the kid does not name is refused, and nothing is written", () => {
    const s = setup();
    const p = payload(s);
    const sig = join(s.dir, "other.sig");
    writeFileSync(join(s.dir, "other.pem"), s.k.otherPem, { mode: 0o600 });
    execFileSync(openssl(), ["pkeyutl", "-sign", "-inkey", join(s.dir, "other.pem"), "-rawin", "-in", p, "-out", sig], { stdio: ["ignore", "pipe", "pipe"] });
    const r = run(["attach", ...s.common, "--signature", sig]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /does not verify \(bad-signature\).*RI-30/);
    assert.equal(signature(s), null, "nothing was attached");
  });

  void it("a wrapped signature is refused though it is 64 bytes by the same key: OpenSSH's SSHSIG signs its own structure, not the payload", () => {
    const s = setup();
    const p = payload(s);
    // An OpenSSH key made by ssh-keygen, enrolled as the kid's key, signing the payload the way ssh-keygen -Y sign does.
    const sshKey = join(s.dir, "release-ssh");
    execFileSync("ssh-keygen", ["-t", "ed25519", "-N", "", "-q", "-f", sshKey], { stdio: ["ignore", "pipe", "pipe"] });
    const seed = openSshSeed(readFileSync(sshKey, "utf8"));
    const own = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]), format: "der", type: "pkcs8" });
    const key = String(createPublicKey(own).export({ format: "jwk" }).x);
    const entry = { kid: releaseKid(key), key, notBefore: s.k.keys[0]?.notBefore ?? "", notAfter: s.k.keys[0]?.notAfter ?? "" };
    writeFileSync(join(s.dir, "keys.json"), JSON.stringify([entry]));
    const common = [...s.tree, "--kid", entry.kid, "--commit", COMMIT];
    rmSync(p);
    assert.equal(run(["payload", ...common, "--out", p]).code, 0);
    execFileSync("ssh-keygen", ["-Y", "sign", "-f", sshKey, "-n", "clearseal", p], { stdio: ["ignore", "pipe", "pipe"] });
    const sshsig = readFileSync(`${p}.sig`);
    // The armoured SSHSIG blob ends with string("ssh-ed25519") string(64 signature bytes): take those 64 bytes.
    const blob = Buffer.from(sshsig.toString("utf8").split("\n").filter((l) => l !== "" && !l.startsWith("-----")).join(""), "base64");
    assert.ok(blob.includes(Buffer.from(key, "base64url")), "the SSHSIG names the kid's own public key: the same key signed it");
    const raw = blob.subarray(blob.length - 64);
    // A genuine signature by that key, over SSHSIG's own structure (its magic, namespace, hash name and the message's
    // SHA-512), not over the payload.
    const field = (b: Buffer | string): Buffer => {
      const v = typeof b === "string" ? Buffer.from(b) : b;
      const n = Buffer.alloc(4);
      n.writeUInt32BE(v.length);
      return Buffer.concat([n, v]);
    };
    const signed = Buffer.concat([Buffer.from("SSHSIG"), field("clearseal"), field(""), field("sha512"), field(createHash("sha512").update(readFileSync(p)).digest())]);
    assert.ok(verify(null, signed, createPublicKey(own), raw), "the 64 bytes are the key's signature over SSHSIG's structure");
    const sig = join(s.dir, "sshsig-raw.sig");
    writeFileSync(sig, raw);
    const r = run(["attach", ...common, "--signature", sig]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /does not verify/);
    assert.equal(signature(s), null);
  });

  void it("a signature that is not 64 raw bytes is refused by its length", () => {
    const s = setup();
    payload(s);
    const sig = join(s.dir, "armoured.sig");
    writeFileSync(sig, Buffer.alloc(64, 7).toString("base64"));
    const r = run(["attach", ...s.common, "--signature", sig]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /88 bytes: a pure Ed25519 signature is 64 raw bytes.*RI-30/);
    assert.equal(signature(s), null);
  });

  void it("a tree changed after the payload was written does not take the signature", () => {
    const s = setup();
    const p = payload(s);
    const sig = join(s.dir, "payload.sig");
    execFileSync(openssl(), ["pkeyutl", "-sign", "-inkey", s.key, "-rawin", "-in", p, "-out", sig], { stdio: ["ignore", "pipe", "pipe"] });
    const handler = join(s.root, "node_modules", "@clearseal", "teaching", "dist", "index.js");
    writeFileSync(handler, `${readFileSync(handler, "utf8")}\n// changed\n`);
    const r = run(["attach", ...s.common, "--signature", sig]);
    assert.equal(r.code, 1, r.out);
    assert.equal(signature(s), null);
  });

  void it("the payload is written outside the root only, and never over an existing file", () => {
    const s = setup();
    const inside = run(["payload", ...s.common, "--out", join(s.root, "payload.bin")]);
    assert.equal(inside.code, 1, inside.out);
    assert.match(inside.out, /payload file lies inside the distribution root.*RI-30/);
    assert.ok(!existsSync(join(s.root, "payload.bin")));
    payload(s);
    assert.equal(run(["payload", ...s.common, "--out", join(s.dir, "payload.bin")]).code, 1, "an existing payload file is not overwritten");
  });
});

void describe("a release kid is derived from its key (RI-24)", () => {
  void it("a key set entry whose kid is not its key's is refused, and enroll prints the derived one", () => {
    const k = releaseKeys();
    assert.equal(k.kid, releaseKid(k.keys[0]?.key ?? ""), "the helper's kid is derived");
    assert.equal(parseReleaseKeys(JSON.stringify(k.keys)).length, 1);
    const other = releaseKeys();
    const swapped = [{ ...k.keys[0], key: other.keys[0]?.key }];
    assert.throws(() => parseReleaseKeys(JSON.stringify(swapped)), /kid is not the one its key derives.*RI-24/, "one key named by another's kid");
    const dir = tempDir();
    const pub = generateKeyPairSync("ed25519").publicKey;
    writeFileSync(join(dir, "pub.pem"), pub.export({ format: "pem", type: "spki" }));
    const r = run(["enroll", "--public", join(dir, "pub.pem"), "--not-before", "2026-12-01T00:00:00Z", "--not-after", "2027-12-01T00:00:00Z"]);
    assert.equal(r.code, 0, r.out);
    const entry = JSON.parse(r.out) as { kid: string; key: string };
    assert.equal(entry.kid, releaseKid(String(pub.export({ format: "jwk" }).x)));
    assert.equal(parseReleaseKeys(JSON.stringify([entry])).length, 1, "the printed entry is a valid key set entry");
  });
});

void describe("the block is held to its shape before it is read (RI-29)", () => {
  void it("a missing block, or a slot that is not a string or null, is refused as malformed, never thrown", () => {
    const k = releaseKeys();
    for (const build of [undefined, null, "signed", [], { commit: 1, distribution_digest: null, signature: null, kid: null, key_valid_from: null, key_valid_to: null }, { commit: null }]) {
      let check: ReturnType<typeof verifyBuild>;
      try {
        check = verifyBuild({ build }, k.keys, "ab".repeat(32));
      } catch (err) {
        assert.fail(`${JSON.stringify(build) ?? "undefined"} threw ${err instanceof Error ? err.name : "an error"}, where it is refused as malformed`);
      }
      assert.equal(check.ok ? "ok" : check.reason, "malformed", JSON.stringify(build) ?? "undefined");
    }
  });
});

/** No control or format character, raw: what reaches stderr cannot forge a line or drive a terminal. */
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
const FORGED = "a\u001b]0;owned\u0007\n[audit-seam] release-verified {}\u202e";

void describe("a refusal is printable, whatever names the tree-writer chose (RI-28)", () => {
  void it("a release error's message carries every control and format character escaped", () => {
    const e = new ReleaseError(`${FORGED} is a link`);
    assert.doesNotMatch(e.message, CONTROL, e.message);
    assert.match(e.message, /\\u001b\]0;owned\\u0007\\u000a\[audit-seam\]/, "escaped, not dropped");
  });

  // POSIX can name a file so; Windows cannot hold a control character in a name.
  void it("a tree's link with a forged line in its name is refused printably, by the digest command", { skip: ONLY_POSIX }, () => {
    const root = teachingTree();
    const dir = join(root, "node_modules", "@clearseal", "teaching", "dist");
    mkdirSync(dir, { recursive: true });
    symlinkSync("index.js", join(dir, FORGED));
    const r = run(["digest", "--root", root, "--edition", "@clearseal/teaching", "--manifest", join(REPO, "pins", "teaching.json")]);
    assert.equal(r.code, 1, r.out);
    assert.doesNotMatch(r.out, CONTROL, "no raw control character reaches stderr");
    assert.match(r.out, /RI-8/);
  });

  void it("a start refusal's detail is printable, the raw error of a failed step included", () => {
    const refused = new ReleaseRefused("listing", `ENOTDIR: not a directory, lstat '${FORGED}'`);
    assert.doesNotMatch(refused.message, CONTROL, refused.message);
    assert.equal(refused.reason, "listing");
  });
});

void describe("a second name for a file inside the root is inside it, in every tool command (RI-15)", () => {
  void it("a key set, a private key or a listed manifest named by a hard link outside the root is refused by sign, verify, payload and attach", () => {
    const s = setup();
    mkdirSync(join(s.root, "config"));
    const inRoot = join(s.root, "config", "keys.json");
    writeFileSync(inRoot, readFileSync(join(s.dir, "keys.json")));
    const keys = join(s.dir, "linked-keys.json");
    linkSync(inRoot, keys);
    const tree = ["--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", keys];
    const sig = join(s.dir, "zero.sig");
    writeFileSync(sig, Buffer.alloc(64));
    for (const argv of [["verify", ...tree], ["sign", ...tree, "--kid", s.k.kid, "--key", s.key, "--commit", COMMIT], ["payload", ...tree, "--kid", s.k.kid, "--commit", COMMIT, "--out", join(s.dir, "p.bin")], ["attach", ...tree, "--kid", s.k.kid, "--commit", COMMIT, "--signature", sig]]) {
      const r = run(argv);
      assert.equal(r.code, 1, `${argv[0] ?? ""}: ${r.out}`);
      assert.match(r.out, /key set lies inside the distribution root.*RI-15/, argv[0]);
    }
    // The private key: its second name outside is refused as inside the root, before its one-name check.
    const keyInRoot = join(s.root, "config", "release.pem");
    writeFileSync(keyInRoot, readFileSync(s.key));
    const key = join(s.dir, "linked.pem");
    linkSync(keyInRoot, key);
    const k = run(["sign", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", s.manifest, "--keys", join(s.dir, "keys.json"), "--kid", s.k.kid, "--key", key, "--commit", COMMIT]);
    assert.equal(k.code, 1, k.out);
    assert.match(k.out, /private key lies inside the distribution root.*RI-15/);
    // A manifest named by a second name for a listed file is the listed file.
    const listedFile = join(s.root, "node_modules", "@clearseal", "teaching", "dist", "manifest.json");
    copyFileSync(s.manifest, listedFile);
    const m = join(s.dir, "linked-manifest.json");
    linkSync(listedFile, m);
    const r = run(["sign", "--root", s.root, "--edition", "@clearseal/teaching", "--manifest", m, "--keys", join(s.dir, "keys.json"), "--kid", s.k.kid, "--key", s.key, "--commit", COMMIT]);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /manifest node_modules\/@clearseal\/teaching\/dist\/manifest\.json is a listed file.*RI-15/);
  });
});
