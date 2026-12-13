import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/lib/auth";
import { errorMessage, supabase } from "@/lib/supabase";
import { useTrip } from "@/lib/useTrip";
import type { Trip } from "@/lib/types";
import QuickAdd from "@/components/QuickAdd";
import { ErrorBox, PageHeader, Spinner } from "@/components/ui";

const LAST_KEY = "tripsplit.assistant.trip";

function TripChat({ tripId }: { tripId: string }) {
  const t = useTrip(tripId);
  if (t.loading && !t.trip) return <div className="card flex justify-center p-10"><Spinner /></div>;
  if (t.error) return <ErrorBox message={t.error} />;
  return <QuickAdd key={tripId} t={t} />;
}

export default function Assistant() {
  const { user, loading: authLoading } = useAuth();
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [tripId, setTripId] = useState<string>(() => localStorage.getItem(LAST_KEY) ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const { data, error: e } = await supabase.from("trip_members").select("trips(*)").eq("user_id", user.id).eq("status", "active");
        if (e) throw e;
        const list = ((data ?? []) as unknown as { trips: Trip }[]).map((r) => r.trips).filter(Boolean)
          .sort((a, b) => (a.status === b.status ? b.start_date.localeCompare(a.start_date) : a.status === "active" ? -1 : 1));
        setTrips(list);
        setTripId((cur) => (list.some((x) => x.id === cur) ? cur : list[0]?.id ?? ""));
      } catch (e) { setError(errorMessage(e)); }
    })();
  }, [user]);

  useEffect(() => { if (tripId) localStorage.setItem(LAST_KEY, tripId); }, [tripId]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-10">
      <PageHeader title="Assistant" subtitle="Type expenses the way you'd say them. “John owes me 10 bucks” becomes an expense you confirm." />
      {authLoading ? <Spinner /> : !user || (trips && trips.length === 0) ? (
        <p className="card p-6 text-sm text-slate-600">The assistant works inside a trip. <Link className="font-semibold text-brand" to="/trips/new">Create</Link> or <Link className="font-semibold text-brand" to="/join">join</Link> a trip first.</p>
      ) : error ? <ErrorBox message={error} /> : !trips ? <Spinner /> : (
        <>
          <label className="label" htmlFor="as-trip">Trip</label>
          <select id="as-trip" className="input mb-4" value={tripId} onChange={(e) => setTripId(e.target.value)}>
            {trips.map((x) => <option key={x.id} value={x.id}>{x.name}{x.status !== "active" ? " (archived)" : ""}</option>)}
          </select>
          {tripId && <TripChat tripId={tripId} />}
          <details className="mt-4 text-sm text-slate-600">
            <summary className="cursor-pointer font-semibold">What can I type?</summary>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li><b>Someone owes you:</b> “John owes me 10 bucks”, “Sarah and Ben owe me 15 each for tickets”</li>
              <li><b>You owe someone:</b> “I owe Maya $12.50 for the uber”</li>
              <li><b>Someone paid for the group:</b> “Sarah paid $150 for the hotel split 5 ways”, “I paid 60 for dinner split with Sarah and John”</li>
              <li><b>Paid for one person:</b> “I paid 30 for John's lunch”</li>
              <li><b>Questions:</b> “Who owes money?”, “How much did we spend on food?”</li>
            </ul>
            <p className="mt-2">This runs on simple rules in your browser, so it doesn't send your trip to an AI service. Anything it can't follow, it tells you. Saying someone owes you adds an expense; it never marks anything as paid.</p>
          </details>
        </>
      )}
    </div>
  );
}
