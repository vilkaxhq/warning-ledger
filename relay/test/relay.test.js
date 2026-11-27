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
  assert.equal((await res.json()).reason, "invalid issuer signature");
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

test("catch-up: a client that missed updates gets them with since=<cursor>", async () => {
  const { trustedKeys, kp, v1, v2 } = await setup();
  const relay = createRelay({ trustedKeys });
  const first = await (await relay(get("/records?since=0"))).json();
  assert.deepEqual([first.cursor, first.records.length, first.guarantee], ["0", 0, "latest"]);

  await relay(post(v1));
  const seen = await (await relay(get("/records?since=" + first.cursor))).json();
  assert.equal(seen.records.length, 1);
  const cursor = seen.cursor;

  // The client goes offline. Two more changes happen.
  await relay(post(v2));
  const other = await sign(createRecord({
    id: "wl_9b10",
    subject: { kind: "phone", hash: await hashSubject("phone", "+34 600 000 000") },
    status: "needs_review", checkedAt: T0, issuer: { key_id: "helpline-2026" },
  }), kp.privateKey);
  await relay(post(other));

  const caught = await (await relay(get("/records?since=" + cursor))).json();
  assert.deepEqual(caught.records.map((r) => [r.id, r.version]), [["wl_7f3a", 2], ["wl_9b10", 1]]);
  const none = await (await relay(get("/records?since=" + caught.cursor))).json();
  assert.equal(none.records.length, 0);
  assert.equal(none.cursor, caught.cursor);
  assert.equal((await relay(get("/records?since=abc"))).status, 400);
});

test("privacy mode turns off single-subject and single-record queries", async () => {
  const { trustedKeys, v1 } = await setup();
  const relay = createRelay({ trustedKeys, privacy: true });
  await relay(post(v1));
  assert.equal((await relay(get("/records?subject=" + v1.subject.hash))).status, 403);
  assert.equal((await relay(get("/records/wl_7f3a"))).status, 403);
  assert.equal((await (await relay(get("/records"))).json()).records.length, 1);
});

test("full-history relay keeps every version and refuses gaps", async () => {
  const { trustedKeys, kp, v1, v2 } = await setup();
  const v3 = await sign(supersede(v2, { status: "active", reasons: v1.reasons }, { note: "Reopened", at: new Date("2026-11-21T09:00:00Z") }), kp.privateKey);
  const full = createRelay({ trustedKeys, history: "full" });
  assert.equal((await full(post(v1))).status, 201);
  const gap = await full(post(v3));
  assert.equal(gap.status, 409);
  assert.equal((await gap.json()).reason, "missing intermediate version");
  await full(post(v2));
  await full(post(v3));
  const h = await (await full(get("/records/wl_7f3a/history"))).json();
  assert.deepEqual(h.records.map((r) => r.version), [1, 2, 3]);

  const latest = createRelay({ trustedKeys });
  await latest(post(v1));
  assert.equal((await latest(post(v3))).status, 200);
  assert.equal((await latest(get("/records/wl_7f3a/history"))).status, 404);
});

test("simultaneous posts in any order leave the highest version", async () => {
  const { trustedKeys, kp, v1, v2 } = await setup();
  const v3 = await sign(supersede(v2, { status: "active", reasons: v1.reasons }, { note: "Reopened", at: new Date("2026-11-21T09:00:00Z") }), kp.privateKey);
  const relay = createRelay({ trustedKeys });
  const codes = await Promise.all([v3, v1, v2, v1, v3].map((r) => relay(post(r)).then((x) => x.status)));
  assert.equal(codes.filter((c) => c === 201).length, 1);
  assert.equal((await (await relay(get("/records/wl_7f3a"))).json()).version, 3);
});

test("a relay that restarts keeps its records and its cursor", async () => {
  const { trustedKeys, v1, v2 } = await setup();
  const dir = await mkdtemp(join(tmpdir(), "wl-relay-"));
  const file = join(dir, "records.json");
  try {
    const a = createRelay({ store: await fileStore(file), trustedKeys });
    await a(post(v1));
    const { cursor } = await (await a(get("/records?since=0"))).json();
    const b = createRelay({ store: await fileStore(file), trustedKeys });
    await b(post(v2));
    const after = await (await b(get("/records?since=" + cursor))).json();
    assert.deepEqual(after.records.map((r) => r.version), [2]);
    assert.equal(Number(after.cursor), Number(cursor) + 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("an oversized history is refused by size", async () => {
  const { trustedKeys, v1 } = await setup();
  const relay = createRelay({ trustedKeys });
  const history = Array.from({ length: 300 }, (_, i) => ({ version: i + 1, status: "active", at: "2026-11-20T09:00:00Z", note: "" }));
  const big = { ...v1, version: 301, correction: { state: "none", history } };
  assert.equal((await relay(post(big))).status, 413);
});
