import { useEffect, useMemo, useState, type FormEvent } from "react";
import { CATEGORIES, formatMoney, parseMoneyToCents, splitEqual, splitPercent, validateExpense, type SplitType } from "@shared/money.ts";
import { errorMessage, reportError, rpc } from "@/lib/supabase";
import { removeReceipt, uploadReceipt, validateReceipt } from "@/lib/receipts";
import { convertCents, CURRENCIES, getRate } from "@/lib/fx";
import { splitWeighted, tripNights } from "@/lib/split";
import { enqueueExpense, isNetworkError } from "@/lib/offline";
import { Camera, X } from "lucide-react";
import type { Expense, Member, Trip } from "@/lib/types";
import { ErrorBox, formatDate, Modal, Spinner, todayISO, useToast } from "./ui";

interface Props {
  open: boolean;
  onClose: () => void;
  trip: Trip;
  members: Member[];
  me: Member | null;
  expense?: Expense | null;    // editing when provided
  onSaved?: () => void;
  /** Starting values for a new expense (e.g. from an itinerary plan). */
  prefill?: { description?: string; amount_cents?: number | null; date?: string; category?: string };
  onSavedId?: (id: string) => void;
  /** The trip's group pot, offered as "who paid" so shared costs can come out of the kitty. */
  pot?: Member | null;
}

const centsToInput = (c: number) => (c / 100).toFixed(2);

export default function ExpenseForm(props: Props) {
  // Remount the inner form every time it opens so state resets and a new idempotency key is used.
  if (!props.open) return null;
  return <ExpenseFormInner key={props.expense?.id ?? "new"} {...props} />;
}

