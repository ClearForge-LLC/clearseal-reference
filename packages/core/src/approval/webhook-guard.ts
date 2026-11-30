// The webhook's address guard (CSR-WO-2003 §1.6.1; approval/RULES.md APR-30). A notification carries a
// one-time link and code, so the webhook must not be pointed, by a mistake or by a name that resolves
// somewhere unexpected, at a link-local, cloud-metadata, loopback or private address: those reach the
// node's own network and the instance's credentials service. Refused unless the operator explicitly
// allows them (APPROVAL_WEBHOOK_ALLOW_PRIVATE=true).

import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

import { type Notification, type Notifier, NotifyError, WebhookNotifier } from "./notifier.ts";

/** Every range a webhook may not reach by default: not public unicast. */
const BLOCKED = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // shared address space (CGNAT; one cloud's metadata service is here)
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local: the cloud metadata service (169.254.169.254) among them
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, and the broadcast address
] as const)
  BLOCKED.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128], // unspecified
  ["::1", 128], // loopback
  ["fc00::", 7], // unique local: one cloud's IPv6 metadata service (fd00:ec2::254) among them
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
  ["fec0::", 10], // site-local (deprecated, still private where used)
  ["::ffff:0:0:0", 96], // IPv4-translated (RFC 2765): any embedded address
  ["64:ff9b:1::", 48], // local-use NAT64 (RFC 8215): may embed a private IPv4 address
  ["2002::", 16], // 6to4 (deprecated): embeds an IPv4 address
  ["2001::", 32], // Teredo (deprecated): embeds an IPv4 address
] as const)
  BLOCKED.addSubnet(net, prefix, "ipv6");

/**
 * The IPv4 address an IPv6 address embeds (IPv4-mapped, IPv4-compatible, or the NAT64 well-known prefix),
 * in any spelling: the address is canonicalized by the URL parser first, so `::ffff:a9fe:a9fe` and
 * `::ffff:169.254.169.254` are one address.
 */
function embeddedIpv4(address: string): string | undefined {
  let canonical: string;
  try {
    canonical = new URL(`http://[${address}]/`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return undefined;
  }
  const m = /^(?:::ffff:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (m === null) return undefined;
  const hi = parseInt(m[1] ?? "0", 16);
  const lo = parseInt(m[2] ?? "0", 16);
  return `${String(hi >> 8)}.${String(hi & 255)}.${String(lo >> 8)}.${String(lo & 255)}`;
}

/** Why an address may not receive a notification by default, or undefined when it may. */
export function blockedAddress(address: string): boolean {
  const a = address.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const v = isIP(a);
  if (v === 4) return BLOCKED.check(a, "ipv4");
  if (v === 6) {
    const four = embeddedIpv4(a);
    return four !== undefined ? BLOCKED.check(four, "ipv4") : BLOCKED.check(a, "ipv6");
  }
  return true;
}

/** True when the webhook URL's host is an address literal the guard refuses (checked at start). */
export function webhookHostBlocked(url: string): boolean {
  const host = new URL(url).hostname;
  return isIP(host.replace(/^\[|\]$/g, "")) !== 0 && blockedAddress(host);
}

/**
 * The webhook notifier behind the guard: each delivery resolves the host and refuses if any address it
 * resolves to is blocked, before anything is sent.
 */
export class GuardedWebhookNotifier implements Notifier {
  readonly #host: string;
  readonly #inner: Pick<WebhookNotifier, "deliver">;
  readonly #lookup: (host: string) => Promise<readonly string[]>;
  constructor(url: string, inner: Pick<WebhookNotifier, "deliver"> = new WebhookNotifier(url), resolve: (host: string) => Promise<readonly string[]> = async (h) => (await lookup(h, { all: true })).map((a) => a.address)) {
    this.#host = new URL(url).hostname.replace(/^\[|\]$/g, "");
    this.#inner = inner;
    this.#lookup = resolve;
  }
  async notify(n: Notification): Promise<void> {
    let addresses: readonly string[];
    try {
      addresses = isIP(this.#host) !== 0 ? [this.#host] : await this.#lookup(this.#host);
    } catch {
      throw new NotifyError("unreachable");
    }
    if (addresses.length === 0 || addresses.some(blockedAddress)) throw new NotifyError("private-address");
    // L12 (CSR-WO-2012): connect to the address that was checked, never to a second resolution of the name.
    return this.#inner.deliver(n, addresses[0]);
  }
}
