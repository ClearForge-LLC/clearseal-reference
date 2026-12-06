# Provenance: a class-5 message is signed through an isolated signer, and accepted only through three gates (CSR-WO-2004)

Architecture §5 *Message provenance*, ruled 2026-09-25: **Option A**, the field contract of
`CSR-WO-0102` §1.1 byte for byte with a pluggable payload, its three open encoding decisions closed on
the verifier side (duplicate keys, non-shortest numbers, `-0`), so the wire is unchanged and a verifier
already in the field accepts what this core signs. §5 *Key identity and rotation*: every allowlist entry
carries a `kid` and a validity window, and rotation is an append. §8 *Message provenance, three gates*:
unsigned → refused; an unlisted author → refused; a valid signature requesting an above-floor effect →
refused.

The module is carried over from `spikes/0102-envelope/` (`common.ts`, `option-a.ts`): the gates and
their order are the spike's. It is not an ingress: nothing in the transport routes a message to it.

## The wire (PV-1)

`{"envelope":{v, sender_id, origin_class, key_id, issued_at, nonce, <payload key>: {...}}, "signature":
"<standard base64 of 64 bytes>"}`. The signature is Ed25519 over

```
canonical_bytes = CONTEXT ‖ for each field in the fixed order: uint32_be(byte_length(utf8(value))) ‖ utf8(value)
CONTEXT (alert schema, 31 bytes): "ClearSeal/M6-alert-envelope/v1\x00"
fixed order: v · sender_id · origin_class · key_id · issued_at · nonce · alert.severity · alert.text
```

Integers are written in shortest decimal form; strings as given, with no normalization on either side.
A payload schema (`PayloadSchema`) supplies its key, its CONTEXT, its fields' values in order, its own
strict parse and the effect it requests; the built-in one is the alert shape. Any change to the field
list or the framing bumps CONTEXT's `v1`.

## The signer contract (PV-2)

`ProvenanceSigner = { kid, sign(bytes) }`, written against without reading this module:

- `kid` is the allowlist entry whose public key verifies what `sign` returns.
- `sign` receives `canonical_bytes` exactly and resolves to the raw 64-byte Ed25519 signature over them:
  RFC 8032 pure Ed25519, no prehash, no context string. It must not alter, hash or frame the bytes.
- It rejects rather than resolves on any failure. `signMessage` refuses anything but 64 bytes back
  (`SignerError`).
- The module never asks for, reads or holds a private key. The one implementation ships in `test/`
  (the `-0102` fixture key, a fake seed written as a byte pattern). An OS keystore, a separate process
  or hardware is a port's implementation of this interface.

## Rules

