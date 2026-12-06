// A throwaway CA (basicConstraints CA:true, keyCertSign) and a leaf (IP SAN for the loopback address) signed by it,
// made with node:crypto and a minimal DER encoder. OIDs are numeric arcs. NOT A PRODUCT. Keys live in memory;
// the caller writes only the CA certificate (a public certificate) to a file the node can trust.
import { createSign, generateKeyPairSync, randomBytes } from "node:crypto";

const len = (n: number): Buffer => (n < 0x80 ? Buffer.from([n]) : n < 0x100 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 0xff]));
const tlv = (tag: number, body: Buffer): Buffer => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...p: Buffer[]): Buffer => tlv(0x30, Buffer.concat(p));
const set = (...p: Buffer[]): Buffer => tlv(0x31, Buffer.concat(p));
const oid = (arcs: readonly [number, number, ...number[]]): Buffer => {
  const [a, b, ...rest] = arcs;
  const bytes = [a * 40 + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Buffer.from(bytes));
};
const utf8 = (s: string): Buffer => tlv(0x0c, Buffer.from(s, "utf8"));
const time = (d: Date): Buffer => tlv(0x17, Buffer.from(`${d.toISOString().slice(2, 19).replace(/[-:T]/g, "")}Z`, "ascii"));
const SIG = seq(oid([1, 2, 840, 10045, 4, 3, 2]));
const ext = (arcs: readonly [number, number, ...number[]], critical: boolean, value: Buffer): Buffer =>
  seq(oid(arcs), ...(critical ? [tlv(0x01, Buffer.from([0xff]))] : []), tlv(0x04, value));
const pem = (der: Buffer): string => `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n").replace(/\n$/, "")}\n-----END CERTIFICATE-----\n`;

function cert(opts: { subject: Buffer; issuer: Buffer; subjectPub: Buffer; signer: ReturnType<typeof generateKeyPairSync>["privateKey"]; extensions: Buffer[] }): Buffer {
  const now = Date.now();
  const tbs = seq(
    tlv(0xa0, tlv(0x02, Buffer.from([2]))),
    tlv(0x02, Buffer.concat([Buffer.from([0x01]), randomBytes(8)])),
    SIG,
    opts.issuer,
    seq(time(new Date(now - 3_600_000)), time(new Date(now + 86_400_000))),
    opts.subject,
    opts.subjectPub,
    tlv(0xa3, seq(...opts.extensions)),
  );
  const sig = createSign("sha256").update(tbs).sign(opts.signer);
  return seq(tbs, SIG, tlv(0x03, Buffer.concat([Buffer.from([0]), sig])));
}

export interface Pki { caPem: string; keyPem: string; certPem: string }

export function makePki(): Pki {
  const cn = (s: string): Buffer => seq(set(seq(oid([2, 5, 4, 3]), utf8(`${s}-${randomBytes(6).toString("hex")}`))));
  const caKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const leafKeys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const caName = cn("dev-as-harness-ca");
  const leafName = cn("dev-as-harness-leaf");
  const caDer = cert({
    subject: caName, issuer: caName, subjectPub: caKeys.publicKey.export({ type: "spki", format: "der" }), signer: caKeys.privateKey,
    extensions: [
      ext([2, 5, 29, 19], true, seq(tlv(0x01, Buffer.from([0xff])))), // basicConstraints CA:true
      ext([2, 5, 29, 15], true, tlv(0x03, Buffer.from([0x01, 0x06]))), // keyUsage keyCertSign, cRLSign (bits 5,6)
    ],
  });
  const leafDer = cert({
    subject: leafName, issuer: caName, subjectPub: leafKeys.publicKey.export({ type: "spki", format: "der" }), signer: caKeys.privateKey,
    extensions: [
      ext([2, 5, 29, 19], true, seq()), // basicConstraints CA:false
      ext([2, 5, 29, 15], true, tlv(0x03, Buffer.from([0x07, 0x80]))), // digitalSignature
      ext([2, 5, 29, 37], false, seq(oid([1, 3, 6, 1, 5, 5, 7, 3, 1]))), // extKeyUsage serverAuth
      ext([2, 5, 29, 17], false, seq(tlv(0x87, Buffer.from([127, 0, 0, 1])))), // SAN: IP 127.0.0.1
    ],
  });
  return { caPem: pem(caDer), keyPem: leafKeys.privateKey.export({ type: "pkcs8", format: "pem" }) as string, certPem: pem(leafDer) };
}
