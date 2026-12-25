// CSR-WO-3002 part B: the cage fixture's client, without a service manager. Each control of test/cage/client.ts
// (CAGE-1 to CAGE-6) refuses here, by name, against facts or a local socket the test makes; each has a deletion row.
// The kernel's side, the cage itself, is cage-real.test.ts, which runs only where the CI job installed the units.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { after, describe, it } from "node:test";

import { CageRefusal, exchange, judgeReadBack, judgeSocket, judgeUnits, preflight, readFrame, type SocketFacts, type UnitFacts } from "./cage/client.ts";
import type { ReadBack } from "./cage/program.ts";

const NODE_UID = 1001;
const ROOT_DIR = { isDirectory: true, uid: 0, mode: 0o40755 };
const OWN_SOCKET: SocketFacts = { socket: { isSocket: true, uid: NODE_UID, mode: 0o140600 }, dir: ROOT_DIR };
const CAGED: ReadBack = { namespaces: { net: "own", mnt: "own", pid: "own", user: "own", ipc: "own", uts: "own", cgroup: "own" }, noNewPrivs: "1", seccomp: "2", capBnd: "0000000000000000", uid: 61234 };
const SHIPPED = "[Service]\nExecStart=/fixed\n";
const unit = (over: Partial<UnitFacts> = {}): UnitFacts => ({ name: "clearseal-cage.service", installedText: SHIPPED, shippedText: SHIPPED, fragmentPath: "/etc/systemd/system/clearseal-cage.service", dropInPaths: "", loadState: "loaded", needDaemonReload: "no", ...over });
const DROP_IN = "[Socket]\nSocketUser=node\n";
const units = (u: UnitFacts[], dropIn: string = DROP_IN): string[] => judgeUnits(u, (n) => `/etc/systemd/system/${n}`, "node", dropIn);
const frame = (o: unknown): Buffer => Buffer.from(`${JSON.stringify(o)}\n`);

