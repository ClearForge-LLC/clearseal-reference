// CSR-WO-2019 part B, the fourth round (release/RULES.md RI-39): the mount-layout tripwire over /proc/self/mountinfo.
// Every case is fixture text, so none needs privilege and every platform runs them: a mount that shows part of the
// release root anywhere but at its own path is found, by its root field, its source or an overlay layer; the root's own
// mount is allowed; escapes are decoded.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mountsExposingRoot, overlayLayers, parseMountinfo, unescapeMount } from "../../src/release/mounts.ts";

const R = "/srv/release";
/** The check's containment, by path, for a root at `root`. */
const insideOf = (root: string) => (p: string): boolean => p === root || p.startsWith(`${root}/`);
const BASE = ["1 0 8:1 / / rw,relatime shared:1 - ext4 /dev/sda1 rw", "22 1 0:21 / /proc rw - proc proc rw", "23 1 0:22 / /tmp rw - tmpfs tmpfs rw"];
const text = (...lines: string[]): string => [...BASE, ...lines, ""].join("\n");
const exposing = (mountinfo: string, root = R): string[] => mountsExposingRoot(mountinfo, root, insideOf(root));

void describe("the mount-layout tripwire (RI-39)", () => {
  void it("a bind of a directory inside the root, or of the root itself, elsewhere is found by the mount's root field", () => {
    assert.deepEqual(exposing(text("50 1 8:1 /srv/release/conf /mnt/out rw shared:2 - ext4 /dev/sda1 rw")), ["/mnt/out (its root /srv/release/conf, part of the release root)"]);
    assert.deepEqual(exposing(text("51 1 8:1 /srv/release /mnt/copy ro - ext4 /dev/sda1 rw")), ["/mnt/copy (the release root again at /mnt/copy)"]);
  });

  void it("a second mount of the root's own file system shows the root again, and is found", () => {
    assert.deepEqual(exposing(text("60 1 8:1 / /mnt/disk rw - ext4 /dev/sda1 rw")), ["/mnt/disk (the release root again at /mnt/disk/srv/release)"]);
    // The root is a file system of its own: a second mount of it, or of a directory in it, is found.
    const own = "70 1 8:2 / /srv/release ro - ext4 /dev/sdb1 ro";
    assert.deepEqual(exposing(text(own, "71 1 8:2 / /mnt/again ro - ext4 /dev/sdb1 ro")), ["/mnt/again (the release root again at /mnt/again)"]);
    assert.deepEqual(exposing(text(own, "72 1 8:2 /conf /mnt/conf ro - ext4 /dev/sdb1 ro")), ["/mnt/conf (its root /conf, part of the release root)"]);
    // A subvolume-style layout: the root's mount has a root field of its own, and a mount of another subvolume is not the root.
    const sub = ["80 1 0:30 /@ / rw - btrfs /dev/sdc1 rw", "81 80 0:30 /@data /data rw - btrfs /dev/sdc1 rw"];
    assert.deepEqual(mountsExposingRoot([...sub, "82 1 0:30 /@ /mnt/top rw - btrfs /dev/sdc1 rw", ""].join("\n"), "/data/op/release", insideOf("/data/op/release")), []);
    assert.deepEqual(mountsExposingRoot([...sub, "83 1 0:30 /@data/op/release/conf /mnt/b rw - btrfs /dev/sdc1 rw", ""].join("\n"), "/data/op/release", insideOf("/data/op/release")), ["/mnt/b (its root /@data/op/release/conf, part of the release root)"]);
  });

  void it("a mount whose source lies inside the root is found", () => {
    assert.deepEqual(exposing(text("90 1 7:0 / /loop ro - squashfs /srv/release/conf/image ro")), ["/loop (its source /srv/release/conf/image)"]);
  });

  void it("an overlay whose lower directories, upper directory or work directory lie inside the root is found, each layer named", () => {
    assert.deepEqual(exposing(text("100 1 0:50 / /merged rw - overlay overlay rw,lowerdir=/var/l1:/srv/release/node_modules/dep,upperdir=/var/u,workdir=/var/w")), ["/merged (its overlay layer /srv/release/node_modules/dep)"]);
    assert.deepEqual(exposing(text("101 1 0:51 / /merged2 rw - overlay overlay rw,lowerdir=/var/l1,upperdir=/srv/release/conf,workdir=/var/w")), ["/merged2 (its overlay layer /srv/release/conf)"]);
    assert.deepEqual(exposing(text("102 1 0:52 / /merged3 rw - overlay overlay rw,lowerdir=/var/l1,upperdir=/var/u,workdir=/srv/release/w")), ["/merged3 (its overlay layer /srv/release/w)"]);
    // The single-layer options of newer kernels, each one directory.
    assert.deepEqual(exposing(text("104 1 0:54 / /merged4 rw - overlay overlay rw,lowerdir+=/var/l1,lowerdir+=/srv/release/a,datadir+=/srv/release/d,upperdir=/var/u,workdir=/var/w")), ["/merged4 (its overlay layer /srv/release/a, its overlay layer /srv/release/d)"]);
    // At the root's own path too: an overlay mounted over the root with a layer inside it is not the root's own mount.
    assert.deepEqual(exposing(text("103 1 0:53 / /srv/release ro - overlay overlay ro,lowerdir=/srv/release/conf:/var/l2")), ["/srv/release (its overlay layer /srv/release/conf)"]);
  });

  void it("escaped characters are decoded, in the mount's fields and in an overlay's layers", () => {
    assert.equal(unescapeMount("/a\\040b\\011c\\012d\\134e"), "/a b\tc\nd\\e");
    const spaced = "/srv/release root";
    assert.deepEqual(exposing(text("110 1 8:1 /srv/release\\040root/conf /mnt/spaced rw - ext4 /dev/sda1 rw"), spaced), ["/mnt/spaced (its root /srv/release root/conf, part of the release root)"]);
    assert.deepEqual(overlayLayers("rw,lowerdir=/x\\054y,upperdir=/u\\040v,workdir=/w"), ["/x,y", "/u v", "/w"], "a comma and a space in a name");
  });

  void it("a colon escaped in a lower directory's name is part of the name, not a separator", () => {
    assert.deepEqual(overlayLayers("rw,lowerdir=/a\\134:b:/c,upperdir=/u,workdir=/w,xino=off"), ["/a:b", "/c", "/u", "/w"]);
  });

  void it("the root's own mount is allowed, as the sample unit's read-only path makes it, and so is every mount that reaches nothing inside the root", () => {
    // ReadOnlyPaths= binds the root read-only onto its own path; a read-only bind of a directory at its own path is the same.
    const unit = mountsExposingRoot(text("300 1 8:1 /opt/clearseal/release /opt/clearseal/release ro,relatime shared:9 - ext4 /dev/sda1 rw", "301 300 8:1 /opt/clearseal/release/conf /opt/clearseal/release/conf ro - ext4 /dev/sda1 rw"), "/opt/clearseal/release", insideOf("/opt/clearseal/release"));
    assert.deepEqual(unit, []);
    assert.deepEqual(exposing(text("310 1 8:1 /var/lib/data /srv/data rw - ext4 /dev/sda1 rw", "311 1 0:60 / /merged rw - overlay overlay rw,lowerdir=/var/l1,upperdir=/var/u,workdir=/var/w")), []);
    assert.equal(parseMountinfo(text("not a mountinfo line")).length, BASE.length, "a line without its fields is skipped");
  });
});
