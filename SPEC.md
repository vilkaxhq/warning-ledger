# warning-ledger/0.3

Status: draft. Breaking changes are still possible before 1.0.

This document describes one JSON record per warning, how records change, and how a reader decides which copy to trust. The key words MUST, SHOULD and MAY are used as in RFC 2119.

## 1. Goals

A warning record has to:

1. say why it was issued, and who published the evidence;
2. stop being current at a stated time;
3. say what was not checked;
4. be correctable or retractable by its issuer, with the correction reaching every copy.

A record is not a verdict that something is safe. The format has no "safe" status on purpose.

## 2. Record

```json
{
  "schema": "warning-ledger/0.3",
  "id": "wl_7f3a",
  "version": 1,
  "subject": { "kind": "url", "hash": "sha256:ba39...ea83" },
  "status": "active",
  "reasons": [
    { "rule": "payment-link", "says": "Asks for a payment through an unencrypted link", "source": "warning-ledger demo rules 0.3" }
  ],
  "checked_at": "2026-11-18T08:00:00Z",
  "issued_at": "2026-11-18T08:00:00Z",
  "valid_until": "2026-12-02T08:00:00Z",
  "not_checked": ["Sender identity", "Live link reputation"],
  "correction": { "state": "none", "history": [] },
  "issuer": { "name": "Example Helpline", "key_id": "example-helpline-2026" },
  "sig": { "alg": "Ed25519", "value": "9QMx..." }
}
```

The JSON Schema is in [schema/warning-record.schema.json](schema/warning-record.schema.json). Signed examples are in [examples/](examples/).

### 2.1 Fields

| Field | Type | Rule |
|---|---|---|
| `schema` | string | MUST be `warning-ledger/0.3`. |
| `id` | string | 3 to 128 characters from `A-Z a-z 0-9 _ . : -`. Chosen by the issuer, stable across versions. |
| `version` | integer | Starts at 1. Each update MUST be exactly one higher than the version it replaces. |
| `subject.kind` | string | One of `url`, `phone`, `message`, `account`, `app`. |
| `subject.hash` | string | `sha256:` followed by 64 lowercase hex digits. See section 6. |
| `status` | string | See section 3. |
| `reasons` | array | Each item has `rule` (machine name), `says` (the reason in plain words, as a reader would see it), `source` (who published the rule or the evidence) and optionally `evidence`. An `active` record MUST have at least one. See 2.2. |
| `checked_at` | string | RFC 3339 time in UTC, ending in `Z`. When the check behind this version was done. |
| `issued_at` | string | RFC 3339 time in UTC. When this version was signed. MUST NOT be earlier than the `issued_at` of the version it replaces. |
| `valid_until` | string | RFC 3339 time in UTC. MUST be later than `checked_at`. |
| `not_checked` | array of strings | What the issuer did not or could not check. MAY be empty, but an empty list is a claim that everything relevant was checked, so issuers SHOULD be careful with it. |
| `correction.state` | string | `none`, `disputed` or `retracted`. |
| `correction.history` | array | One entry per earlier version, at most 256. See section 4. |
| `issuer.key_id` | string | Names the public key that signs this record. |
| `issuer.name` | string | Optional. A display name. Readers MUST NOT treat it as proof of anything. |
| `sig` | object | `alg`, `value` and optionally `key_id`. See section 5. |

A record with top-level fields outside this list is invalid under 0.3. Extensions will get a namespace in a later draft.

All times MUST name a real calendar moment. `2026-02-30T00:00:00Z` matches the pattern and is still invalid.

### 2.2 Evidence

A publisher name in `source` is not evidence. A reader cannot check it, and a wrong warning looks the same as a right one. Each reason in an `active` record SHOULD carry at least one `evidence` item that a reader or a reviewer can check without trusting the issuer:

| Field | Rule |
|---|---|
| `ref` | Required. Where the evidence can be found, usually a URL. |
| `provenance` | Required. Who collected it, how, and who reviewed it. |
| `digest` | Optional. `sha256:` + hex of the evidence bytes at `ref`, so a later change to the evidence is visible. |
| `collected_at` | Optional. RFC 3339 time in UTC. |

