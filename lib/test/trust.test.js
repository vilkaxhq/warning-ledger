import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canonicalize, signedPayload, createRecord, sign, verify, supersede, retract, mergeOne, merge, isCurrent, validateRecord,
  hashSubject, generateKeyPair, exportPublicKey, discoverIssuer, createTrustList, validateIssuerDocument, isValidTime, MAX_HISTORY,
} from "../ledger.js";

const T0 = new Date("2026-11-20T09:00:00Z");
const at = (h) => new Date(T0.getTime() + h * 36e5);

async function issuerWith(domain, roles = ["issue", "retract"]) {
  const pairs = {};
  const keys = [];
  for (const role of roles) {
    const key_id = domain + "-" + role + "-" + keys.length;
    pairs[role] = { key_id, ...(await generateKeyPair()) };
    keys.push({ key_id, alg: "Ed25519", public_key: await exportPublicKey(pairs[role].publicKey), role });
  }
  return { doc: { schema: "warning-ledger-issuer/0.3", issuer: domain, name: domain, keys }, pairs };
}

async function first(pair, id = "wl_7f3a", value = "http://meow-prize.top/claim") {
  return sign(createRecord({
    id,
    subject: { kind: "url", hash: await hashSubject("url", value) },
    reasons: [{ rule: "payment-link", says: "Asks for a payment", source: "demo rules" }],
    checkedAt: T0,
    issuer: { key_id: pair.key_id },
  }), pair.privateKey);
}

test("canonical JSON matches RFC 8785 for numbers, literals and escapes", () => {
  const input = JSON.parse('{"numbers":[333333333.33333329,1E30,4.50,2e-3,0.000000000000000000000000001],"string":"\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/","literals":[null,true,false]}');
  assert.equal(canonicalize(input),
    '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\\u000f\\nA\'B\\"\\\\\\\\\\"/"}');
  assert.equal(canonicalize({ "€": 1, "\r": 2, "1": 3, "ö": 4 }), '{"\\r":2,"1":3,"ö":4,"€":1}');
  assert.throws(() => canonicalize({ a: "\ud800" }));
});

test("the signature covers the canonical record without sig", async () => {
  const { pairs } = await issuerWith("helpline.example");
  const v1 = await first(pairs.issue);
  assert.ok(!signedPayload(v1).includes('"sig"'));
  const rev = (o) => Array.isArray(o) ? o.map(rev) : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).reverse().map(([k, v]) => [k, rev(v)])) : o;
  assert.equal(signedPayload(v1), signedPayload(rev(v1)));
  assert.equal(await verify(rev(v1), pairs.issue.publicKey), true);
});

test("issuer discovery reads the well-known file with a pluggable fetch", async () => {
  const { doc } = await issuerWith("helpline.example");
  const seen = [];
  const fetch = async (url, init) => {
    seen.push([url, init.redirect]);
    return new Response(JSON.stringify(doc), { status: 200 });
  };
  const got = await discoverIssuer("Helpline.Example", { fetch });
  assert.deepEqual(seen, [["https://helpline.example/.well-known/warning-ledger.json", "error"]]);
  assert.equal(got.keys.length, 2);
  await assert.rejects(discoverIssuer("other.example", { fetch }), /issuer must equal/);
  await assert.rejects(discoverIssuer("http://x", { fetch }), /not a domain/);
  await assert.rejects(discoverIssuer("helpline.example", { fetch: async () => new Response("", { status: 404 }) }), /404/);
  assert.ok(validateIssuerDocument({ ...doc, keys: [{ ...doc.keys[0], alg: "HMAC-SHA256" }] }, doc.issuer).length);
});

test("a delegated retraction key can retract but not warn", async () => {
  const { doc, pairs } = await issuerWith("helpline.example");
  const trust = await createTrustList([doc]);
  const v1 = await first(pairs.issue);
  const back = await sign(retract(v1, "Sender is real", { at: at(1) }), pairs.retract.privateKey, { keyId: pairs.retract.key_id });
  assert.equal((await mergeOne(v1, back, trust)).accepted, true);
  const loud = await sign(supersede(v1, { valid_until: "2027-01-01T00:00:00Z" }, { at: at(1) }), pairs.retract.privateKey, { keyId: pairs.retract.key_id });
  assert.equal((await mergeOne(v1, loud, trust)).reason, "retraction key may only retract");
});

