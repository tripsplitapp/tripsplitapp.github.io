/**
 * Turns the text read from a receipt photo into line items. OCR is never perfect, so this only
 * suggests items: people review and fix them before anything is saved.
 */
export interface ParsedItem { name: string; price_cents: number }
export interface ParsedReceipt { items: ParsedItem[]; subtotal_cents?: number; tax_cents?: number; tip_cents?: number; total_cents?: number }

const SKIP = /\b(sub\s*-?total|total|amount\s+due|balance|change|cash|visa|mastercard|master|amex|debit|credit|card|tender|payment|auth|approval|thank|server|table|guests?|check\s*#|order\s*#|tel|phone|www|http)\b/i;

function toCents(s: string): number | null {
  const clean = s.replace(/[^\d.,-]/g, "");
  // "12,50" (comma decimals) or "1,234.50"
  const m = clean.match(/^-?(\d{1,3}(?:[.,]\d{3})*|\d+)([.,](\d{2}))$/);
  if (!m) return null;
  const whole = m[1].replace(/[.,]/g, "");
  const cents = Number(whole) * 100 + Number(m[3]);
  return Number.isFinite(cents) ? (clean.startsWith("-") ? -cents : cents) : null;
}

export function parseReceipt(text: string): ParsedReceipt {
  const out: ParsedReceipt = { items: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line.length < 3) continue;
    const m = line.match(/^(.*?)[\s:$€£]*(-?\$?\s?\d[\d.,]*[.,]\d{2})\s*[A-Z]?$/);
    if (!m) continue;
    const label = m[1].replace(/[.$€£:*#]+$/g, "").trim();
    const cents = toCents(m[2]);
    if (cents == null || !label) continue;
    const low = label.toLowerCase();
    if (/sub\s*-?total/.test(low)) { out.subtotal_cents = cents; continue; }
    if (/\b(tax|vat|gst|hst)\b/.test(low)) { out.tax_cents = (out.tax_cents ?? 0) + cents; continue; }
    if (/\b(tip|gratuity|service charge)\b/.test(low)) { out.tip_cents = (out.tip_cents ?? 0) + cents; continue; }
    if (/\btotal\b|amount due|balance due/.test(low)) { out.total_cents = cents; continue; }
    if (SKIP.test(low) || cents <= 0) continue;
    // "2 x Beer" or "2 Beer" quantity prefixes stay in the name; the price is the line total.
    const name = label.replace(/^\d{3,}\s+/, "").slice(0, 80);
    if (name.length < 2 || /^\d+$/.test(name)) continue;
    out.items.push({ name, price_cents: cents });
  }
  return out;
}
