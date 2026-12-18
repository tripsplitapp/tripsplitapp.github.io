import { useState } from "react";
import { Repeat, X } from "lucide-react";
import { formatMoney } from "@shared/money.ts";
import { errorMessage, rpc } from "@/lib/supabase";
import type { TripData } from "@/lib/useTrip";
import { formatDate, Spinner, useToast } from "./ui";

/** Expenses set to repeat every week or month, with when each is next added and a way to stop it. */
export default function RecurringList({ t }: { t: TripData }) {
  const { trip, recurring, isOrganizer, me, memberName } = t;
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!trip || recurring.length === 0) return null;

  const stop = async (id: string) => {
    setBusy(id);
    try { await rpc("stop_recurring_expense", { p_rule: id }); toast("It won't repeat any more"); await t.reload(); }
    catch (e) { toast(errorMessage(e), "error"); } finally { setBusy(null); }
  };

  return (
    <section className="card mb-5 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 text-sm font-bold"><Repeat size={16} className="text-brand" /> Repeating expenses</h2>
      <ul className="mt-2 divide-y divide-slate-100">
        {recurring.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{r.description}</div>
              <div className="text-xs text-slate-500">
                Every {r.every} · paid by {r.payers.map((p) => memberName(p.member_id)).join(", ")} · next on {formatDate(r.next_date)}
              </div>
            </div>
            <b>{formatMoney(r.amount_cents, trip.currency)}</b>
            {trip.status === "active" && (isOrganizer || r.created_by === me?.user_id) && (
              <button className="btn-ghost px-2 py-1 text-xs" disabled={!!busy} onClick={() => void stop(r.id)}>
                {busy === r.id ? <Spinner /> : <X size={14} />} Stop
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