Evidence MUST NOT contain the message text, the sender's number or other personal data in the clear. If the evidence itself is personal, `ref` points to a place where a reviewer can request access under the dispute policy (section 12), and the record carries only the digest.

## 3. Status values

| Status | Meaning |
|---|---|
| `active` | The issuer warns about this subject. |
| `needs_review` | Something matched, but not enough to warn. Also used while a dispute is open. |
| `no_warning` | The issuer checked and found nothing. This is not a statement that the subject is safe. |
| `retracted` | The issuer withdraws every earlier version. |
| `expired` | The issuer marks the record as out of date before or at `valid_until`. |

Readers compute an effective status:

1. If `status` is `retracted`, the effective status is `retracted`.
2. Else if the current time is at or after `valid_until`, the effective status is `expired`.
3. Else it is `status`.

A record is **current** when its effective status is `active`, `needs_review` or `no_warning`. A record that is not current MUST NOT be shown as a reason to trust the subject. Readers SHOULD show an expired warning as "no longer current" rather than hiding it, and MUST NOT show it as "safe".

## 4. Versions and corrections

Only the issuer of version 1 can publish later versions (section 7 says who counts as the issuer). An update:

- keeps `schema`, `id`, `subject` and `issuer` unchanged;
- sets `version` to the previous version plus one;
- sets `issued_at` to the time of signing, not earlier than the previous `issued_at`;
- appends one entry to `correction.history`: `{ "version": <previous version>, "status": <previous status>, "at": <time of this update>, "note": <why it changed> }`;
- is signed again in full.

So `correction.history.length` always equals `version - 1`, and is at most 256. An issuer that needs more versions starts a new `id`.

`correction.state` follows the status of the new version:

- `retracted` when `status` is `retracted` (and only then);
- `disputed` when the issuer accepts that a dispute is open, usually together with `status: needs_review`;
- `none` otherwise.

A retraction MUST carry a non-empty `note`. A retraction is final in spirit but not in mechanics: an issuer MAY publish a later version that warns again, and it wins like any other higher version. Readers SHOULD show the history when that happens.

### 4.1 Merge rule

A reader or relay holding record `H` for some `id` receives record `N`. It keeps `N` only if all of these hold:

1. `N` is valid against this specification.
2. The signing key (`N.sig.key_id`, or `N.issuer.key_id` when that is absent) is in the reader's trust list, is not revoked for `N.issued_at` and is not marked compromised (section 8), and `N.sig` verifies with it.
3. If the signing key is not `N.issuer.key_id`, both keys belong to the same issuer. If the signing key has the `retract` role, `N.status` is `retracted`.
4. If `H` exists: `N.issuer.key_id` equals `H.issuer.key_id`, `N.subject.hash` equals `H.subject.hash`, `N.version > H.version`, and `N.issued_at >= H.issued_at`.

### 4.2 Replay protection

The pair (`id`, `version`) is monotonic: a reader never goes back to a lower version once it holds a higher one. A replayed copy of an older valid record fails rule 4 and is dropped. `issued_at` gives a second check: an update signed with a time earlier than the one held is refused, even with a higher version. Readers SHOULD log refused records with the reason.

### 4.3 Conflicts

If `N.version == H.version` and the two records differ, the reader keeps `H` and SHOULD report a conflict: the issuer has signed two different records with the same version. That is the issuer's fault, often a sign of a leaked key or two systems signing for the same issuer. A reader MUST NOT pick the "better" of the two. It keeps the first one it accepted until a higher version arrives.

Records from different issuers never conflict. Two issuers can warn about the same subject. Each has its own `id`, and a reader shows them side by side with each issuer's name. An issuer cannot update, retract or overwrite another issuer's record, because rule 4 requires the same `issuer.key_id` and rule 3 requires the signing key to belong to that issuer.

