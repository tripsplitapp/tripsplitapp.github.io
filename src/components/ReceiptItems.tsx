import { useMemo, useRef, useState } from "react";
import { Camera, ListChecks, Pencil, Plus, ScanLine, Trash2 } from "lucide-react";
import { formatMoney, parseMoneyToCents } from "@shared/money.ts";
import { errorMessage, rpc } from "@/lib/supabase";
import { receiptUrl } from "@/lib/receipts";
import { parseReceipt } from "@/lib/receiptParse";
import type { Expense, ExpenseItem, ItemClaim, Member, Trip } from "@/lib/types";
import { Modal, Spinner, useToast } from "./ui";

const initials = (n: string) => n.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();

/** "Split by items" on an expense: everyone taps what they had; tax and tip are shared in proportion. */
export function ReceiptItems({ trip, expense, items, claims, members, me, canModify, canWrite, onChanged }: {
  trip: Trip; expense: Expense; items: ExpenseItem[]; claims: ItemClaim[]; members: Member[]; me: Member | null;
  canModify: boolean; canWrite: boolean; onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const mine = items.filter((i) => i.expense_id === expense.id).sort((a, b) => a.sort - b.sort);
  const money = (c: number) => formatMoney(c, trip.currency);

  if (!expense.itemized || !mine.length) {
    if (!canModify || !canWrite) return null;
    return (
      <div className="mt-4">
        <button className="btn-secondary py-2 text-sm" onClick={() => setEditing(true)}><ListChecks size={15} /> Split by items (everyone taps what they had)</button>
        {editing && <ItemsEditor trip={trip} expense={expense} existing={[]} members={members} onClose={() => setEditing(false)} onSaved={onChanged} />}
      </div>
    );
  }

  const itemsTotal = mine.reduce((a, i) => a + i.price_cents, 0);
  const extra = expense.amount_cents - itemsTotal;
  const unclaimed = mine.filter((i) => !claims.some((c) => c.item_id === i.id)).length;
  const active = members.filter((m) => m.status === "active");

  async function toggle(item: ExpenseItem, member: Member, on: boolean) {
    const key = `${item.id}:${member.id}`;
    setBusy(key);
    try { await rpc("set_item_claim", { p_item: item.id, p_member: member.id, p_claimed: on }); await onChanged(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  }

  return (
    <div className="mt-4 rounded-xl bg-white p-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500"><ListChecks size={13} /> Split by items</h4>
        {canModify && canWrite && <button className="text-xs font-semibold text-brand" onClick={() => setEditing(true)}><Pencil size={12} className="inline" /> Edit items</button>}
      </div>
      <p className="mt-1 text-xs text-slate-500">Tap your initials on what you had. Shares update for everyone right away.</p>
      <ul className="mt-2 divide-y divide-slate-100">
        {mine.map((item) => {
          const who = claims.filter((c) => c.item_id === item.id).map((c) => c.member_id);
          const iHad = !!me && who.includes(me.id);
          return (
            <li key={item.id} className="py-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 truncate font-medium">{item.name}</span>
                <span className="shrink-0 font-semibold">{money(item.price_cents)}{who.length > 1 && <span className="ml-1 text-xs font-normal text-slate-400">({money(Math.round(item.price_cents / who.length))} each)</span>}</span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {me && canWrite && (
                  <button disabled={!!busy} onClick={() => void toggle(item, me, !iHad)}
                    className={`rounded-full px-2.5 py-1 text-xs font-bold ${iHad ? "bg-brand text-white" : "bg-brand-50 text-brand"}`}>
                    {busy === `${item.id}:${me.id}` ? <Spinner /> : iHad ? "✓ I had this" : "I had this"}
                  </button>
                )}
                {active.filter((m) => m.id !== me?.id).map((m) => {
                  const on = who.includes(m.id);
                  const can = canWrite && canModify;
                  if (!on && !can) return null;
                  return (
                    <button key={m.id} disabled={!can || !!busy} title={m.display_name} onClick={() => void toggle(item, m, !on)}
                      className={`h-7 min-w-7 rounded-full px-1.5 text-[11px] font-bold ${on ? "bg-emerald-500 text-white" : "border border-dashed border-slate-300 text-slate-400"} ${can ? "" : "cursor-default"}`}>
                      {initials(m.display_name)}
                    </button>
                  );
                })}
                {!who.length && <span className="text-[11px] text-amber-600">nobody yet</span>}
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-2 space-y-0.5 border-t border-slate-100 pt-2 text-xs text-slate-600">
        <div className="flex justify-between"><span>Items</span><span>{money(itemsTotal)}</span></div>
        <div className="flex justify-between"><span>Tax, tip &amp; fees (shared in proportion)</span><span>{money(extra)}</span></div>
        {unclaimed > 0 && <p className="pt-1 text-amber-700">{unclaimed} item{unclaimed === 1 ? "" : "s"} nobody has tapped yet {unclaimed === 1 ? "is" : "are"} split between everyone in the original split.</p>}
      </div>
      {editing && <ItemsEditor trip={trip} expense={expense} existing={mine} members={members} onClose={() => setEditing(false)} onSaved={onChanged} />}
    </div>
  );
}

interface Row { id?: string; name: string; price: string }

function ItemsEditor({ trip, expense, existing, members, onClose, onSaved }: {
  trip: Trip; expense: Expense; existing: ExpenseItem[]; members: Member[]; onClose: () => void; onSaved: () => Promise<void> | void;
}) {
  const toast = useToast();
  const [rows, setRows] = useState<Row[]>(() => existing.length
    ? existing.map((i) => ({ id: i.id, name: i.name, price: (i.price_cents / 100).toFixed(2) }))
    : [{ name: "", price: "" }]);
  const active = members.filter((m) => m.status === "active");
  const [pool, setPool] = useState<Set<string>>(() => new Set(expense.item_pool?.length ? expense.item_pool : expense.participants.map((p) => p.member_id)));
  const [scan, setScan] = useState<{ pct: number } | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const money = (c: number) => formatMoney(c, trip.currency);

  const parsed = useMemo(() => rows.map((r) => ({ ...r, cents: parseMoneyToCents(r.price) })), [rows]);
  const filled = parsed.filter((r) => r.name.trim() || r.price.trim());
  const itemsTotal = filled.reduce((a, r) => a + (r.cents && r.cents > 0 ? r.cents : 0), 0);
  const extra = expense.amount_cents - itemsTotal;
  const bad = filled.some((r) => !r.name.trim() || !r.cents || r.cents <= 0);

  async function runScan(blob: Blob) {
    setScan({ pct: 0 }); setHint(null);
    try {
      const { readReceiptText } = await import("@/lib/ocr");
      const text = await readReceiptText(blob, (pct) => setScan({ pct }));
      const r = parseReceipt(text);
      if (!r.items.length) { setHint("Couldn't find items on that photo. Try a flatter, brighter photo, or type them in."); return; }
      setRows(r.items.map((i) => ({ name: i.name, price: (i.price_cents / 100).toFixed(2) })));
      const found = [r.tax_cents && `tax ${money(r.tax_cents)}`, r.tip_cents && `tip ${money(r.tip_cents)}`, r.total_cents && `total ${money(r.total_cents)}`].filter(Boolean).join(", ");
      setHint(`Found ${r.items.length} items${found ? ` (${found})` : ""}. Check names and prices: scans aren't perfect.` +
        (r.total_cents && r.total_cents !== expense.amount_cents ? ` The receipt total doesn't match this expense (${money(expense.amount_cents)}); edit the expense if needed.` : ""));
    } catch (e) {
      setHint(`Couldn't read the photo (${errorMessage(e)}). You can type the items in.`);
    } finally { setScan(null); }
  }

  async function scanAttached() {
    if (!expense.receipt_path) return;
    try { const res = await fetch(await receiptUrl(expense.receipt_path)); await runScan(await res.blob()); }
    catch (e) { setHint(errorMessage(e)); }
  }

  async function save(off = false) {
    if (!off && (bad || !filled.length)) return;
    if (!off && extra < 0) return;
    setBusy(true);
    try {
      await rpc("set_expense_items", {
        p_expense: expense.id,
        p_items: off ? [] : filled.map((r) => ({ id: r.id ?? null, name: r.name.trim(), price_cents: r.cents })),
        p_pool: off ? null : [...pool],
      });
      toast(off ? "Back to a normal split" : "Items saved. Everyone can tap what they had.");
      await onSaved();
      onClose();
    } catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(false); }
  }

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Modal open onClose={onClose} title="Split by items" wide>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <input ref={file} type="file" accept="image/*" capture="environment" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void runScan(f); }} />
          <button type="button" className="btn-secondary py-2 text-sm" disabled={!!scan} onClick={() => file.current?.click()}><Camera size={15} /> Scan a receipt photo</button>
          {expense.receipt_path && <button type="button" className="btn-secondary py-2 text-sm" disabled={!!scan} onClick={() => void scanAttached()}><ScanLine size={15} /> Read the attached receipt</button>}
        </div>
        {scan && <p className="flex items-center gap-2 text-sm text-slate-600"><Spinner /> Reading the receipt on your device… {scan.pct}%</p>}
        {hint && <p className="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-800">{hint}</p>}

        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex gap-2">
              <input className="input flex-1 py-2" placeholder="Item" maxLength={80} value={r.name} onChange={(e) => setRow(i, { name: e.target.value })} />
              <input className="input w-28 py-2 text-right" inputMode="decimal" placeholder="0.00" value={r.price} onChange={(e) => setRow(i, { price: e.target.value })} />
              <button type="button" className="px-1 text-slate-300 hover:text-red-500" aria-label="Remove item" onClick={() => setRows((rs) => rs.length > 1 ? rs.filter((_, j) => j !== i) : [{ name: "", price: "" }])}><Trash2 size={16} /></button>
            </div>
          ))}
          <button type="button" className="text-sm font-semibold text-brand" onClick={() => setRows((rs) => [...rs, { name: "", price: "" }])}><Plus size={14} className="inline" /> Add item</button>
        </div>

        <div className="rounded-xl bg-slate-50 p-3 text-sm">
          <div className="flex justify-between"><span>Items</span><b>{money(itemsTotal)}</b></div>
          <div className="flex justify-between"><span>Expense total</span><b>{money(expense.amount_cents)}</b></div>
          <div className={`flex justify-between ${extra < 0 ? "text-red-600" : ""}`}><span>Tax, tip &amp; fees</span><b>{money(extra)}</b></div>
          <p className="mt-1 text-xs text-slate-500">{extra < 0 ? "Items add up to more than the expense total. Fix a price or edit the expense total." : "Tax, tip and fees are shared in proportion to what each person had."}</p>
        </div>

        <div>
          <div className="label">Items nobody taps are split between</div>
          <div className="flex flex-wrap gap-2">
            {active.map((m) => (
              <label key={m.id} className={`chip cursor-pointer border ${pool.has(m.id) ? "border-brand bg-brand-50 text-brand" : "border-slate-200 bg-white text-slate-500"}`}>
                <input type="checkbox" className="hidden" checked={pool.has(m.id)} onChange={() => setPool((p) => { const n = new Set(p); if (n.has(m.id)) n.delete(m.id); else n.add(m.id); return n; })} />
                {m.display_name}
              </label>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap justify-between gap-2">
          {existing.length > 0 ? <button type="button" className="btn-ghost text-sm text-red-600" disabled={busy} onClick={() => void save(true)}>Stop splitting by items</button> : <span />}
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="button" className="btn-primary" disabled={busy || bad || !filled.length || extra < 0 || pool.size === 0} onClick={() => void save()}>{busy && <Spinner />} Save items</button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
