import { importPublicKey } from "../lib/ledger.js";
import { getSettings, syncCorrections } from "../sync.js";

const $ = (id) => document.getElementById(id);
const say = (t) => ($("status").textContent = t);

function originOf(value) {
  const u = new URL(value);
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(local && u.protocol === "http:")) {
    throw new Error("The relay must use https (http is allowed only for localhost).");
  }
  return u.origin;
}

async function load() {
  const s = await getSettings();
  $("relay").value = s.relayUrl;
  $("keyid").value = s.keyId;
  $("pub").value = s.publicKey;
  say(s.relayUrl ? "Relay is on." : "Relay is off.");
  const { disputes = [] } = await browser.storage.local.get("disputes");
  $("dcount").textContent = disputes.length + " saved";
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  let origin;
  try {
    origin = originOf($("relay").value.trim());
  } catch (err) {
    say(err.message || "That is not a valid URL.");
    return;
  }
  // The permission request has to run straight from the click.
  browser.permissions.request({ origins: [origin + "/*"] }).then(async (granted) => {
    if (!granted) return say("Permission was not granted. The relay stays off.");
    const keyId = $("keyid").value.trim();
    const publicKey = $("pub").value.trim();
    try {
      await importPublicKey(publicKey);
    } catch {
      return say("That public key could not be read. It should be 32 bytes, base64url.");
    }
    if (!keyId) return say("Enter the issuer key id.");
    await browser.storage.local.set({ settings: { relayUrl: $("relay").value.trim(), keyId, publicKey }, lastSync: 0, cursor: "0" });
    say("Saved. Fetching...");
    report(await syncCorrections({ force: true }).catch((err) => ({ error: String(err.message || err) })));
  });
});

$("off").addEventListener("click", async () => {
  const s = await getSettings();
  if (s.relayUrl) {
    try {
      await browser.permissions.remove({ origins: [originOf(s.relayUrl) + "/*"] });
    } catch {}
  }
  await browser.storage.local.remove(["settings", "corrections", "lastSync"]);
  await load();
  say("Relay is off. Stored corrections were removed.");
});

$("sync").addEventListener("click", async () => {
  say("Fetching...");
  report(await syncCorrections({ force: true }).catch((err) => ({ error: String(err.message || err) })));
});

$("dclear").addEventListener("click", async () => {
  await browser.storage.local.remove("disputes");
  await load();
});

function report(r) {
  if (r.skipped) say("Not fetched: " + r.skipped + ".");
  else if (r.error) say("Not fetched: " + r.error);
  else say("Accepted " + r.accepted + ", rejected " + r.rejected + ". Holding " + r.held + " records.");
}

load();
