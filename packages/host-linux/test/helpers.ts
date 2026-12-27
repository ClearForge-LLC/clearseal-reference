// Test helpers for the Linux host edition: temporary roots, a cage built from a tool's own pinned domain, a direct
// handler call, and stub systemd programs. No test here shows, restarts or reads a real unit: every service call goes
// to the stubs below, run by the core's own binding (FEEDBACK §0.6).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";

import { type Cage, cagePolicy, RecordingCage, type Reach, withService } from "../../core/src/containment/cage.ts";
import { parseDomain } from "../../core/src/containment/domain.ts";
import { SystemdBinding, systemdService, SystemdUnavailable } from "../../core/src/containment/systemd.ts";
import type { PinnableTool } from "../../core/src/pinning/manifest.ts";
import type { CallContext } from "../../core/src/transport/registry.ts";
import { scratchBase } from "../../core/test/fixtures/tmp.ts";

/** Directories a test made, removed by `removeMade`. */
const made: string[] = [];

/** A fresh fenced root, as a POSIX path (the `fs:` grammar is POSIX-only), with an `outside` directory beside it. */
export function freshRoot(): { root: string; outside: string } {
  const base = `${scratchBase()}/clearseal-host-linux-${randomBytes(6).toString("hex")}`;
  mkdirSync(`${base}/root`, { recursive: true });
  mkdirSync(`${base}/outside`, { recursive: true });
  made.push(base);
  return { root: `${base}/root`, outside: `${base}/outside` };
}

