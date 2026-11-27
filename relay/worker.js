// Cloudflare Worker entry.
//
// Bindings:
//   RECORDS       a KV namespace (optional; without it records live in
//                 memory and vanish when the isolate is recycled)
//   TRUSTED_KEYS  a JSON string: { "key_id": "<base64url Ed25519 public key>" }
//   PRIVACY       "1" turns off single-subject and single-record lookups
//   HISTORY       "latest" (default) or "full"

import { createRelay, memoryStore } from "./handler.js";

function kvStore(kv) {
  return {
    async get(id) { return kv.get("rec:" + id, "json"); },
    async put(entry) { await kv.put("rec:" + entry.record.id, JSON.stringify(entry)); },
    async list() {
      const out = [];
      let cursor;
      do {
        const page = await kv.list({ prefix: "rec:", cursor });
        for (const k of page.keys) {
          const r = await kv.get(k.name, "json");
          if (r) out.push(r);
        }
        cursor = page.list_complete ? undefined : page.cursor;
      } while (cursor);
      return out;
    },
  };
}

let relay;
let fallback;

export default {
  async fetch(request, env) {
    if (!relay) {
      const store = env.RECORDS ? kvStore(env.RECORDS) : (fallback ||= memoryStore());
      relay = createRelay({
        store,
        trustedKeys: JSON.parse(env.TRUSTED_KEYS || "{}"),
        privacy: env.PRIVACY === "1",
        history: env.HISTORY || "latest",
      });
    }
    return relay(request);
  },
};
