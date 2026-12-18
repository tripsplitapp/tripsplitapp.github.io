/**
 * "Pay with …" links. These only open the payment app with the person and amount filled in.
 * TripSplit never sees the money. The person who gets paid still confirms receipt in TripSplit.
 */
export interface PayHandles { venmo?: string | null; cashapp?: string | null; paypal?: string | null }
export interface PayLink { app: "venmo" | "cashapp" | "paypal"; label: string; href: string; color: string }

const amountText = (cents: number) => (cents / 100).toFixed(2);

export function payLinks(h: PayHandles, cents: number, currency: string, note: string): PayLink[] {
  const out: PayLink[] = [];
  const amt = amountText(Math.max(0, cents));
  const n = encodeURIComponent(note.slice(0, 120));
  // Venmo is US-only (USD). Cash App works in the US and UK.
  if (h.venmo && currency === "USD")
    out.push({ app: "venmo", label: "Venmo", color: "#008CFF", href: `https://venmo.com/${encodeURIComponent(h.venmo)}?txn=pay&amount=${amt}&note=${n}` });
  if (h.cashapp && (currency === "USD" || currency === "GBP"))
    out.push({ app: "cashapp", label: "Cash App", color: "#00C244", href: `https://cash.app/$${encodeURIComponent(h.cashapp)}/${amt}` });
  if (h.paypal)
    out.push({ app: "paypal", label: "PayPal", color: "#003087", href: `https://paypal.me/${encodeURIComponent(h.paypal)}/${amt}${currency}` });
  return out;
}

/** Zelle has no web link that opens a payment: people send from their bank's app to an email or US phone. */
export function cleanZelle(v: string) {
  const t = v.trim();
  return t.includes("@") ? t.toLowerCase() : t.replace(/[\s().-]/g, "");
}
export function zelleError(v: string): string | null {
  if (!v) return null;
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) || /^\+?1?\d{10}$/.test(v) ? null : "For Zelle, enter the email or US phone number your bank uses.";
}
export function formatZelle(v: string) {
  const d = v.replace(/^\+?1?(?=\d{10}$)/, "");
  return /^\d{10}$/.test(d) ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : v;
}

/** Same cleanup the database does, so the form shows what will be saved. */
export function cleanHandle(app: PayLink["app"], v: string) {
  const t = v.trim();
  if (app === "venmo") return t.replace(/^@/, "");
  if (app === "cashapp") return t.replace(/^\$/, "");
  return t.replace(/^(https?:\/\/)?(www\.)?paypal\.me\//i, "");
}

export function handleError(app: PayLink["app"], v: string): string | null {
  if (!v) return null;
  if (app === "venmo" && !/^[A-Za-z0-9_-]{1,30}$/.test(v)) return "Venmo usernames use letters, numbers, - and _.";
  if (app === "cashapp" && !/^[A-Za-z][A-Za-z0-9_-]{0,19}$/.test(v)) return "A $Cashtag starts with a letter (up to 20 characters).";
  if (app === "paypal" && !/^[A-Za-z0-9]{1,30}$/.test(v)) return "Use the name from your paypal.me link (letters and numbers).";
  return null;
}

/** A friendly reminder to text or email someone who owes you, with your pay links filled in. */
export function reminderMessage(opts: { debtor: string; me: PayHandles & { zelle?: string | null }; cents: number; currency: string; tripName: string; tripUrl: string }) {
  const amount = new Intl.NumberFormat("en-US", { style: "currency", currency: opts.currency }).format(opts.cents / 100);
  const links = payLinks(opts.me, opts.cents, opts.currency, opts.tripName).map((l) => `${l.label}: ${l.href}`);
  if (opts.me.zelle) links.push(`Zelle: ${formatZelle(opts.me.zelle)}`);
  const first = opts.debtor.trim().split(/\s+/)[0] || "there";
  const body = [
    `Hi ${first}! Quick reminder from ${opts.tripName}: you owe me ${amount} on TripSplit.`,
    links.length ? `\nYou can pay me here:\n${links.join("\n")}` : "",
    `\nOnce you've paid, tap "I paid" so I can confirm it: ${opts.tripUrl}`,
    "Thanks!",
  ].filter(Boolean).join("\n");
  return { subject: `${opts.tripName}: ${amount} reminder`, body };
}

export const smsHref = (body: string) => `sms:?&body=${encodeURIComponent(body)}`;
export const mailHref = (subject: string, body: string) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
