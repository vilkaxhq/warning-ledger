# Threat model

This covers warning-ledger/0.3 records, the reference library, relay and add-on. Section numbers refer to [SPEC.md](SPEC.md). The code has not been independently security-audited.

## What we protect

- **Integrity of warnings.** A reader should only show a warning or a retraction that a trusted issuer signed, and should end up with the issuer's latest version.
- **People wrongly warned about.** A real sender should be able to get a wrong warning corrected, and the correction should reach every copy.
- **Readers' privacy.** Checking a message should not tell anyone what the message said or who sent it.
- **Availability.** A reader should keep working when a relay or issuer is down or hostile.

## Who we assume can attack

- Anyone on the network between a reader and a relay.
- A relay operator.
- A scammer who wants their own links or numbers left unwarned, or wants a real sender warned about.
- Someone who steals an issuer's key.
- Someone who floods a relay or a reader with requests or records.

## Threats and mitigations

### Forged updates

*Threat.* Someone publishes a record, or a higher version of an existing record, that the issuer never signed. For example a fake "no_warning" for a scam link, or a fake retraction.

*Mitigation.* Every record is signed with Ed25519 over its JCS form (5.1). Readers verify with keys from their own trust list (7.2), never with a key that came with the record or from the relay. A record signed by an unknown key is refused as "unknown issuer". A changed record fails as "invalid issuer signature". HMAC is refused outside test mode (5.3). Tests: `lib/test/ledger.test.js`, `relay/test/relay.test.js`, `relay/test/addon-sync.test.js`.

### Replayed updates

*Threat.* Someone re-sends an older, validly signed version, for example the active warning after it was retracted, to bring it back.

*Mitigation.* (`id`, `version`) only goes up, and `issued_at` must not go backwards (4.2). A reader that holds v2 refuses v1 as "older version". A same-version copy with different content is a conflict, and the first copy is kept (4.3). Tests: `lib/test/trust.test.js` ("replay", "out of order").

*Limit.* A reader that has never seen v2 will accept v1. Catch-up through the relay cursor (10.1) narrows this window, and `valid_until` bounds how long a stale warning lasts.

### Compromised issuer key

*Threat.* An issuer's signing key is stolen. The thief signs new warnings against innocent senders, or retractions of real warnings, and can backdate `issued_at`.

*Mitigation.* The issuer marks the key `compromised: true` in its issuer document (8). Readers then refuse every record that key signed, whatever its date. The issuer's separate `retract` key (7.3) can still retract records the thief published. The issuer re-signs the records it still stands by with a new key. Keeping the retraction key apart from the signing systems means one theft does not take away the ability to correct. Tests: `lib/test/trust.test.js` ("revocation and key compromise", "rotation").

*Limit.* Readers only learn about the compromise when they refresh the issuer document (13). Until then they accept the thief's records. There is no transparency log.

### Malicious relay

*Threat.* A relay changes records, adds fake ones, serves old versions, or tries to add an issuer.

*Mitigation.* Readers apply the merge rule themselves (4.1), so changed and fake records fail verification and old versions lose to the ones held. The relay has no say over the trust list (7.2). The add-on test runs against a relay that injects a forged record and checks it is dropped.

### Relay withholding

*Threat.* A relay holds back a retraction, or a new warning, from some or all readers. It cannot forge, but it can stay quiet.

*Mitigation.*
- Records are not tied to a relay. Any relay, mirror or file can carry them, and a reader can use more than one relay and merge the results.
- Every record has `valid_until`, so a withheld warning cannot keep a stale warning in force forever.
- Clients say when they last synced and flag data older than 7 days (11).
- A `full`-history relay refuses gaps, so a reader that sees version 3 from it knows 1 and 2 were accepted (10.2).

*Limit.* A reader that uses only one relay, and that relay withholds a retraction, keeps showing the warning until it expires. Detecting withholding needs a second source or a signed log, which 0.3 does not have.

### Defamation and abuse of warnings against innocent senders

*Threat.* A warning names a real person, charity or small shop wrongly, by mistake or on purpose. Or a scammer reports a competitor or a real bank to get it warned about. A signed warning can look more authoritative than it is.

*Mitigation.*
- A signature proves who issued a record, not that it is true (5.2). The demo and add-on say so.
- There is no "safe" or "scam confirmed" status. Records say "warning", "needs review" or "no warning", with plain reasons.
- Reasons carry checkable evidence and provenance (2.2), so a reviewer can see what the warning rests on.
- Every warning expires (9).
- Any affected party can dispute. The issuer must acknowledge within 2 working days, move the record to `needs_review` while it reviews, and decide within 10 (12). The retraction reaches every copy that follows the merge rule.
- Only issuers on a reader's trust list count, and trust lists should drop issuers that ignore disputes.
- Report counts alone never make an active warning in the reference rules.

*Limit.* The format cannot stop a trusted issuer from being wrong. It can only make the error visible, short-lived and correctable.

### Privacy

*Threat.* A relay or issuer learns what messages a reader received, or who sends them.

*Mitigation.* Records hold only subject hashes (6). The add-on never sends message text, URLs or numbers. It fetches the list of changes since its last cursor and matches locally, so the relay sees only that a client synced. Relays can run in privacy mode, which turns off single-subject and single-record lookups (10.3).

*Limit.* SHA-256 of a guessable value is not anonymisation. Anyone can hash candidate phone numbers or URLs and match them against published records. The relay also sees the reader's IP address and sync times.

### Denial of service

*Threat.* Floods of requests or large records exhaust a relay or a reader. A huge correction history slows verification.

*Mitigation.* The relay caps request bodies at 16 KiB and pages catch-up replies at 500 records. Records may hold at most 256 history entries and 1,000-character notes. POSTs are applied one at a time, so concurrent updates cannot race. Readers verify before storing and cap the dispute log in the add-on. Rate limiting is left to the host (for example the Worker platform).

*Limit.* The reference relay has no rate limiting or authentication for POST beyond signature checks. Anyone can make it verify signatures.

## Out of scope

- Whether a warning is right. That is the issuer's job and the dispute process's.
- How issuers detect scams. The demo rules are a demo.
- Securing the issuer's own systems and key storage.
- DNS and web PKI attacks against issuer key discovery (13).
- Attacks on the reader's device, browser or operating system.
- Traffic analysis beyond what is listed under privacy.
- Legal liability for warnings in any given country.
