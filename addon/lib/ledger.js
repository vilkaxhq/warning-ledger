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

// Canonical JSON as in RFC 8785 (JCS). Object members are sorted by
// UTF-16 code units, there is no whitespace, strings and numbers are
// written as ECMAScript JSON.stringify writes them. Records only hold
// strings, integers, booleans, null, arrays and objects. Non-finite
// numbers and strings with lone surrogates are refused, as JCS requires.
// The output is the exact byte string that gets signed.
export function canonicalize(value) {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string") {
    if (!value.isWellFormed()) throw new TypeError("string with a lone surrogate");
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalize).join(",") + "]";
  if (typeof value === "object") {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return "{" + keys.map((k) => canonicalize(k) + ":" + canonicalize(value[k])).join(",") + "}";
  }
  throw new TypeError("cannot canonicalize " + typeof value);
}

// The canonical text a signature covers: the record without `sig`.
export function signedPayload(record) {
  const copy = { ...record };
  delete copy.sig;
  return canonicalize(copy);
}

function signingBytes(record) {
  return enc.encode(signedPayload(record));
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
  issuedAt,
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
    issued_at: isoDate(issuedAt || checked),
    valid_until: isoDate(until),
    not_checked: [...notChecked],
    correction: { state: "none", history: [] },
    issuer: { ...issuer },
  };
  const errors = validateRecord(record, { requireSig: false });
  if (errors.length) throw new TypeError("invalid record: " + errors.join("; "));
  return record;
}

