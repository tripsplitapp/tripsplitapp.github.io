import { Link } from "react-router-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { CATEGORIES, formatMoney } from "@shared/money.ts";
import { formatDate, plural } from "@/components/ui";
import { useTripContext } from "./TripLayout";

/** A clean, printable summary of the whole trip. "Save as PDF" in the print dialog makes the PDF. */
export default function Report() {
  const t = useTripContext();
  const { trip, members, expenses, payments, debts, balances, memberName } = t;
  if (!trip) return null;
  const money = (c: number) => formatMoney(c, trip.currency);
  const total = expenses.reduce((a, e) => a + e.amount_cents, 0);
  const paidBy = (id: string) => expenses.reduce((a, e) => a + e.payers.filter((p) => p.member_id === id).reduce((x, p) => x + p.amount_cents, 0), 0);
  const shareOf = (id: string) => expenses.reduce((a, e) => a + (e.participants.find((p) => p.member_id === id)?.share_cents ?? 0), 0);
  const confirmed = payments.filter((p) => p.status === "succeeded");
  const byCat = CATEGORIES.map((c) => ({ label: c.label, cents: expenses.filter((e) => e.category === c.id).reduce((a, e) => a + e.amount_cents, 0) })).filter((c) => c.cents > 0).sort((a, b) => b.cents - a.cents);
  const sorted = [...expenses].sort((a, b) => a.expense_date.localeCompare(b.expense_date) || a.created_at.localeCompare(b.created_at));
  const th = "border-b border-slate-300 py-1.5 pr-3 text-left text-xs font-bold uppercase tracking-wide text-slate-500";
  const td = "border-b border-slate-100 py-1.5 pr-3 align-top";

  return (
    <div className="report mx-auto max-w-4xl bg-white text-sm text-ink">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to="../expenses" className="btn-ghost"><ArrowLeft size={16} /> Back to expenses</Link>
        <button className="btn-primary" onClick={() => window.print()}><Printer size={16} /> Print or save as PDF</button>
      </div>
      <p className="mb-4 text-xs text-slate-500 print:hidden">In the print window, choose “Save as PDF” as the printer to get a PDF file.</p>

      <header className="mb-6 border-b-2 border-ink pb-3">
        <div className="text-xs font-bold uppercase tracking-widest text-brand">TripSplit trip report</div>
        <h1 className="mt-1 text-3xl font-extrabold">{trip.name}</h1>
        <div className="mt-1 text-slate-600">{trip.destination} · {formatDate(trip.start_date)} – {formatDate(trip.end_date)} · {plural(members.length, "person", "people")}</div>
        <div className="mt-1 text-xs text-slate-400">Made {new Date().toLocaleString()} · Amounts in {trip.currency} · Only payments confirmed by the person paid are counted.</div>
      </header>

      <section className="mb-6 grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">Total spent</div><div className="text-base font-extrabold sm:text-xl print:text-xl">{money(total)}</div></div>
        <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">Expenses</div><div className="text-base font-extrabold sm:text-xl print:text-xl">{expenses.length}</div></div>
        <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">Per person (average)</div><div className="text-base font-extrabold sm:text-xl print:text-xl">{members.length ? money(Math.round(total / members.length)) : "–"}</div></div>
      </section>

      <section className="mb-6 break-inside-avoid">
        <h2 className="mb-2 text-lg font-bold">Who paid and who owes</h2>
        <table className="w-full">
          <thead><tr><th className={th}>Person</th><th className={`${th} text-right`}>Paid</th><th className={`${th} text-right`}>Their share</th><th className={`${th} text-right`}>Balance</th></tr></thead>
          <tbody>
            {members.map((m) => {
              const b = balances.get(m.id) ?? 0;
              return (
                <tr key={m.id}>
                  <td className={td}>{m.display_name}</td>
                  <td className={`${td} text-right tabular-nums`}>{money(paidBy(m.id))}</td>
                  <td className={`${td} text-right tabular-nums`}>{money(shareOf(m.id))}</td>
                  <td className={`${td} text-right font-semibold tabular-nums ${b > 0 ? "text-emerald-700" : b < 0 ? "text-rose-700" : ""}`}>{b === 0 ? "Settled" : `${b > 0 ? "gets back " : "owes "}${money(Math.abs(b))}`}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="mb-6 break-inside-avoid">
        <h2 className="mb-2 text-lg font-bold">To settle up</h2>
        {debts.length === 0 ? <p className="text-emerald-700">Everyone is settled up.</p> : (
          <ul className="list-disc pl-5">
            {debts.map((d) => <li key={d.from + d.to}><b>{memberName(d.from)}</b> pays <b>{memberName(d.to)}</b> {money(d.amount_cents)}</li>)}
          </ul>
        )}
      </section>

      {byCat.length > 0 && (
        <section className="mb-6 break-inside-avoid">
          <h2 className="mb-2 text-lg font-bold">By category</h2>
          <table className="w-full max-w-md">
            <tbody>{byCat.map((c) => <tr key={c.label}><td className={td}>{c.label}</td><td className={`${td} text-right tabular-nums`}>{money(c.cents)}</td><td className={`${td} w-16 text-right text-slate-500`}>{total ? Math.round((c.cents / total) * 100) : 0}%</td></tr>)}</tbody>
          </table>
        </section>
      )}

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold">All expenses</h2>
        {sorted.length === 0 ? <p className="text-slate-500">No expenses yet.</p> : (
          <table className="w-full">
            <thead><tr><th className={th}>Date</th><th className={th}>What</th><th className={th}>Paid by</th><th className={`${th} hidden sm:table-cell print:table-cell`}>Split between</th><th className={`${th} text-right`}>Amount</th></tr></thead>
            <tbody>
              {sorted.map((e) => (
                <tr key={e.id} className="break-inside-avoid">
                  <td className={`${td} whitespace-nowrap`}>{formatDate(e.expense_date, { month: "short", day: "numeric" })}</td>
                  <td className={td}>{e.description}{e.original_currency && e.original_amount_cents ? <span className="text-xs text-slate-500"> ({formatMoney(e.original_amount_cents, e.original_currency)})</span> : null}</td>
                  <td className={td}>{e.payers.map((p) => memberName(p.member_id)).join(", ")}</td>
                  <td className={`${td} hidden text-xs text-slate-600 sm:table-cell print:table-cell`}>{e.participants.filter((p) => p.share_cents > 0).map((p) => `${memberName(p.member_id)} ${money(p.share_cents)}`).join(", ")}</td>
                  <td className={`${td} text-right font-semibold tabular-nums`}>{money(e.amount_cents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-lg font-bold">Confirmed payments</h2>
        {confirmed.length === 0 ? <p className="text-slate-500">No payments confirmed yet.</p> : (
          <table className="w-full">
            <thead><tr><th className={th}>Date</th><th className={th}>From</th><th className={th}>To</th><th className={`${th} text-right`}>Amount</th></tr></thead>
            <tbody>{confirmed.map((p) => (
              <tr key={p.id}><td className={td}>{formatDate((p.verified_at ?? p.created_at).slice(0, 10), { month: "short", day: "numeric" })}</td><td className={td}>{memberName(p.from_member_id)}</td><td className={td}>{memberName(p.to_member_id)}</td><td className={`${td} text-right tabular-nums`}>{money(p.amount_cents)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
      <footer className="border-t border-slate-200 pt-2 text-center text-xs text-slate-400">trackmybuck.com · Don't Split Friends. Split Expenses.</footer>
    </div>
  );
}
