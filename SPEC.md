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
| `reasons` | array | Each item has `rule` (machine name), `says` (the reason in plain words, as a reader would see it) and `source` (who published the rule or the evidence). An `active` record MUST have at least one. |
| `checked_at` | string | RFC 3339 time in UTC, ending in `Z`. When the check behind this version was done. |
| `valid_until` | string | RFC 3339 time in UTC. MUST be later than `checked_at`. |
| `not_checked` | array of strings | What the issuer did not or could not check. MAY be empty, but an empty list is a claim that everything relevant was checked, so issuers SHOULD be careful with it. |
| `correction.state` | string | `none`, `disputed` or `retracted`. |
| `correction.history` | array | One entry per earlier version. See section 4. |
| `issuer.key_id` | string | Names the public key that signs this record. |
| `issuer.name` | string | Optional. A display name. Readers MUST NOT treat it as proof of anything. |
| `sig` | object | `alg` and `value`. See section 5. |

A record with top-level fields outside this list is invalid under 0.3. Extensions will get a namespace in a later draft.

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

Only the issuer of version 1 can publish later versions. An update:

- keeps `schema`, `id`, `subject` and `issuer` unchanged;
- sets `version` to the previous version plus one;
- appends one entry to `correction.history`: `{ "version": <previous version>, "status": <previous status>, "at": <time of this update>, "note": <why it changed> }`;
- is signed again in full.

So `correction.history.length` always equals `version - 1`.

`correction.state` follows the status of the new version:

- `retracted` when `status` is `retracted` (and only then);
- `disputed` when the issuer accepts that a dispute is open, usually together with `status: needs_review`;
- `none` otherwise.

A retraction MUST carry a non-empty `note`. A retraction is final in spirit but not in mechanics: an issuer MAY publish a later version that warns again, and it wins like any other higher version. Readers SHOULD show the history when that happens.

### 4.1 Merge rule

A reader or relay holding record `H` for some `id` receives record `N`. It keeps `N` only if all of these hold:

1. `N` is valid against this specification.
2. `N.issuer.key_id` resolves to a key the reader trusts, and `N.sig` verifies with it.
3. If `H` exists: `N.issuer.key_id` equals `H.issuer.key_id`, `N.subject.hash` equals `H.subject.hash`, and `N.version > H.version`.

If `N.version == H.version` and the two differ, the reader keeps `H` and SHOULD report a conflict: the issuer has signed two different records with the same version, which is a fault on the issuer's side.

The result is that the highest valid version wins, whatever order copies arrive in. A forged record fails step 2. A replayed older record fails step 3.

## 5. Signatures

### 5.1 Signed bytes

The signature covers the UTF-8 bytes of the canonical JSON of the record with the `sig` member removed. Canonical JSON here means:

- object members sorted by key, comparing UTF-16 code units (JavaScript's default sort);
- no whitespace outside strings;
- strings and numbers written as `JSON.stringify` writes them;
- only finite numbers.

Records in 0.3 contain only strings, integers, arrays and objects, which keeps this unambiguous. A later draft is likely to point at RFC 8785 (JCS), which gives the same output for these records.

### 5.2 Algorithms

- `Ed25519` is the only algorithm for records that leave the issuer's machine. Keys and signatures use the WebCrypto `Ed25519` algorithm. `sig.value` is the 64-byte signature in base64url without padding. Public keys are shared as the 32-byte raw key in base64url without padding.
- `HMAC-SHA256` exists for local tests only. It is a shared secret, so anyone who can verify can also forge. Readers and relays MUST reject it unless they were explicitly started in a test mode.

A reader MUST check that `sig.alg` matches the type of the key it resolved, and reject the record if it does not.

### 5.3 Keys

`key_id` is an opaque name. How a reader learns which keys to trust is outside 0.3. The reference add-on takes one key id and one public key from its settings page. Issuers SHOULD put a year or other rotation marker in `key_id`, and SHOULD publish their public keys somewhere the reader can check independently of the relay.

## 6. Privacy

Records describe a subject by hash only.

- `subject.hash` is `sha256:` + hex of SHA-256 over the UTF-8 bytes of `kind + ":" + normalised value`.
- Normalisation in 0.3: Unicode NFC; trim; collapse runs of whitespace to one space. Then for `phone`, keep only digits and `+`; for `url`, lower-case and drop trailing slashes; for `account` and `app`, lower-case.
- Clients MUST NOT send the text of a message, or a URL or phone number in the clear, to a relay or issuer as part of this protocol.
- Clients SHOULD fetch the full list, or a prefix bucket, and match locally rather than querying for one hash. The reference add-on downloads the whole list.

A plain hash of a phone number or a short URL can be reversed by guessing. The hash keeps subjects out of logs and casual view; it is not strong anonymity. A future draft may add a keyed or bucketed scheme.

## 7. Transport

Suggested media type: `application/vnd.warning-ledger+json`. It is not registered. Implementations SHOULD also accept `application/json`.

A relay that follows the reference behaviour offers:

- `GET /records` returns `{ "schema": "warning-ledger/0.3", "records": [ ... ] }`, retractions included;
- `GET /records/{id}` returns one record;
- `POST /records` takes one signed record and applies the merge rule in 4.1. It answers 201 for a new id, 200 for a newer version, 403 for an unknown issuer or bad signature, and 409 for an older or conflicting version.

A relay never needs to be trusted. Readers apply the merge rule themselves, so a relay can at worst withhold records, not forge them.

## 8. Not covered in 0.3

- Key discovery and revocation.
- Sharing disputes from readers back to issuers.
- More than one issuer agreeing on one subject.
- Localised `says` text.