void describe("CSR-WO-3002 part B: the cage fixture's client fails closed", () => {
  void it("CAGE-1: a socket that is absent, not a socket, another user's, not mode 600, or in a directory others write is refused by name", () => {
    assert.deepEqual(judgeSocket(OWN_SOCKET, NODE_UID), []);
    assert.match(judgeSocket({ socket: "absent", dir: ROOT_DIR }, NODE_UID).join(), /is absent: clearseal-cage\.socket is not installed or not started/);
    assert.match(judgeSocket({ ...OWN_SOCKET, socket: { isSocket: false, uid: NODE_UID, mode: 0o100600 } }, NODE_UID).join(), /is not a socket/);
    assert.match(judgeSocket({ ...OWN_SOCKET, socket: { isSocket: true, uid: 0, mode: 0o140600 } }, NODE_UID).join(), /owned by uid 0, not the node's \(1001\)/);
    assert.match(judgeSocket({ ...OWN_SOCKET, socket: { isSocket: true, uid: NODE_UID, mode: 0o140666 } }, NODE_UID).join(), /has mode 666, not 600/);
    assert.match(judgeSocket({ ...OWN_SOCKET, dir: { isDirectory: true, uid: 0, mode: 0o41777 } }, NODE_UID).join(), /directory only root may write/);
    assert.match(judgeSocket({ ...OWN_SOCKET, dir: { isDirectory: true, uid: NODE_UID, mode: 0o40755 } }, NODE_UID).join(), /directory only root may write/);
  });

  void it("CAGE-1: on a host without the fixture the client refuses before it asks the service manager anything", () => {
    assert.throws(() => preflight(), (e: unknown) => e instanceof CageRefusal && /the cage is not available: the cage's socket \/run\/clearseal-cage\.sock is absent/.test(e.message));
  });

  void it("CAGE-2: units that are absent, differ from the shipped files, load from elsewhere or carry a drop-in are refused by name", () => {
    assert.deepEqual(units([unit()]), []);
    assert.match(units([unit({ installedText: "absent" })]).join(), /clearseal-cage\.service is not installed/);
    assert.match(units([unit({ installedText: `${SHIPPED}PrivateNetwork=no\n` })]).join(), /differs from the shipped file/);
    assert.match(units([unit({ loadState: "masked" })]).join(), /is not loaded \(LoadState=masked\)/);
    assert.match(units([unit({ needDaemonReload: "yes" })]).join(), /changed on disk since the service manager loaded it/);
    const file = { path: "/usr/local/libexec/clearseal-cage/node", isLink: false, uid: 0, mode: 0o100755 };
    assert.deepEqual(judgeUnits([unit()], (n) => `/etc/systemd/system/${n}`, "node", DROP_IN, [file]), []);
    for (const bad of [{ ...file, isLink: true }, { ...file, uid: NODE_UID }, { ...file, mode: 0o100775 }, { ...file, mode: 0o100757 }]) assert.match(judgeUnits([unit()], (n) => `/etc/systemd/system/${n}`, "node", DROP_IN, [bad]).join(), /is not root's alone/);
    assert.match(units([unit({ fragmentPath: "/run/systemd/system/clearseal-cage.service" })]).join(), /is loaded from \/run\/systemd\/system\/clearseal-cage\.service, not/);
    assert.match(units([unit({ dropInPaths: "/run/systemd/system/clearseal-cage.service.d/x.conf" })]).join(), /has a drop-in, \/run\/systemd\/system\/clearseal-cage\.service\.d\/x\.conf/);
    const socket = unit({ name: "clearseal-cage.socket", fragmentPath: "/etc/systemd/system/clearseal-cage.socket", dropInPaths: "/etc/systemd/system/clearseal-cage.socket.d/user.conf" });
    assert.deepEqual(units([socket]), [], "the socket's one drop-in, the install's SocketUser, is allowed");
    assert.match(units([{ ...socket, dropInPaths: `${socket.dropInPaths} /etc/systemd/system/clearseal-cage.socket.d/z.conf` }]).join(), /has a drop-in, .*z\.conf/);
    assert.match(units([socket], `${DROP_IN}SocketMode=0666\n`).join(), /is not exactly SocketUser=node/);
    assert.match(units([socket], "absent").join(), /is not exactly SocketUser=node/);
  });

  void it("CAGE-3: a close with no completion frame, a frame cut short, a line after it or a line that is not one is a refusal", () => {
    assert.deepEqual(readFrame(frame({ done: true, readBack: CAGED, report: { a: 1 } })), { readBack: CAGED, report: { a: 1 } });
    const refused = (b: Buffer, re: RegExp): void => assert.throws(() => readFrame(b), (e: unknown) => e instanceof CageRefusal && re.test(e.message));
    refused(Buffer.alloc(0), /closed without its completion frame/);
    refused(Buffer.from('{"done":true'), /cut short/);
    refused(Buffer.concat([frame({ done: true, readBack: CAGED, report: {} }), Buffer.from("x")]), /something after its completion frame/);
    refused(Buffer.from("not json\n"), /not JSON/);
    refused(frame({ held: true }), /not a completion frame/);
    refused(frame({ done: false, readBack: CAGED, report: {} }), /not a completion frame/);
    refused(frame({ done: true, report: {} }), /not a completion frame/);
  });

  void it("CAGE-6: a read-back with a host namespace, privileges left, no filter, a capability or the node's uid is refused by name", () => {
    assert.deepEqual(judgeReadBack(CAGED, NODE_UID), []);
    for (const k of ["net", "mnt", "pid", "user", "ipc"] as const) assert.match(judgeReadBack({ ...CAGED, namespaces: { ...CAGED.namespaces, [k]: "host" } }, NODE_UID).join(), new RegExp(`the host's ${k} namespace`));
    assert.match(judgeReadBack({ ...CAGED, noNewPrivs: "0" }, NODE_UID).join(), /NoNewPrivs 0/);
    assert.match(judgeReadBack({ ...CAGED, seccomp: "0" }, NODE_UID).join(), /no seccomp filter/);
    assert.match(judgeReadBack({ ...CAGED, capBnd: "000001ffffffffff" }, NODE_UID).join(), /capability bounding set/);
    assert.match(judgeReadBack({ ...CAGED, uid: NODE_UID }, NODE_UID).join(), /uid was 1001, not one of its own/);
    assert.match(judgeReadBack({ ...CAGED, uid: 0 }, NODE_UID).join(), /uid was 0/);
    for (const bad of [{ ...CAGED, capBnd: 0 }, { ...CAGED, uid: undefined }, { ...CAGED, uid: "61234" }, { ...CAGED, namespaces: undefined }, { ...CAGED, namespaces: { ...CAGED.namespaces, user: 1 } }, null]) assert.deepEqual(judgeReadBack(bad as unknown as ReadBack, NODE_UID), ["the run's read-back is not well formed"]);
  });

  void describe("the exchange", () => {
    const dir = mkdtempSync(join(tmpdir(), "clearseal-cage-test-"));
    const path = process.platform === "win32" ? `\\\\.\\pipe\\clearseal-cage-test-${String(process.pid)}` : join(dir, "s.sock");
    let server: Server | undefined;
    const conns = new Set<Socket>();
    const stop = (): void => { server?.close(); for (const c of conns) c.destroy(); conns.clear(); };
    const serve = (onConn: (c: Socket) => void): Promise<void> =>
      new Promise((resolve) => {
        stop();
        server = createServer((c) => { conns.add(c); c.on("error", () => { /* the client destroys it */ }); onConn(c); c.resume(); });
        server.listen(path, resolve);
      });
    after(() => { stop(); rmSync(dir, { recursive: true, force: true }); });

    void it("the exchange answers what the run sent before it closed", async () => {
      await serve((c) => c.once("data", () => c.end("answer\n")));
      assert.equal((await exchange(path, "q")).toString(), "answer\n");
    });

    void it("CAGE-4: a run that sends more than the cap is refused and its connection destroyed", async () => {
      let closed = false;
      await serve((c) => { c.on("close", () => { closed = true; }); c.write(Buffer.alloc(4096, 1)); });
      await assert.rejects(exchange(path, "q", { capBytes: 1024, timeoutMs: 10_000 }), (e: unknown) => e instanceof CageRefusal && /sent more than 1024 bytes/.test(e.message));
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(closed, "the connection was destroyed");
    });

    void it("CAGE-5: a run that does not finish within the timeout is refused and its connection destroyed", async () => {
      let closed = false;
      await serve((c) => { c.on("close", () => { closed = true; }); });
      const hung = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the exchange was still waiting after 3 s")), 3000).unref());
      await assert.rejects(Promise.race([exchange(path, "q", { capBytes: 1024, timeoutMs: 300 }), hung]), (e: unknown) => e instanceof CageRefusal && /did not finish within 300 ms/.test(e.message));
      await new Promise((r) => setTimeout(r, 200));
      assert.ok(closed, "the connection was destroyed");
    });

    void it("a socket nobody listens on is a refusal naming the error", async () => {
      stop();
      server = undefined;
      await assert.rejects(exchange(process.platform === "win32" ? `${path}-nobody` : join(dir, "nobody.sock"), "q"), (e: unknown) => e instanceof CageRefusal && /refused the connection \((?:ENOENT|ECONNREFUSED)\)/.test(e.message));
    });
  });
});