export const MAX_HISTORY = 256;
const FIELDS = ["schema", "id", "version", "subject", "status", "reasons", "checked_at", "issued_at", "valid_until", "not_checked", "correction", "issuer", "sig"];
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// An RFC 3339 UTC time that names a real calendar moment.
// "2026-02-30T00:00:00Z" matches the pattern but is refused.
export function isValidTime(t) {
  if (typeof t !== "string" || !RFC3339.test(t)) return false;
  const ms = Date.parse(t);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === t.slice(0, 19);
}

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
      } else if ("evidence" in x) {
        if (!Array.isArray(x.evidence) || x.evidence.some((v) => !v || typeof v.ref !== "string" || typeof v.provenance !== "string" ||
          ("digest" in v && !/^sha256:[0-9a-f]{64}$/.test(v.digest)) || ("collected_at" in v && !isValidTime(v.collected_at)))) {
          e.push("reasons[" + i + "].evidence items need ref and provenance");
        }
      }
    });
    if (r.status === "active" && r.reasons.length === 0) e.push("an active warning needs at least one reason");
  }
  if (!isValidTime(r.checked_at)) e.push("bad checked_at");
  if (!isValidTime(r.issued_at)) e.push("bad issued_at");
  if (!isValidTime(r.valid_until)) e.push("bad valid_until");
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
    if (r.correction.history.length > MAX_HISTORY) e.push("correction.history is longer than " + MAX_HISTORY);
    else r.correction.history.forEach((h, i) => {
      if (!h || h.version !== i + 1 || !STATUSES.includes(h.status) || !isValidTime(h.at) || typeof h.note !== "string" || h.note.length > 1000) {
        e.push("bad correction.history[" + i + "]");
      }
    });
  }
  if (!r.issuer || typeof r.issuer.key_id !== "string" || !r.issuer.key_id) e.push("bad issuer");
  if (requireSig) {
    if (!r.sig || (r.sig.alg !== "Ed25519" && r.sig.alg !== "HMAC-SHA256") || typeof r.sig.value !== "string" ||
      ("key_id" in r.sig && (typeof r.sig.key_id !== "string" || !r.sig.key_id))) {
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

// keyId names the signing key when it is not issuer.key_id, for example
// after a key rotation or for a delegated retraction key. It sits in
// `sig`, outside the signed bytes; a wrong value only makes verify fail.
export async function sign(record, key, { keyId } = {}) {
  const alg = algOf(key);
  const out = clone(record);
  delete out.sig;
  const errors = validateRecord(out, { requireSig: false });
  if (errors.length) throw new TypeError("invalid record: " + errors.join("; "));
  const raw = await subtle.sign(alg === "Ed25519" ? "Ed25519" : "HMAC", key, signingBytes(out));
  out.sig = { alg, value: toBase64url(raw) };
  if (keyId && keyId !== out.issuer.key_id) out.sig.key_id = keyId;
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
  next.issued_at = isoDate(at);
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

export function signerOf(record) {
  return (record && record.sig && record.sig.key_id) || (record && record.issuer && record.issuer.key_id);
}

// resolveKey(key_id, record) returns null for an untrusted key, a
// CryptoKey, or { key, role, issuer } where role is "issue" or
// "retract" and issuer names the issuer the key belongs to.
async function resolve(resolveKey, keyId, record) {
  const got = await resolveKey(keyId, record);
  if (!got) return null;
  if (got.key) return { role: "issue", ...got };
  return { key: got, role: "issue", issuer: keyId };
}

// Decide whether `incoming` replaces `held`. Highest valid version wins.
export async function mergeOne(held, incoming, { resolveKey, allowHmac = false } = {}) {
  if (typeof resolveKey !== "function") throw new TypeError("resolveKey is required");
  const keep = (reason) => ({ accepted: false, record: held || null, reason });
  if (!incoming || !incoming.issuer) return keep("not a record");
  const signer = signerOf(incoming);
  const info = await resolve(resolveKey, signer, incoming);
  if (!info) return keep("unknown issuer");
  if (!(await verify(incoming, info.key, { allowHmac }))) return keep("invalid issuer signature");
  if (signer !== incoming.issuer.key_id) {
    const base = await resolve((id, r) => resolveKey(id, r, { owner: true }), incoming.issuer.key_id, incoming);
    if (!base || !info.issuer || base.issuer !== info.issuer) return keep("signer does not belong to the issuer");
  }
  if (info.role === "retract" && incoming.status !== "retracted") return keep("retraction key may only retract");
  if (info.role !== "issue" && info.role !== "retract") return keep("key may not sign records");
  if (!held) return { accepted: true, record: incoming, reason: "new" };
  if (held.id !== incoming.id) return keep("different id");
  if (held.issuer.key_id !== incoming.issuer.key_id) return keep("different issuer");
  if (held.subject.hash !== incoming.subject.hash) return keep("subject changed");
  if (incoming.version < held.version) return keep("older version");
  if (incoming.version === held.version) {
    return keep(canonicalize(incoming) === canonicalize(held) ? "already held" : "conflicting copy of same version");
  }
  if (Date.parse(incoming.issued_at) < Date.parse(held.issued_at)) return keep("issued_at went backwards");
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

// ---------- issuers and trust ----------

// An issuer publishes its keys at https://<domain>/.well-known/warning-ledger.json:
// { "schema": "warning-ledger-issuer/0.3", "issuer": "<domain>", "name": "...",
//   "keys": [{ "key_id", "alg": "Ed25519", "public_key", "role": "issue" | "retract",
//              "revoked_at"?: time, "compromised"?: true }] }
export const ISSUER_SCHEMA = "warning-ledger-issuer/0.3";
export const WELL_KNOWN_PATH = "/.well-known/warning-ledger.json";
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function validateIssuerDocument(doc, domain) {
  const e = [];
  if (!doc || typeof doc !== "object") return ["issuer document is not an object"];
  if (doc.schema !== ISSUER_SCHEMA) e.push("schema must be " + ISSUER_SCHEMA);
  if (doc.issuer !== domain) e.push("issuer must equal the domain it was fetched from");
  if (!Array.isArray(doc.keys) || !doc.keys.length) e.push("keys must be a non-empty array");
  else {
    const seen = new Set();
    doc.keys.forEach((k, i) => {
      if (!k || typeof k.key_id !== "string" || !k.key_id || seen.has(k.key_id)) e.push("keys[" + i + "] needs a unique key_id");
      else seen.add(k.key_id);
      if (!k || k.alg !== "Ed25519") e.push("keys[" + i + "].alg must be Ed25519");
      if (!k || typeof k.public_key !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(k.public_key)) e.push("keys[" + i + "].public_key must be 32 bytes base64url");
      if (!k || (k.role !== "issue" && k.role !== "retract")) e.push("keys[" + i + "].role must be issue or retract");
      if (k && "revoked_at" in k && !isValidTime(k.revoked_at)) e.push("keys[" + i + "].revoked_at is not a valid time");
      if (k && "compromised" in k && typeof k.compromised !== "boolean") e.push("keys[" + i + "].compromised must be true or false");
    });
  }
  return e;
}

// Fetches and checks an issuer document. `fetch` is pluggable so tests,
// browsers and servers can supply their own.
export async function discoverIssuer(domain, { fetch: get = globalThis.fetch } = {}) {
  const d = String(domain).toLowerCase();
  if (!DOMAIN.test(d)) throw new TypeError("not a domain name: " + domain);
  const res = await get("https://" + d + WELL_KNOWN_PATH, { redirect: "error", credentials: "omit", cache: "no-store" });
  if (!res.ok) throw new Error("issuer document answered " + res.status);
  const doc = await res.json();
  const errors = validateIssuerDocument(doc, d);
  if (errors.length) throw new Error("bad issuer document: " + errors.join("; "));
  return doc;
}

// A client-side trust list built from issuer documents the user or the
// app has chosen. Returns resolveKey for mergeOne and merge.
// A key marked compromised refuses every record it signed. A key with
// revoked_at refuses records issued at or after that time.
export async function createTrustList(docs) {
  const keys = new Map();
  for (const doc of docs) {
    const errors = validateIssuerDocument(doc, doc && doc.issuer);
    if (errors.length) throw new TypeError("bad issuer document: " + errors.join("; "));
    for (const k of doc.keys) {
      if (keys.has(k.key_id)) throw new TypeError("key_id listed by two issuers: " + k.key_id);
      keys.set(k.key_id, { ...k, issuer: doc.issuer, key: await importPublicKey(k.public_key) });
    }
  }
  return {
    issuers: docs.map((d) => d.issuer),
    resolveKey(keyId, record, { owner = false } = {}) {
      const k = keys.get(keyId);
      // Looking up which issuer owns a key works even for a revoked key,
      // so a record first issued under an old key can still be updated
      // by that issuer's current key.
      if (k && owner) return { key: k.key, role: k.role, issuer: k.issuer };
      if (!k || k.compromised) return null;
      if (k.revoked_at && record && Date.parse(record.issued_at) >= Date.parse(k.revoked_at)) return null;
      return { key: k.key, role: k.role, issuer: k.issuer };
    },
  };
}
