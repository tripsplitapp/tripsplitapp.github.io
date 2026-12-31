import { Suspense, useEffect } from "react";
import { NavLink, Outlet, useLocation, useOutletContext, useParams } from "react-router-dom";
import { CalendarDays, Clock, MapPin, Radio } from "lucide-react";
import { useTrip, type TripData } from "@/lib/useTrip";
import { useAuth } from "@/lib/auth";
import { ErrorBox, formatDate, Notice, PageLoader, useTabInView } from "@/components/ui";
import { TripCover } from "../MyTrips";
import BudgetAlert from "@/components/BudgetAlert";
import OfflineBanner from "@/components/OfflineBanner";
import { Link } from "react-router-dom";

export const useTripContext = () => useOutletContext<TripData>();

const TABS = [
  { to: "", label: "Dashboard", end: true },
  { to: "expenses", label: "Expenses" },
  { to: "members", label: "Members" },
  { to: "payments", label: "Payments" },
  { to: "analytics", label: "Budget & stats" },
  { to: "plan", label: "Plan" },
];

export default function TripLayout() {
  const { tripId } = useParams();
  const { user, loading: authLoading } = useAuth();
  const data = useTrip(tripId);
  const { pathname } = useLocation();
  const loaded = !!data.trip && !data.loading;
  const tabs = useTabInView(`${pathname} ${loaded}`);
  // Fetch the other tabs' code in the background, so they open right away and also work with no signal.
  useEffect(() => {
    if (!loaded) return;
    const t = window.setTimeout(() => {
      for (const load of [() => import("./Dashboard"), () => import("./Expenses"), () => import("./Members"), () => import("./Payments"), () => import("./Analytics"), () => import("./Plan")]) void load().catch(() => undefined);
    }, 2000);
    return () => window.clearTimeout(t);
  }, [loaded]);

  if (authLoading || (user && data.loading)) return <PageLoader label="Loading trip…" />;
  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <Notice>You need to be a member of this trip to see it. <Link to="/join" className="font-semibold underline">Join with a code</Link> or <Link to="/login" className="font-semibold underline">sign in</Link>.</Notice>
      </div>
    );
  }
  if (data.error || !data.trip) {
    return <div className="mx-auto max-w-lg px-4 py-16"><ErrorBox message={data.error ?? "Trip not found."} onRetry={() => void data.reload()} /></div>;
  }
  const { trip } = data;

  return (
    <div>
      <div className="relative h-44 sm:h-56 print:hidden">
        <TripCover trip={trip} className="h-full w-full" />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-slate-900/30 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 mx-auto max-w-6xl px-4 pb-5 text-white">
          <h1 className="text-2xl font-extrabold sm:text-4xl">{trip.name}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-200">
            <span className="flex items-center gap-1.5"><MapPin size={14} /> {trip.destination}</span>
            <span className="flex items-center gap-1.5"><CalendarDays size={14} /> {formatDate(trip.start_date, { month: "short", day: "numeric" })} – {formatDate(trip.end_date)}</span>
            <span className={`flex items-center gap-1.5 ${data.live ? "text-emerald-300" : "text-slate-300"}`} title={data.live ? "Changes from your group appear instantly" : "Connecting to live updates…"}>
              <Radio size={14} /> {data.offline ? "Offline" : data.live ? "Live" : "Connecting…"}
            </span>
          </div>
        </div>
      </div>
      <div className="sticky top-16 z-30 print:hidden border-b border-slate-100 bg-white/90 backdrop-blur">
        <nav ref={tabs} aria-label="Trip" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4 [scrollbar-width:none]">
          {TABS.map((t) => (
            <NavLink key={t.label} to={t.to} end={t.end}
              className={({ isActive }) => `whitespace-nowrap border-b-2 px-3 py-3.5 text-sm font-semibold transition ${isActive ? "border-brand text-brand" : "border-transparent text-slate-500 hover:text-ink"}`}>
              {t.label}
              {t.to === "members" && data.isOrganizer && data.joinRequests.length > 0 && (
                <span className="ml-1.5 rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">{data.joinRequests.length}</span>
              )}
            </NavLink>
          ))}
        </nav>
      </div>
      <div className="mx-auto max-w-6xl px-4 py-8 print:p-0">
        {trip.status === "pending_approval" && <div className="mb-6"><Notice tone="warn"><Clock size={14} className="mr-1 inline" /> This trip is waiting for approval from the TripSplit team. You can invite people and add expenses once it's approved.</Notice></div>}
        {trip.status === "rejected" && <div className="mb-6"><ErrorBox message="This trip was not approved." /></div>}
        {trip.status === "archived" && <div className="mb-6"><Notice>This trip is archived and read-only. Organizers can restore it from the Members page.</Notice></div>}
        {!data.me && <div className="mb-6"><Notice tone="warn">You're viewing this trip as an administrator, not as a member.</Notice></div>}
        <OfflineBanner t={data} />
        {trip.status === "active" && <BudgetAlert key={trip.id} t={data} />}
        <Suspense fallback={<PageLoader />}><Outlet context={data} /></Suspense>
      </div>
    </div>
  );
}
