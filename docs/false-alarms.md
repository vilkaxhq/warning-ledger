# False alarms

These are notes on how the demo rules behave. The rules are a demo, not a detector. They exist so the record format has something to carry. Do not use them to protect anyone.

## The rules

Eight regular expressions in [lib/rules.js](../lib/rules.js), each with a weight. The demo page and the add-on use the same file. Results show the ruleset version (`RULESET_VERSION`, now 0.4).

| Rule | Weight | Looks for |
|---|---|---|
| payment-link | 3 | pay, fee, payment or claim, followed by a link |
| code-relay | 3 | "read me", "tell me", "share" or "send us" near "code" or "pin", or the other way round |
| new-number | 3 | a "new number" or lost phone story followed by a request for money or a favour |
| gift-cards | 3 | gift cards near "code" or "send" |
| task-job | 3 | part-time or remote work paying an amount "a day" |
| secrecy | 1 | "keep this between us", "don't tell anyone", "keep it secret" |
| deadline | 1 | today, immediately, within 24h, or it will be returned |
| link-mismatch | 1 | a link ending in .top, .xyz, .icu or .example |

A total of 3 or more is a warning. 1 or 2 is "not sure". 0 is "nothing flagged".

## The sample

Sixteen messages, written by us for the demo page: ten genuine, six scams. They are in `SAMPLES` in `lib/rules.js`, and `lib/test/rules.test.js` checks the numbers below.

| | Warning | Not sure | Nothing flagged |
|---|---|---|---|
| Scam (6) | 5 | 1 | 0 |
| Genuine (10) | 0 | 1 | 9 |

- Caught 5 of 6 scams. The miss is "Your account closes within 24h. Verify now: http://secure-check.example/login". It only scores 2, because the rules do not know that "verify now" plus a strange link is a common pattern.
- Flagged 0 of 10 genuine messages as a warning.
- One genuine message got "not sure": "We could not deliver your parcel today...". The word "today" fires the deadline rule.

## What these numbers do not mean

- Sixteen messages is far too few to say anything about real use. With 0 false warnings in 10 genuine messages, a 95% upper bound on the false warning rate is still about 26%.
- We wrote the samples and the rules together. That is the easiest possible test, and the rules will look better here than on anything real.
- All samples are in English, short and clean. Real scams use other languages, images, typos on purpose, and links hidden behind shorteners.
- The rules only read text. They do not check the sender, the link's history, or anything else. Every result says so in "Not checked".

## What a real evaluation would need

- A held-out set that the rule authors have not seen, in several languages.
- Genuine messages from the same senders that scams pretend to be: banks, couriers, tax offices, family.
- Reported counts on both sides, with confidence intervals, for every release.

That test set is planned for months 7-9 of the roadmap in the README.