| Rule | Statement | Red-proof (`test/provenance/provenance.test.ts`) |
|---|---|---|
| PV-1 | The module signs to the committed vectors' bytes: canonical bytes and whole wire, and verifies them. | *PV-1 \<vector\>* for each of `spikes/0102-envelope/vectors/option-a.json`'s four |
| PV-2 | Signing goes through `ProvenanceSigner` only, on exactly `canonical_bytes`; a signer returning other than 64 bytes is refused; a lone surrogate is refused at serialization. | *PV-2* (three) |
| PV-3 | **Structure**, before any gate, each refusal named: `too-large` (over `MAX_WIRE_BYTES` counted in bytes, before decoding; the wire must be a `Uint8Array`, any other view a `TypeError`, CSR-WO-2012 L4); `malformed` (not strict UTF-8, a BOM, not JSON, not an object); the core's strict parser's `duplicate-key`, `depth` (over `MAX_WIRE_DEPTH`) and `lone-surrogate`; `negative-zero`, `non-shortest-number` (any number with a fraction or exponent) and `integer-range` (an integer past 2^53−1, which reads as a different integer than it spells); `unknown-field`, `unsigned`, `missing-field`; `version` (`v` not the integer 1); `sender-id`, `key-id`, `origin-class`, `issued-at`, `nonce` (each against `-0102` §1.1); the payload's own checks (`alert-shape`, `alert-unknown-field`, `alert-missing-field`, `alert-severity`, `alert-text`); `signature-encoding` (not canonical base64 of 64 bytes). | one test per check, by name; *integer-range* with a pluggable integer field |
| PV-4 | **Gate 1, signature**: the entry for `kid` (`unknown-key`), `now` inside its inclusive window (`key-window`; `notAfter` against the held clock, so a key expired by it stays expired after a step back, and `notBefore` against the raw `now`, so the held clock never makes a future key valid early, CSR-WO-2012 L1), its key Ed25519 (`key-type`; the algorithm is never taken from the message), the signature over `canonical_bytes` **recomputed from the parsed fields** (`bad-signature`), `issued_at` no more than 300 s behind the verifier's clock (`stale`) and no more than 60 s ahead (`future`), the nonce unseen (`replay`) and storable (`nonce-cache-full`). | *unknown-key*, *key-window* (both edges, and exactly at each bound), *bad-signature* (three), *stale*, *future*, *replay*, *nonce-cache-full* |
| PV-5 | **Gate 2, author**: the sender is on the channel's author list (`not-listed`) and owns the selected key (`key-not-authors`). **Gate 3, effect**: the payload's effect is one the floor ordering knows (`unknown-effect`) and at or below the channel's floor (`above-floor`). Each gate refuses with the others passing. | *not-listed*, *key-not-authors*, *above-floor*, *unknown-effect* |
| PV-6 | The allowlist is plain data `{kid, sender_id, publicKey, notBefore, notAfter}`. The key is exactly one SPKI `PUBLIC KEY` PEM block with nothing but white space around it (no second block, no private key after an empty one, no other text; CSR-WO-2012 L3) or a genuine `KeyObject`: a key-shaped plain object, which node:crypto would take as a key spec in any format, and a private key's PEM, which would load as its public half, are refused. Loading refuses a duplicate `kid` (rotation adds a `kid`), a key (compared by its raw 32 bytes) listed for more than one `sender_id` (whoever held it would author as both; one sender may list its key under new kids), an inverted window, a key that is not Ed25519 (RSA, P-256 and X25519 tried), and a `kid`, sender or window outside the contract. A channel with an unknown floor, or without an authors list, is refused. | *the allowlist (PV-6)* |
| PV-7 | A nonce is remembered only when a message is **accepted**, until `issued_at + 300`, and **per sender**: one author sending another's nonce first never blocks the other's message. The memory holds at most `maxNoncesPerSender` per sender (default a tenth of `maxNonces`, at least 1 and at most `DEFAULT_MAX_NONCES_PER_SENDER`, so one sender can never fill a small memory, CSR-WO-2012 L2; an explicit value above `maxNonces` is a construction error), checked first and refused as `nonce-sender-full`, so one author or one stolen key cannot fill the memory and lock the others out; and at most `maxNonces` in all (default `DEFAULT_MAX_NONCES`). The verifier's clock never runs behind its latest **accepted** reading, so a clock stepped back does not make a stale message fresh. **A nonce is expired only when its `issued_at + 300` is before the latest accepted reading; a refused message neither adds, removes nor replaces a nonce, and does not move that reading** (CSR-WO-2004a, red-team M3). The capacity checks count the nonces still live at the message's clock and delete nothing; when that count is at a bound the message is refused (`nonce-sender-full`, `nonce-cache-full`), never admitted by evicting one, since eviction reopens a replay inside the window. Only an accept forgets, and only the nonces behind the reading it moves to. | *replay* (a refused message's nonce is not remembered), *replay is per sender*, *nonce-sender-full*, *nonce-cache-full*, *stale: the clock never runs behind*, *the clock moves only on accept*; CSR-WO-2004a: *replay after a clock step back* (both bounds), *the integer edge*, *a full store refuses rather than evicts*, *an accept forgets what can never pass again*, *a refused message moves nothing* (one per check of PV-3, PV-4 and PV-5) |
| PV-8 | Every verdict writes one audit line: `provenance-refused {gate, check, sender?, kid?}`, or `provenance-accepted {sender, kid, effect}`. `sender` and `kid` appear only once they have matched the contract's pattern; no other message content is written. | *baseline*, *every refusal writes one line* |
| PV-9 | The order is fixed (structure, signature, author, effect) and the first refusal wins, naming its gate. | *the order is fixed* |
| PV-10 | What a verifier is built from is checked once, at construction (CSR-WO-2012 I1): the allowlist (PV-6), an audit function, and a payload schema with a short lower-case key, a context and its three functions; anything else throws there, never on a call. A channel is a call's argument, checked on each call (`checkChannel`). | *I1: a verifier without an audit function, or with a malformed schema or allowlist, throws when constructed* |
| PV-11 | Properties (architecture §8): the verdict is stable under any key order and white space of the wire, a Unicode normalization form that changes a signed value's bytes changes the verdict (`bad-signature`), and a number in another spelling is refused (`non-shortest-number`). | `test/provenance/properties.test.ts` |

## Limits, and how they were chosen (CSR-WO-2004 FEEDBACK)

| Constant | Value | Why |
|---|---|---|
| `MAX_WIRE_BYTES` | 16,384 | Measured on the build host: under it a verify costs 70–76 µs, the signature check dominating; decoding, parsing and Ed25519 grow linearly past it (2.4 ms at 1 MiB, 22 ms at 8 MiB). An alert is a short human message; 16 KiB holds about 16,000 characters of text. Refused before decoding (under 1 µs at any size). |
| `MAX_WIRE_DEPTH` | 8 | The alert message is 3 deep; a pluggable payload gets room, and no more. |
| `DEFAULT_MAX_NONCES_PER_SENDER` | 1,000 | Held 300 s (+60 s skew), 1,000 sustain about 2.8 accepted messages a second from one author, far past an alerting author's rate, and it takes ten senders at their bound to fill the global one. At a bound, a message walks the memory once to count the nonces still live, the sender's and all together, and only when one held can have expired by its clock (70.9 µs per verify with both bounds reached and 10,000 held); an accept forgets in one walk (1.8 ms for 10,000). |
| `DEFAULT_MAX_NONCES` | 10,000 | About 510 B per 128-character nonce (5 MiB at the bound). A nonce is held for 300 s (+60 s skew), so the bound sustains about 27 accepted messages a second per verifier, far above a class-5 alert rate. |

## Inputs to the decision (standard §9 step 6)

| Input | Class | Control |
|---|---|---|
| The wire bytes | unpinned, refused unless every PV-3 check passes | structure (PV-3), then gate 1's signature over recomputed bytes (PV-4) |
| The allowlist and channels | out of scope, with a named control | the operator's configuration, checked at load (PV-6) |
| `now` | out of scope, with a named control | the caller's clock, held to its latest reading (PV-7) |
| The algorithm | **fixed** | Ed25519 only; never read from the message (PV-4) |

## Known limits (architect rulings, 2026-11-28)

- **Replay across a restart: deferred to the ingress work order.** Nonces live in the verifier's memory,
  so a verifier restarted inside a message's freshness window would accept it again. The ingress WO must
  choose nonce persistence or refusing messages issued before the process started **before any route
  reaches the verifier**; nothing routes to it today.
- **No channel binding.** `canonical_bytes` carries no channel, and the wire cannot change (N3), so a
  message accepted on one channel is valid on another verifier's channel with the same author and floor.
  The mitigation today is a distinct author list or key per channel; channel binding belongs in a future
  `v2` CONTEXT.
- **A forward clock jump on an accepted message stands.** The reading advances only on accept (PV-7) and
  `now` is the host's clock, so a message accepted at a far-future `now` makes later messages at the true
  time stale until real time catches up.
- **Refusal names tell key ids apart (I2, CSR-WO-2012):** `unknown-key` and `key-window` say whether a
  `kid` is listed. That is no change: no ingress returns a verdict's reasons to a sender today, so only
  the operator's audit sees them. An ingress that answers senders must say less.
- **The refusal line's `sender`** on a gate-1 refusal is the message's claim, unauthenticated; it has
  matched the pattern and nothing more.

## The deletion proofs of `unsigned` and `unknown-key` (CSR-WO-2013 §1.4)

Each was measured with its check deleted. The operator ruled on both, 2026-12-06.

- **`unknown-key` has a row** (`provenance-unknown-key`). With the check deleted, nothing is accepted. But
  the verifier throws a `TypeError` on an unknown kid instead of answering with a verdict, and the refusal
  is never audited. The row's test asserts the named refusal, its audit row, and that nothing is thrown.
  Tour step 3 goes red under the same stub.
- **`unsigned` has a row** (`provenance-unsigned`), decided again by the operator the same day.
  - **It is decided in two places:** the structure gate's required `signature` key, and the
    absent-signature path of the `signature-encoding` check. Deleting either one alone leaves the message
    refused under another name, which is a layer.
  - **The row's stub deletes the absent-signature decision in both places**, as the deletion job's README
    asks when a control is decided twice. The refusal of a malformed signature is kept.
  - **With it applied,** the verifier throws on an unsigned message, and audits nothing.
  - **The row's test** asserts the named refusal, its audit row, and that nothing is thrown. Tour step 3
    goes red too.
