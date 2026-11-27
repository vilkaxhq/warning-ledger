// Demo page. Uses the real library (L), the shared rules (Rules) and
// the reference relay handler (Relay), bundled by scripts/build-demo.js.

// ---------- theme, applied before first paint ----------
const THEME_KEY = "warning-ledger-theme";
function storedTheme() {
  try { return localStorage.getItem(THEME_KEY); } catch { return null; }
}
function applyTheme(t) {
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
}
applyTheme(storedTheme());

document.addEventListener("DOMContentLoaded", () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c]);

  // ---------- theme toggle ----------
  const themeBtn = $("theme");
  const isDark = () => document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  function drawTheme() {
    const dark = isDark();
    themeBtn.textContent = dark ? "Light" : "Dark";
    themeBtn.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
  }
  themeBtn.addEventListener("click", () => {
    const next = isDark() ? "light" : "dark";
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch { /* private mode: not remembered */ }
    drawTheme();
  });
  drawTheme();

  // ---------- correction demo ----------
  const ISSUER_KEY_ID = "demo-helpline-temp";
  const names = ["Helpline site", "Family member's phone", "Bank app"];
  const apps = names.map((name, i) => ({ name, online: i !== 1, held: null, cursor: "0", last: "" }));
  const relay = Relay.createRelay({ resolveKey: (id) => (id === ISSUER_KEY_ID ? issuer.publicKey : null) });
  const trusted = { resolveKey: (id) => (id === ISSUER_KEY_ID ? issuer.publicKey : null) };
  let issuer = null, forger = null, pubText = "", v1 = null, cur = null, sample = null;

  function log(text, kind) {
    const li = document.createElement("li");
    if (kind) li.className = kind;
    li.textContent = text;
    $("log").prepend(li);
    while ($("log").children.length > 8) $("log").lastChild.remove();
  }

  function drawApps() {
    $("who").innerHTML = apps.map((a, i) => {
      const r = a.held;
      const state = !a.online ? "Offline · missed updates wait at the relay"
        : !r ? "Nothing yet"
        : r.status === "retracted" ? "Withdrawn · <span class=\"mono\">v" + r.version + "</span>"
        : "Showing warning · <span class=\"mono\">v" + r.version + "</span>";
      const extra = a.online ? (a.last ? "<span class=\"mute\">" + esc(a.last) + "</span>" : "")
        : "<button type=\"button\" data-online=\"" + i + "\">Bring it back online</button>";
      return "<div id=\"w" + i + "\" class=\"" + (a.online ? "" : "off") + "\"><b>" + esc(a.name) + "</b><span class=\"mute\">" + state + "</span>" + extra + "</div>";
    }).join("");
    document.querySelectorAll("[data-online]").forEach((b) => b.addEventListener("click", () => bringOnline(Number(b.dataset.online))));
  }

  function flash(i, cls) {
    const el = $("w" + i);
    if (!el) return;
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), 900);
  }

  // A client asks the relay for everything since its cursor and merges.
  async function catchUp(i) {
    const a = apps[i];
    const res = await relay(new Request("https://relay.demo/records?since=" + encodeURIComponent(a.cursor)));
    const body = await res.json();
    const before = a.held ? a.held.version : 0;
    const { held } = await L.merge(new Map(a.held ? [[a.held.id, a.held]] : []), body.records, trusted);
    a.held = held.get("wl_7f3a") || null;
    a.cursor = body.cursor;
    const after = a.held ? a.held.version : 0;
    return { before, after };
  }

  async function publish(rec, label) {
    const res = await relay(new Request("https://relay.demo/records", { method: "POST", body: JSON.stringify(rec) }));
    const body = await res.json();
    log("Relay: " + label + " " + (body.accepted ? "accepted" : "rejected, " + body.reason) + ".", body.accepted ? "yes" : "no");
    for (let i = 0; i < apps.length; i++) {
      if (!apps[i].online) continue;
      const { before, after } = await catchUp(i);
      if (after !== before) { apps[i].last = ""; flash(i, "hit"); }
    }
    drawApps();
  }

  // Forgeries and replays sent straight to each client, as a hostile
  // relay would. Each client applies the merge rule itself.
  async function deliverDirect(rec, label) {
    for (let i = 0; i < apps.length; i++) {
      const a = apps[i];
      if (!a.online) continue;
      const r = await L.mergeOne(a.held, rec, trusted);
      if (r.accepted) { a.held = r.record; a.last = ""; flash(i, "hit"); }
      else { a.last = "Rejected " + label + ": " + r.reason; flash(i, "bad"); }
      log(a.name + ": " + label + " " + (r.accepted ? "accepted" : "rejected, " + r.reason) + ".", r.accepted ? "yes" : "no");
    }
    drawApps();
  }

  async function bringOnline(i) {
    const a = apps[i];
    a.online = true;
    const from = a.cursor;
    const { before, after } = await catchUp(i);
    const missed = after - before;
    a.last = missed > 0 ? "Caught up from cursor " + from + " to " + a.cursor + ": missed " + missed + (missed === 1 ? " version" : " versions") + ", now v" + after : "Back online, nothing missed";
    log(a.name + " is back online. " + a.last + ".", "yes");
    drawApps();
    flash(i, "hit");
  }

  async function makeV1() {
    return L.sign(L.createRecord({
      id: "wl_7f3a",
      subject: { kind: "url", hash: await L.hashSubject("url", "https://eu-tollpay.example/pay") },
      reasons: [{
        rule: "payment-link",
        says: Rules.RULES.find((r) => r.id === "payment-link").says,
        source: Rules.RULES_SOURCE,
        evidence: [{ ref: "https://helpline.example/reports/7f3a", provenance: "Example Helpline report, reviewed by two staff (demonstration)" }],
      }],
      notChecked: ["Sender identity", "Live link reputation"],
      issuer: { name: "Example Helpline (demonstration)", key_id: ISSUER_KEY_ID },
    }), issuer.privateKey);
  }

  $("issue").addEventListener("click", async () => {
    v1 = cur = await makeV1();
    await publish(cur, "warning v1");
    $("issue").disabled = true;
    $("retract").disabled = false;
    $("forge").disabled = false;
    drawRecord();
  });

  $("retract").addEventListener("click", async () => {
    cur = await L.sign(L.retract(cur, "Reviewed: the sender is real. Sorry."), issuer.privateKey);
    await publish(cur, "retraction v" + cur.version);
    $("retract").disabled = true;
    $("replay").disabled = false;
    drawRecord();
  });

  $("replay").addEventListener("click", () => deliverDirect(v1, "replayed v1"));

  $("forge").addEventListener("click", async () => {
    // Signed with the forger's own key, but claiming to be the helpline.
    const base = L.supersede(cur, { status: "active", reasons: v1.reasons }, { note: "Not from the helpline" });
    base.version = cur.version + 5;
    base.correction.history = Array.from({ length: base.version - 1 }, (_, k) => ({ version: k + 1, status: "active", at: base.issued_at, note: "" }));
    const fake = await L.sign(base, forger.privateKey);
    await deliverDirect(fake, "forged v" + fake.version);
  });

  // ---------- inspect ----------
  async function drawInspect() {
    if (!$("inspect").checked) { $("ins").hidden = true; return; }
    $("ins").hidden = false;
    const r = cur || sample;
    $("ins-key").textContent = pubText + " (temporary demonstration key)";
    $("ins-kid").textContent = ISSUER_KEY_ID;
    const ok = await L.verify(r, issuer.publicKey);
    $("ins-ok").innerHTML = ok
      ? "<span class=\"pass\">Valid</span>: Ed25519 signature over the payload below, checked with the public key above. Record <span class=\"mono\">" + esc(r.id) + " v" + r.version + "</span>" + (cur ? "" : " (not sent yet)") + "."
      : "<span class=\"fail\">Invalid issuer signature</span>.";
    $("ins-payload").textContent = L.signedPayload(r);
  }
  $("inspect").addEventListener("change", drawInspect);

  // ---------- record card ----------
  function drawRecord() {
    const r = cur || sample;
    const st = L.effectiveStatus(r);
    const label = { active: "Warning", needs_review: "Needs review", no_warning: "No warning", retracted: "Withdrawn by the issuer", expired: "No longer current" }[st];
    const ev = r.reasons.flatMap((x) => (x.evidence || []).map((e) => "<li>" + esc(e.provenance) + " · <span class=\"mono\">" + esc(e.ref) + "</span></li>"));
    const hist = r.correction.history.map((h) => "<li><span class=\"mono\">v" + h.version + "</span> " + esc(h.status) + " · <time class=\"mono\">" + esc(h.at) + "</time>" + (h.note ? " · " + esc(h.note) : "") + "</li>");
    $("card").innerHTML =
      "<p class=\"state " + (st === "active" ? "warn" : "unk") + "\">" + label + " · <span class=\"mono\">" + esc(r.id) + " v" + r.version + "</span></p>" +
      "<dl>" +
      "<dt>Why</dt><dd>" + (r.reasons.map((x) => esc(x.says)).join(". ") || "No reasons") + "</dd>" +
      "<dt>Evidence</dt><dd>" + (ev.length ? "<ul>" + ev.join("") + "</ul>" : "None given") + "</dd>" +
      "<dt>Rules</dt><dd>" + esc(r.reasons.map((x) => x.source).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "None") + "</dd>" +
      "<dt>Issuer</dt><dd>" + esc(r.issuer.name || "") + " · <span class=\"mono\">" + esc(r.issuer.key_id) + "</span></dd>" +
      "<dt>Checked</dt><dd><time class=\"mono\">" + esc(r.checked_at) + "</time></dd>" +
      "<dt>Valid until</dt><dd><time class=\"mono\">" + esc(r.valid_until) + "</time> · after that, out of date, not proven safe</dd>" +
      "<dt>Not checked</dt><dd>" + esc(r.not_checked.join(", ") || "Nothing listed") + "</dd>" +
      "<dt>Corrections</dt><dd>" + (hist.length ? "<ul>" + hist.join("") + "</ul>" : "None yet") + "</dd>" +
      "</dl>";
    $("raw").textContent = JSON.stringify(r, null, 2);
    drawInspect();
  }

  $("copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("raw").textContent);
      $("copy").textContent = "Copied";
    } catch {
      $("copy").textContent = "Copy failed";
    }
    setTimeout(() => { $("copy").textContent = "Copy"; }, 1500);
  });

  async function start() {
    try {
      issuer = await L.generateKeyPair();
      forger = await L.generateKeyPair();
    } catch {
      log("This browser cannot make Ed25519 keys, so the correction demo is off. Recent Firefox, Chrome and Safari can.", "no");
      $("card").textContent = "Needs a browser with Ed25519 support.";
      return;
    }
    pubText = await L.exportPublicKey(issuer.publicKey);
    sample = await makeV1();
    drawApps();
    drawRecord();
    $("issue").disabled = false;
  }
  drawApps();
  start();

  // ---------- example checker ----------
  const S = {
    toll: "Toll notice: you have an unpaid toll charge of €4.85. Pay by 23:59 today to avoid a €50 late fee: https://eu-tollpay.example/pay",
    mum: "hi mum its me, this is my new number, old phone broke 😩 save this one. can u do me a favour and pay a bill for me today? ill send it back tmrw x",
    bank: "Hi, it's Laura from your bank's fraud team. We've blocked a €740 payment to Amazon on your card. I'm sending you a code now, just read it back to me so I can cancel it.",
    job: "Hello! I'm Emma from a recruitment agency. We have a part-time remote job, 60 to 90 min a day, earn €300 a day just liking videos. Interested? Reply YES and I'll add you on WhatsApp",
    boss: "Sam, it's your boss. I'm stuck in a meeting and can't talk. I need 5 Apple gift cards of €100 for a client, today. Send me the codes and keep this between us, it's a surprise.",
    genuine: "Your GP appointment is on Tue 3 Dec at 10:40. Reply C to cancel. We will never ask for personal or bank details by text.",
  };
  const VIEW = { warn: "warn", unsure: "unk", none: "ok" };
  const stamp = (d) => d.toISOString().slice(0, 16).replace("T", " ") + " UTC";

  function check() {
    const t = $("msg").value.trim();
    const o = $("out");
    if (!t) { o.innerHTML = "<p class=\"mute\">Paste a message or pick an example.</p>"; return; }
    const r = Rules.score(t);
    const v = VIEW[r.verdict];
    const label = { warn: "Hold on. This looks like a scam.", unk: "Not sure. Check another way.", ok: "Nothing flagged by these checks." }[v];
    const why = r.hits.length ? r.hits.map((x) => esc(x.says)).join(". ") + "." : "None of the checks matched.";
    const next = v === "ok"
      ? "That isn't proof it's safe. If it asks for money or a code, contact the company through its own app."
      : "Don't use the link or number in the message. Contact the company through its own app or the number on your card.";
    const now = new Date();
    o.innerHTML = "<p class=\"state " + v + "\">" + label + "</p><p>" + why + "</p><p class=\"mute\">" + next + "</p>" +
      "<dl><dt>Checked</dt><dd><time class=\"mono\">" + stamp(now) + "</time></dd>" +
      "<dt>Valid until</dt><dd><time class=\"mono\">" + new Date(now.getTime() + 14 * 864e5).toISOString().slice(0, 10) + "</time></dd>" +
      "<dt>Not checked</dt><dd>" + esc(Rules.notCheckedFor(t).join(", ")) + "</dd>" +
      "<dt>Ruleset</dt><dd>Demo rules <span class=\"mono\">" + esc(Rules.RULESET_VERSION) + "</span></dd></dl>" +
      "<div class=\"bar\"><button type=\"button\" id=\"wrong\">Challenge this warning</button><span class=\"mute\" id=\"wm\"></span></div>";
    $("wrong").addEventListener("click", () => {
      $("wm").textContent = "Dispute noted in this demonstration. Nothing has been submitted.";
      $("wrong").disabled = true;
    });
  }

  function marks(t) {
    const m = [];
    Rules.RULES.forEach((r) => { const x = r.re.exec(t); if (x) m.push({ a: x.index, b: x.index + x[0].length, s: r.says }); });
    m.sort((p, q) => p.a - q.a);
    let o = "", i = 0;
    m.forEach((k) => {
      if (k.a < i) return;
      o += esc(t.slice(i, k.a)) + "<mark title=\"" + esc(k.s) + "\">" + esc(t.slice(k.a, k.b)) + "<sup>" + esc(k.s) + "</sup></mark>";
      i = k.b;
    });
    return o + esc(t.slice(i));
  }
  function clues() {
    const b = $("xr");
    if (!$("xray").checked) { b.hidden = true; return; }
    const t = $("msg").value.trim();
    b.innerHTML = t ? marks(t) : "";
    b.hidden = !t;
  }
  $("check").addEventListener("click", () => { check(); clues(); });
  $("xray").addEventListener("change", clues);
  document.querySelectorAll("[data-s]").forEach((b) => b.addEventListener("click", () => { $("msg").value = S[b.dataset.s]; check(); clues(); }));
  $("msg").addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); check(); clues(); } });
  $("msg").value = S.toll;
  check();

  // ---------- evaluation ----------
  let tp = 0, fn = 0, fp = 0, tn = 0, rows = "";
  for (const [text, scam] of Rules.SAMPLES) {
    const flagged = Rules.score(text).verdict === "warn";
    if (scam) flagged ? tp++ : fn++; else flagged ? fp++ : tn++;
    rows += "<tr><td>" + esc(text) + "</td><td>" + (scam ? "Scam" : "Genuine") + " · " + (flagged ? "flagged" : "not flagged") + "</td></tr>";
  }
  $("tbl").innerHTML = rows;
  $("matrix").innerHTML =
    "<tr><th></th><th scope=\"col\">Flagged</th><th scope=\"col\">Not flagged</th></tr>" +
    "<tr><th scope=\"row\">Scam (" + (tp + fn) + ")</th><td>" + tp + "<small>caught</small></td><td>" + fn + "<small>missed</small></td></tr>" +
    "<tr><th scope=\"row\">Genuine (" + (fp + tn) + ")</th><td>" + fp + "<small>false alarm</small></td><td>" + tn + "<small>left alone</small></td></tr>";
});