export function removeMade(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** A tool by name. */
export function toolNamed(tools: readonly PinnableTool[], name: string): PinnableTool {
  const tool = tools.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  return tool;
}

/** A cage built from the tool's own pinned domain and class, as a node builds one for a call. */
export function cageFor(tool: PinnableTool, service?: SystemdBinding): RecordingCage {
  const domain = parseDomain(tool.capability.containment_domain);
  const policy = cagePolicy(tool.capability.capability_class);
  const effects = service === undefined ? undefined : withService(systemdService(service, policy, domain.services));
  return new RecordingCage(domain, effects, undefined, undefined, policy);
}

/** Calls a tool's handler directly with a cage, as dispatch would after validating the arguments. */
export async function call(tool: PinnableTool, args: Record<string, unknown>, cage: Cage = cageFor(tool)): Promise<{ text: string; isError: boolean; reaches: readonly Reach[] }> {
  const ctx = { principal: { subject: "test", clientId: "test" }, signal: new AbortController().signal, protocolVersion: "2026-07-28", clientCapabilities: {}, cage } as unknown as CallContext;
  const result = (await tool.handler(args, ctx)) as unknown as { content: { text: string }[]; isError?: boolean };
  return { text: result.content.map((c) => c.text).join(""), isError: result.isError === true, reaches: cage.reached() };
}

/** The data a tool answered. */
export const dataOf = <T>(r: { text: string }): T => JSON.parse(r.text) as T;

// The stub systemctl and journalctl: each logs its argument vector beside itself, then answers by the unit. No PATH
// reaches them (the binding's child environment is LANG=C alone), so they use shell builtins and absolute paths only.
const SYSTEMCTL = `#!/bin/sh
d=\${0%/*}
{ for a in "$@"; do printf '%s\\n' "$a"; done; printf '%s\\n' '--end--'; } >> "$d/argv.log"
for last in "$@"; do :; done
case "$1" in
restart)
  case "$last" in
    slow.service) exec /bin/sleep 5 ;;
    flaky.service) : > "$d/flaky.restarted" ;;
    broken.service) printf 'Job for broken.service failed because the control process exited with error code.\\n' >&2; exit 1 ;;
    declined.service) printf 'Failed to restart declined.service: Unit declined.service is masked.\\n' >&2; exit 1 ;;
    absent.service) printf 'Failed to restart absent.service: Unit absent.service not found.\\n' >&2; exit 5 ;;
    denied.service) printf 'Failed to restart denied.service: Access denied\\n' >&2; exit 1 ;;
    interactive.service) printf 'Failed to restart interactive.service: Interactive authentication required.\\n' >&2; exit 1 ;;
    asked.service) printf 'Failed to restart asked.service: Access denied as the requested operation requires interactive authentication. However, interactive authentication has not been enabled by the calling program.\\n' >&2; exit 1 ;;
    reset.service) printf 'Failed to restart reset.service: Connection reset by peer\\n' >&2; exit 1 ;;
    terminated.service) printf 'Failed to restart terminated.service: Connection terminated\\n' >&2; exit 1 ;;
    left.service) printf 'Failed to restart left.service: Message recipient disconnected from message bus without replying\\n' >&2; exit 1 ;;
    timedout.service) printf 'Failed to restart timedout.service: Connection timed out\\n' >&2; exit 1 ;;
    near.service) printf 'Failed to restart near.service: Access denied, then the reply was lost\\n' >&2; exit 1 ;;
    waited.service) printf 'Failed to wait for response: Connection reset by peer\\n' >&2; exit 1 ;;
    nobus.service) printf 'Failed to connect to system scope bus via local transport: Connection refused\\n' >&2; exit 1 ;;
    oldbus.service) printf 'Failed to connect to bus: No such file or directory\\n' >&2; exit 1 ;;
    canceled.service) printf 'Job for canceled.service canceled.\\n' >&2; exit 1 ;;
    jobtimeout.service) printf 'Job for jobtimeout.service timed out.\\n' >&2; exit 1 ;;
    collected.service) printf 'Queued job for collected.service was garbage collected.\\n' >&2; exit 1 ;;
    depfailed.service) printf "A dependency job for depfailed.service failed. See 'journalctl -xe' for details.\\n" >&2; exit 1 ;;
    killed.service) kill -9 $$ ;;
  esac
  ;;
show)
  case "$last" in
    alias.service) printf 'Id=other.service\\nLoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=7\\n'; exit 0 ;;
    flaky.service) [ -e "$d/flaky.restarted" ] && exit 1 ;;
    hung.service) exec /bin/sleep 5 ;;
  esac
  printf 'Id=%s\\nLoadState=loaded\\nActiveState=active\\nSubState=running\\nMainPID=4242\\n' "$last"
  ;;
esac
`;
const JOURNALCTL = `#!/bin/sh
d=\${0%/*}
{ for a in "$@"; do printf '%s\\n' "$a"; done; printf '%s\\n' '--end--'; } >> "$d/argv.log"
case "$1" in
  --unit=big.service) n=\${2#--lines=}; i=0; while [ $i -lt $n ]; do printf '2026-12-23T10:00:00+00:00 host big[1]: %0250d\\n' $i; i=$((i+1)); done; exit 0 ;;
  --unit=huge.service) n=\${2#--lines=}; i=0; while [ $i -lt $n ]; do printf '2026-12-23T10:00:00+00:00 host huge[1]: %01100d\\n' $i; i=$((i+1)); done; exit 0 ;;
esac
printf '2026-12-23T10:00:00+00:00 host web[1]: one\\n2026-12-23T10:00:01+00:00 host web[1]: two\\n'
`;

/** The clock the stub binding computes the journal's start from. */
export const NOW = 1_800_000_000_000;

/** A stub pair under the home directory (the binding refuses a program in a directory another user may write), and
 *  the argument vectors each received, in order. */
export function stubSystemd(timeoutMs?: Partial<Record<"show" | "restart" | "journal", number>>): { binding: SystemdBinding; argv: () => string[][] } {
  const dir = mkdtempSync(join(homedir(), ".clearseal-host-linux-test-"));
  made.push(dir);
  chmodSync(dir, 0o755);
  const programs = { systemctl: join(dir, "systemctl"), journalctl: join(dir, "journalctl") };
  writeFileSync(programs.systemctl, SYSTEMCTL, { mode: 0o755 });
  writeFileSync(programs.journalctl, JOURNALCTL, { mode: 0o755 });
  chmodSync(programs.systemctl, 0o755);
  chmodSync(programs.journalctl, 0o755);
  const uid = typeof process.getuid === "function" ? process.getuid() : -1;
  const binding = SystemdBinding.open({ programs, owner: uid, now: () => NOW, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  const argv = (): string[][] => {
    const log = join(dir, "argv.log");
    if (!existsSync(log)) return [];
    const calls: string[][] = [];
    let cur: string[] = [];
    for (const line of readFileSync(log, "utf8").split("\n").slice(0, -1)) {
      if (line === "--end--") {
        calls.push(cur);
        cur = [];
      } else cur.push(line);
    }
    return calls;
  };
  return { binding, argv };
}

/** SYS-2's refusal: no service manager the binding knows, or systemd not running. */
const SYS2 = /no service manager the binding knows on|systemd is not the running service manager/;

/** Whether the core's binding serves on this host at all, by its own start checks: it checks the platform and the
 *  service manager before any program, so a program refused for its path means both passed. Where it does not (no
 *  systemd: Windows, macOS), each service test asserts the binding's refusal instead (SYS-2), as the core's own do. */
export const SERVES = ((): boolean => {
  try {
    SystemdBinding.open({ programs: { systemctl: "systemctl", journalctl: "journalctl" } });
  } catch (err) {
    if (err instanceof SystemdUnavailable && /not an absolute, normalized path/.test(err.message)) return true;
    if (err instanceof SystemdUnavailable && SYS2.test(err.message)) return false;
    throw err;
  }
  throw new Error("the binding opened relative program paths");
})();

/** Where the binding cannot serve, what each service test asserts instead: SYS-2's refusal, so no test returns early
 *  without an assertion. */
export function refusedHere(): void {
  assert.throws(() => SystemdBinding.open(), (e: unknown) => e instanceof SystemdUnavailable && SYS2.test(e.message));
  console.log(`HOSTLINUX here: the systemd binding refuses (SYS-2) on ${process.platform}`);
}
