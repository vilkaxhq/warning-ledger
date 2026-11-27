// Node entry. Keeps records in a JSON file.
//
//   TRUSTED_KEYS='{"helpline-2026":"<base64url>"}' \
//   RECORDS_FILE=./records.json PORT=8787 [PRIVACY=1] [HISTORY=full] node relay/server.js

import { createServer } from "node:http";
import { readFile, writeFile, rename } from "node:fs/promises";
import { createRelay } from "./handler.js";

export async function fileStore(file) {
  const m = new Map();
  try {
    for (const e of JSON.parse(await readFile(file, "utf8"))) {
      const entry = e && e.record ? e : { seq: 0, record: e };
      m.set(entry.record.id, entry);
    }
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  return {
    async get(id) { return m.get(id) || null; },
    async put(entry) {
      m.set(entry.record.id, entry);
      await writeFile(file + ".tmp", JSON.stringify([...m.values()], null, 2));
      await rename(file + ".tmp", file);
    },
    async list() { return [...m.values()]; },
  };
}

// Adapts a node:http request to a fetch Request and back.
export function nodeAdapter(handle) {
  return async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const request = new Request("http://" + (req.headers.host || "localhost") + req.url, {
        method: req.method,
        headers: req.headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
      });
      const response = await handle(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      res.writeHead(500, { "content-type": "text/plain" });
      res.end("internal error\n");
    }
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const store = await fileStore(process.env.RECORDS_FILE || "records.json");
  const handle = createRelay({
    store,
    trustedKeys: JSON.parse(process.env.TRUSTED_KEYS || "{}"),
    privacy: process.env.PRIVACY === "1",
    history: process.env.HISTORY || "latest",
  });
  const port = Number(process.env.PORT || 8787);
  createServer(nodeAdapter(handle)).listen(port, "127.0.0.1", () => {
    console.log("warning-ledger relay on http://127.0.0.1:" + port);
  });
}
