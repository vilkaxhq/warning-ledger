# Warning Ledger

An open format for scam warnings that show their working, expire, and can be taken back.

Each warning is one signed JSON record. It says why it was issued and who published the evidence. It has a `valid_until` date, after which it is out of date (not proven safe). It lists what was not checked. The issuer can correct or retract it with a signed, higher-numbered version, and every copy that follows the merge rule picks that up. Forged or older updates are rejected.

## Why

Most scam warnings are a red box with no explanation, no end date and no way to say sorry. People learn to ignore them, and a wrong warning about a real charity or a small shop can follow it around for years. A shared format would let helplines, banks, browsers and apps show their reasons, let old warnings lapse, and push corrections to everyone holding a copy.

Live demo: <https://warning-ledger.pages.dev/>

Read first:

- [SPEC.md](SPEC.md): the record format, what the signature covers, issuer keys and trust, rotation and revocation, replay protection, catch-up, offline behaviour, expiry, and the dispute policy.
- [THREAT-MODEL.md](THREAT-MODEL.md): what the design defends against, how, and what is out of scope.

A valid signature proves who issued a record. It does not prove the warning is true.

## What is here

| Path | What |
|---|---|
| [SPEC.md](SPEC.md) | The warning-ledger/0.3 record format |
| [THREAT-MODEL.md](THREAT-MODEL.md) | Threats, mitigations and what is out of scope |
| [schema/](schema/) | JSON Schema for a record |
| [examples/](examples/) | Signed example records, an issuer document and a retraction chain |
| [lib/](lib/) | `ledger.js`, a small ES module with no dependencies, and `rules.js`, the demo rules shared by the demo and the add-on |
| [addon/](addon/) | A browser add-on for Firefox that checks pasted or selected text |
| [relay/](relay/) | A small corrections relay, as a Worker-style fetch handler and a Node server |
| [demo/](demo/) | The one-page demo. `demo/src` is the source; `npm run build:demo` writes `demo/index.html` |
| [docs/false-alarms.md](docs/false-alarms.md) | What the demo rules get right and wrong |

## Quick start

You need Node 22 or later. There is nothing to install.

```sh
npm test
```

### Install the add-on

The add-on is not on addons.mozilla.org yet. To try it in Firefox 140 or later:

1. Build it with `npm run build:addon`, or use the zip in `addon/dist/`.
2. Open `about:debugging#/runtime/this-firefox`.
3. Click "Load Temporary Add-on..." and pick `addon/manifest.json` (or the zip).
4. Click the toolbar button and paste a message, or select text on any page and right-click.

The add-on works offline and sends nothing by default. To get signed corrections, open its settings page and enter a relay URL, an issuer key id and that issuer's public key. It then fetches only the changes since its last sync and matches them on your device.

Firefox removes temporary add-ons when it restarts.

To run a relay locally:

```sh
TRUSTED_KEYS='{"example-helpline-2026":"<public key>"}' node relay/server.js
# PRIVACY=1 turns off single-subject lookups; HISTORY=full keeps every version
```

Then set `http://127.0.0.1:8787/` and the same key on the add-on's settings page.

To lint and package the add-on (this downloads `web-ext` through npx):

```sh
npm run lint:addon
npm run build:addon
```

## Using the library

```js
import { createRecord, sign, retract, mergeOne, hashSubject, generateKeyPair } from "./lib/ledger.js";

const { publicKey, privateKey } = await generateKeyPair();
const v1 = await sign(createRecord({
  id: "wl_7f3a",
  subject: { kind: "url", hash: await hashSubject("url", "http://meow-prize.top/claim") },
  reasons: [{ rule: "payment-link", says: "Asks for a payment through an unencrypted link", source: "Example Helpline" }],
  notChecked: ["Sender identity"],
  issuer: { name: "Example Helpline", key_id: "example-helpline-2026" },
}), privateKey);

const v2 = await sign(retract(v1, "Reviewed: the sender is real. Sorry."), privateKey);
const { record } = await mergeOne(v1, v2, { resolveKey: () => publicKey });
```

## The demo rules

The add-on and the demo page use five regular expressions. They are there so the format has something to carry. They are not a scam detector. See [docs/false-alarms.md](docs/false-alarms.md).

## Status

Draft 0.3. The format may still change in breaking ways.

## Next 12 months

- Months 1-3: the format and libraries, in the open, with outside review.
- Months 4-6: a corrections relay any small team can host.
- Months 7-9: an open test set in eight languages.
- Months 10-12: three real pilots and shared governance.

## License

Apache-2.0. See [LICENSE](LICENSE).
