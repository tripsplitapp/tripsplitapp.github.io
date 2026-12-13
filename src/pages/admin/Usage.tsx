import { useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { RefreshCw } from "lucide-react";
import { errorMessage, rpc } from "@/lib/supabase";
import { ErrorBox, formatDate, Notice, PageLoader, Stat } from "@/components/ui";

interface UsageData {
  days: number;
  visitors_today: number; visitors_7d: number; visitors_30d: number; visitors_all_time: number;
  page_views_today: number; page_views_30d: number; first_counted_day: string | null;
  signups_7d: number; new_people_7d: number; trips_7d: number; expenses_7d: number;
  daily: { day: string; visitors: number; page_views: number; new_people: number; trips: number }[];
  top_pages: { path: string; views: number }[] | null;
}

const PAGE_NAMES: Record<string, string> = {
  "/": "Home page", "/trips": "My trips", "/trips/new": "Create trip", "/join": "Join trip", "/join/:code": "Join with a code",
  "/stays": "Find stays", "/assistant": "AI assistant", "/pricing": "Plans", "/settings": "Settings / sign in",
  "/trips/:id": "Trip dashboard", "/trips/:id/expenses": "Trip expenses", "/trips/:id/payments": "Trip payments",
  "/trips/:id/members": "Trip members", "/trips/:id/analytics": "Trip budget & stats", "/trips/:id/plan": "Trip plan",
  "/privacy": "Privacy", "/terms": "Terms", "/contact": "Contact",
};

/** How many people use the site. Counts come from the database; no third-party analytics. */
export default function Usage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<UsageData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try { setData(await rpc<UsageData>("admin_usage", { p_days: days })); } catch (e) { setError(errorMessage(e)); }
  }, [days]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <ErrorBox message={error} onRetry={() => void load()} />;
  if (!data) return <PageLoader />;
  const chart = data.daily.map((d) => ({ ...d, label: formatDate(d.day, { month: "short", day: "numeric" }) }));

  return (
    <div className="space-y-6">
      {!data.first_counted_day && (
        <Notice>Counting started with this update, so numbers start at zero and grow as people visit. Visits are counted per browser per day.</Notice>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Visitors today" value={data.visitors_today} hint={`${data.page_views_today} page views`} tone="blue" />
        <Stat label="Visitors, last 7 days" value={data.visitors_7d} />
        <Stat label="Visitors, last 30 days" value={data.visitors_30d} hint={`${data.page_views_30d} page views`} />
        <Stat label="Visitors, all time" value={data.visitors_all_time} hint={data.first_counted_day ? `since ${formatDate(data.first_counted_day)}` : "counting just started"} />
        <Stat label="New people, 7 days" value={data.new_people_7d} hint="guests and accounts that used the app" />
        <Stat label="New accounts, 7 days" value={data.signups_7d} hint="signed up with email" />
        <Stat label="Trips created, 7 days" value={data.trips_7d} />
        <Stat label="Expenses added, 7 days" value={data.expenses_7d} />
      </div>

      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold">Visitors per day</h2>
          <div className="flex items-center gap-2">
            {[7, 30, 90].map((n) => (
              <button key={n} onClick={() => setDays(n)} className={`rounded-lg px-3 py-1 text-xs font-semibold ${days === n ? "bg-ink text-white" : "bg-slate-100 text-slate-600"}`}>{n} days</button>
            ))}
            <button onClick={() => void load()} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Refresh"><RefreshCw size={14} /></button>
          </div>
        </div>
        <div className="mt-4 h-72">
          <ResponsiveContainer>
            <BarChart data={chart} margin={{ right: 10 }}>
              <CartesianGrid vertical={false} stroke="#E2E8F0" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={18} />
              <YAxis allowDecimals={false} tick={{ fontSize: 11 }} width={36} />
              <Tooltip cursor={{ fill: "#F8FAFC" }} />
              <Bar dataKey="visitors" name="Visitors" fill="#2563EB" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold">Most visited pages</h2>
          <p className="text-xs text-slate-500">Last {data.days} days. Trip pages are grouped so no trip is identified.</p>
          {(data.top_pages ?? []).length === 0 ? <p className="mt-3 text-sm text-slate-500">No visits counted yet.</p> : (
            <ul className="mt-3 space-y-2">
              {(data.top_pages ?? []).map((p) => {
                const max = data.top_pages![0].views || 1;
                return (
                  <li key={p.path} className="text-sm">
                    <div className="flex justify-between"><span>{PAGE_NAMES[p.path] ?? p.path}</span><b>{p.views}</b></div>
                    <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand" style={{ width: `${(p.views / max) * 100}%` }} /></div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold">Day by day</h2>
          <div className="mt-3 max-h-80 overflow-y-auto">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-white text-xs text-slate-500"><tr><th className="py-1">Day</th><th>Visitors</th><th>Page views</th><th>New people</th><th>Trips</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {[...chart].reverse().map((d) => (
                  <tr key={d.day}><td className="py-1.5">{d.label}</td><td>{d.visitors}</td><td>{d.page_views}</td><td>{d.new_people}</td><td>{d.trips}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <p className="text-xs text-slate-400">Counted in the database: a random id per browser, no IP addresses or third-party trackers. Browsers with "Do Not Track" turned on aren't counted, and admin pages aren't counted.</p>
    </div>
  );
}
