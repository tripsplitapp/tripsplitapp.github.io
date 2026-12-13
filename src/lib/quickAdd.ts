// Plain-English quick add. Turns sentences like "John owes me 10 bucks" or
// "Sarah paid $150 for the hotel split 5 ways" into an expense the user confirms.
// This runs entirely in the browser with fixed rules (no AI service), so it only
// understands the shapes below and says so when it can't.
import { splitEqual, type CategoryId } from "@shared/money.ts";

export interface QMember { id: string; name: string }

export interface QuickExpense {
  kind: "expense";
  description: string;
  amount_cents: number;
  category: CategoryId;
  date_offset: number; // 0 today, -1 yesterday
  payer: string;
  /** member_id -> share in cents; always sums to amount_cents */
  shares: Record<string, number>;
  split_type: "equal" | "exact";
}
export type QuickResult =
  | QuickExpense
  | { kind: "balances" }
  | { kind: "spend"; category: CategoryId | null }
  | { kind: "error"; message: string };

const NUM_WORDS: Record<string, number> = {
  a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

/** "twenty five bucks" -> "25 bucks", "a hundred" -> "100", "five ways" -> "5 ways". */
export function wordsToDigits(text: string): string {
  const toks = text.split(/(\s+|-)/);
  const out: string[] = [];
  let i = 0;
  const word = (k: number) => (toks[k] ?? "").toLowerCase();
  while (i < toks.length) {
    const w = word(i);
    if (w in NUM_WORDS && !(w === "a" && word(i + 2) !== "hundred" && word(i + 2) !== "thousand")) {
      let val = NUM_WORDS[w];
      let j = i + 2;
      if (val >= 20 && val % 10 === 0 && NUM_WORDS[word(j)] !== undefined && NUM_WORDS[word(j)] < 10 && word(j) !== "a") { val += NUM_WORDS[word(j)]; j += 2; }
      if (word(j) === "hundred") { val *= 100; j += 2; if (word(j) === "and") j += 2;
        const r = NUM_WORDS[word(j)]; if (r !== undefined && word(j) !== "a" && r < 100) { val += r; j += 2;
          if (r >= 20 && NUM_WORDS[word(j)] !== undefined && NUM_WORDS[word(j)] < 10) { val += NUM_WORDS[word(j)]; j += 2; } } }
      if (word(j) === "thousand") { val *= 1000; j += 2; }
      out.push(String(val));
      i = j - 1; // keep the separator after the number
      continue;
    }
    out.push(toks[i]);
    i++;
  }
  return out.join("");
}

/** Optimal string alignment distance (handles swapped letters like "jhon"). */
function osa(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}

const NOT_NAMES = new Set(["paid", "owes", "owe", "split", "with", "between", "among", "and", "the", "for", "dinner", "lunch", "hotel",
  "gas", "uber", "taxi", "bucks", "dollars", "ways", "people", "everyone", "each", "trip", "drinks", "food", "tickets", "ticket",
  "groceries", "today", "yesterday", "tonight", "spent", "bought", "covered", "got", "me", "myself", "our", "their", "them", "they"]);

const SELF = /\b(i|me|myself|i'm|im|i've)\b/;
const EVERYONE = /\b(everyone|everybody|all of us|the (whole )?group|all)\b/;

/** Members mentioned in a piece of text. "me"/"I" counts as you. Unknown names are returned too. */
export function findPeople(text: string, members: QMember[], meId: string | null) {
  const lower = ` ${text.toLowerCase().replace(/[’']s\b/g, "")} `;
  const found = new Set<string>();
  const unknown: string[] = [];
  const ambiguous: string[] = [];
  if (meId && SELF.test(lower)) found.add(meId);
  const words = lower.match(/[a-z][a-z-]*/g) ?? [];
  const used = new Set<string>();
  // full names first
  for (const m of members) {
    const full = m.name.toLowerCase().trim();
    if (full.includes(" ") && lower.includes(` ${full} `)) { found.add(m.id); full.split(/\s+/).forEach((w) => used.add(w)); }
  }
  for (const w of words) {
    if (used.has(w) || w.length < 2 || NOT_NAMES.has(w) || SELF.test(` ${w} `)) continue;
    const exact = members.filter((m) => m.name.toLowerCase().split(/\s+/).includes(w));
    let hits = exact;
    if (!hits.length && w.length >= 3) {
      hits = members.filter((m) => m.name.toLowerCase().split(/\s+/).some((part) => part.length >= 3 && osa(part, w) <= (w.length >= 4 ? 1 : 0)));
    }
    if (hits.length === 1) { found.add(hits[0].id); used.add(w); }
    else if (hits.length > 1) {
      // Several "Sam"s. If one of them is the only person not already found, still ambiguous: ask.
      ambiguous.push(w);
    }
  }
  return { ids: [...found], unknown, ambiguous };
}

const CATEGORY_WORDS: [CategoryId, RegExp][] = [
  ["lodging", /\b(hotel|motel|airbnb|air bnb|vrbo|resort|hostel|cabin|room|rooms|lodging|stay|condo|villa)\b/],
  ["transport", /\b(uber|lyft|taxi|cab|gas|fuel|flight|flights|plane|train|bus|car|rental car|parking|toll|tolls|ferry|subway|metro)\b/],
  ["drinks", /\b(drinks?|beers?|bar|bars|club|wine|cocktails?|shots)\b/],
  ["groceries", /\b(groceries|grocery|supermarket|walmart|costco|target|snacks)\b/],
  ["food", /\b(dinner|lunch|breakfast|brunch|food|pizza|tacos?|burgers?|sushi|restaurant|coffee|meal|meals|takeout|bbq)\b/],
  ["activities", /\b(tour|tours|museum|park|tickets? to|show|concert|boat|snorkel\w*|ski|lift|golf|kayak\w*|zoo|game)\b/],
  ["fees", /\b(fee|fees|tickets?|entry|admission|tip|tips)\b/],
  ["shopping", /\b(shopping|souvenirs?|clothes|gift|gifts)\b/],
];
export function guessCategory(text: string): CategoryId {
  const t = text.toLowerCase();
  for (const [id, re] of CATEGORY_WORDS) if (re.test(t)) return id;
  return "other";
}

const AMOUNT_RE = /(?:\$\s?(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\$|dollars?\b|bucks?\b|usd\b|euros?\b)|\b(\d[\d,]*(?:\.\d{1,2})?)\b(?!\s*(?:ways?|people|persons?|of us|friends|guys|nights?|days?|%|am\b|pm\b|st\b|nd\b|rd\b|th\b)))/i;

function toCents(s: string): number | null {
  const clean = s.replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [w, f = ""] = clean.split(".");
  return parseInt(w, 10) * 100 + parseInt((f + "00").slice(0, 2), 10);
}

function cleanDescription(s: string): string {
  let d = s
    .replace(/\b(on|for|from) (our|the|my) [\w\s'-]{1,40}? trip\b/gi, "")
    .replace(/\b(yesterday|today|tonight|last night)\b/gi, "")
    .replace(/\b(each|please|pls|thanks)\b/gi, "")
    .trim()
    .replace(/[.!?,;:]+$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  d = d.replace(/^(the|a|an|our|my)\s+/i, (x) => (/^(the|a|an)\s/i.test(x) ? "" : x));
  return d ? d[0].toUpperCase() + d.slice(1) : "";
}

export function parseQuickAdd(input: string, members: QMember[], meId: string | null): QuickResult {
  const raw = wordsToDigits(input.trim().replace(/\s+/g, " "));
  const t = raw.toLowerCase();
  if (!t) return { kind: "error", message: "Type something like “John owes me $10”." };

  // Questions
  if (/\b(who owes|who still owes|balances?|what do i owe|how much do i owe|how much does .+ owe|who do i owe|settle up|where do we stand)\b/.test(t)) return { kind: "balances" };
  if (/\b(how much|what) (did|have|has) (we|i|everyone|the group) (spend|spent)\b|\btotal spen[dt]\b|\bspending\b/.test(t)) {
    const onPart = t.match(/\bon ([a-z &]+?)(\?|$| so far| this trip)/)?.[1] ?? "";
    const cat = onPart ? guessCategory(onPart) : null;
    return { kind: "spend", category: cat && cat !== "other" ? cat : null };
  }

  const am = raw.match(AMOUNT_RE);
  if (!am) return { kind: "error", message: "I couldn't find an amount. Include it like “$25” or “25 bucks”." };
  const amount = toCents(am[1] ?? am[2] ?? am[3]);
  if (!amount || amount <= 0) return { kind: "error", message: "The amount needs to be more than zero." };
  if (amount > 100_000_000) return { kind: "error", message: "That amount looks too large. Double-check it." };
  const withoutAmount = (raw.slice(0, am.index) + " " + raw.slice((am.index ?? 0) + am[0].length)).replace(/\s{2,}/g, " ").trim();
  const date_offset = /\b(yesterday|last night)\b/.test(t) ? -1 : 0;
  const each = /\beach\b/.test(t);
  const all = members.map((m) => m.id);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? "Someone";
  const ambiguousMsg = (w: string[]) => ({ kind: "error" as const, message: `More than one person on this trip matches “${w[0]}”. Use their full name.` });

  // ---- "X owes me 10", "I owe Sarah 20", "John and Sarah owe Alex 15 each"
  const owe = withoutAmount.match(/^(.*?)\bowes?\b(.*)$/i);
  if (owe) {
    const [, subj, rest] = owe;
    const forIdx = rest.search(/\bfor\b/i);
    const objPart = forIdx >= 0 ? rest.slice(0, forIdx) : rest;
    const descPart = forIdx >= 0 ? rest.slice(forIdx + 3) : "";
    const debtors = findPeople(subj, members, meId);
    const creditors = findPeople(objPart, members, meId);
    if (debtors.ambiguous.length) return ambiguousMsg(debtors.ambiguous);
    if (creditors.ambiguous.length) return ambiguousMsg(creditors.ambiguous);
    let debtorIds = debtors.ids;
    if (EVERYONE.test(subj.toLowerCase())) debtorIds = all.filter((id) => !creditors.ids.includes(id));
    if (!debtorIds.length) return { kind: "error", message: `I couldn't tell who owes. Use a name from this trip: ${members.map((m) => m.name).join(", ")}.` };
    let creditor = creditors.ids.length === 1 ? creditors.ids[0] : null;
    if (!creditor && creditors.ids.length === 0 && meId && !debtorIds.includes(meId)) creditor = meId;
    if (!creditor) return { kind: "error", message: "I couldn't tell who is owed. Try “John owes me $10” or “I owe Sarah $20”." };
    debtorIds = debtorIds.filter((id) => id !== creditor);
    if (!debtorIds.length) return { kind: "error", message: "Someone can't owe themselves." };
    const shares: Record<string, number> = {};
    if (each) debtorIds.forEach((id) => (shares[id] = amount));
    else splitEqual(amount, debtorIds.length).forEach((c, i) => (shares[debtorIds[i]] = c));
    const total = Object.values(shares).reduce((a, b) => a + b, 0);
    const desc = cleanDescription(descPart) || `${debtorIds.map(nameOf).join(" & ")} owes ${nameOf(creditor)}`;
    return { kind: "expense", description: desc.slice(0, 120), amount_cents: total, category: guessCategory(descPart), date_offset, payer: creditor, shares, split_type: "exact" };
  }

  // ---- "Sarah paid $150 for the hotel split 5 ways", "60 for dinner split with John", "I covered gas"
  const verb = withoutAmount.match(/^(.*?)\b(paid|pays|spent|covered|bought|got|picked up|put down|grabbed|treated us to)\b(.*)$/i);
  const subj = verb ? verb[1] : "";
  const rest = verb ? verb[3] : withoutAmount;
  let payer: string | null = null;
  if (verb) {
    const p = findPeople(subj, members, meId);
    if (p.ambiguous.length) return ambiguousMsg(p.ambiguous);
    if (p.ids.length > 1) return { kind: "error", message: "Quick add handles one payer at a time. Use Add expense for several payers." };
    payer = p.ids[0] ?? null;
    if (!payer && /\b(we)\b/i.test(subj)) return { kind: "error", message: "Who paid? Try “I paid…” or “Sarah paid…”." };
    if (!payer && subj.trim()) return { kind: "error", message: `I don't know “${subj.trim()}”. People on this trip: ${members.map((m) => m.name).join(", ")}.` };
  }
  payer = payer ?? meId;
  if (!payer) return { kind: "error", message: "Join this trip first." };

  const splitM = rest.match(/\b(split|divided|divide|shared|share|between|among|amongst|with)\b(.*)$/i);
  const before = splitM ? rest.slice(0, splitM.index) : rest;
  const splitWord = splitM?.[1].toLowerCase() ?? "";
  const splitPart = splitM ? `${splitM[1]} ${splitM[2]}` : "";
  const forM = before.match(/\bfor\b(.*)$/i);
  const descSrc = forM ? forM[1] : before;

  let participants: string[] = all;
  let note = "";
  if (splitM) {
    const lower = splitPart.toLowerCase();
    const nWays = lower.match(/\b(\d+)\s*(ways?|people|persons?|of us|friends|guys)\b/) ?? lower.match(/\b(?:between|among|by)\s+(\d+)\b/);
    const people = findPeople(splitPart.replace(/\b(split|divided|divide|shared|share)\b/gi, ""), members, meId);
    if (people.ambiguous.length) return ambiguousMsg(people.ambiguous);
    if (EVERYONE.test(lower) && !people.ids.length) participants = all;
    else if (nWays) {
      const n = parseInt(nWays[1], 10);
      if (n === all.length) participants = all;
      else return { kind: "error", message: `There are ${all.length} people on this trip, not ${n}. Name who's splitting it, like “split with Sarah and John”.` };
    } else if (people.ids.length) {
      participants = people.ids;
      const withWord = /\bwith\b/.test(lower) || splitWord === "with";
      if (withWord && !participants.includes(payer)) participants = [payer, ...participants];
    } else if (/\b(evenly|equally|even)\b/.test(lower)) participants = all;
    else {
      const word = splitPart.replace(/\b(split|divided|divide|shared|share|between|among|amongst|with|and|evenly)\b/gi, "").trim();
      return { kind: "error", message: word ? `I don't know “${word}”. People on this trip: ${members.map((m) => m.name).join(", ")}.` : "Who is splitting it? Try “split with Sarah and John” or “split 4 ways”." };
    }
  } else if (forM) {
    // "I paid 30 for John's lunch" -> John only.
    const people = findPeople(forM[1].replace(SELF, ""), members, null);
    if (people.ids.length) { participants = people.ids; note = "for"; }
  }
  participants = [...new Set(participants)];
  if (!participants.length) return { kind: "error", message: "Nobody to split with." };
  if (participants.length === 1 && participants[0] === payer && note !== "for")
    return { kind: "error", message: "That only includes the person who paid, so nobody owes anything. Add who's splitting it." };

  const shares: Record<string, number> = {};
  let total = amount;
  if (each && participants.length > 1) { participants.forEach((id) => (shares[id] = amount)); total = amount * participants.length; }
  else splitEqual(amount, participants.length).forEach((c, i) => (shares[participants[i]] = c));

  let desc = cleanDescription(descSrc.replace(/\b(\w+)[’']s\b/g, (w, n) => (members.some((m) => m.name.toLowerCase().split(/\s+/).includes(n.toLowerCase())) ? "" : w)));
  if (!desc) desc = guessCategory(t) !== "other" ? cleanDescription(t.match(/\b(dinner|lunch|breakfast|brunch|hotel|gas|uber|lyft|taxi|groceries|drinks|tickets|pizza|airbnb|parking)\b/)?.[0] ?? "") : "";
  return {
    kind: "expense", description: (desc || "Expense").slice(0, 120), amount_cents: total, category: guessCategory(descSrc || t),
    date_offset, payer, shares, split_type: each && participants.length > 1 ? "exact" : "equal",
  };
}
