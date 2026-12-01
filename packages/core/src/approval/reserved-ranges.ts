// The reserved address ranges the webhook guard refuses (CSR-WO-2003 APR-30), in a file of their own so the
// leak gate's tree-level allow entries for standard ranges cover this table and nothing else (CSR-WO-2012
// §1.16). Every entry is a standard range named by number, not a deployment's address.

/** IPv4: not public unicast. */
export const IPV4_RESERVED: readonly (readonly [string, number])[] = [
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
];

/** IPv6: not public unicast, and the spellings that embed an IPv4 address. */
export const IPV6_RESERVED: readonly (readonly [string, number])[] = [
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
];
