import { useState } from "react";
import { Minus, Plus, Trash2, UserPlus } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import { PageHeader } from "@/components/ui";
import { splitEven, splitItemized } from "@/lib/calculators";
import { CopyButton, Field, MoneyInput, ToolLinks, TripCta, cents, num, usePageMeta } from "./shared";

const TIPS = [0, 15, 18, 20, 25];

function TipPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <span className="label">Tip</span>
      <div className="flex flex-wrap gap-2">
        {TIPS.map((t) => (
          <button key={t} type="button" onClick={() => onChange(String(t))}
            className={`rounded-xl px-3 py-2 text-sm font-semibold transition ${num(value) === t && value !== "" ? "bg-brand text-white" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
            {t === 0 ? "No tip" : `${t}%`}
          </button>
        ))}
        <div className="relative w-24">
          <input className="input pr-7" inputMode="decimal" aria-label="Custom tip percent" value={value} onChange={(e) => onChange(e.target.value)} />
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
        </div>
      </div>
      <span className="mt-1 block text-xs text-slate-500">Worked out on the amount before tax.</span>
    </div>
  );
}

function EvenSplit() {
  const [subtotal, setSubtotal] = useState("");
  const [tax, setTax] = useState("");
  const [tip, setTip] = useState("18");
  const [people, setPeople] = useState(4);
  const [roundUp, setRoundUp] = useState(false);
  const r = splitEven({ subtotal: cents(subtotal), tax: cents(tax), tipPercent: num(tip), people, roundUp });
  const differs = !roundUp && r.shares.some((s) => s !== r.shares[0]);
  const text = `Bill split ${people} ways: ${formatMoney(r.total)} total (incl. ${formatMoney(r.tip)} tip). Everyone pays ${formatMoney(r.perPerson)}${differs ? " (a cent less for some)" : ""}.`;

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="card space-y-5 p-6">
        <Field label="Bill amount before tax"><MoneyInput value={subtotal} onChange={setSubtotal} ariaLabel="Bill amount before tax" /></Field>
        <Field label="Tax" hint="Leave blank if tax is already in the amount above."><MoneyInput value={tax} onChange={setTax} ariaLabel="Tax" /></Field>
        <TipPicker value={tip} onChange={setTip} />
        <div>
          <span className="label">Number of people</span>
          <div className="flex items-center gap-3">
            <button type="button" className="btn-secondary px-3" aria-label="One fewer person" onClick={() => setPeople((p) => Math.max(1, p - 1))}><Minus size={16} /></button>
            <span className="w-10 text-center font-display text-2xl font-extrabold" aria-live="polite">{people}</span>
            <button type="button" className="btn-secondary px-3" aria-label="One more person" onClick={() => setPeople((p) => Math.min(50, p + 1))}><Plus size={16} /></button>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={roundUp} onChange={(e) => setRoundUp(e.target.checked)} className="h-4 w-4 accent-[var(--color-brand)]" />
          Round each share up to the nearest dollar
        </label>
      </div>
      <div className="card flex flex-col p-6">
        <p className="text-sm font-semibold text-slate-500">Each person pays</p>
        <p className="mt-1 font-display text-5xl font-extrabold text-brand">{formatMoney(r.perPerson)}</p>
        {differs && <p className="mt-1 text-xs text-slate-500">Some people pay one cent less so it adds up exactly.</p>}
        <dl className="mt-6 space-y-2 border-t border-slate-100 pt-4 text-sm">
          <div className="flex justify-between"><dt className="text-slate-500">Bill</dt><dd>{formatMoney(cents(subtotal))}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Tax</dt><dd>{formatMoney(cents(tax))}</dd></div>
          <div className="flex justify-between"><dt className="text-slate-500">Tip ({num(tip)}%)</dt><dd>{formatMoney(r.tip)}</dd></div>
          <div className="flex justify-between font-bold"><dt>Total</dt><dd>{formatMoney(r.total)}</dd></div>
          {roundUp && r.collected > r.total && <div className="flex justify-between text-mint"><dt>Extra after rounding up</dt><dd>{formatMoney(r.collected - r.total)}</dd></div>}
        </dl>
        <div className="mt-auto pt-6"><CopyButton text={text} /></div>
      </div>
    </div>
  );
}

interface Row { id: number; name: string; amount: string }
let nextId = 3;

function ItemizedSplit() {
  const [rows, setRows] = useState<Row[]>([{ id: 1, name: "", amount: "" }, { id: 2, name: "", amount: "" }]);
  const [shared, setShared] = useState("");
  const [tax, setTax] = useState("");
  const [tip, setTip] = useState("18");
  const update = (id: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const r = splitItemized({ people: rows.map((x) => ({ name: x.name, amount: cents(x.amount) })), shared: cents(shared), tax: cents(tax), tipPercent: num(tip) });
  const text = ["Bill split by what everyone had:", ...r.rows.map((x) => `${x.name}: ${formatMoney(x.total)}`), `Total: ${formatMoney(r.total)}`].join("\n");

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="card space-y-5 p-6">
        <div>
          <span className="label">What each person ordered</span>
          <div className="space-y-2">
            {rows.map((row, i) => (
              <div key={row.id} className="flex gap-2">
                <input className="input" placeholder={`Person ${i + 1}`} aria-label={`Name of person ${i + 1}`} value={row.name} onChange={(e) => update(row.id, { name: e.target.value })} />
                <div className="w-32 shrink-0"><MoneyInput value={row.amount} onChange={(v) => update(row.id, { amount: v })} ariaLabel={`Amount for person ${i + 1}`} /></div>
                <button type="button" className="btn-ghost px-2.5" aria-label={`Remove person ${i + 1}`} disabled={rows.length <= 1} onClick={() => setRows((rs) => rs.filter((x) => x.id !== row.id))}><Trash2 size={16} /></button>
              </div>
            ))}
          </div>
          <button type="button" className="btn-ghost mt-2 text-brand" onClick={() => setRows((rs) => [...rs, { id: nextId++, name: "", amount: "" }])}><UserPlus size={16} /> Add person</button>
        </div>
        <Field label="Shared items" hint="Appetizers, a pitcher, anything everyone shared. Split evenly."><MoneyInput value={shared} onChange={setShared} ariaLabel="Shared items" /></Field>
        <Field label="Tax" hint="Shared by how much each person ordered."><MoneyInput value={tax} onChange={setTax} ariaLabel="Tax" /></Field>
        <TipPicker value={tip} onChange={setTip} />
      </div>
      <div className="card flex flex-col p-6">
        <p className="text-sm font-semibold text-slate-500">Who pays what</p>
        <table className="mt-3 w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500"><th className="pb-2 font-semibold">Person</th><th className="pb-2 text-right font-semibold">Tax + tip</th><th className="pb-2 text-right font-semibold">Pays</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {r.rows.map((x, i) => (
              <tr key={rows[i].id}><td className="py-2 font-medium">{x.name}</td><td className="py-2 text-right text-slate-500">{formatMoney(x.tax + x.tip)}</td><td className="py-2 text-right font-bold">{formatMoney(x.total)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t border-slate-200 font-bold"><td className="pt-2">Total</td><td className="pt-2 text-right">{formatMoney(r.tax + r.tip)}</td><td className="pt-2 text-right">{formatMoney(r.total)}</td></tr></tfoot>
        </table>
        <div className="mt-auto pt-6"><CopyButton text={text} /></div>
      </div>
    </div>
  );
}

export default function SplitCalculator() {
  usePageMeta("Bill Split Calculator with Tip & Tax | Track My Buck", "Free bill split calculator. Split a restaurant bill evenly or by what each person ordered, with tax and tip shared fairly. No sign-up.");
  const [mode, setMode] = useState<"even" | "items">("even");
  return (
    <div className="mx-auto max-w-5xl px-4 py-12">
      <PageHeader title="Bill split calculator" subtitle="Split a dinner bill with tax and tip in seconds. Free, no sign-up." />
      <div className="mb-6 inline-flex rounded-xl bg-slate-100 p-1" role="tablist">
        {([["even", "Split evenly"], ["items", "By what each person had"]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={mode === id} onClick={() => setMode(id)}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition ${mode === id ? "bg-white text-ink shadow-sm" : "text-slate-600"}`}>{label}</button>
        ))}
      </div>
      {mode === "even" ? <EvenSplit /> : <ItemizedSplit />}
      <TripCta text="TripSplit keeps a running tab for the whole trip, so you settle up once at the end with the fewest payments." />
      <ToolLinks current="split" />
    </div>
  );
}
