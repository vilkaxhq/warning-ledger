import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalize, createRecord, sign, verify, supersede, retract, dispute, isCurrent, effectiveStatus,
  mergeOne, merge, hashSubject, generateKeyPair, exportPublicKey, importPublicKey, hmacTestKey, validateRecord,
} from "../ledger.js";

const T0 = new Date("2026-11-20T09:00:00Z");

async function base(key_id = "helpline-2026") {
  return createRecord({
    id: "wl_7f3a",
    subject: { kind: "url", hash: await hashSubject("url", "http://meow-prize.top/claim") },
    reasons: [{ rule: "payment-link", says: "Asks for a payment through an unencrypted link", source: "demo rules" }],
    checkedAt: T0,
    validDays: 14,
    notChecked: ["Sender identity"],
    issuer: { name: "Example Helpline", key_id },
  });
}

test("canonical JSON sorts keys and ignores insertion order", () => {
  assert.equal(canonicalize({ b: 1, a: [true, null, "x"] }), canonicalize({ a: [true, null, "x"], b: 1 }));
  assert.equal(canonicalize({ b: 1, a: 2 }), '{"a":2,"b":1}');
  assert.throws(() => canonicalize({ a: NaN }));
});

test("subject hashes are stable and never contain the value", async () => {
  const a = await hashSubject("phone", "+34 600 11 22 33");
  const b = await hashSubject("phone", "+34600112233");
  assert.equal(a, b);
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(a, await hashSubject("account", "+34600112233"));
});

test("createRecord fills version 1, expiry and an empty history", async () => {
  const r = await base();
  assert.equal(r.version, 1);
  assert.equal(r.valid_until, "2026-12-04T09:00:00Z");
  assert.deepEqual(r.correction, { state: "none", history: [] });
  assert.deepEqual(validateRecord(r, { requireSig: false }), []);
});

test("records with the message text are refused", async () => {
  const r = await base();
  r.subject.value = "Congratulations! Your cat...";
  assert.ok(validateRecord(r, { requireSig: false }).some((e) => e.includes("subject.value")));
});

test("Ed25519 sign and verify, and a public key round trip", async () => {
  const kp = await generateKeyPair();
  const signed = await sign(await base(), kp.privateKey);
  assert.equal(signed.sig.alg, "Ed25519");
  const pub = await importPublicKey(await exportPublicKey(kp.publicKey));
  assert.equal(await verify(signed, pub), true);
});

test("any change after signing breaks the signature", async () => {
  const kp = await generateKeyPair();
  const signed = await sign(await base(), kp.privateKey);
  const tampered = structuredClone(signed);
  tampered.valid_until = "2027-12-04T09:00:00Z";
  assert.equal(await verify(tampered, kp.publicKey), false);
  const other = await generateKeyPair();
  assert.equal(await verify(signed, other.publicKey), false);
});

test("HMAC is refused unless a test explicitly allows it", async () => {
  const k = await hmacTestKey("ledger-test-key");
  const signed = await sign(await base(), k);
  assert.equal(signed.sig.alg, "HMAC-SHA256");
  assert.equal(await verify(signed, k), false);
  assert.equal(await verify(signed, k, { allowHmac: true }), true);
});

test("an Ed25519 key does not accept a record labelled HMAC", async () => {
  const kp = await generateKeyPair();
  const signed = await sign(await base(), kp.privateKey);
  signed.sig.alg = "HMAC-SHA256";
  assert.equal(await verify(signed, kp.publicKey), false);
});

test("supersede bumps the version and records history", async () => {
  const v1 = await base();
  const v2 = supersede(v1, { valid_until: "2026-12-20T09:00:00Z" }, { note: "Still being reported", at: T0 });
  assert.equal(v2.version, 2);
  assert.equal(v2.correction.history.length, 1);
  assert.equal(v2.correction.history[0].version, 1);
  assert.throws(() => supersede(v1, { id: "other" }));
  assert.throws(() => supersede(v1, { subject: { kind: "url", hash: v1.subject.hash } }));
});

