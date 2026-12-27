// The edition's configuration schema, and the settings its definitions are built from (CSR-WO-3000 §1; node/RULES.md
// NODE-1, the first run's F4).
//
// ClearSeal clauses it serves:
// - N4, fail closed at start: a variable outside the schema, an unknown HOSTLINUX_ variable, or a unit list that names
//   a unit twice refuses start. A unit outside the canonical form's unit grammar (A14) is refused by the core when the
//   definitions are canonicalized, also at start.
// - N2: the root and the unit lists are part of the pinned contract. The core calls `definitions(settings)` once,
//   before the pin gate hashes anything, so a definition the settings built is the one pinned, and a settings change
//   that changes a definition is drift (start refused under PIN_STRICT).
// - Architecture §3.1: configuration is data with a schema, never code. The edition reads no environment: the core
//   hands it its own validated variables.

/** Where the fenced files live unless the operator says otherwise (and re-pins). */
export const DEFAULT_ROOT = "/srv/clearseal/host-linux/files";

/** A unit list as far as this schema checks it: the characters the canonical form's unit grammar allows, and commas.
 *  One flat pattern, since the core's validator refuses a pattern that nests a quantifier; `unitList` checks the rest.
 *  The grammar itself (one `.service` unit, A14) is the core's, applied to every `svc:` entry. */
const UNIT_LIST = "^[A-Za-z0-9:_.\\\\@,-]+$";
/** At most this many units in a list. */
export const MAX_UNITS = 64;

export const configSchema = {
  title: "ClearSeal Linux host edition configuration",
  type: "object",
  "x-clearseal-env-prefix": "HOSTLINUX_",
  properties: {
    HOSTLINUX_RESOURCE_URL: { type: "string", pattern: "^https?://[^\\s]+$", "x-clearseal-setting": "resource-url", description: "The protected-resource URL named in every 401 and the metadata document. Required." },
    HOSTLINUX_HOST: { type: "string", pattern: "^[A-Za-z0-9.:-]{1,253}$", "x-clearseal-setting": "host", default: "127.0.0.1", description: "The address to bind." },
    HOSTLINUX_PORT: { type: "string", pattern: "^[0-9]{1,5}$", "x-clearseal-setting": "port", default: "3040", description: "The port to bind; 0 picks a free one." },
    HOSTLINUX_ROOT: { type: "string", pattern: "^/[^\\u0000-\\u001f\\u007f]{1,1023}$", default: DEFAULT_ROOT, description: "The one directory file.read, file.create and dir.list are fenced to: absolute and canonical (the core refuses another form), with no control character, and never in /proc, /sys or /dev." },
    HOSTLINUX_UNITS: { type: "string", pattern: UNIT_LIST, maxLength: 16383, description: "The systemd units service.status and service.journal may name, separated by commas, such as web.service,db.service. Unset: neither tool is defined." },
    HOSTLINUX_RESTART_UNITS: { type: "string", pattern: UNIT_LIST, maxLength: 16383, description: "The systemd units service.restart may restart, separated by commas: its containment domain. Unset: the tool is not defined." },
  },
  required: ["HOSTLINUX_RESOURCE_URL"],
  additionalProperties: false,
};

/** What the definitions are built from. */
export interface HostSettings {
  readonly root: string;
  readonly units: readonly string[];
  readonly restartUnits: readonly string[];
}

/** A unit list's names: none when unset. Refused when a name is empty, longer than 255 characters or there twice, or
 *  the list is longer than MAX_UNITS, since such a list is not one the operator meant to pin. */
export function unitList(value: string | undefined, variable: string): string[] {
  if (value === undefined || value === "") return [];
  const names = value.split(",");
  if (names.length > MAX_UNITS) throw new Error(`${variable} names more than ${String(MAX_UNITS)} units`);
  const seen = new Map<string, true>();
  for (const name of names) {
    if (name === "" || name.length > 255) throw new Error(`${variable} has an empty name or one longer than 255 characters`);
    if (seen.has(name)) throw new Error(`${variable} names ${name} twice`);
    seen.set(name, true);
  }
  return names;
}

/** The kernel's own file systems: a root in one of them would hand the file tools what the `/proc` tools are fenced
 *  from, such as every process's environment (`/proc/<pid>/environ`). */
const KERNEL_ROOT = /^\/(?:proc|sys|dev)(?:\/|$)/;

/** Characters a person reading the root would not see as written: control (C0, DEL, C1), format (bidirectional
 *  controls among them) and the line and paragraph separators. The schema's pattern refuses C0 and DEL. */
// R2 Info I1: also the default-ignorable code points, U+2800 (a blank braille cell), and every space but U+0020.
// CSR-WO-3006 I4: an edition imports only types from the core (N1), so this is the edition's own pattern; a test holds
// it to the core's shared definition (UNSEEN_CLASS), every code point of which it refuses. CSR-WO-3006 R1: also the
// fillers and blank glyphs that definition names (U+2800 already here), and private-use, unassigned and lone
// surrogate code points.
const UNSEEN = /(?! )[\p{Cc}\p{Cf}\p{Z}\p{Default_Ignorable_Code_Point}\p{Cs}\p{Co}\p{Cn}\u{16FE4}\uA8F9\u{10AF6}\u{1144E}\u{11945}\u{11C44}\u{11C45}\u{11F48}\u{2800}\uFFFC\u{13441}\u{13442}\u{1D159}]/u;

/** The fenced root: refused in a kernel file system by its spelling here, and by its real path in the core's cage
 *  (containment/RULES.md CNT-17: a link into one is refused at start); refused with a character a reader would not see
 *  (R1, Info), since the root is what the operator reviews and pins. */
export function rootOf(value: string | undefined): string {
  const root = value ?? DEFAULT_ROOT;
  if (KERNEL_ROOT.test(root)) throw new Error(`HOSTLINUX_ROOT may not be in /proc, /sys or /dev: ${root}`);
  const unseen = UNSEEN.exec(root);
  if (unseen !== null) throw new Error(`HOSTLINUX_ROOT holds U+${(unseen[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}, a control, format, separator or invisible character: name the directory in characters a reader sees`);
  return root;
}

/** The settings, from the edition's own validated variables (the core validated them against the schema above). */
export function settingsOf(settings: Readonly<Record<string, string>>): HostSettings {
  return {
    root: rootOf(settings["HOSTLINUX_ROOT"]),
    units: unitList(settings["HOSTLINUX_UNITS"], "HOSTLINUX_UNITS"),
    restartUnits: unitList(settings["HOSTLINUX_RESTART_UNITS"], "HOSTLINUX_RESTART_UNITS"),
  };
}