The result is that the highest valid version wins, whatever order copies arrive in. A forged record fails rule 2. A replayed older record fails rule 4.

## 5. Signatures

### 5.1 What is signed

The signature covers the UTF-8 bytes of the JSON Canonicalization Scheme (JCS, RFC 8785) form of the record with the `sig` member removed. Every other member is covered, including `issuer.name`, `correction.history` and all evidence references. `sig` itself is not covered, so `sig.key_id` is a hint: a wrong value only makes verification fail.

In practice, for the values a record can hold, JCS means:

- object members sorted by key, comparing UTF-16 code units;
- no whitespace outside strings;
- strings written as ECMAScript `JSON.stringify` writes them; strings with lone surrogates are invalid;
- numbers written as ECMAScript writes them; only finite numbers. Records only use integers.

A reader MUST verify against the canonical bytes it computes itself, never against bytes it received. Two copies with the same members in a different order have the same signature.

### 5.2 What a signature proves

A valid signature proves that the holder of a key in the reader's trust list issued this exact record. It does not prove that the claim in the record is true, that the evidence is right, or that the subject is a scam. Readers MUST NOT present a valid signature as proof that a warning is correct. Section 12 covers how a warning that is signed but wrong gets challenged.

### 5.3 Algorithms

- `Ed25519` is the only algorithm for records that leave the issuer's machine. Keys and signatures use the WebCrypto `Ed25519` algorithm. `sig.value` is the 64-byte signature in base64url without padding. Public keys are shared as the 32-byte raw key in base64url without padding.
- `HMAC-SHA256` exists for local tests only. It is a shared secret, so anyone who can verify can also forge. Readers and relays MUST reject it unless they were explicitly started in a test mode.

A reader MUST check that `sig.alg` matches the type of the key it resolved, and reject the record if it does not.

## 6. Privacy

Records describe a subject by hash only.

- `subject.hash` is `sha256:` + hex of SHA-256 over the UTF-8 bytes of `kind + ":" + normalised value`.
- Normalisation in 0.3: Unicode NFC; trim; collapse runs of whitespace to one space. Then for `phone`, keep only digits and `+`; for `url`, lower-case and drop trailing slashes; for `account` and `app`, lower-case.
- Clients MUST NOT send the text of a message, or a URL or phone number in the clear, to a relay or issuer as part of this protocol. They send subject hashes only, and only in records they publish.
- Clients SHOULD fetch the full list, or the changes since their last cursor, and match locally rather than querying for one hash. The reference add-on does this. A relay MAY turn off single-subject queries entirely (privacy mode, section 10).

**A SHA-256 subject hash is not anonymisation.** Phone numbers, short URLs and common account names are guessable, so anyone can hash a list of candidates and compare. The hash keeps subjects out of logs and casual view. It does not hide who or what a record is about from someone who tries. Issuers MUST treat records as describing an identifiable subject when they decide what to publish. A future draft may add a keyed or bucketed scheme.

## 7. Issuers and trust

### 7.1 Who is an issuer

An issuer is a DNS domain. Its keys are listed in an issuer document served at:

```
https://<domain>/.well-known/warning-ledger.json
```

```json
{
  "schema": "warning-ledger-issuer/0.3",
  "issuer": "helpline.example",
  "name": "Example Helpline",
  "keys": [
    { "key_id": "helpline-2026", "alg": "Ed25519", "public_key": "<32 bytes, base64url>", "role": "issue" },
    { "key_id": "helpline-retract-2026", "alg": "Ed25519", "public_key": "<32 bytes, base64url>", "role": "retract" }
  ]
}
```

Rules:

- The document MUST be fetched over HTTPS from the domain itself, with redirects refused and without cookies or credentials.
- `issuer` MUST equal the domain it was fetched from.
- Every `key_id` is unique within the document, and a reader MUST refuse a trust list in which two issuers claim the same `key_id`.
- `alg` MUST be `Ed25519`.
- `role` is `issue` (may sign any version) or `retract` (may sign only versions with `status: retracted`).
- A key MAY carry `revoked_at` (an RFC 3339 time) and `compromised: true`. See section 8.