function ExpenseFormInner({ onClose, trip, members, me, expense, onSaved, prefill, onSavedId, pot }: Props) {
  const toast = useToast();
  const [requestId] = useState(() => crypto.randomUUID());
  const [description, setDescription] = useState(expense?.description ?? prefill?.description ?? "");
  const [currency, setCurrency] = useState(expense?.original_currency ?? trip.currency);
  const [amount, setAmount] = useState(expense ? centsToInput(expense.original_amount_cents ?? expense.amount_cents) : prefill?.amount_cents ? centsToInput(prefill.amount_cents) : "");
  const [rate, setRate] = useState(expense?.fx_rate ? String(Number(expense.fx_rate)) : "");
  const [rateInfo, setRateInfo] = useState<string | null>(expense?.fx_source ?? null);
  const [rateBusy, setRateBusy] = useState(false);
  const [date, setDate] = useState(expense?.expense_date ?? prefill?.date ?? todayISO());
  const [category, setCategory] = useState(expense?.category ?? prefill?.category ?? "food");
  const [notes, setNotes] = useState(expense?.notes ?? "");
  const [splitType, setSplitType] = useState<SplitType>(expense?.split_type ?? "equal");
  // "Nights" is a way of filling in custom amounts: shares follow how many nights each person stayed.
  const [byNights, setByNights] = useState(false);
  const fullNights = tripNights(trip.start_date, trip.end_date);
  const [nights, setNights] = useState<Record<string, string>>({});
  const [multiPay, setMultiPay] = useState((expense?.payers.length ?? 1) > 1);
  const [singlePayer, setSinglePayer] = useState(expense?.payers[0]?.member_id ?? me?.id ?? members[0]?.id ?? "");
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>(
    Object.fromEntries((expense?.payers ?? []).map((p) => [p.member_id, centsToInput(p.amount_cents)])));
  const [included, setIncluded] = useState<Set<string>>(new Set(expense ? expense.participants.map((p) => p.member_id) : members.map((m) => m.id)));
  const [exact, setExact] = useState<Record<string, string>>(
    Object.fromEntries((expense?.participants ?? []).map((p) => [p.member_id, centsToInput(p.share_cents)])));
  const [percent, setPercent] = useState<Record<string, string>>(
    Object.fromEntries((expense?.participants ?? []).map((p) => [p.member_id, p.percent != null ? String(p.percent) : ""])));
  const [repeat, setRepeat] = useState<"" | "week" | "month">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [dropReceipt, setDropReceipt] = useState(false);
  const preview = useMemo(() => (receipt ? URL.createObjectURL(receipt) : null), [receipt]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const foreign = currency !== trip.currency;
  const enteredCents = parseMoneyToCents(amount) ?? 0;
  const rateNum = Math.round(Number(rate) * 1e8) / 1e8;
  const totalCents = foreign ? (rateNum > 0 ? convertCents(enteredCents, rateNum) : 0) : enteredCents;
  const includedMembers = members.filter((m) => included.has(m.id));

  const computed = useMemo(() => {
    const payers = multiPay
      ? members.filter((m) => payerAmounts[m.id]?.trim()).map((m) => ({ member_id: m.id, amount_cents: parseMoneyToCents(payerAmounts[m.id]) ?? -1 }))
      : singlePayer ? [{ member_id: singlePayer, amount_cents: totalCents }] : [];
    let participants: { member_id: string; share_cents: number; percent: number | null }[] = [];
    let splitError: string | null = null;
    try {
      if (splitType === "equal" && includedMembers.length) {
        const shares = splitEqual(totalCents, includedMembers.length);
        participants = includedMembers.map((m, i) => ({ member_id: m.id, share_cents: shares[i], percent: null }));
      } else if (splitType === "exact" && byNights && includedMembers.length) {
        const w = includedMembers.map((m) => { const v = (nights[m.id] ?? String(fullNights)).trim(); return /^\d{1,3}$/.test(v) ? parseInt(v, 10) : -1; });
        if (w.some((x) => x < 0)) splitError = "Enter the number of nights for each person (0 or more).";
        else {
          const shares = splitWeighted(totalCents, w);
          participants = includedMembers.map((m, i) => ({ member_id: m.id, share_cents: shares[i], percent: null }));
        }
      } else if (splitType === "exact") {
        participants = includedMembers.map((m) => ({ member_id: m.id, share_cents: parseMoneyToCents(exact[m.id] ?? "") ?? -1, percent: null }));
      } else if (splitType === "percent" && includedMembers.length) {
        const pcts = includedMembers.map((m) => Number(percent[m.id] || 0));
        const sum = pcts.reduce((a, b) => a + b, 0);
        if (Math.abs(sum - 100) > 0.01) splitError = `Percentages add up to ${Math.round(sum * 100) / 100}%, they need to total 100%.`;
        else {
          const shares = splitPercent(totalCents, pcts);
          participants = includedMembers.map((m, i) => ({ member_id: m.id, share_cents: shares[i], percent: pcts[i] }));
        }
      }
    } catch (e) { splitError = errorMessage(e); }
    const problems = splitError ? [splitError] : validateExpense(totalCents, splitType, payers, participants);
    return { payers, participants, problems };
  }, [multiPay, members, payerAmounts, singlePayer, totalCents, splitType, includedMembers, exact, percent, byNights, nights, fullNights]);

  useEffect(() => {
    if (!foreign) { setRateInfo(null); return; }
    // Keep a saved rate when editing an expense that wasn't changed.
    if (expense?.original_currency === currency && expense.fx_rate && rate) return;
    const ac = new AbortController();
    setRateBusy(true);
    getRate(currency, trip.currency, date, ac.signal)
      .then((r) => { setRate(String(r.rate)); setRateInfo(`ECB rate for ${r.date}`); })
      .catch((e) => { if ((e as Error).name !== "AbortError") { setRateInfo((e as Error).message); } })
      .finally(() => setRateBusy(false));
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency, date, foreign]);

  const pickReceipt = (f: File | undefined) => {
    if (!f) return;
    const problem = validateReceipt(f);
    if (problem) { setError(problem); return; }
    setError(null); setReceipt(f); setDropReceipt(false);
  };

  const toggle = (id: string) => setIncluded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!description.trim()) return setError("Add a description.");
    if (foreign && !(rateNum > 0)) return setError(`Enter the exchange rate from ${currency} to ${trip.currency}.`);
    const itemized = !!expense?.itemized;
    if (computed.problems.length && !(itemized && computed.payers.length)) return setError(computed.problems[0]);
    // Split by items: send a simple equal split; the database then recomputes shares from the items.
    const pool = itemized ? members.filter((m) => (expense?.item_pool ?? []).includes(m.id)) : [];
    const participants = itemized && pool.length
      ? splitEqual(totalCents, pool.length).map((c, i) => ({ member_id: pool[i].id, share_cents: c, percent: null }))
      : computed.participants;
    const saveArgs = {
      p_trip: trip.id, p_expense_id: expense?.id ?? null, p_description: description, p_amount_cents: totalCents,
      p_category: category, p_expense_date: date, p_notes: notes, p_split_type: itemized && pool.length ? "equal" : splitType,
      p_payers: computed.payers, p_participants: participants, p_client_request_id: expense ? null : requestId,
    };
    const fxArgs = foreign || expense?.original_currency ? {
      p_original_currency: foreign ? currency : null, p_original_amount_cents: foreign ? enteredCents : null,
      p_rate: foreign ? rateNum : null, p_source: foreign ? (rateInfo?.startsWith("ECB") ? `${rateInfo} (Frankfurter)` : "Entered by hand") : null,
    } : null;
    // No signal: keep a new expense on this device and upload it once we're back online.
    const saveOffline = () => {
      enqueueExpense({ id: requestId, trip_id: trip.id, label: `${description.trim()} · ${formatMoney(totalCents, trip.currency)}`, args: saveArgs, fx: fxArgs });
      toast(receipt ? "You're offline. Expense saved on this device and will upload when you're back online (add the receipt photo then)." : "You're offline. Expense saved on this device and will upload when you're back online.");
      onSaved?.();
      onClose();
    };
    if (!expense && navigator.onLine === false) return saveOffline();
    setBusy(true);
    try {
      const savedId = await rpc<string>("save_expense", saveArgs);
      const id = savedId || expense?.id;
      if (id && fxArgs) await rpc("set_expense_fx", { ...fxArgs, p_expense: id });
      if (id && repeat && !expense) {
        try {
          await rpc("create_recurring_expense", {
            p_trip: trip.id, p_description: description, p_amount_cents: totalCents, p_category: category, p_notes: notes,
            p_split_type: saveArgs.p_split_type, p_payers: computed.payers, p_participants: participants, p_every: repeat, p_start_date: date,
          });
        } catch (re) { toast(`Expense saved, but it couldn't be set to repeat: ${errorMessage(re)}`, "error"); reportError("create_recurring", re); }
      }
      if (id && itemized && pool.length) await rpc("recompute_expense_items", { p_expense: id });
      let receiptProblem: string | null = null;
      if (id && (receipt || dropReceipt)) {
        try {
          if (receipt) await uploadReceipt(trip.id, id, receipt, expense?.receipt_path);
          else if (dropReceipt && expense?.receipt_path) await removeReceipt(id, expense.receipt_path);
        } catch (re) { receiptProblem = errorMessage(re); reportError("receipt_upload", re); }
      }
      if (receiptProblem) toast(`Expense saved, but the receipt didn't upload: ${receiptProblem}`, "error");
      else toast(expense ? "Expense updated" : "Expense added");
      if (id) { try { onSavedId?.(id); } catch { /* best effort */ } }
      onSaved?.();
      onClose();
    } catch (err) {
      if (!expense && isNetworkError(err)) { saveOffline(); return; }
      setError(errorMessage(err));
      reportError("save_expense", err);
    } finally { setBusy(false); }
  };

  const assigned = splitType === "exact" && !byNights ? includedMembers.reduce((a, m) => a + (parseMoneyToCents(exact[m.id] ?? "") ?? 0), 0) : 0;
  const paidAssigned = multiPay ? members.reduce((a, m) => a + (parseMoneyToCents(payerAmounts[m.id] ?? "") ?? 0), 0) : 0;

  return (
    <Modal open onClose={onClose} title={expense ? "Edit expense" : "Add expense"} wide>
      <form onSubmit={submit} className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="label" htmlFor="desc">Description</label>
            <input id="desc" className="input" required maxLength={200} placeholder="Dinner at Joe's" value={description} onChange={(e) => setDescription(e.target.value)} autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="amt">Total</label>
            <div className="flex gap-1.5">
              <input id="amt" className="input min-w-0 flex-1 text-lg font-bold" required inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <select className="input w-[5.5rem] px-2" value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency paid in">
                {[trip.currency, ...CURRENCIES.filter((c) => c !== trip.currency)].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="date">Date</label>
            <input id="date" type="date" className="input" required value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          {foreign && (
            <div className="rounded-xl bg-brand-50 p-3 text-sm sm:col-span-3">
              <div className="flex flex-wrap items-center gap-2">
                <span>1 {currency} =</span>
                <input className="input w-28 py-1.5" inputMode="decimal" value={rate} onChange={(e) => { setRate(e.target.value); setRateInfo("Entered by hand"); }} aria-label="Exchange rate" />
                <span>{trip.currency}</span>
                {rateBusy && <Spinner />}
                <span className="ml-auto font-bold text-ink">= {formatMoney(totalCents, trip.currency)}</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">{rateInfo ?? "Looking up the rate…"} · Splits and balances use the {trip.currency} amount.</p>
            </div>
          )}
          <div className="sm:col-span-2">
            <label className="label" htmlFor="cat">Category</label>
            <select id="cat" className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
        </div>

        <div className="rounded-2xl bg-slate-50 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-bold">Who paid?</span>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-600">
              <input type="checkbox" className="accent-brand" checked={multiPay} onChange={(e) => setMultiPay(e.target.checked)} /> Multiple people paid
            </label>
          </div>
          {!multiPay ? (
            <select className="input mt-3" aria-label="Who paid" value={singlePayer} onChange={(e) => setSinglePayer(e.target.value)}>
              {members.map((m) => <option key={m.id} value={m.id}>{m.display_name}{m.id === me?.id ? " (you)" : ""}</option>)}
              {pot && <option value={pot.id}>💰 Group pot</option>}
            </select>
          ) : (
            <div className="mt-3 space-y-2">
              {members.map((m) => (
                <div key={m.id} className="flex items-center gap-3">
                  <span className="flex-1 text-sm">{m.display_name}{m.id === me?.id ? " (you)" : ""}</span>
                  <input className="input w-32 text-right" inputMode="decimal" placeholder="0.00" aria-label={`Paid by ${m.display_name}`} value={payerAmounts[m.id] ?? ""}
                    onChange={(e) => setPayerAmounts((p) => ({ ...p, [m.id]: e.target.value }))} />
                </div>
              ))}
              <p className={`text-right text-xs font-semibold ${paidAssigned === totalCents ? "text-emerald-600" : "text-amber-600"}`}>
                {formatMoney(paidAssigned, trip.currency)} of {formatMoney(totalCents, trip.currency)} paid
              </p>
            </div>
          )}
        </div>

        {expense?.itemized ? (
          <div className="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600">
            <b>Split by items.</b> Shares come from the items each person tapped, with tax and tip shared in proportion.
            Change the items from the expense's details.
          </div>
        ) : (
        <div className="rounded-2xl bg-slate-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-bold">Split between</span>
            <div className="flex rounded-xl bg-white p-1 shadow-sm">
              {(["equal", "nights", "exact", "percent"] as const).map((t) => {
                const on = t === "nights" ? splitType === "exact" && byNights : t === "exact" ? splitType === "exact" && !byNights : splitType === t;
                return (
                  <button type="button" key={t} onClick={() => { setByNights(t === "nights"); setSplitType(t === "nights" ? "exact" : t); }}
                    title={t === "nights" ? "Late arrivals pay less: shares follow how many nights each person stayed" : undefined}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold capitalize ${on ? "bg-brand text-white" : "text-slate-600"}`}>
                    {t === "exact" ? "Custom" : t === "percent" ? "Percent" : t === "nights" ? "Nights" : "Equal"}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-3 space-y-2">
            {members.map((m) => {
              const share = computed.participants.find((p) => p.member_id === m.id)?.share_cents;
              return (
                <div key={m.id} className="flex items-center gap-3">
                  <label className="flex flex-1 items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4 accent-brand" checked={included.has(m.id)} onChange={() => toggle(m.id)} />
                    {m.display_name}{m.id === me?.id ? " (you)" : ""}
                  </label>
                  {included.has(m.id) && splitType === "exact" && byNights && (
                    <div className="flex items-center gap-1">
                      <input className="input w-16 text-right" inputMode="numeric" aria-label={`Nights for ${m.display_name}`} value={nights[m.id] ?? String(fullNights)} onChange={(e) => setNights((x) => ({ ...x, [m.id]: e.target.value }))} />
                      <span className="text-sm text-slate-500">nights</span>
                    </div>
                  )}
                  {included.has(m.id) && splitType === "exact" && !byNights && (
                    <input className="input w-32 text-right" inputMode="decimal" placeholder="0.00" aria-label={`Share for ${m.display_name}`} value={exact[m.id] ?? ""} onChange={(e) => setExact((x) => ({ ...x, [m.id]: e.target.value }))} />
                  )}
                  {included.has(m.id) && splitType === "percent" && (
                    <div className="flex items-center gap-1">
                      <input className="input w-20 text-right" inputMode="decimal" placeholder="0" aria-label={`Percent for ${m.display_name}`} value={percent[m.id] ?? ""} onChange={(e) => setPercent((x) => ({ ...x, [m.id]: e.target.value }))} />
                      <span className="text-sm text-slate-500">%</span>
                    </div>
                  )}
                  {included.has(m.id) && share != null && share >= 0 && (splitType !== "exact" || byNights) && (
                    <span className="w-24 text-right text-sm font-semibold text-slate-700">{formatMoney(share, trip.currency)}</span>
                  )}
                </div>
              );
            })}
            {byNights && splitType === "exact" && (
              <p className="text-xs text-slate-500">Everyone starts at the full trip ({fullNights} night{fullNights === 1 ? "" : "s"}). Lower it for anyone who arrived late or left early; their share drops to match. Saved as custom amounts.</p>
            )}
            {splitType === "exact" && !byNights && (
              <p className={`text-right text-xs font-semibold ${assigned === totalCents ? "text-emerald-600" : "text-amber-600"}`}>
                {formatMoney(assigned, trip.currency)} of {formatMoney(totalCents, trip.currency)} assigned
              </p>
            )}
          </div>
        </div>
        )}

        {!expense && (
          <div>
            <label className="label" htmlFor="repeat">Repeat</label>
            <select id="repeat" className="input" value={repeat} onChange={(e) => setRepeat(e.target.value as typeof repeat)}>
              <option value="">Doesn't repeat</option>
              <option value="week">Every week</option>
              <option value="month">Every month (rent, bills, subscriptions)</option>
            </select>
            {repeat && <p className="mt-1 text-xs text-slate-500">TripSplit adds it again with the same split every {repeat}, starting from {formatDate(date)}. Stop it any time on the Expenses page.</p>}
          </div>
        )}

        <div>
          <label className="label" htmlFor="notes">Notes <span className="font-normal text-slate-400">(optional)</span></label>
          <textarea id="notes" className="input" rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div>
          <div className="label">Receipt photo <span className="font-normal text-slate-400">(optional)</span></div>
          {receipt ? (
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 text-sm">
              <img src={preview ?? undefined} alt="" className="h-12 w-12 rounded-lg object-cover" />
              <span className="flex-1 truncate">{receipt.name}</span>
              <button type="button" className="btn-ghost p-1.5" aria-label="Remove photo" onClick={() => setReceipt(null)}><X size={15} /></button>
            </div>
          ) : expense?.receipt_path && !dropReceipt ? (
            <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 text-sm">
              <Camera size={16} className="text-brand" /> <span className="flex-1">A receipt is attached.</span>
              <label className="btn-secondary cursor-pointer px-2.5 py-1 text-xs">Replace
                <input type="file" accept="image/*" className="hidden" onChange={(e) => pickReceipt(e.target.files?.[0])} /></label>
              <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => setDropReceipt(true)}>Remove</button>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border-2 border-dashed border-slate-200 p-3 text-sm text-slate-600 hover:border-brand hover:text-brand">
              <Camera size={16} /> {dropReceipt ? "Receipt will be removed. Tap to add a new photo instead." : "Snap or upload a photo of the receipt"}
              <input type="file" accept="image/*" className="hidden" onChange={(e) => pickReceipt(e.target.files?.[0])} />
            </label>
          )}
        </div>

        {error && <ErrorBox message={error} />}
        {!error && totalCents > 0 && computed.problems.length > 0 && <p className="text-sm text-amber-700">{computed.problems[0]}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy && <Spinner />} {expense ? "Save changes" : "Add expense"}</button>
        </div>
      </form>
    </Modal>
  );
}
