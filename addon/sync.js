// Optional corrections from a relay. Off unless the user sets a relay
// URL and a trusted issuer key on the options page. The add-on downloads
// the whole list and matches locally, so no subject is ever sent.

import { merge, importPublicKey, SCHEMA } from "./lib/ledger.js";

const MIN_INTERVAL = 60 * 60 * 1000;

export async function getSettings() {
  const { settings } = await browser.storage.local.get("settings");
  return { relayUrl: "", keyId: "", publicKey: "", ...(settings || {}) };
}

export async function syncCorrections({ force = false } = {}) {
  const s = await getSettings();
  if (!s.relayUrl || !s.keyId || !s.publicKey) return { skipped: "relay is off" };
  const { lastSync = 0, corrections = {} } = await browser.storage.local.get(["lastSync", "corrections"]);
  if (!force && Date.now() - lastSync < MIN_INTERVAL) return { skipped: "synced recently" };

  const url = new URL("records", s.relayUrl.endsWith("/") ? s.relayUrl : s.relayUrl + "/");
  if (!(await browser.permissions.contains({ origins: [url.origin + "/*"] }))) {
    return { error: "No permission for " + url.origin + ". Save the relay again on the options page." };
  }
  const res = await fetch(url, { credentials: "omit", cache: "no-store" });
  if (!res.ok) return { error: "Relay answered " + res.status };
  const body = await res.json();
  if (!body || body.schema !== SCHEMA || !Array.isArray(body.records)) return { error: "Relay sent something that is not a record list" };

  const key = await importPublicKey(s.publicKey);
  const resolveKey = (id) => (id === s.keyId ? key : null);
  const { held, results } = await merge(new Map(Object.entries(corrections)), body.records, { resolveKey });
  await browser.storage.local.set({ corrections: Object.fromEntries(held), lastSync: Date.now() });
  return {
    accepted: results.filter((r) => r.accepted).length,
    rejected: results.filter((r) => !r.accepted && r.reason !== "already held").length,
    held: held.size,
  };
}

export async function correctionsFor(hashes) {
  const { corrections = {} } = await browser.storage.local.get("corrections");
  return Object.values(corrections).filter((r) => hashes.includes(r.subject.hash));
}