An example is in [examples/issuer-document/](examples/issuer-document/).

### 7.2 Trust list

Discovery tells a reader what keys a domain claims. It does not tell the reader whether to believe that domain. Each client keeps its own trust list: the issuer domains it accepts, chosen by the user, the app maker or an organisation the user picked. A record from a key that is not on the trust list is ignored, whatever its signature. Relays MUST NOT add issuers to a client's trust list.

Clients SHOULD refresh issuer documents at least daily, and SHOULD keep the last good copy if a refresh fails (section 11).

### 7.3 Who may retract

A record can be retracted only by:

1. a key with role `issue` listed by the same issuer as `issuer.key_id`; or
2. a key with role `retract` listed by that issuer. This lets an issuer keep a retraction key apart from its signing systems, for example with a review team, so a correction can still be made when the issue key is lost or compromised.

No other party can retract. A relay, a reader, another issuer or the subject of the warning cannot. They can file a dispute (section 12).

## 8. Key rotation and revocation

**Rotation.** An issuer adds a new `issue` key to its document, starts signing with it, and later sets `revoked_at` on the old key. A new version of an existing record keeps `issuer.key_id` (the key of version 1) and names the new key in `sig.key_id`. Rule 3 in 4.1 accepts it because both keys belong to the same issuer. Readers look up which issuer owns `issuer.key_id` even when that key is revoked.

**Revocation.** A key with `revoked_at` is refused for any record whose `issued_at` is at or after that time. Records it signed earlier stay valid. Issuers SHOULD rotate keys at least yearly and put the year in `key_id`.

**Compromise.** `revoked_at` does not help if the key was stolen, because the thief can backdate `issued_at`. A key marked `compromised: true` is refused for every record it signed, at any time. After marking a key compromised, the issuer SHOULD re-sign every record it still stands by with a new key, as a new version, and SHOULD retract with its `retract` key any record the thief published. Readers that held records signed only by the compromised key drop them on the next merge.

Removing a key from the document has the same effect as `compromised: true`. Issuers SHOULD mark keys rather than remove them, so readers can tell what happened.

## 9. Expiry

Every record has `valid_until`. At or after that time the effective status is `expired` (section 3), whatever `status` says. An expired warning:

- MUST NOT be shown as a current warning;
- MUST NOT be shown as "safe" or as a sign the subject was cleared;
- SHOULD be shown as "no longer current" if shown at all.

To keep a warning in force, the issuer publishes a new version with a later `valid_until` after checking again. Issuers SHOULD keep `valid_until` short: days or weeks for URLs and phone numbers, which change hands. Readers MAY drop expired records from storage after 90 days. Relays SHOULD keep serving them, so that late retractions still reach every copy.

## 10. Transport and relays

Suggested media type: `application/vnd.warning-ledger+json`. It is not registered. Implementations SHOULD also accept `application/json`.

A relay that follows the reference behaviour offers:

- `GET /records` returns `{ "schema", "guarantee", "cursor", "more", "records": [ ... ] }`, retractions and expired records included;
- `GET /records?since=<cursor>` returns only records accepted after that cursor, oldest first, at most 500 per page, with the cursor to use next and `more: true` if there is another page;
- `GET /records/{id}` returns one record;
- `GET /records/{id}/history` returns every version (full-history relays only);
- `POST /records` takes one signed record and applies the merge rule in 4.1. It answers 201 for a new id, 200 for a newer version, 403 for an untrusted key or a bad signature, and 409 for an older or conflicting version.

### 10.1 Catch-up after missed updates

A cursor is an opaque string. Clients MUST NOT parse it. A client stores the cursor from each reply and sends it as `since` next time. Records changed while the client was offline are returned on its next request, whatever order they were published in. Each record is the full current version, with the history inside it, so a client that missed v2 and v3 can go straight from v1 to v3.

