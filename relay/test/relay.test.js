import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRelay } from "../handler.js";
import worker from "../worker.js";
import { fileStore, nodeAdapter } from "../server.js";
import { createRecord, sign, retract, supersede, hashSubject, generateKeyPair, exportPublicKey, hmacTestKey } from "../../lib/ledger.js";

const T0 = new Date("2026-11-20T09:00:00Z");

async function setup() {
  const kp = await generateKeyPair();
  const trustedKeys = { "helpline-2026": await exportPublicKey(kp.publicKey) };
  const v1 = await sign(createRecord({
    id: "wl_7f3a",
    subject: { kind: "url", hash: await hashSubject("url", "http://meow-prize.top/claim") },
    reasons: [{ rule: "payment-link", says: "Asks for a payment through an unencrypted link", source: "demo rules" }],
    checkedAt: T0,
    notChecked: ["Sender identity"],
    issuer: { name: "Example Helpline", key_id: "helpline-2026" },
  }), kp.privateKey);
  const v2 = await sign(retract(v1, "Reviewed: sender is real, sorry", { at: T0 }), kp.privateKey);
  return { kp, trustedKeys, v1, v2 };
}

const post = (rec) => new Request("http://relay.test/records", { method: "POST", body: JSON.stringify(rec) });
const get = (p) => new Request("http://relay.test" + p);

test("accepts v1, then the signed retraction, and serves the latest", async () => {
  const { trustedKeys, v1, v2 } = await setup();
  const relay = createRelay({ trustedKeys });
  assert.equal((await relay(post(v1))).status, 201);
  assert.equal((await relay(post(v2))).status, 200);
  const one = await (await relay(get("/records/wl_7f3a"))).json();
  assert.equal(one.version, 2);
  assert.equal(one.status, "retracted");
  const all = await (await relay(get("/records"))).json();
  assert.equal(all.records.length, 1);
});

test("rejects an older version once a newer one is held", async () => {
  const { trustedKeys, v1, v2 } = await setup();
  const relay = createRelay({ trustedKeys });
  await relay(post(v1));
  await relay(post(v2));
  const res = await relay(post(v1));
  assert.equal(res.status, 409);
  assert.equal((await res.json()).reason, "older version");
});

test("rejects a forged update with a higher version", async () => {
  const { trustedKeys, v1, v2 } = await setup();
  const relay = createRelay({ trustedKeys });
  await relay(post(v1));
  await relay(post(v2));
  const forged = { ...structuredClone(v2), version: 7, status: "active" };
  const res = await relay(post(forged));
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, "bad signature");
  assert.equal((await (await relay(get("/records/wl_7f3a"))).json()).version, 2);
});

test("rejects unknown issuers and HMAC-signed records", async () => {
  const { trustedKeys, v1 } = await setup();
  const relay = createRelay({ trustedKeys });
  const stranger = await generateKeyPair();
  const other = await sign(supersede(v1, {}), stranger.privateKey);
  assert.equal((await relay(post(other))).status, 403);
  const hmac = await sign(v1, await hmacTestKey("ledger-test-key"));
  assert.equal((await relay(post(hmac))).status, 403);
});

test("rejects bad input", async () => {
  const relay = createRelay({});
  assert.equal((await relay(new Request("http://relay.test/records", { method: "POST", body: "{nope" }))).status, 400);
  assert.equal((await relay(new Request("http://relay.test/records", { method: "POST", body: "x".repeat(20000) }))).status, 413);
  assert.equal((await relay(get("/nothing"))).status, 404);
});

test("filters by subject hash", async () => {
  const { trustedKeys, v1 } = await setup();
  const relay = createRelay({ trustedKeys });
  await relay(post(v1));
  const hit = await (await relay(get("/records?subject=" + v1.subject.hash))).json();
  const miss = await (await relay(get("/records?subject=sha256:" + "0".repeat(64)))).json();
  assert.equal(hit.records.length, 1);
  assert.equal(miss.records.length, 0);
});

test("worker entry reads TRUSTED_KEYS from env", async () => {
  const { trustedKeys, v1 } = await setup();
  const env = { TRUSTED_KEYS: JSON.stringify(trustedKeys) };
  const res = await worker.fetch(post(v1), env);
  assert.equal(res.status, 201);
  assert.match(res.headers.get("content-type"), /warning-ledger/);
});

test("node entry persists to a file across restarts", async () => {
  const { trustedKeys, v1, v2 } = await setup();
  const dir = await mkdtemp(join(tmpdir(), "wl-relay-"));
  const file = join(dir, "records.json");
  try {
    const server = createServer(nodeAdapter(createRelay({ store: await fileStore(file), trustedKeys })));
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const base = "http://127.0.0.1:" + server.address().port;
    for (const rec of [v1, v2]) {
      const res = await fetch(base + "/records", { method: "POST", body: JSON.stringify(rec) });
      assert.ok(res.ok);
    }
    await new Promise((r) => server.close(r));

    const again = createRelay({ store: await fileStore(file), trustedKeys });
    const rec = await (await again(get("/records/wl_7f3a"))).json();
    assert.equal(rec.version, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
