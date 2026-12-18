import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Copy } from "lucide-react";
import { parseMoneyToCents } from "@shared/money.ts";
import { useToast } from "@/components/ui";

/** Money typed by the user, in cents. Blank or unreadable input counts as 0. */
export const cents = (s: string) => (s.trim() ? parseMoneyToCents(s) ?? 0 : 0);
export const num = (s: string) => { const n = parseFloat(s.replace(/,/g, "")); return Number.isFinite(n) && n > 0 ? n : 0; };

/** Sets the browser tab title and description while a tool page is open, so it reads well in search results. */
export function usePageMeta(title: string, description: string) {
  useEffect(() => {
    const prevTitle = document.title;
    const meta = document.querySelector('meta[name="description"]');
    const prevDesc = meta?.getAttribute("content") ?? "";
    document.title = title;
    meta?.setAttribute("content", description);
    return () => { document.title = prevTitle; meta?.setAttribute("content", prevDesc); };
  }, [title, description]);
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function MoneyInput({ value, onChange, placeholder = "0.00", ariaLabel }: { value: string; onChange: (v: string) => void; placeholder?: string; ariaLabel?: string }) {
  const bad = value.trim() !== "" && parseMoneyToCents(value) === null;
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">$</span>
      <input className={`input pl-7 ${bad ? "border-red-400" : ""}`} inputMode="decimal" value={value} placeholder={placeholder}
        aria-label={ariaLabel} aria-invalid={bad} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export function CopyButton({ text, label = "Copy for the group chat" }: { text: string; label?: string }) {
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast("Copied. Paste it in your group chat."); }
    catch { toast("Couldn't copy. Select the text and copy it yourself.", "error"); }
  };
  return <button type="button" className="btn-secondary w-full" onClick={() => void copy()}><Copy size={16} /> {label}</button>;
}

export function TripCta({ text }: { text: string }) {
  return (
    <div className="card mt-8 flex flex-col items-start gap-4 bg-gradient-to-br from-brand-50 to-mint-50 p-6 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h2 className="text-lg font-extrabold">Going on a trip together?</h2>
        <p className="mt-1 text-sm text-slate-600">{text}</p>
      </div>
      <Link to="/trips/new" className="btn-primary shrink-0">Create a free trip <ArrowRight size={16} /></Link>
    </div>
  );
}

export function ToolLinks({ current }: { current: "split" | "trip" }) {
  return (
    <p className="mt-6 text-center text-sm text-slate-500">
      {current === "split"
        ? <>Planning ahead? Try the <Link to="/trip-cost-calculator" className="font-semibold text-brand hover:underline">trip cost calculator</Link>.</>
        : <>Splitting a dinner bill? Try the <Link to="/split-calculator" className="font-semibold text-brand hover:underline">bill split calculator</Link>.</>}
      {" "}Questions? See the <Link to="/faq" className="font-semibold text-brand hover:underline">FAQ</Link>.
    </p>
  );
}
