// warning-ledger/0.3 reference library.
// Plain ES module, no dependencies. Works in Node 22+ and in browsers
// that support WebCrypto Ed25519.

export const SCHEMA = "warning-ledger/0.3";
export const MEDIA_TYPE = "application/vnd.warning-ledger+json";

export const STATUSES = ["active", "needs_review", "no_warning", "retracted", "expired"];
export const CORRECTION_STATES = ["none", "disputed", "retracted"];
export const SUBJECT_KINDS = ["url", "phone", "message", "account", "app"];

const enc = new TextEncoder();
const subtle = globalThis.crypto.subtle;

// ---------- encoding helpers ----------

export function toBase64url(bytes) {
  const b = new Uint8Array(bytes);
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64url(text) {
  if (typeof text !== "string" || !/^[A-Za-z0-9_-]*$/.test(text)) {
    throw new TypeError("not base64url");
  }
  const pad = text.length % 4 ? "=".repeat(4 - (text.length % 4)) : "";
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// Canonical JSON: object keys sorted by code point, no whitespace.
// Numbers must be finite. This is the byte string that gets signed.
export function canonicalize(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (typeof value === "object") {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalize(value[k])).join(",") + "}";
  }
  throw new TypeError("cannot canonicalize " + typeof value);
}

function signingBytes(record) {
  const copy = { ...record };
  delete copy.sig;
  return enc.encode(canonicalize(copy));
}

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

// ---------- subjects ----------

export function normalizeSubject(kind, value) {
  let v = String(value).normalize("NFC").trim().replace(/\s+/g, " ");
  if (kind === "phone") v = v.replace(/[^\d+]/g, "");
  if (kind === "url") v = v.toLowerCase().replace(/\/+$/, "");
  if (kind === "account" || kind === "app") v = v.toLowerCase();
  return v;
}

// Returns "sha256:<hex>". Only this goes over the wire, never the text.
export async function hashSubject(kind, value) {
  if (!SUBJECT_KINDS.includes(kind)) throw new TypeError("unknown subject kind: " + kind);
  const digest = await subtle.digest("SHA-256", enc.encode(kind + ":" + normalizeSubject(kind, value)));
  return "sha256:" + Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
}

// ---------- create / validate ----------

function isoDate(d) {
  return new Date(d).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function createRecord({
  id,
  subject,
  status = "active",
  reasons = [],
  checkedAt = new Date(),
  validDays = 14,
  validUntil,
  notChecked = [],
  issuer,
}) {
  if (!id) throw new TypeError("id is required");
  if (!issuer || !issuer.key_id) throw new TypeError("issuer.key_id is required");
  const checked = new Date(checkedAt);
  const until = validUntil ? new Date(validUntil) : new Date(checked.getTime() + validDays * 864e5);
  const record = {
    schema: SCHEMA,
    id,
    version: 1,
    subject: { ...subject },
    status,
    reasons: reasons.map((r) => ({ ...r })),
    checked_at: isoDate(checked),
    valid_until: isoDate(until),
    not_checked: [...notChecked],
    correction: { state: "none", history: [] },
    issuer: { ...issuer },
  };
  const errors = validateRecord(record, { requireSig: false });
  if (errors.length) throw new TypeError("invalid record: " + errors.join("; "));
  return record;
}

const FIELDS = ["schema", "id", "version", "subject", "status", "reasons", "checked_at", "valid_until", "not_checked", "correction", "issuer", "sig"];
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

export function validateRecord(r, { requireSig = true } = {}) {
  const e = [];
  if (!r || typeof r !== "object") return ["record is not an object"];
  if (r.schema !== SCHEMA) e.push("schema must be " + SCHEMA);
  for (const k of Object.keys(r)) if (!FIELDS.includes(k)) e.push("unknown field " + k);
  if (typeof r.id !== "string" || !/^[A-Za-z0-9_.:-]{3,128}$/.test(r.id)) e.push("bad id");
  if (!Number.isInteger(r.version) || r.version < 1) e.push("version must be an integer >= 1");
  if (!r.subject || !SUBJECT_KINDS.includes(r.subject.kind)) e.push("bad subject.kind");
  else if (typeof r.subject.hash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(r.subject.hash)) {
    e.push("subject.hash must be sha256:<64 hex>");
  }
  if (r.subject && "value" in r.subject) e.push("subject.value is not allowed; send the hash");
  if (!STATUSES.includes(r.status)) e.push("bad status");
  if (!Array.isArray(r.reasons)) e.push("reasons must be an array");
  else {
    r.reasons.forEach((x, i) => {
      if (!x || typeof x.rule !== "string" || typeof x.says !== "string" || typeof x.source !== "string") {
        e.push("reasons[" + i + "] needs rule, says and source");
      }
    });
    if (r.status === "active" && r.reasons.length === 0) e.push("an active warning needs at least one reason");
  }
  if (typeof r.checked_at !== "string" || !RFC3339.test(r.checked_at)) e.push("bad checked_at");
  if (typeof r.valid_until !== "string" || !RFC3339.test(r.valid_until)) e.push("bad valid_until");
  else if (Date.parse(r.valid_until) <= Date.parse(r.checked_at)) e.push("valid_until must be after checked_at");
  if (!Array.isArray(r.not_checked) || r.not_checked.some((x) => typeof x !== "string")) {
    e.push("not_checked must be an array of strings");
  }
  if (!r.correction || !CORRECTION_STATES.includes(r.correction.state) || !Array.isArray(r.correction.history)) {
    e.push("bad correction");
  } else {
    if (r.status === "retracted" && r.correction.state !== "retracted") e.push("retracted status needs correction.state retracted");
    if (r.correction.state === "retracted" && r.status !== "retracted") e.push("correction.state retracted needs status retracted");
    if (r.correction.history.length !== r.version - 1) e.push("correction.history must hold one entry per earlier version");
  }
  if (!r.issuer || typeof r.issuer.key_id !== "string" || !r.issuer.key_id) e.push("bad issuer");
  if (requireSig) {
    if (!r.sig || (r.sig.alg !== "Ed25519" && r.sig.alg !== "HMAC-SHA256") || typeof r.sig.value !== "string") {
      e.push("bad sig");
    }
  }
  return e;
}

// ---------- keys / sign / verify ----------

export async function generateKeyPair() {
  return subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
}

export async function exportPublicKey(publicKey) {
  return toBase64url(await subtle.exportKey("raw", publicKey));
}

export async function importPublicKey(base64urlRaw) {
  return subtle.importKey("raw", fromBase64url(base64urlRaw), { name: "Ed25519" }, true, ["verify"]);
}

// HMAC is for local tests only. verify() refuses it unless allowHmac is set.
export async function hmacTestKey(secret) {
  return subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function algOf(key) {
  if (key.algorithm.name === "Ed25519") return "Ed25519";
  if (key.algorithm.name === "HMAC") return "HMAC-SHA256";
  throw new TypeError("unsupported key: " + key.algorithm.name);
}

export async function sign(record, key) {
  const alg = algOf(key);
  const out = clone(record);
  delete out.sig;
  const errors = validateRecord(out, { requireSig: false });
  if (errors.length) throw new TypeError("invalid record: " + errors.join("; "));
  const raw = await subtle.sign(alg === "Ed25519" ? "Ed25519" : "HMAC", key, signingBytes(out));
  out.sig = { alg, value: toBase64url(raw) };
  return out;
}

export async function verify(record, key, { allowHmac = false } = {}) {
  if (!record || !record.sig || !key) return false;
  let alg;
  try {
    alg = algOf(key);
  } catch {
    return false;
  }
  if (record.sig.alg !== alg) return false;
  if (alg === "HMAC-SHA256" && !allowHmac) return false;
  if (validateRecord(record).length) return false;
  try {
    return await subtle.verify(alg === "Ed25519" ? "Ed25519" : "HMAC", key, fromBase64url(record.sig.value), signingBytes(record));
  } catch {
    return false;
  }
}

// ---------- corrections ----------

const KEEP_ON_UPDATE = ["schema", "id", "subject", "issuer"];

// Returns an unsigned next version. `changes` may set status, reasons,
// valid_until, not_checked, checked_at. Sign the result before sending.
export function supersede(prev, changes = {}, { note = "", at = new Date() } = {}) {
  const next = clone(prev);
  delete next.sig;
  for (const k of Object.keys(changes)) {
    if (KEEP_ON_UPDATE.includes(k) || k === "version" || k === "correction" || k === "sig") {
      throw new TypeError("cannot change " + k + " in an update");
    }
    next[k] = clone(changes[k]);
  }
  next.version = prev.version + 1;
  next.correction = {
    state: next.status === "retracted" ? "retracted" : changes.disputed ? "disputed" : "none",
    history: [...prev.correction.history, { version: prev.version, status: prev.status, at: isoDate(at), note }],
  };
  delete next.disputed;
  return next;
}

export function retract(prev, note, { at = new Date() } = {}) {
  if (!note) throw new TypeError("a retraction needs a note saying why");
  return supersede(prev, { status: "retracted" }, { note, at });
}

export function dispute(prev, note, { at = new Date() } = {}) {
  return supersede(prev, { status: "needs_review", disputed: true }, { note, at });
}

// ---------- reading ----------

// True only for a warning that is still in force. A record that is not
// current says nothing about safety: it is old, withdrawn or empty.
export function isCurrent(record, now = new Date()) {
  if (!record || record.status === "retracted" || record.status === "expired") return false;
  return Date.parse(record.valid_until) > new Date(now).getTime();
}

// Effective status as a reader should show it.
export function effectiveStatus(record, now = new Date()) {
  if (record.status === "retracted") return "retracted";
  if (Date.parse(record.valid_until) <= new Date(now).getTime()) return "expired";
  return record.status;
}

// Decide whether `incoming` replaces `held`. Highest valid version wins.
// resolveKey(key_id) returns a CryptoKey or null for unknown issuers.
export async function mergeOne(held, incoming, { resolveKey, allowHmac = false } = {}) {
  if (typeof resolveKey !== "function") throw new TypeError("resolveKey is required");
  const key = incoming && incoming.issuer ? await resolveKey(incoming.issuer.key_id) : null;
  if (!key) return { accepted: false, record: held || null, reason: "unknown issuer" };
  if (!(await verify(incoming, key, { allowHmac }))) return { accepted: false, record: held || null, reason: "bad signature" };
  if (!held) return { accepted: true, record: incoming, reason: "new" };
  if (held.id !== incoming.id) return { accepted: false, record: held, reason: "different id" };
  if (held.issuer.key_id !== incoming.issuer.key_id) return { accepted: false, record: held, reason: "different issuer" };
  if (held.subject.hash !== incoming.subject.hash) return { accepted: false, record: held, reason: "subject changed" };
  if (incoming.version < held.version) return { accepted: false, record: held, reason: "older version" };
  if (incoming.version === held.version) {
    const same = canonicalize(incoming) === canonicalize(held);
    return { accepted: false, record: held, reason: same ? "already held" : "conflicting copy of same version" };
  }
  return { accepted: true, record: incoming, reason: "newer version" };
}

// Merge a list of incoming records into a Map of id -> record.
// Returns { held, results } where results lists each decision.
export async function merge(held, incoming, opts) {
  const out = new Map(held);
  const results = [];
  for (const rec of incoming) {
    const id = rec && rec.id;
    const r = await mergeOne(out.get(id), rec, opts);
    if (r.accepted) out.set(id, r.record);
    results.push({ id, version: rec && rec.version, accepted: r.accepted, reason: r.reason });
  }
  return { held: out, results };
}
