// Reference corrections relay. One fetch handler, used by both the
// Worker entry (worker.js) and the Node entry (server.js).
//
//   GET  /records                 all held records, retractions included
//   GET  /records?subject=sha256:…  records for one subject hash
//   GET  /records/:id             one record
//   POST /records                 a signed record; kept only if it is a
//                                 valid signature from a trusted issuer
//                                 and a higher version than the one held

import { mergeOne, importPublicKey, MEDIA_TYPE, SCHEMA } from "../lib/ledger.js";

const MAX_BODY = 16 * 1024;

export function memoryStore() {
  const m = new Map();
  return {
    async get(id) { return m.get(id) || null; },
    async put(rec) { m.set(rec.id, rec); },
    async list() { return [...m.values()]; },
  };
}

// trustedKeys: { key_id: base64url raw Ed25519 public key }
export function createRelay({ store = memoryStore(), trustedKeys = {} } = {}) {
  const cache = new Map();
  async function resolveKey(id) {
    if (!Object.prototype.hasOwnProperty.call(trustedKeys, id)) return null;
    if (!cache.has(id)) cache.set(id, await importPublicKey(trustedKeys[id]));
    return cache.get(id);
  }

  // Concurrent POSTs for the same id are applied one at a time.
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
      let records = await store.list();
      const subject = url.searchParams.get("subject");
      if (subject) records = records.filter((r) => r.subject.hash === subject);
      records.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      return reply(200, { schema: SCHEMA, records });
    }

    const one = path.match(/^\/records\/([A-Za-z0-9_.:-]{3,128})$/);
    if (request.method === "GET" && one) {
      const rec = await store.get(one[1]);
      return rec ? reply(200, rec) : reply(404, { error: "not found" });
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
        const held = await store.get(incoming.id);
        const r = await mergeOne(held, incoming, { resolveKey });
        if (r.accepted) {
          await store.put(r.record);
          return reply(held ? 200 : 201, { accepted: true, id: incoming.id, version: incoming.version, reason: r.reason });
        }
        const code = ["unknown issuer", "bad signature", "different issuer"].includes(r.reason) ? 403 : 409;
        return reply(code, { accepted: false, id: incoming.id, held_version: held ? held.version : null, reason: r.reason });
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
