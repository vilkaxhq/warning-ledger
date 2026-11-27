import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { score, SAMPLES } from "../rules.js";

test("demo rules on the sixteen samples match docs/false-alarms.md", () => {
  let caught = 0, falseWarn = 0, unsureGenuine = 0;
  for (const [text, isScam] of SAMPLES) {
    const v = score(text).verdict;
    if (isScam && v === "warn") caught++;
    if (!isScam && v === "warn") falseWarn++;
    if (!isScam && v === "unsure") unsureGenuine++;
  }
  assert.equal(SAMPLES.length, 16);
  assert.equal(caught, 5);
  assert.equal(falseWarn, 0);
  assert.equal(unsureGenuine, 1);
});

test("the add-on ships the same library and rules as lib/", () => {
  for (const f of ["ledger.js", "rules.js"]) {
    const a = readFileSync(new URL("../" + f, import.meta.url), "utf8");
    const b = readFileSync(new URL("../../addon/lib/" + f, import.meta.url), "utf8");
    assert.equal(a, b, f + " differs; run scripts/sync-addon.sh");
  }
});
