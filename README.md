# clearseal-reference

**A tool server for AI assistants that says no by default, and proves it.** It is an MCP server (the protocol an AI
assistant uses to call tools) in which every safety rule lives in one place and has a test that shows it refusing: a
tool whose description changed after review is not served, a call that reaches outside what its tool declared is
blocked, a state-changing call waits for a person's approval, and a token minted for a different server gets `401`.

Most tool servers take their tools, descriptions and tokens on trust. The
[ClearSeal](https://github.com/ClearForge-LLC/ClearSeal-public) standard writes down the controls that stop that
going wrong; this repository is that standard as running code, so conformance is something you check by running the
tests, not something you claim.

## See a control refuse

With Node 24.21.0:

```sh
git clone https://github.com/ClearForge-LLC/clearseal-reference
cd clearseal-reference
npm ci --ignore-scripts
npm run tour
```

The tour starts real teaching nodes on loopback, with throwaway keys and files, and walks through thirteen controls
refusing: an edited description, an undeclared sink, unsigned messages, a state-changing call without approval, a
token for another server, and eight more. Each step prints what was tried, what refused it, the core's own words and
the clause it serves, and it removes everything it made when it ends. It is development code, not a product
([`packages/teaching/README.md`](packages/teaching/README.md)).

## What is built today

- **The core and the teaching edition** (phases P0 to P2): one core that implements every control the standard
  requires, and a small edition meant to be read whole. `v0.3.0-rc.1` is P2's pre-release.
- **The Linux host edition** (P3, in progress): its tools, built and tested, and a per-process cage proven as a
  test fixture on CI. Its installer is not built yet, so it is not yet something you deploy.
- **A Windows host edition** is planned (P4), not built.

A control counts as built only when its row in [`docs/architecture.md`](docs/architecture.md) §8 reads *built*.

## Stated limits

What is not enforced, or enforced only in part, is written down rather than left out:
- [`SECURITY.md`](SECURITY.md), *Known unenforced controls*: installed edition code is trusted code, among others;
- [`packages/host-linux/README.md`](packages/host-linux/README.md), *Stated limits* and the per-process cage's own;
- release integrity is enforced at start, with a stated limit ([`docs/architecture.md`](docs/architecture.md) §6
  and §8).

## Where to go

| I want to know | Read |
|---|---|
| Why this exists and what must stay true | [`docs/northstar.md`](docs/northstar.md) — invariants `N1`–`N8` |
| What it is, how it is shaped, and what was measured before it was designed | [`docs/architecture.md`](docs/architecture.md) |
| What order it gets built in, and what "finished" means for each phase | [`docs/roadmap.md`](docs/roadmap.md) |
| A real token flow, run locally: PKCE and a resource indicator against a teaching node (**development only, not a product**) | [`dev/as-harness/WALKTHROUGH.md`](dev/as-harness/WALKTHROUGH.md) |
| The standard being implemented | [`ClearSeal-public`](https://github.com/ClearForge-LLC/ClearSeal-public) (CC BY 4.0) |

## What this is not

Not a fleet node, not an authorization server, not a general MCP framework, and not a place where
arbitrary execution ships — each of those is a non-goal with its reason in the northstar. Nothing in
this repository identifies a deployment, and a gate enforces that on every push.

## Build model

A co-architect writes work orders into `docs/work-orders/` and reviews what a separate builder
session parks as a pull request. Every merge is gated by a human. The commit history is part of the
artifact: read it as you would the code.

## Release and verify

This is for the operator of a node. The rules are `RI-1`…`RI-47` in
[`packages/core/src/release/RULES.md`](packages/core/src/release/RULES.md); this section is the recipe.

### The release recipe

A node is installed from one checked bundle, and from nothing else (RI-41 to RI-43). The bundle holds the core, the
edition, every package of the core's tree as this repository's lockfile pins it, and the tarball of each. Run the first
two steps from this repository at the release's commit, after `npm ci --ignore-scripts` and `npm run build`.

1. Build the bundle into a new directory: `npm run release -- bundle --package <edition directory> --out <bundle>`.
2. Check it: `npm run boundary -- <bundle>`. Install nothing it does not pass.
3. Copy the bundle's `package.json`, `package-lock.json` and `tarballs/` into an empty directory, and install there with `npm ci --offline --omit=dev --no-bin-links --ignore-scripts --no-update-notifier`.
4. Remove `node_modules/.package-lock.json`.
5. Sign the tree (below).

Step 3 resolves nothing and asks no registry: every package is a tarball of the bundle, with its integrity, and npm
refuses one of other bytes. Never install a node's packages by name from a registry: npm would follow the registry's
copy of each package's fields and resolve the core's tree afresh, and start refuses that tree (RI-43).

Start the node only as `node <root>/node_modules/@clearseal/core/dist/node/cli.js`, by its absolute path,
from a command outside the root. Never `npm start` or `npx`: they read the root's `package.json` and
`.npmrc`, which the digest does not cover (RULES, *The limits*).

| Setting | Meaning |
|---|---|
| `CLEARSEAL_RELEASE_KEYS` | The absolute path of the operator's key set, outside the root (RI-23). Required unless integrity is off. |
| `CLEARSEAL_BUNDLE` | The absolute path of the bundle's `clearseal-bundle.json`, outside the root. Required for an installed node, with integrity on or off: start refuses a tree that is not that bundle's, file for file (RI-43). |
| `RELEASE_INTEGRITY=off` | Development mode, never a release's: starts an unsigned tree, an install still checked against its bundle or this repository's own source tree (RI-44), and only with `CLEARSEAL_DEVELOPMENT=unsigned-tree` as well. With a key set also named, start is refused (RI-20). |
| `CLEARSEAL_DEVELOPMENT=unsigned-tree` | Required with `RELEASE_INTEGRITY=off`, refused without it, with the check on, with a signed manifest, and where the node is a systemd unit's main process (systemd 248 and later). At every start in development mode the node writes a `development-mode` audit row that a checkpoint signs at once, prints one `DEVELOPMENT MODE` line on stderr, and `/health` reports `"mode": "development"` (a verified node reports `"release"`): alert on any other mode than `release`. It is no boundary: the launcher and the tree's writer are its trust anchor (RI-47). |

**A node with the stderr notifier needs a terminal (CSR-WO-3000, APR-40).** With `APPROVAL_BACKEND=listener` and
`APPROVAL_NOTIFIER=stderr` (the default notifier), start is now refused unless standard error is an interactive
terminal: as a systemd service, in a container without a TTY, under `nohup`, in CI or with standard error redirected
to a file, each approval's link and code would land where a tool might read them back to the caller. Such a deployment
sets `APPROVAL_NOTIFIER=webhook` and `APPROVAL_WEBHOOK_URL` (`packages/core/src/approval/RULES.md`). **Since R2 (APR-41)** a
node that pins any `svc:` unit refuses the stderr notifier at a terminal too: a service's journal can hold what it writes.

**Re-sign every release made before CSR-WO-2020.** The digest now covers the files npm packs of the core and the
edition whatever their `files` say, such as the edition's README (RI-9). So the same tree digests differently, and a
build block signed before then refuses start with `digest-differs`. An edit to the edition's README also needs a new
signature, like any covered byte.

A node that does not match its release exits 1 with `ReleaseRefused: release integrity: <reason>: ...` and
writes a `release-refused` audit row (RI-19, RI-21).

The health route's `release` member carries the verified digest and commit (RI-22), a convenience for spotting drift.
**The deploy loop recomputes the digest off-box**: it runs `npm run release -- verify` (or `digest`) over the deployed
tree and compares the result with the release it expects. That is what catches a verifier that was rewritten, which
would report whatever digest it likes on `/health`. It also catches a rollback to an older signed release. The node
cannot catch either itself (RULES, *The limits*).

### Deploy on a read-only root

Mount the release root read-only: a read-only bind mount, or an image layer the node's user cannot write. The node
checks its tree at start and holds every module it loads to the bytes it hashed (RI-18 to RI-35). Only a read-only root
keeps a tree-writer out while the node runs. Under a writable root, `package.json` metadata swapped in and back can
still steer a specifier to another listed file, and the core's two data reads are outside the hooks (RULES, *The
limits*, each with its worst case).

The host's mount layout is part of the same trust anchor as the launcher. No part of the release root may be mounted,
overlaid or exposed anywhere else, and every operator file (the manifest, the key set, the audit store's files) sits on
a plain path outside the root. The node recognises a bind mount of the root, of a directory or of a file inside it, and
a hard link, by identity. It does not claim overlays, FUSE or other stacked mounts: keeping those out is the host's. On
Linux, a verified start reads `/proc/self/mountinfo` and refuses, by name, a mount that shows part of the root anywhere
but at its own path, or an overlay or mount source inside it (RULES RI-39). That is a diagnostic. The sample unit's
`ReadOnlyPaths=` makes the root's own read-only mount, which it allows.

### The launcher is the boundary for what runs before the node

No check inside the node can attest to code that ran before it: a preload, an inspector client, an OpenSSL provider or
a library the dynamic loader injects can each undo what the entry inspects. Whoever controls the node's environment and
launch flags controls what runs. So the launcher is a trust anchor, like the verifier, and the documented one is
hardened:
- **A fixed environment.** Every variable is written in the launcher itself: systemd `Environment=` lines, never an
  `EnvironmentFile=`, or `env -i` with an explicit list. Under `env -i` nothing is inherited. Under systemd the
  manager's own environment still is (`DefaultEnvironment=`, `systemctl set-environment`), so keep it clean, or name
  what to drop with `UnsetEnvironment=`.
- **Fixed flags:** `node --disable-sigusr1 --disallow-code-generation-from-strings <root>/node_modules/@clearseal/core/dist/node/cli.js`,
  by absolute paths. The second flag is the lockdown's (NODE-2): a node that can still make code from a string does
  not start.
- **The release root read-only**, mounted only at its own path, and a working directory outside it.
- **The launcher file outside the root**, writable only by the operator.

A sample systemd unit, for an operator to adapt (the paths are examples; it is not shipped as code):

```ini
# /etc/systemd/system/clearseal-node.service: owned by root, mode 0644, outside the release root.
[Service]
User=clearseal
WorkingDirectory=/var/lib/clearseal
Environment=CLEARSEAL_EDITION=@clearseal/teaching
Environment=CLEARSEAL_MANIFEST=/etc/clearseal/manifest.json
Environment=CLEARSEAL_RELEASE_KEYS=/etc/clearseal/release-keys.json
Environment=CLEARSEAL_BUNDLE=/etc/clearseal/clearseal-bundle.json
Environment=AUDIT_LOG=/var/lib/clearseal/audit.jsonl
Environment=AUDIT_ANCHOR=/var/lib/clearseal/anchor.jsonl
Environment=AUDIT_DIGEST_KEY_FILE=/etc/clearseal/audit-digest.key
Environment=AUDIT_DIGEST_KEY_ID=digest-1
Environment=AUDIT_SIGNING_KEY_FILE=/etc/clearseal/audit-signing.pem
Environment=AUDIT_SIGNING_KEY_ID=checkpoint-1
# ... the edition's and the auth settings, each on its own line.
# Never RELEASE_INTEGRITY or CLEARSEAL_DEVELOPMENT: a release starts verified (RI-47).
ExecStart=/usr/bin/node --disable-sigusr1 --disallow-code-generation-from-strings /opt/clearseal/release/node_modules/@clearseal/core/dist/node/cli.js
ReadOnlyPaths=/opt/clearseal/release
NoNewPrivileges=yes
```

A verified node also refuses, by name, a set of settings a launcher should never carry:
- the V8 compile cache (RI-35);
- any `--inspect*` or `--debug*` flag, or an inspector already open (RI-36);
- the OpenSSL configuration and engine settings named in RI-34;
- the dynamic loader's variables and Node's diagnostic outputs that RI-38 names, and environment names that are one
  name on Windows (RI-38);
- on Linux, a mount that shows part of the release root anywhere but at its own path (RI-39).

These are diagnostics that catch an honest mistake in a launcher, not a defence against whoever controls it. The
variables and flags they do not name are the launcher's to leave unset. A release holds no native addon (RI-34). The
host's own files that Node and the dynamic loader read before the entry, such as the default OpenSSL configuration
under `OPENSSLDIR` and `/etc/ld.so.preload`, are outside the release's reach and are kept by the host's own integrity.

### Signing on a hardware key

1. `npm run release -- enroll --public <pem> --not-before <t> --not-after <t>` prints a key set entry. Its `kid`
   is derived from the key (RI-24).
2. `npm run release -- payload ... --out <file>` writes the bytes to sign, outside the root.
3. Sign the payload on the device.
4. `npm run release -- attach ... --signature <file>` verifies the signature and only then writes the `build`
   block.
5. `npm run release -- verify ...` checks the tree as a node would at start.

Only the payload goes to the signing machine, and only the 64-byte signature comes back (RI-30). `release sign
--key <pem>` takes a private key file and remains for tests and development only. The full usage lines are in
the header of [`packages/core/src/release/cli.ts`](packages/core/src/release/cli.ts).

### YubiKey PIV setup

Firmware 5.7.4 or later: Ed25519 in slot 9c.

1. Generate on the device, with both policies set at generation. Never import a key.

   ```
   ykman piv keys generate -a ED25519 --pin-policy ALWAYS --touch-policy ALWAYS 9c pub.pem
   ```

   or, with yubico-piv-tool 2.6.1 or later:

   ```
   yubico-piv-tool -a generate -s 9c -A ED25519 --pin-policy=always --touch-policy=always -o pub.pem
   ```

2. Read the slot metadata back and check that both policies took, before enrolling:

   ```
   ykman piv keys info 9c
   ```

   It shows the PIN policy and the touch policy. A FIDO2 PIN or touch setting on the same device does not
   carry over to PIV.
3. Export only the public half, then enroll it and add the printed entry to the operator's key set:

   ```
   ykman piv keys export 9c pub.pem
   npm run release -- enroll --public pub.pem --not-before <t> --not-after <t>
   ```

4. Sign the payload (PIN, then touch):

   ```
   yubico-piv-tool -a verify-pin -a sign -s 9c -A ED25519 -i payload.bin -o payload.sig
   ```

5. The first time, check it on the device:

   ```
   openssl pkeyutl -verify -pubin -inkey pub.pem -rawin -in payload.bin -sigfile payload.sig
   ```

   `release attach` itself refuses anything that is not a pure Ed25519 signature over the payload.

### Which signing paths verify

A release signature is pure Ed25519 (RFC 8032): 64 raw bytes over the payload.

- **Verifies, proven in CI:** `openssl pkeyutl -sign -inkey key.pem -rawin -in payload.bin -out payload.sig`
  (OpenSSL 3; `-rawin` is required for Ed25519).
- **Verifies, confirmed by the operator:** the YubiKey PIV path above. By its source, yubico-piv-tool signs the
  raw file with no hash or wrapping. The operator confirms it on the device, and `attach` is the confirmation.
- **Does not verify:** a FIDO2 `sk-ssh-ed25519` key (it signs a structure with an application hash, flags and a
  counter); an OpenPGP card under `gpg` (it signs OpenPGP's hash structure); `ssh-keygen -Y sign` (SSHSIG wraps
  the message; CI proves it is refused).

A FIDO2-only device cannot be a release signer or a backup signer.

### Losing the signing key (RI-31)

The order matters:

1. Enroll the new key's `kid`.
2. Re-sign the current release under it (`payload`, then `attach`).
3. Deploy the new key set and the re-signed block.
4. Only then remove the lost `kid`.

Removing it first makes every node that restarts refuse start until the re-signed release arrives.

A key stolen with its PIN is the exception: remove its `kid` at once. Nodes that restart refuse start until the
re-signed release arrives. That is the safe failure. A key-set change never stops a running node, because the
check runs at start only. A backup signer is one more enrolled public key, with no code change.

A key's window ending within 14 days writes a `release-key-expiring` audit row, and the health route's
`keyWindowEndsSoon` says so (RI-26). Re-sign before the window ends. After the end, the next start is refused
`out-of-window`.

License: Apache-2.0 for the code in this repository. The standard is licensed separately.

---

This README points; it does not define. Invariants, rulings, and sequencing each live in exactly one
document above, and a copy here would be a fourth place for the same fact to drift.