test("another issuer's key cannot retract, even a retraction key", async () => {
  const a = await issuerWith("helpline.example");
  const b = await issuerWith("rival.example");
  const trust = await createTrustList([a.doc, b.doc]);
  const v1 = await first(a.pairs.issue);
  const back = await sign(retract(v1, "not mine to take back", { at: at(1) }), b.pairs.retract.privateKey, { keyId: b.pairs.retract.key_id });
  assert.equal((await mergeOne(v1, back, trust)).reason, "signer does not belong to the issuer");
});

test("rotation: a new issue key of the same issuer can update an old record", async () => {
  const oldKey = { key_id: "helpline-2026", ...(await generateKeyPair()) };
  const newKey = { key_id: "helpline-2027", ...(await generateKeyPair()) };
  const v1 = await first(oldKey);
  const v2 = await sign(supersede(v1, { valid_until: "2026-12-30T00:00:00Z" }, { at: at(48) }), newKey.privateKey, { keyId: newKey.key_id });
  const doc = { schema: "warning-ledger-issuer/0.3", issuer: "helpline.example", keys: [
    { key_id: oldKey.key_id, alg: "Ed25519", public_key: await exportPublicKey(oldKey.publicKey), role: "issue", revoked_at: at(24).toISOString() },
    { key_id: newKey.key_id, alg: "Ed25519", public_key: await exportPublicKey(newKey.publicKey), role: "issue" },
  ] };
  const trust = await createTrustList([doc]);
  assert.equal((await mergeOne(null, v1, trust)).accepted, true);
  const r = await mergeOne(v1, v2, trust);
  assert.equal(r.accepted, true, r.reason);
  assert.equal(r.record.issuer.key_id, "helpline-2026");
});

test("revocation and key compromise", async () => {
  const { doc, pairs } = await issuerWith("helpline.example", ["issue", "retract"]);
  const v1 = await first(pairs.issue);
  const later = await sign(supersede(v1, { valid_until: "2026-12-30T00:00:00Z" }, { at: at(48) }), pairs.issue.privateKey);

  // Revoked a day after v1: v1 still verifies, the later update does not.
  doc.keys[0].revoked_at = at(24).toISOString();
  let trust = await createTrustList([doc]);
  assert.equal((await mergeOne(null, v1, trust)).accepted, true);
  assert.equal((await mergeOne(v1, later, trust)).reason, "unknown issuer");

  // An attacker with the stolen key signs a "newer" warning and backdates it.
  const stolen = await sign(supersede(v1, { reasons: [{ rule: "x", says: "Fake", source: "attacker" }] }, { at: at(1) }), pairs.issue.privateKey);
  assert.equal((await mergeOne(v1, stolen, trust)).accepted, true, "revoked_at alone cannot catch backdating");

  // Marked compromised: nothing signed by that key is accepted any more.
  doc.keys[0].compromised = true;
  trust = await createTrustList([doc]);
  assert.equal((await mergeOne(null, stolen, trust)).reason, "unknown issuer");
  assert.equal((await mergeOne(null, v1, trust)).reason, "unknown issuer");
  // The issuer's retraction key still works on the held copy.
  const back = await sign(retract(stolen, "Key was stolen; this warning was not ours", { at: at(50) }), pairs.retract.privateKey, { keyId: pairs.retract.key_id });
  assert.equal((await mergeOne(stolen, back, trust)).accepted, true);
});

test("replay: an older valid version and a backwards issued_at are refused", async () => {
  const { doc, pairs } = await issuerWith("helpline.example");
  const trust = await createTrustList([doc]);
  const v1 = await first(pairs.issue);
  const v2 = await sign(retract(v1, "wrong", { at: at(2) }), pairs.issue.privateKey);
  assert.equal((await mergeOne(v2, v1, trust)).reason, "older version");
  const v3back = await sign(supersede(v2, { status: "active" }, { at: at(1) }), pairs.issue.privateKey);
  assert.equal((await mergeOne(v2, v3back, trust)).reason, "issued_at went backwards");
});

