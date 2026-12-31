import { useState, type FormEvent } from "react";
import { HandCoins, PiggyBank, Trash2, Undo2 } from "lucide-react";
import { formatMoney, parseMoneyToCents } from "@shared/money.ts";
import { errorMessage, rpc } from "@/lib/supabase";
import type { TripData } from "@/lib/useTrip";
import { formatDate, Modal, Spinner, useConfirm, useToast } from "./ui";

/**
 * The group pot (kitty). Everyone chips in up front; shared costs are then paid "by the group pot".
 * Money left over is paid back at the end, and if the pot runs short the balances show who needs to top it up.
 */
export default function GroupPot({ t }: { t: TripData }) {
  const { trip, pot, me, isOrganizer, potTransfers, expenses, balances, debts, memberName } = t;
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [chipIn, setChipIn] = useState(false);
  const [confirmRefund, setConfirmRefund] = useState(false);
  if (!trip || !me) return null;
  const money = (c: number) => formatMoney(c, trip.currency);
  const active = trip.status === "active";

  const run = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key);
    try { await fn(); toast(msg); await t.reload(); } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };

  if (!pot) {
    if (!isOrganizer || !active) return null;
    return (
      <section className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:p-6">
        <PiggyBank size={36} className="shrink-0 text-brand" />
        <div className="flex-1">
          <h2 className="font-bold">Start a group pot</h2>
          <p className="mt-0.5 text-sm text-slate-500">Everyone chips in up front, then shared costs like groceries and gas come out of the pot. Whatever's left is paid back at the end.</p>
        </div>
        <button className="btn-primary" disabled={!!busy} onClick={() => void run("create", () => rpc("create_group_pot", { p_trip: trip.id }), "Group pot started")}>
          {busy === "create" ? <Spinner /> : <PiggyBank size={16} />} Start a pot
        </button>
      </section>
    );
  }

  const left = -(balances.get(pot.id) ?? 0);
  const spent = expenses.filter((e) => e.payers.some((p) => p.member_id === pot.id)).reduce((a, e) => a + (e.payers.find((p) => p.member_id === pot.id)?.amount_cents ?? 0), 0);
  const perPerson = new Map<string, number>();
  for (const e of potTransfers) {
    for (const p of e.payers) if (p.member_id !== pot.id) perPerson.set(p.member_id, (perPerson.get(p.member_id) ?? 0) + p.amount_cents);
    if (e.payers.some((p) => p.member_id === pot.id)) for (const p of e.participants) perPerson.set(p.member_id, (perPerson.get(p.member_id) ?? 0) - p.share_cents);
  }
  const chippedIn = [...perPerson.values()].reduce((a, b) => a + b, 0);
  const refunds = debts.filter((d) => d.from === pot.id);
  const topUps = debts.filter((d) => d.to === pot.id);

  return (
    <section className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold"><PiggyBank size={18} className="text-brand" /> Group pot</h2>
          <p className="mt-0.5 text-sm text-slate-500">To pay from the pot, pick <b>💰 Group pot</b> under "Who paid?" when you add an expense.</p>
        </div>
        <div className="sm:text-right">
          <div className={`font-display text-3xl font-extrabold ${left < 0 ? "text-rose-600" : "text-emerald-600"}`}>{money(Math.abs(left))}</div>
          <div className="text-xs font-semibold text-slate-500">{left < 0 ? "overspent" : "left in the pot"}</div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-500">Chipped in</div><div className="font-bold">{money(chippedIn)}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs text-slate-500">Spent from the pot</div><div className="font-bold">{money(spent)}</div></div>
      </div>

      {perPerson.size > 0 && (
        <ul className="mt-4 flex flex-wrap gap-2 text-xs">
          {[...perPerson].map(([id, c]) => <li key={id} className="chip bg-brand-50 text-brand">{memberName(id)}: {money(c)}</li>)}
        </ul>
      )}

      {topUps.length > 0 && left < 0 && (
        <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-700">The pot has paid for more than went in. {topUps.map((d) => `${memberName(d.from)} owes ${money(d.amount_cents)}`).join(", ")}. They can chip in to top it up.</p>
      )}

      {active && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-primary py-2" onClick={() => setChipIn(true)}><HandCoins size={15} /> Chip in</button>
          {isOrganizer && refunds.length > 0 && (
            <button className="btn-secondary py-2" disabled={!!busy} onClick={() => setConfirmRefund(true)}><Undo2 size={15} /> Pay back what's left</button>
          )}
        </div>
      )}

      {potTransfers.length > 0 && (
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-semibold text-slate-600">History ({potTransfers.length})</summary>
          <ul className="mt-2 divide-y divide-slate-100">
            {potTransfers.map((e) => {
              const into = e.participants.some((p) => p.member_id === pot.id);
              const who = into ? e.payers[0]?.member_id : e.participants[0]?.member_id;
              const canDelete = isOrganizer || e.created_by === me.user_id;
              return (
                <li key={e.id} className="flex items-center gap-3 py-2">
                  <span className="flex-1">{into ? `${memberName(who)} chipped in` : `Paid back to ${memberName(who)}`} <span className="text-xs text-slate-400">· {formatDate(e.expense_date)}</span></span>
                  <b className={into ? "text-emerald-600" : ""}>{into ? "+" : "−"}{money(e.amount_cents)}</b>
                  {active && canDelete && (
                    <button className="btn-ghost p-1.5" aria-label="Delete" disabled={!!busy}
                      onClick={async () => { if (await confirm({ title: "Remove from the pot?", body: `${money(e.amount_cents)} ${into ? "chipped in by" : "paid back to"} ${memberName(who)} will be taken off the record. Everyone's balances change to match.`, action: "Remove" })) void run(e.id, () => rpc("delete_expense", { p_expense: e.id }), "Removed from the pot"); }}><Trash2 size={14} /></button>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}

      <ChipInDialog open={chipIn} onClose={() => setChipIn(false)} t={t} />
      <Modal open={confirmRefund} onClose={() => setConfirmRefund(false)} title="Pay back what's left">
        <p className="text-sm text-slate-600">Record that the pot's money was handed back:</p>
        <ul className="mt-3 space-y-1 text-sm">{refunds.map((d) => <li key={d.to} className="flex justify-between"><span>{memberName(d.to)}</span><b>{money(d.amount_cents)}</b></li>)}</ul>
        <p className="mt-3 text-xs text-slate-500">Only do this once the money has actually been given back.</p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-secondary" onClick={() => setConfirmRefund(false)}>Cancel</button>
          <button className="btn-primary" disabled={!!busy} onClick={() => void run("refund", async () => {
            for (const d of refunds) await rpc("pot_transfer", { p_trip: trip.id, p_member: d.to, p_amount_cents: d.amount_cents, p_kind: "refund", p_client_request_id: crypto.randomUUID() });
            setConfirmRefund(false);
          }, "Pot paid back")}>{busy === "refund" ? <Spinner /> : null} Record it</button>
        </div>
      </Modal>
    </section>
  );
}

function ChipInDialog({ open, onClose, t }: { open: boolean; onClose: () => void; t: TripData }) {
  if (!open) return null;
  return <ChipInForm onClose={onClose} t={t} />;
}

function ChipInForm({ onClose, t }: { onClose: () => void; t: TripData }) {
  const { trip, me, members, isOrganizer } = t;
  const toast = useToast();
  const [who, setWho] = useState(me?.id ?? "");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  if (!trip) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const cents = parseMoneyToCents(amount);
    if (!cents || cents <= 0) return setError("Enter an amount greater than zero.");
    setBusy(true); setError(null);
    try {
      await rpc("pot_transfer", { p_trip: trip.id, p_member: who, p_amount_cents: cents, p_kind: "chip_in", p_client_request_id: requestId });
      toast(`${formatMoney(cents, trip.currency)} added to the pot`);
      await t.reload();
      onClose();
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title="Chip in to the pot">
      <form onSubmit={submit} className="space-y-4">
        {isOrganizer ? (
          <div>
            <label className="label" htmlFor="pot-who">Who put money in?</label>
            <select id="pot-who" className="input" value={who} onChange={(e) => setWho(e.target.value)}>
              {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}{m.id === me?.id ? " (you)" : ""}</option>)}
            </select>
          </div>
        ) : <p className="text-sm text-slate-600">Record money you put into the pot (cash to whoever holds it, or a transfer).</p>}
        <div>
          <label className="label" htmlFor="pot-amt">Amount ({trip.currency})</label>
          <input id="pot-amt" className="input text-lg font-bold" inputMode="decimal" required placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? <Spinner /> : <HandCoins size={16} />} Add to pot</button>
        </div>
      </form>
    </Modal>
  );
}
