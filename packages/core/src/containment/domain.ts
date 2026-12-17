// The containment domain model (CSR-WO-1002 §1.1, architecture §3.1). A tool's containment_domain
// is a pinned, hashed set of the sinks it may reach, or null for "nothing outside the process".
// Each entry has one of three schemes:
//   fs:<absolute path>    a root: that path and everything under it
//   host:<name>[:port]    a network peer, by name (never an address); without a port, any port
//   svc:<unit>            one systemd service, by the canonical form's unit-name grammar (A14, version 3),
//                         reached only through the core's own binding (containment/systemd.ts)
// A domain is frozen to its leaves (R1): its arrays and its host entries, and the shared empty domain too, so no code
// holding one (an edition imports this module) can add a sink to it.
// An entry that is malformed or not in its canonical spelling is refused, never fixed: fixing it
// would make the served domain differ from the hashed one. The set itself arrives sorted and
// deduplicated by the canonical form (A7); a list that is not is refused here too.

import { isUnitName } from "../pinning/canonical.ts";
import { appendOwn, freezeOwn, sliceOwn } from "./own.ts";

export class DomainError extends Error {
  override name = "DomainError";
}

export interface HostSink {
  host: string;
  /** Undefined: any port. */
  port: number | undefined;
}

export interface Domain {
  /** The entries exactly as pinned. */
  readonly entries: readonly string[];
  readonly fs: readonly string[];
  readonly hosts: readonly HostSink[];
  readonly services: readonly string[];
}

export const EMPTY_DOMAIN: Domain = freezeOwn({ entries: freezeOwn([]), fs: freezeOwn([]), hosts: freezeOwn([]), services: freezeOwn([]) });

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PORT = /^[1-9][0-9]{0,4}$/;

/** A canonical absolute path: rooted, no empty, "." or ".." segment, no trailing slash, no NUL or
 *  backslash. The root "/" itself is refused: the whole file system is not a bound. */
function parseFs(entry: string, path: string): string {
  if (!path.startsWith("/")) throw new DomainError(`"${entry}": an fs: root must be an absolute path`);
  if (path === "/") throw new DomainError(`"${entry}": the whole file system is not a containment domain`);
  if (path.includes("\u0000") || path.includes("\\")) throw new DomainError(`"${entry}": an fs: root may not contain NUL or a backslash`);
  for (const segment of path.slice(1).split("/")) {
    if (segment === "" || segment === "." || segment === "..") throw new DomainError(`"${entry}": an fs: root must be normalized (no empty, "." or ".." segment, no trailing slash)`);
  }
  return path;
}

/** A host by name: lower-case LDH labels, no trailing dot, no scheme, path or userinfo, and not an
 *  address literal (the cage matches names, never addresses). An optional port, 1–65535, with no
 *  leading zero. */
function parseHost(entry: string, rest: string): HostSink {
  const colon = rest.lastIndexOf(":");
  const name = colon < 0 ? rest : rest.slice(0, colon);
  const portText = colon < 0 ? undefined : rest.slice(colon + 1);
  if (name.length === 0 || name.length > 253) throw new DomainError(`"${entry}": a host name is 1 to 253 characters`);
  const labels = name.split(".");
  if (!labels.every((l) => LABEL.test(l))) throw new DomainError(`"${entry}": a host is a lower-case name of letters, digits and hyphens, with no scheme, path, port syntax error or trailing dot`);
  // Names, never addresses: no hex label (0x7f000001 resolves as an address), and the last label
  // begins with a letter, so no dotted, decimal or hex address form can pass as a name.
  if (labels.some((l) => /^0x[0-9a-f]+$/.test(l)) || !/^[a-z]/.test(labels[labels.length - 1] ?? "")) throw new DomainError(`"${entry}": a host is a name, never an address literal`);
  if (portText === undefined) return freezeOwn({ host: name, port: undefined });
  if (!PORT.test(portText) || Number(portText) > 65535) throw new DomainError(`"${entry}": a port is 1 to 65535, written without a leading zero`);
  return freezeOwn({ host: name, port: Number(portText) });
}

/** Parses a pinned containment_domain. Null is the empty domain. Throws DomainError naming the
 *  first entry that is malformed or non-canonical. */
export function parseDomain(value: readonly string[] | null): Domain {
  if (value === null) return EMPTY_DOMAIN;
  for (let i = 1; i < value.length; i++) {
    const a = value[i - 1] as string;
    const b = value[i] as string;
    if (a === b) throw new DomainError(`"${b}" appears twice: the domain is not canonical (A7)`);
    if (a > b) throw new DomainError(`"${b}" is out of order: the domain is not canonical (A7)`);
  }
  // By index, appended by definition (SYS-13): the pinned list is walked as given, whatever an iterator or a
  // prototype's methods were made to be.
  const entries: string[] = [];
  const fs: string[] = [];
  const hosts: HostSink[] = [];
  const services: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const entry = value[i] as string;
    appendOwn(entries, entry);
    if (sliceOwn(entry, 0, 3) === "fs:") appendOwn(fs, parseFs(entry, sliceOwn(entry, 3)));
    else if (sliceOwn(entry, 0, 5) === "host:") appendOwn(hosts, parseHost(entry, sliceOwn(entry, 5)));
    else if (sliceOwn(entry, 0, 4) === "svc:") {
      const name = sliceOwn(entry, 4);
      if (!isUnitName(name)) throw new DomainError(`"${entry}": a service name is one systemd service by the canonical form's grammar (A14): a prefix, an optional @instance and .service, at most 255 characters, never beginning with -`);
      appendOwn(services, name);
    } else throw new DomainError(`"${entry}": an unknown scheme (fs:, host: and svc: are the three)`);
  }
  return freezeOwn({ entries: freezeOwn(entries), fs: freezeOwn(fs), hosts: freezeOwn(hosts), services: freezeOwn(services) });
}
