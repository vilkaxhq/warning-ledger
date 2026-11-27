// Reference corrections relay. One fetch handler, used by both the
// Worker entry (worker.js) and the Node entry (server.js).
//
//   GET  /records                   all held records and a cursor
//   GET  /records?since=<cursor>    records accepted after that cursor
//   GET  /records?subject=sha256:…  records for one subject hash
//   GET  /records/:id               one record
//   GET  /records/:id/history       every version (full-history relays only)
//   POST /records                   a signed record; kept only if it has a
//                                   valid signature from a trusted issuer
//                                   and a higher version than the one held
//
// Options:
//   privacy: true      turns off the subject and id lookups, so clients
//                      can only fetch whole lists and match locally
//   history: "latest"  keeps the latest accepted version of each record
//                      (default). Versions may be skipped.
//   history: "full"    keeps every version and refuses a version that is
//                      not exactly one higher than the one held.

import { mergeOne, importPublicKey, MEDIA_TYPE, SCHEMA } from "../lib/ledger.js";

const MAX_BODY = 16 * 1024;
const PAGE = 500;

// A store holds one entry per id: { seq, record, versions? }.
// seq is the relay-wide sequence number of the last accepted change.
export function memoryStore() {
  const m = new Map();
  return {
    async get(id) { return m.get(id) || null; },
    async put(entry) { m.set(entry.record.id, entry); },
    async list() { return [...m.values()]; },
  };
}

// trustedKeys: { key_id: base64url raw Ed25519 public key }, or
// resolveKey: a function as taken by mergeOne (for example a trust list).
export function createRelay({ store = memoryStore(), trustedKeys = {}, resolveKey, privacy = false, history = "latest" } = {}) {
  if (history !== "latest" && history !== "full") throw new TypeError("history must be latest or full");
  const cache = new Map();
  const resolve = resolveKey || (async (id) => {
    if (!Object.prototype.hasOwnProperty.call(trustedKeys, id)) return null;
    if (!cache.has(id)) cache.set(id, await importPublicKey(trustedKeys[id]));
    return cache.get(id);
  });

  let seq = null;
  async function lastSeq() {
    if (seq === null) seq = (await store.list()).reduce((a, e) => Math.max(a, e.seq || 0), 0);
    return seq;
  }

  // Concurrent POSTs are applied one at a time.
  let queue = Promise.resolve();
  function serial(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  }

  return async function handle(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");

    if (request.method === "OPTIONS") return reply(204, null);

    if (request.method === "GET" && path === "/records") {
      const subject = url.searchParams.get("subject");
      const since = url.searchParams.get("since");
      if (subject && privacy) return reply(403, { error: "single-subject queries are off on this relay" });
      if (since !== null && !/^\d{1,15}$/.test(since)) return reply(400, { error: "since must be a cursor from an earlier reply" });
      let entries = await store.list();
      const top = await lastSeq();
      if (subject) entries = entries.filter((e) => e.record.subject.hash === subject);
      if (since !== null) {
        const from = Number(since);
        entries = entries.filter((e) => e.seq > from).sort((a, b) => a.seq - b.seq);
        const page = entries.slice(0, PAGE);
        const more = entries.length > page.length;
        const cursor = String(page.length ? page[page.length - 1].seq : Math.min(from, top));
        return reply(200, { schema: SCHEMA, guarantee: history, cursor, more, records: page.map((e) => e.record) });
      }
      entries.sort((a, b) => (a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0));
      return reply(200, { schema: SCHEMA, guarantee: history, cursor: String(top), more: false, records: entries.map((e) => e.record) });
    }

    const one = path.match(/^\/records\/([A-Za-z0-9_.:-]{3,128})(\/history)?$/);
    if (request.method === "GET" && one) {
      if (privacy) return reply(403, { error: "single-record lookups are off on this relay" });
      const entry = await store.get(one[1]);
      if (!entry) return reply(404, { error: "not found" });
      if (one[2]) {
        if (history !== "full") return reply(404, { error: "this relay keeps the latest version only" });
        return reply(200, { schema: SCHEMA, records: entry.versions });
      }
      return reply(200, entry.record);
    }

    if (request.method === "POST" && path === "/records") {
      const text = await request.text();
      if (text.length > MAX_BODY) return reply(413, { error: "record too large" });
      let incoming;
      try {
        incoming = JSON.parse(text);
      } catch {
        return reply(400, { error: "not JSON" });
      }
      if (!incoming || typeof incoming !== "object" || typeof incoming.id !== "string") {
        return reply(400, { error: "not a record" });
      }
      return serial(async () => {
        const entry = await store.get(incoming.id);
        const held = entry ? entry.record : null;
        const r = await mergeOne(held, incoming, { resolveKey: resolve });
        if (r.accepted && history === "full" && incoming.version !== (held ? held.version : 0) + 1) {
          return reply(409, { accepted: false, id: incoming.id, held_version: held ? held.version : null, reason: "missing intermediate version" });
        }
        if (r.accepted) {
          seq = (await lastSeq()) + 1;
          const next = { seq, record: r.record };
          if (history === "full") next.versions = [...(entry && entry.versions ? entry.versions : []), r.record];
          await store.put(next);
          return reply(held ? 200 : 201, { accepted: true, id: incoming.id, version: incoming.version, reason: r.reason, cursor: String(seq) });
        }
        const forbidden = ["unknown issuer", "invalid issuer signature", "different issuer", "signer does not belong to the issuer", "retraction key may only retract", "key may not sign records"];
        return reply(forbidden.includes(r.reason) ? 403 : 409, { accepted: false, id: incoming.id, held_version: held ? held.version : null, reason: r.reason });
      });
    }

    return reply(404, { error: "not found" });
  };
}

function reply(status, body) {
  const headers = {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "cache-control": "no-store",
  };
  if (body === null) return new Response(null, { status, headers });
  headers["content-type"] = MEDIA_TYPE;
  return new Response(JSON.stringify(body), { status, headers });
}
