import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { verify, importPublicKey, merge, validateRecord } from "../ledger.js";

const dir = new URL("../../examples/", import.meta.url);
const load = (p) => JSON.parse(readFileSync(new URL(p, dir), "utf8"));
const issuer = load("issuer-key.json");
const schema = JSON.parse(readFileSync(new URL("../../schema/warning-record.schema.json", import.meta.url), "utf8"));

const files = [
  ...readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "issuer-key.json"),
  ...readdirSync(new URL("retraction-chain/", dir)).map((f) => "retraction-chain/" + f),
];

test("every example is well formed and verifies with the published key", async () => {
  const key = await importPublicKey(issuer.public_key);
  assert.ok(files.length >= 6);
  for (const f of files) {
    const rec = load(f);
    assert.deepEqual(validateRecord(rec), [], f);
    assert.equal(await verify(rec, key), true, f);
  }
});

test("examples use only fields the JSON Schema allows", () => {
  for (const f of files) {
    const rec = load(f);
    for (const k of Object.keys(rec)) assert.ok(k in schema.properties, f + ": " + k);
    for (const k of schema.required) assert.ok(k in rec, f + ": missing " + k);
  }
});

test("the retraction chain ends retracted whatever order it arrives in", async () => {
  const key = await importPublicKey(issuer.public_key);
  const chain = ["v3-retracted.json", "v1.json", "v2.json"].map((f) => load("retraction-chain/" + f));
  const { held, results } = await merge(new Map(), chain, { resolveKey: () => key });
  assert.equal(held.get("wl_7f3a").version, 3);
  assert.equal(held.get("wl_7f3a").status, "retracted");
  assert.deepEqual(results.map((r) => r.accepted), [true, false, false]);
});
