import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Check, MessageSquareText, Send, X } from "lucide-react";
import { CATEGORIES, formatMoney } from "@shared/money.ts";
import { parseQuickAdd, type QuickExpense, type QuickResult } from "@/lib/quickAdd";
import { errorMessage, rpc } from "@/lib/supabase";
import type { TripData } from "@/lib/useTrip";
import { Spinner, todayISO, useToast } from "@/components/ui";

interface Msg { id: number; role: "user" | "bot"; text: string; card?: QuickExpense; state?: "saving" | "saved" | "canceled" | "error"; error?: string }

export const QUICK_EXAMPLES = [
  "John owes me 10 bucks",
  "I paid $60 for dinner split with Sarah and John",
  "Sarah paid 150 for the hotel split 5 ways",
  "Who owes money?",
];

function isoOffset(days: number) {
  const d = new Date(todayISO() + "T12:00:00");
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Type a sentence, get an expense to confirm. Works with fixed rules in the browser, no AI service. */
export default function QuickAdd({ t, compact = false }: { t: TripData; compact?: boolean }) {
  const { trip, me, members, memberName } = t;
  const toast = useToast();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const idRef = useRef(1);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!compact) endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [msgs, compact]);
  if (!trip) return null;
  const canWrite = trip.status === "active" && !!me;
  const money = (c: number) => formatMoney(c, trip.currency);

  const answer = (r: QuickResult): Omit<Msg, "id" | "role"> => {
    if (r.kind === "error") return { text: r.message };
    if (r.kind === "balances") {
      if (!t.debts.length) return { text: "Everyone is settled up. Nobody owes anything right now." };
      const lines = t.debts.map((d) => `${memberName(d.from)} owes ${memberName(d.to)} ${money(d.amount_cents)}`);
      return { text: `Here's the simplest way to settle up:\n${lines.join("\n")}\n\nPayments only count once the person who's owed confirms them on the Payments page.` };
    }
    if (r.kind === "spend") {
      const list = r.category ? t.expenses.filter((e) => e.category === r.category) : t.expenses;
      const total = list.reduce((a, e) => a + e.amount_cents, 0);
      const label = r.category ? CATEGORIES.find((c) => c.id === r.category)?.label ?? r.category : "everything";
      const mine = me ? list.reduce((a, e) => a + (e.participants.find((p) => p.member_id === me.id)?.share_cents ?? 0), 0) : 0;
      return { text: `${list.length} expense${list.length === 1 ? "" : "s"} on ${label}: ${money(total)} total.${me ? ` Your share is ${money(mine)}.` : ""}` };
    }
    if (!canWrite) return { text: trip.status !== "active" ? "This trip is archived, so new expenses can't be added." : "Join this trip to add expenses." };
    return { text: "Here's what I'll add. Check it, then confirm.", card: r };
  };

  const send = (text: string) => {
    const s = text.trim();
    if (!s) return;
    const r = parseQuickAdd(s, members.map((m) => ({ id: m.id, name: m.display_name })), me?.id ?? null);
    const a = answer(r);
    const base = idRef.current; idRef.current += 2;
    setMsgs((m) => [...(compact ? [] : m), { id: base, role: "user", text: s }, { id: base + 1, role: "bot", ...a }]);
    setInput("");
  };

  const patch = (id: number, p: Partial<Msg>) => setMsgs((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m)));

  const confirm = async (m: Msg) => {
    const c = m.card!;
    patch(m.id, { state: "saving", error: undefined });
    try {
      await rpc("save_expense", {
        p_trip: trip.id, p_expense_id: null, p_description: c.description, p_amount_cents: c.amount_cents, p_category: c.category,
        p_expense_date: isoOffset(c.date_offset), p_notes: null, p_split_type: c.split_type,
        p_payers: [{ member_id: c.payer, amount_cents: c.amount_cents }],
        p_participants: Object.entries(c.shares).map(([member_id, share_cents]) => ({ member_id, share_cents, percent: null })),
        p_client_request_id: crypto.randomUUID(),
      });
      patch(m.id, { state: "saved" });
      toast("Expense added");
      void t.reload();
    } catch (e) { patch(m.id, { state: "error", error: errorMessage(e) }); }
  };

  const submit = (e: FormEvent) => { e.preventDefault(); send(input); };

  const renderCard = (m: Msg) => {
    const c = m.card!;
    const people = Object.entries(c.shares);
    return (
      <div className="mt-2 rounded-2xl border border-brand-100 bg-white p-4 shadow-card">
        <div className="flex items-baseline justify-between gap-3">
          <div className="font-semibold">{c.description}</div>
          <div className="font-bold">{money(c.amount_cents)}</div>
        </div>
        <div className="mt-1 text-xs text-slate-500">
          {CATEGORIES.find((x) => x.id === c.category)?.label} · {c.date_offset ? "Yesterday" : "Today"} · Paid by <b>{c.payer === me?.id ? "you" : memberName(c.payer)}</b>
        </div>
        <ul className="mt-2 space-y-0.5 text-sm">
          {people.map(([id, cents]) => (
            <li key={id} className="flex justify-between"><span>{id === me?.id ? "You" : memberName(id)}{id === c.payer ? " (paid)" : ""}</span><span className="tabular-nums">{money(cents)}</span></li>
          ))}
        </ul>
        {m.state === "saved" ? <p className="mt-3 text-sm font-semibold text-emerald-600"><Check size={14} className="inline" /> Added. {compact ? "It's in the list below." : <Link className="underline" to={`/trips/${trip.id}/expenses`}>See expenses</Link>}</p>
          : m.state === "canceled" ? <p className="mt-3 text-sm text-slate-500">Canceled. Nothing was saved.</p>
            : (
              <>
                {m.state === "error" && <p className="mt-2 text-sm text-red-600">{m.error}</p>}
                <div className="mt-3 flex gap-2">
                  <button className="btn-green py-2" disabled={m.state === "saving"} onClick={() => void confirm(m)}>{m.state === "saving" ? <Spinner /> : <Check size={15} />} Add it</button>
                  <button className="btn-secondary py-2" disabled={m.state === "saving"} onClick={() => patch(m.id, { state: "canceled" })}><X size={15} /> Cancel</button>
                </div>
              </>
            )}
      </div>
    );
  };

  const bubbles = (
    <div className="space-y-3">
      {msgs.map((m) => (
        <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
          <div className={m.role === "user" ? "max-w-[85%] rounded-2xl rounded-br-md bg-brand px-4 py-2 text-sm text-white" : "w-full max-w-md"}>
            {m.role === "user" ? m.text : (
              <>
                <div className="inline-block whitespace-pre-wrap rounded-2xl rounded-bl-md bg-slate-100 px-4 py-2 text-sm">{m.text}</div>
                {m.card && renderCard(m)}
              </>
            )}
          </div>
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );

  if (compact) {
    return (
      <div className="card mb-5 p-4">
        <form onSubmit={submit} className="flex gap-2">
          <div className="relative flex-1">
            <MessageSquareText size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className="input pl-9" placeholder="Just type it: “John owes me 10 bucks”" value={input} onChange={(e) => setInput(e.target.value)} maxLength={300} aria-label="Quick add" />
          </div>
          <button className="btn-primary px-4" disabled={!input.trim()} aria-label="Send"><Send size={16} /></button>
        </form>
        {msgs.length > 0 && <div className="mt-3">{bubbles}</div>}
      </div>
    );
  }

  return (
    <div className="card flex flex-col overflow-hidden">
      <div className="flex-1 overflow-y-auto p-4 sm:p-6" style={{ maxHeight: "60vh", minHeight: "300px" }}>
        {msgs.length === 0 ? (
          <div className="py-4 text-center">
            <p className="font-semibold">Tell me what happened, I'll write it down.</p>
            <p className="mt-1 text-sm text-slate-500">Nothing is saved until you tap “Add it”.</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {QUICK_EXAMPLES.map((ex) => (
                <button key={ex} onClick={() => send(ex)} className="rounded-xl border border-slate-200 p-3 text-left text-sm hover:border-brand hover:bg-brand-50/40">{ex}</button>
              ))}
            </div>
          </div>
        ) : bubbles}
      </div>
      <form onSubmit={submit} className="flex gap-2 border-t border-slate-100 p-3">
        <input className="input" aria-label="Message" placeholder="e.g. Sarah paid $150 for the hotel split with everyone" value={input} onChange={(e) => setInput(e.target.value)} maxLength={300} />
        <button className="btn-primary px-4" disabled={!input.trim()} aria-label="Send"><Send size={16} /></button>
      </form>
    </div>
  );
}
