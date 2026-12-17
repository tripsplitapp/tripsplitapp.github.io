import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertTriangle, X } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import type { TripData } from "@/lib/useTrip";
import { useToast } from "./ui";

export const WARN_AT = 0.9;

/** Where spending stands against the trip budget: "ok", "close" (90% or more) or "over". */
export function budgetLevel(spent: number, budget: number | null | undefined): "ok" | "close" | "over" {
  if (!budget || budget <= 0) return "ok";
  return spent > budget ? "over" : spent >= budget * WARN_AT ? "close" : "ok";
}

/**
 * A warning at the top of the trip when the group is close to or over its budget. It also pops up a
 * message the moment an expense (from anyone in the group, live) pushes spending past 90% or past 100%.
 */
export default function BudgetAlert({ t }: { t: TripData }) {
  const { trip, expenses } = t;
  const toast = useToast();
  const spent = expenses.reduce((a, e) => a + e.amount_cents, 0);
  const budget = trip?.budget_cents ?? null;
  const level = budgetLevel(spent, budget);
  const prev = useRef<string | null>(null);
  const [hidden, setHidden] = useState<string | null>(() => sessionStorage.getItem(`budget-alert-${trip?.id}`));

  useEffect(() => {
    const before = prev.current;
    prev.current = level;
    if (before === null || !trip || !budget) return; // first load: the banner is enough
    const rank = { ok: 0, close: 1, over: 2 } as const;
    if (rank[level] > rank[before as keyof typeof rank]) {
      toast(level === "over"
        ? `Heads up: the trip is now ${formatMoney(spent - budget, trip.currency)} over budget.`
        : `Heads up: the trip has used ${Math.round((spent / budget) * 100)}% of its budget.`, "error");
    }
  }, [level]);

  if (!trip || !budget || level === "ok" || hidden === level) return null;
  const pct = Math.round((spent / budget) * 100);
  const hide = () => { sessionStorage.setItem(`budget-alert-${trip.id}`, level); setHidden(level); };
  return (
    <div role="status" className={`mb-6 flex items-start gap-3 rounded-2xl border px-4 py-3 text-sm ${level === "over" ? "border-rose-200 bg-rose-50 text-rose-700" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
      <AlertTriangle size={18} className="mt-0.5 shrink-0" />
      <p className="flex-1">
        {level === "over"
          ? <><b>Over budget.</b> The group has spent {formatMoney(spent, trip.currency)}, which is {formatMoney(spent - budget, trip.currency)} more than the {formatMoney(budget, trip.currency)} budget.</>
          : <><b>Almost at the budget.</b> {pct}% used: {formatMoney(budget - spent, trip.currency)} left of {formatMoney(budget, trip.currency)}.</>}
        {" "}<Link to="analytics" className="font-semibold underline">See the budget</Link>
      </p>
      <button onClick={hide} aria-label="Hide this warning" className="rounded-lg p-1 hover:bg-black/5"><X size={16} /></button>
    </div>
  );
}