A relay that loses its state may hand out cursors again from the start. Clients that get a cursor lower than the one they sent SHOULD fetch from `since=0`. Merging is idempotent, so fetching too much is safe; fetching too little is not.

### 10.2 What a relay guarantees

Each reply says which guarantee the relay gives in `guarantee`:

- `latest`: the relay keeps the latest accepted version of each record. It may never have seen some intermediate versions. Clients get the current state, not the full sequence.
- `full`: the relay keeps every version it accepted, serves them at `/records/{id}/history`, and refuses a version that is not exactly one higher than the one it holds (`409 missing intermediate version`). A relay MUST NOT claim `full` unless it enforces this.

### 10.3 Privacy mode

A relay in privacy mode refuses `?subject=` and `/records/{id}` with 403, so the only way to read is the whole list or the changes since a cursor. Relays that serve the general public SHOULD run in privacy mode.

### 10.4 Trusting relays

A relay never needs to be trusted for integrity. Readers apply the merge rule themselves, so a relay can at worst withhold or delay records, not forge them. See THREAT-MODEL.md for withholding.

## 11. Offline behaviour

A client MUST work with no network. Offline, it:

- keeps showing the records it holds, with their effective status computed from the local clock, so warnings still expire on time;
- keeps the last good copy of each issuer document and its trust list;
- does not treat "no records" as "no warnings", and SHOULD say when it last synced;
- queues nothing for upload. Disputes are filed with the issuer, not through the relay.

When it comes back online, it fetches `since=<last cursor>` and merges. Because the merge rule is order-independent, the result is the same as if it had never been offline. A client that has not synced for more than 7 days SHOULD say so next to any warning or retraction it shows.

## 12. Evidence review and disputes

This section is policy for issuers. A reader cannot enforce it, but a trust list SHOULD include only issuers that publish a dispute policy at least as strong as this one.

**Filing.** Anyone named or affected by a warning, or acting for them, can file a dispute with the issuer. The issuer MUST publish a dispute address (a web form or email) in its issuer document as `dispute_url`, or on its website. A dispute names the record `id` and says why it is wrong. The issuer MUST NOT require the person to prove who they are beyond what is needed to act on the dispute.

**Acknowledgement.** Within 2 working days the issuer acknowledges the dispute. If the issuer cannot rule out the dispute in that time, it SHOULD publish a new version with `status: needs_review` and `correction.state: disputed`, so readers stop showing it as an active warning while it is reviewed.

**Review.** A person who did not issue the warning reviews the evidence and the dispute. Within 10 working days the issuer publishes one of:

- a retraction, with a note saying why;
- a new version that keeps the warning, with a note and evidence that answers the dispute;
- a new version narrowing the warning (for example a shorter `valid_until` or different reasons).

If the review takes longer, the record stays `needs_review` until it ends.

**What is published.** The outcome note in `correction.history` is public. It MUST NOT include the disputer's name or contact details, or the evidence itself, without their consent. Issuers SHOULD publish yearly counts of warnings issued, disputes received, and warnings retracted or changed after a dispute.

**Appeal.** If the disputer is not satisfied, they may ask the issuer for a second review by someone not involved in the first. Readers and app makers that keep a trust list SHOULD remove issuers that ignore disputes.

## 13. Open before production

These parts are specified above but are not settled. They have not had outside review and SHOULD NOT be relied on in production until they have:

- **Key discovery.** The well-known file ties keys to a domain. It inherits every weakness of DNS and the web PKI, and it says nothing about whether the domain belongs to who it says.
- **Revocation.** Revocation only reaches readers that refresh the issuer document. There is no push, no transparency log and no way to tell how stale a reader's copy is.
- **Issuer identity.** A domain is not an organisation. There is no shared way yet to check that `helpline.example` is a real helpline, or to stop a look-alike domain from joining a trust list.

## 14. Not covered in 0.3

- Sharing disputes from readers back to issuers in a machine-readable way.
- More than one issuer signing one record together.
- Localised `says` text.
