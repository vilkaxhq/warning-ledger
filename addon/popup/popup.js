import { hashSubject, effectiveStatus } from "../lib/ledger.js";
import { score, reasonsFor, notCheckedFor } from "../lib/rules.js";
import { syncCorrections, correctionsFor } from "../sync.js";

const $ = (id) => document.getElementById(id);
const VALID_DAYS = 14;

const LABEL = {
  warn: "Hold on. This looks like a scam.",
  unsure: "Not sure. Check another way.",
  none: "Nothing flagged by these checks.",
};
const NEXT = {
  warn: "Don't use the link or number in the message. Contact the company through its own app or the number on your card.",
  unsure: "Don't use the link or number in the message. Contact the company through its own app or the number on your card.",
  none: "That isn't proof it's safe. If it asks for money or a code, contact the company through its own app.",
};

function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

function fmt(d) {
  return d.toISOString().slice(0, 16).replace("T", " ") + " UTC";
}

async function subjectHashes(text) {
  const hashes = [await hashSubject("message", text)];
  for (const u of text.match(/https?:\/\/[^\s"'<>]+/gi) || []) hashes.push(await hashSubject("url", u));
  return hashes;
}

async function check() {
  const text = $("msg").value.trim();
  const out = $("out");
  out.replaceChildren();
  out.hidden = false;
  out.className = "result";
  if (!text) {
    out.append(el("p", { class: "mute" }, "Paste a message first."));
    return;
  }

  const r = score(text);
  const now = new Date();
  const until = new Date(now.getTime() + VALID_DAYS * 864e5);
  const reasons = reasonsFor(r.hits);
  out.classList.add(r.verdict);

  out.append(el("p", { class: "state" }, LABEL[r.verdict]));
  out.append(el("p", {}, reasons.length ? reasons.map((x) => x.says).join(". ") + "." : "None of the checks matched."));
  out.append(el("p", { class: "mute" }, NEXT[r.verdict]));

  const dl = el("dl");
  dl.append(el("dt", {}, "Checked"), el("dd", {}, fmt(now)));
  dl.append(el("dt", {}, "Valid until"), el("dd", {}, until.toISOString().slice(0, 10)));
  dl.append(el("dt", {}, "Not checked"), el("dd", {}, notCheckedFor(text).join(", ")));
  dl.append(el("dt", {}, "Source"), el("dd", {}, reasons.length ? reasons[0].source : "warning-ledger demo rules 0.3"));
  out.append(dl);

  const hashes = await subjectHashes(text);
  for (const c of await correctionsFor(hashes)) {
    const st = effectiveStatus(c);
    const issuer = c.issuer.name || c.issuer.key_id;
    let line;
    if (st === "retracted") {
      const last = c.correction.history[c.correction.history.length - 1];
      line = issuer + " withdrew its warning (v" + c.version + ")" + (last && last.note ? ": " + last.note : ".");
    } else if (st === "expired") {
      line = issuer + " had a warning that expired on " + c.valid_until.slice(0, 10) + ". Expired is not the same as safe.";
    } else {
      line = issuer + " (v" + c.version + "): " + (c.reasons.map((x) => x.says).join(". ") || st);
    }
    out.append(el("p", { class: "note" }, "Signed correction. " + line));
  }

  const bar = el("div", { class: "bar" });
  const wrong = el("button", { type: "button" }, "This is wrong");
  const msg = el("span", { class: "mute" });
  wrong.addEventListener("click", async () => {
    const { disputes = [] } = await browser.storage.local.get("disputes");
    disputes.push({
      at: new Date().toISOString(),
      subject: hashes[0],
      verdict: r.verdict,
      rules: r.hits.map((h) => h.id),
    });
    await browser.storage.local.set({ disputes: disputes.slice(-200) });
    wrong.disabled = true;
    msg.textContent = "Saved on this device as disputed. Nothing was sent.";
  });
  bar.append(wrong, msg);
  out.append(bar);
}

$("check").addEventListener("click", check);
$("msg").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    check();
  }
});
$("opts").addEventListener("click", (e) => {
  e.preventDefault();
  browser.runtime.openOptionsPage();
});
if (new URLSearchParams(location.search).has("tab")) document.body.classList.add("tab");

(async () => {
  const { pending } = await browser.storage.session.get("pending");
  if (pending) {
    await browser.storage.session.remove("pending");
    $("msg").value = pending;
  }
  await syncCorrections().catch(() => {});
  if (pending) check();
  else $("msg").focus();
})();