test("out of order: every arrival order ends on the highest version", async () => {
  const { doc, pairs } = await issuerWith("helpline.example");
  const trust = await createTrustList([doc]);
  const v1 = await first(pairs.issue);
  const v2 = await sign(supersede(v1, { valid_until: "2026-12-20T00:00:00Z" }, { at: at(1) }), pairs.issue.privateKey);
  const v3 = await sign(retract(v2, "wrong", { at: at(2) }), pairs.issue.privateKey);
  for (const order of [[v1, v2, v3], [v3, v2, v1], [v2, v3, v1], [v2, v1, v3]]) {
    const { held } = await merge(new Map(), order, trust);
    assert.equal(held.get("wl_7f3a").version, 3);
  }
});

test("invalid dates are refused", async () => {
  assert.equal(isValidTime("2026-02-30T00:00:00Z"), false);
  assert.equal(isValidTime("2026-11-20T25:00:00Z"), false);
  assert.equal(isValidTime("2026-11-20T09:00:00+01:00"), false);
  assert.equal(isValidTime("2026-11-20T09:00:00Z"), true);
  const { pairs } = await issuerWith("helpline.example");
  const v1 = await first(pairs.issue);
  assert.ok(validateRecord({ ...v1, valid_until: "2026-13-01T00:00:00Z" }).includes("bad valid_until"));
  assert.ok(validateRecord({ ...v1, issued_at: "yesterday" }).includes("bad issued_at"));
});

test("oversized histories are refused", async () => {
  const { pairs } = await issuerWith("helpline.example");
  const v1 = await first(pairs.issue);
  const n = MAX_HISTORY + 1;
  const big = { ...v1, version: n + 1, correction: { state: "none", history: Array.from({ length: n }, (_, i) => ({ version: i + 1, status: "active", at: "2026-11-20T09:00:00Z", note: "" })) } };
  assert.ok(validateRecord(big).some((e) => e.includes("longer than")));
  await assert.rejects(sign(big, pairs.issue.privateKey), /longer than/);
});

test("expired records are kept but never current", async () => {
  const { doc, pairs } = await issuerWith("helpline.example");
  const trust = await createTrustList([doc]);
  const v1 = await first(pairs.issue);
  assert.equal((await mergeOne(null, v1, trust)).accepted, true);
  assert.equal(isCurrent(v1, "2026-12-05T00:00:00Z"), false);
});

test("two issuers on the same subject keep separate records", async () => {
  const a = await issuerWith("helpline.example");
  const b = await issuerWith("bank.example");
  const trust = await createTrustList([a.doc, b.doc]);
  const ra = await first(a.pairs.issue, "wl_a1");
  const rb = await first(b.pairs.issue, "wl_b1");
  const backB = await sign(retract(rb, "Our mistake", { at: at(1) }), b.pairs.issue.privateKey);
  const { held } = await merge(new Map(), [ra, rb, backB], trust);
  assert.equal(held.size, 2);
  assert.equal(held.get("wl_a1").status, "active");
  assert.equal(held.get("wl_b1").status, "retracted");
  assert.equal(ra.subject.hash, rb.subject.hash);
  // B cannot reuse A's id to overwrite A's record.
  const clash = await sign({ ...supersede(ra, {}, { at: at(2) }), issuer: { key_id: b.pairs.issue.key_id } }, b.pairs.issue.privateKey);
  assert.equal((await mergeOne(ra, clash, trust)).reason, "different issuer");
});

test("a trust list refuses one key_id claimed by two issuers", async () => {
  const a = await issuerWith("helpline.example");
  const b = { ...a.doc, issuer: "copy.example" };
  await assert.rejects(createTrustList([a.doc, b]), /two issuers/);
});

test("verify is false for a record signed by an untrusted key", async () => {
  const { pairs } = await issuerWith("helpline.example");
  const v1 = await first(pairs.issue);
  const other = await generateKeyPair();
  assert.equal(await verify(v1, other.publicKey), false);
});
