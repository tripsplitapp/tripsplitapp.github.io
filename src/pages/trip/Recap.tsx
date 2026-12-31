import { Link } from "react-router-dom";
import { ArrowLeft, Camera, Copy, Crown, Flame, PartyPopper, Receipt, Share2, Trophy, Users } from "lucide-react";
import { CATEGORIES, formatMoney } from "@shared/money.ts";
import { formatDate, plural, useToast } from "@/components/ui";
import { useTripContext } from "./TripLayout";
import { useSignedUrls } from "./Photos";

/** A fun one-page story of the trip: the numbers, the highlights and the photos. Built only from real trip data. */
export default function Recap() {
  const t = useTripContext();
  const { trip, members, expenses, photos, itinerary, polls, debts, memberName } = t;
  const toast = useToast();
  const shown = photos.slice(0, 12);
  const urls = useSignedUrls(shown.map((p) => p.path));
  if (!trip) return null;
  const money = (c: number) => formatMoney(c, trip.currency);

  const days = Math.max(1, Math.round((Date.parse(trip.end_date) - Date.parse(trip.start_date)) / 86400000) + 1);
  const total = expenses.reduce((a, e) => a + e.amount_cents, 0);
  const biggest = [...expenses].sort((a, b) => b.amount_cents - a.amount_cents)[0];
  const cats = CATEGORIES.map((c) => ({ ...c, cents: expenses.filter((e) => e.category === c.id).reduce((a, e) => a + e.amount_cents, 0) }))
    .filter((c) => c.cents > 0).sort((a, b) => b.cents - a.cents);
  const paid = members.map((m) => ({ m, cents: expenses.reduce((a, e) => a + e.payers.filter((p) => p.member_id === m.id).reduce((x, p) => x + p.amount_cents, 0), 0) }))
    .sort((a, b) => b.cents - a.cents);
  const byDay = new Map<string, number>();
  expenses.forEach((e) => byDay.set(e.expense_date, (byDay.get(e.expense_date) ?? 0) + e.amount_cents));
  const busiest = [...byDay.entries()].sort((a, b) => b[1] - a[1])[0];
  const photoCounts = new Map<string, number>();
  photos.forEach((p) => photoCounts.set(p.uploaded_by_member, (photoCounts.get(p.uploaded_by_member) ?? 0) + 1));
  const photographer = [...photoCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  const highlights: { icon: React.ReactNode; title: string; body: string }[] = [];
  if (biggest) highlights.push({ icon: <Receipt />, title: "Biggest splurge", body: `${biggest.description}: ${money(biggest.amount_cents)}` });
  if (cats[0]) highlights.push({ icon: <Flame />, title: "Where the money went", body: `${cats[0].label}, ${total ? Math.round((cats[0].cents / total) * 100) : 0}% of the trip` });
  if (paid[0]?.cents) highlights.push({ icon: <Crown />, title: "Picked up the most tabs", body: `${paid[0].m.display_name} paid ${money(paid[0].cents)} up front` });
  if (busiest) highlights.push({ icon: <Trophy />, title: "Biggest day", body: `${formatDate(busiest[0], { weekday: "long", month: "short", day: "numeric" })}: ${money(busiest[1])}` });
  if (photographer) highlights.push({ icon: <Camera />, title: "Trip photographer", body: `${memberName(photographer[0])}, ${photographer[1]} photo${photographer[1] === 1 ? "" : "s"}` });

  const text = [
    `${trip.name} · ${trip.destination}`,
    `${formatDate(trip.start_date)} – ${formatDate(trip.end_date)} · ${plural(members.length, "person", "people")} · ${plural(days, "day")}`,
    `Total spent: ${money(total)} (${members.length ? money(Math.round(total / members.length)) : "–"} per person)`,
    ...highlights.map((h) => `${h.title}: ${h.body}`),
    debts.length ? `Still to settle: ${debts.length} payment${debts.length === 1 ? "" : "s"}` : "Everyone is settled up!",
    "Made with TripSplit · trackmybuck.com",
  ].join("\n");

  const share = async () => {
    try {
      if (navigator.share) { await navigator.share({ title: `${trip.name} recap`, text }); return; }
      await navigator.clipboard.writeText(text); toast("Recap copied. Paste it in your group chat.");
    } catch { /* closed the share sheet */ }
  };

  const Stat = ({ label, value }: { label: string; value: string }) => (
    <div className="rounded-2xl bg-white/15 p-4 text-center"><div className="font-display text-xl font-extrabold sm:text-3xl">{value}</div><div className="text-xs uppercase tracking-wide opacity-80">{label}</div></div>
  );

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link to=".." relative="path" className="btn-ghost"><ArrowLeft size={16} /> Back to trip</Link>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={() => void navigator.clipboard.writeText(text).then(() => toast("Recap copied"), () => toast("Couldn't copy. Try again.", "error"))}><Copy size={16} /> Copy text</button>
          <button className="btn-primary" onClick={() => void share()}><Share2 size={16} /> Share recap</button>
        </div>
      </div>

      <section className="card overflow-hidden bg-gradient-to-br from-brand via-sky-500 to-mint p-6 text-white sm:p-8">
        <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-widest opacity-90"><PartyPopper size={16} /> Trip recap</div>
        <h1 className="mt-2 font-display text-3xl font-extrabold sm:text-5xl">{trip.name}</h1>
        <p className="mt-1 opacity-90">{trip.destination} · {formatDate(trip.start_date, { month: "short", day: "numeric" })} – {formatDate(trip.end_date)}</p>
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="spent together" value={money(total)} />
          <Stat label="per person" value={members.length ? money(Math.round(total / members.length)) : "–"} />
          <Stat label={days === 1 ? "day" : "days"} value={String(days)} />
          <Stat label={photos.length === 1 ? "photo" : "photos"} value={String(photos.length)} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2 text-sm">
          <span className="rounded-full bg-white/15 px-3 py-1"><Users size={13} className="mr-1 inline" />{members.map((m) => m.display_name).join(", ")}</span>
          <span className="rounded-full bg-white/15 px-3 py-1">{plural(expenses.length, "expense")}</span>
          {itinerary.length > 0 && <span className="rounded-full bg-white/15 px-3 py-1">{plural(itinerary.length, "plan")}</span>}
          {polls.length > 0 && <span className="rounded-full bg-white/15 px-3 py-1">{plural(polls.length, "poll")}</span>}
        </div>
      </section>

      {highlights.length > 0 ? (
        <section className="mt-6 grid gap-3 sm:grid-cols-2">
          {highlights.map((h) => (
            <div key={h.title} className="card flex items-start gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand">{h.icon}</div>
              <div><div className="text-xs font-bold uppercase tracking-wide text-slate-500">{h.title}</div><div className="font-semibold">{h.body}</div></div>
            </div>
          ))}
        </section>
      ) : <p className="card mt-6 p-6 text-center text-slate-500">Add some expenses and photos and the highlights will show up here.</p>}

      {cats.length > 0 && (
        <section className="card mt-6 p-5">
          <h2 className="mb-3 font-bold">Spending by category</h2>
          <div className="space-y-2">
            {cats.map((c) => (
              <div key={c.id}>
                <div className="flex justify-between text-sm"><span>{c.label}</span><span className="font-semibold">{money(c.cents)}</span></div>
                <div className="mt-1 h-2 rounded-full bg-slate-100"><div className="h-2 rounded-full bg-brand" style={{ width: `${Math.max(2, (c.cents / cats[0].cents) * 100)}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
      )}

      {shown.length > 0 && (
        <section className="mt-6">
          <div className="mb-2 flex items-center justify-between"><h2 className="font-bold">Photos</h2>{photos.length > shown.length && <Link to="../plan?section=photos" relative="path" className="text-sm font-semibold text-brand">See all {photos.length}</Link>}</div>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {shown.map((p) => (
              <div key={p.id} className="aspect-square overflow-hidden rounded-xl bg-slate-100">
                {urls[p.path] && <img src={urls[p.path]} alt={p.caption ?? "Trip photo"} className="h-full w-full object-cover" loading="lazy" />}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className={`card mt-6 p-5 text-center ${debts.length ? "" : "bg-mint-50"}`}>
        {debts.length
          ? <p>There {debts.length === 1 ? "is" : "are"} still <b>{debts.length}</b> payment{debts.length === 1 ? "" : "s"} to settle. <Link className="font-semibold text-brand" to="../payments" relative="path">Settle up</Link></p>
          : <p className="font-semibold text-emerald-700">Everyone is settled up. Friendships intact. 🎉</p>}
      </section>
    </div>
  );
}
