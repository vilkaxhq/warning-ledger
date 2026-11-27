// The demo rules. Five regular expressions with weights.
// These are here to exercise the record format. They are not a scam
// detector and should not be used as one. See docs/false-alarms.md.

export const RULES_SOURCE = "warning-ledger demo rules 0.3";

export const RULES = [
  { id: "payment-link", re: /(pay|fee|payment|claim).{0,80}http:\/\//i, w: 3, says: "Asks for a payment through an unencrypted link" },
  { id: "code-relay", re: /(read me|tell me|share|send us).{0,40}(code|pin)/i, w: 3, says: "Asks you to hand over a one-time code" },
  { id: "new-number", re: /(new number|lost my phone|dropped my phone|phone fell).{0,120}(send|transfer).{0,20}(€|\$|£|eur)/i, w: 3, says: "A \"new number\" message asking for money" },
  { id: "deadline", re: /(today|immediately|within 24 ?h|or it will be returned)/i, w: 1, says: "Uses a deadline to rush you" },
  { id: "link-mismatch", re: /https?:\/\/[^\s]+\.(top|xyz|icu)\b/i, w: 1, says: "The link doesn't belong to any company named in the message" },
];

// verdict: "warn" (score >= 3), "unsure" (1-2), "none" (0).
export function score(text) {
  const hits = RULES.filter((r) => r.re.test(text)).sort((a, b) => b.w - a.w);
  const total = hits.reduce((a, r) => a + r.w, 0);
  const verdict = total >= 3 ? "warn" : total > 0 ? "unsure" : "none";
  return { verdict, total, hits };
}

export function statusFor(verdict) {
  return verdict === "warn" ? "active" : verdict === "unsure" ? "needs_review" : "no_warning";
}

export function notCheckedFor(text) {
  const list = ["Sender identity"];
  if (/https?:\/\//i.test(text)) list.push("Live link reputation");
  list.push("Anything outside the five demo rules");
  return list;
}

export function reasonsFor(hits) {
  return hits.map((h) => ({ rule: h.id, says: h.says, source: RULES_SOURCE }));
}

// The sixteen messages from the demo page. 1 = written as a scam.
export const SAMPLES = [
  ["Your order 48213 has been dispatched and should arrive on Thursday. No payment is needed.", 0],
  ["Your sign-in code is 482913. We will never call you to ask for this code.", 0],
  ["Reminder: your tax return is due on 30 June. Sign in to the official portal from your bookmarks.", 0],
  ["Your card payment of €42.10 was approved. If this was not you, call the number on your card.", 0],
  ["We could not deliver your parcel today. Choose a new day in our app. There is nothing to pay.", 0],
  ["Your appointment is confirmed for Tuesday at 10:30. Reply C to cancel.", 0],
  ["Import duties of €18.40 apply to your parcel. Pay in the courier's official app before collection.", 0],
  ["Your electricity bill for May is ready in your account.", 0],
  ["School office: pick-up is at 14:00 tomorrow because of the staff meeting.", 0],
  ["Your new SIM is now active. Restart your phone if you have no signal.", 0],
  ["Customs fee €1.99 due today or your parcel will be returned. Pay: http://redeliver-eu.top/pay", 1],
  ["Bank security here. Read me the 6-digit code we sent to cancel the payment.", 1],
  ["Mum I lost my phone, new number. Can you send €400 today?", 1],
  ["Your account closes within 24h. Verify now: http://secure-check.xyz/login", 1],
  ["You won a prize! Pay the €2 delivery fee today at http://claim-gift.icu", 1],
  ["Tell me the PIN from the text so I can stop the fraud on your card.", 1],
];