test("retract needs a note and marks both status and correction", async () => {
  const v1 = await base();
  assert.throws(() => retract(v1, ""));
  const v2 = retract(v1, "Reviewed: sender is real, sorry", { at: T0 });
  assert.equal(v2.status, "retracted");
  assert.equal(v2.correction.state, "retracted");
  assert.deepEqual(validateRecord(v2, { requireSig: false }), []);
});

test("dispute moves a warning to needs_review", async () => {
  const v2 = dispute(await base(), "Reader says this is their real courier", { at: T0 });
  assert.equal(v2.status, "needs_review");
  assert.equal(v2.correction.state, "disputed");
});

test("isCurrent: expired is not current, and not current is not safe", async () => {
  const r = await base();
  assert.equal(isCurrent(r, "2026-11-25T00:00:00Z"), true);
  assert.equal(isCurrent(r, "2026-12-05T00:00:00Z"), false);
  assert.equal(effectiveStatus(r, "2026-12-05T00:00:00Z"), "expired");
  assert.notEqual(effectiveStatus(r, "2026-12-05T00:00:00Z"), "no_warning");
  assert.equal(isCurrent(retract(r, "wrong"), "2026-11-25T00:00:00Z"), false);
});

test("merge: newer signed version wins, older and forged are rejected", async () => {
  const kp = await generateKeyPair();
  const keys = { "helpline-2026": kp.publicKey };
  const opts = { resolveKey: (id) => keys[id] || null };
  const v1 = await sign(await base(), kp.privateKey);
  const v2 = await sign(retract(v1, "Reviewed: sender is real, sorry", { at: T0 }), kp.privateKey);

  let r = await mergeOne(null, v1, opts);
  assert.equal(r.accepted, true);
  r = await mergeOne(v1, v2, opts);
  assert.equal(r.accepted, true);
  assert.equal(r.record.status, "retracted");

  r = await mergeOne(v2, v1, opts);
  assert.equal(r.accepted, false);
  assert.equal(r.reason, "older version");

  const forged = { ...structuredClone(v2), version: 7, status: "active" };
  r = await mergeOne(v2, forged, opts);
  assert.equal(r.accepted, false);
  assert.equal(r.reason, "invalid issuer signature");

  const intruder = await generateKeyPair();
  const foreign = await sign({ ...supersede(v2, { status: "active" }), issuer: { name: "x", key_id: "helpline-2026" } }, intruder.privateKey);
  r = await mergeOne(v2, foreign, opts);
  assert.equal(r.accepted, false);
});

test("merge: an issuer cannot take over another issuer's record", async () => {
  const a = await generateKeyPair();
  const b = await generateKeyPair();
  const keys = { "helpline-2026": a.publicKey, "other-2026": b.publicKey };
  const opts = { resolveKey: (id) => keys[id] || null };
  const v1 = await sign(await base(), a.privateKey);
  const takeover = supersede(v1, { status: "no_warning", reasons: [] });
  takeover.issuer = { name: "Other", key_id: "other-2026" };
  const r = await mergeOne(v1, await sign(takeover, b.privateKey), opts);
  assert.equal(r.accepted, false);
  assert.equal(r.reason, "different issuer");
});

test("merge: same version with different content is a conflict", async () => {
  const kp = await generateKeyPair();
  const opts = { resolveKey: () => kp.publicKey };
  const v1 = await sign(await base(), kp.privateKey);
  const alt = await sign({ ...structuredClone(v1), not_checked: ["Nothing"] }, kp.privateKey);
  const r = await mergeOne(v1, alt, opts);
  assert.equal(r.accepted, false);
  assert.equal(r.reason, "conflicting copy of same version");
});

test("merge over a list: order does not change the winner", async () => {
  const kp = await generateKeyPair();
  const opts = { resolveKey: () => kp.publicKey };
  const v1 = await sign(await base(), kp.privateKey);
  const v2 = await sign(supersede(v1, { valid_until: "2026-12-10T09:00:00Z" }, { note: "n", at: T0 }), kp.privateKey);
  const v3 = await sign(retract(v2, "wrong", { at: T0 }), kp.privateKey);
  const a = await merge(new Map(), [v1, v2, v3], opts);
  const b = await merge(new Map(), [v3, v1, v2], opts);
  assert.equal(a.held.get("wl_7f3a").version, 3);
  assert.equal(b.held.get("wl_7f3a").version, 3);
});
