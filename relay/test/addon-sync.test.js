// Runs the add-on's sync code against the relay, with a fake `browser`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRelay } from "../handler.js";
import { createRecord, sign, retract, hashSubject, generateKeyPair, exportPublicKey } from "../../lib/ledger.js";

function fakeBrowser(local) {
  return {
    storage: {
      local: {
        async get(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => k in local).map((k) => [k, structuredClone(local[k])]));
        },
        async set(obj) { Object.assign(local, structuredClone(obj)); },
      },
    },
    permissions: { async contains() { return true; } },
  };
}

test("add-on keeps the signed retraction and drops a forgery", async () => {
  const kp = await generateKeyPair();
  const pub = await exportPublicKey(kp.publicKey);
  const relay = createRelay({ trustedKeys: { h: pub } });
  const subject = { kind: "url", hash: await hashSubject("url", "http://meow-prize.top/claim") };
  const v1 = await sign(createRecord({
    id: "wl_7f3a", subject, issuer: { key_id: "h", name: "Helpline" },
    reasons: [{ rule: "payment-link", says: "Asks for a payment", source: "demo" }],
  }), kp.privateKey);
  const v2 = await sign(retract(v1, "Sender is real"), kp.privateKey);
  for (const r of [v1, v2]) await relay(new Request("http://relay.test/records", { method: "POST", body: JSON.stringify(r) }));

  // A relay that has been tampered with adds a forged higher version.
  const forged = { ...structuredClone(v2), version: 9, status: "active" };
  const local = { settings: { relayUrl: "https://relay.test/", keyId: "h", publicKey: pub } };
  globalThis.browser = fakeBrowser(local);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const res = await relay(new Request(String(url)));
    const body = await res.json();
    body.records.push(forged);
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try {
    const { syncCorrections, correctionsFor } = await import("../../addon/sync.js");
    const r = await syncCorrections({ force: true });
    assert.equal(r.accepted, 1);
    assert.equal(r.rejected, 1);
    const [c] = await correctionsFor([subject.hash]);
    assert.equal(c.version, 2);
    assert.equal(c.status, "retracted");
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.browser;
  }
});

test("add-on makes no request when no relay is set", async () => {
  globalThis.browser = fakeBrowser({});
  const realFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error("no"); };
  try {
    const { syncCorrections } = await import("../../addon/sync.js");
    const r = await syncCorrections({ force: true });
    assert.equal(r.skipped, "relay is off");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.browser;
  }
});

test("add-on asks only for changes since its last sync", async () => {
  const kp = await generateKeyPair();
  const pub = await exportPublicKey(kp.publicKey);
  const relay = createRelay({ trustedKeys: { h: pub } });
  const subject = { kind: "url", hash: await hashSubject("url", "http://meow-prize.top/claim") };
  const v1 = await sign(createRecord({
    id: "wl_7f3a", subject, issuer: { key_id: "h" },
    reasons: [{ rule: "payment-link", says: "Asks for a payment", source: "demo" }],
  }), kp.privateKey);
  const put = (r) => relay(new Request("http://relay.test/records", { method: "POST", body: JSON.stringify(r) }));
  await put(v1);
  const local = { settings: { relayUrl: "https://relay.test/", keyId: "h", publicKey: pub } };
  globalThis.browser = fakeBrowser(local);
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url) => { asked.push(new URL(String(url)).search); return relay(new Request(String(url))); };
  try {
    const { syncCorrections, correctionsFor } = await import("../../addon/sync.js");
    await syncCorrections({ force: true });
    await put(await sign(retract(v1, "Sender is real"), kp.privateKey));
    const r = await syncCorrections({ force: true });
    assert.deepEqual(asked, ["?since=0", "?since=1"]);
    assert.equal(r.accepted, 1);
    assert.equal((await correctionsFor([subject.hash]))[0].status, "retracted");
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.browser;
  }
});
