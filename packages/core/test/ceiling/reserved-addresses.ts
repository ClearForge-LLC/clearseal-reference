// The webhook guard's red-proof addresses (CSR-WO-2003 APR-30), in a file of their own so the leak gate's
// tree-level allow entries cover these and nothing else (CSR-WO-2012 §1.16): one address from each refused
// standard range, and the IPv6 documentation prefix as the one public address. None is a deployment's.

/** One address from each range the guard refuses, in several spellings. */
export const REFUSED_ADDRESSES: readonly string[] = ["10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.100.100.200", "127.0.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fd00:ec2::254", "ff02::1", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe", "64:ff9b::a9fe:a9fe", "64:ff9b:1::a9fe:a9fe", "2002:a9fe:a9fe::1", "::ffff:0:a9fe:a9fe", "fec0::1", "2001:0:a9fe:a9fe::1", "[::1]"];
/** The cloud metadata service's link-local address. */
export const METADATA_V4 = "169.254.169.254";
/** A private (RFC 1918) address. */
export const PRIVATE_V4 = "10.0.0.1";
/** The IPv6 documentation prefix: public as far as the guard can tell. */
export const DOCUMENTATION_V6 = "2001:db8::1";
/** A webhook URL naming the metadata service, and one naming a unique-local IPv6 address. */
export const METADATA_URL = "https://169.254.169.254/hook";
export const UNIQUE_LOCAL_URL = "https://[fd00:ec2::254]/hook";
