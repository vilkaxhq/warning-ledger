// Regenerates examples/ with a fresh Ed25519 key. The private key is
// thrown away; only the public key is written, so the examples can be
// verified but not re-signed.
//
//   node scripts/make-examples.js

import { writeFile, mkdir } from "node:fs/promises";
import {
  createRecord, sign, supersede, retract, hashSubject, generateKeyPair, exportPublicKey,
} from "../lib/ledger.js";

const out = new URL("../examples/", import.meta.url);
await mkdir(out, { recursive: true });
const { publicKey, privateKey } = await generateKeyPair();
const retractor = await generateKeyPair();
const issuer = { name: "Example Helpline (test issuer)", key_id: "example-helpline-2026" };
const write = (name, obj) => writeFile(new URL(name, out), JSON.stringify(obj, null, 2) + "\n");

await write("issuer-key.json", { key_id: issuer.key_id, alg: "Ed25519", public_key: await exportPublicKey(publicKey) });
// What helpline.example would serve at /.well-known/warning-ledger.json.
await mkdir(new URL("issuer-document/", out), { recursive: true });
await write("issuer-document/warning-ledger.json", {
  schema: "warning-ledger-issuer/0.3",
  issuer: "helpline.example",
  name: "Example Helpline (test issuer)",
  dispute_url: "https://helpline.example/disputes",
  keys: [
    { key_id: issuer.key_id, alg: "Ed25519", public_key: await exportPublicKey(publicKey), role: "issue" },
    { key_id: "example-helpline-retract-2026", alg: "Ed25519", public_key: await exportPublicKey(retractor.publicKey), role: "retract" },
  ],
});

const T = (s) => new Date(s);

await write("active-url.json", await sign(createRecord({
  id: "wl_2c91",
  subject: { kind: "url", hash: await hashSubject("url", "http://redeliver-eu.top/pay") },
  reasons: [
    {
      rule: "payment-link", says: "Asks for a payment through an unencrypted link", source: "warning-ledger demo rules 0.3",
      evidence: [{ ref: "https://helpline.example/reports/2c91", provenance: "Example Helpline report 2c91, reviewed by two staff", collected_at: "2026-11-20T08:40:00Z" }],
    },
    { rule: "deadline", says: "Uses a deadline to rush you", source: "warning-ledger demo rules 0.3" },
  ],
  checkedAt: T("2026-11-20T09:00:00Z"),
  validDays: 14,
  notChecked: ["Sender identity", "Live link reputation"],
  issuer,
}), privateKey));

await write("needs-review-phone.json", await sign(createRecord({
  id: "wl_5e07",
  subject: { kind: "phone", hash: await hashSubject("phone", "+34 600 000 000") },
  status: "needs_review",
  reasons: [{ rule: "reports", says: "Three readers reported calls asking for a card PIN", source: "Example Helpline call log" }],
  checkedAt: T("2026-11-21T15:30:00Z"),
  validDays: 7,
  notChecked: ["Whether the number is spoofed", "Who owns the number"],
  issuer,
}), privateKey));

await write("no-warning-message.json", await sign(createRecord({
  id: "wl_9a44",
  subject: { kind: "message", hash: await hashSubject("message", "Library reminder: 'The Art of Saying No' is due back on Friday.") },
  status: "no_warning",
  reasons: [],
  checkedAt: T("2026-11-22T10:00:00Z"),
  validDays: 3,
  notChecked: ["Sender identity", "Anything outside the five demo rules"],
  issuer,
}), privateKey));

// Retraction chain: issued, extended, then withdrawn.
const v1 = await sign(createRecord({
  id: "wl_7f3a",
  subject: { kind: "url", hash: await hashSubject("url", "http://meow-prize.top/claim") },
  reasons: [{ rule: "payment-link", says: "Asks for a payment through an unencrypted link", source: "warning-ledger demo rules 0.3" }],
  checkedAt: T("2026-11-18T08:00:00Z"),
  validDays: 14,
  notChecked: ["Sender identity", "Live link reputation"],
  issuer,
}), privateKey);
const v2 = await sign(supersede(v1, {
  checked_at: "2026-11-21T08:00:00Z",
  valid_until: "2026-12-05T08:00:00Z",
}, { note: "Rechecked; still live", at: T("2026-11-21T08:00:00Z") }), privateKey);
// The retraction is signed with the issuer's delegated retraction key.
const v3 = await sign(retract(v2, "Reviewed: the sender is a real pet charity. Sorry.", { at: T("2026-11-24T12:00:00Z") }), retractor.privateKey, { keyId: "example-helpline-retract-2026" });
await mkdir(new URL("retraction-chain/", out), { recursive: true });
await write("retraction-chain/v1.json", v1);
await write("retraction-chain/v2.json", v2);
await write("retraction-chain/v3-retracted.json", v3);
console.log("examples written");
