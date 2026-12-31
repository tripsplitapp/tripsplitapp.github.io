import { useSearchParams } from "react-router-dom";
import { Backpack, BedDouble, CalendarDays, ExternalLink, Images, MapPinned, NotebookPen, Utensils, Vote } from "lucide-react";
import { PageHeader, useTabInView } from "@/components/ui";
import { useTripContext } from "./TripLayout";
import { StayIdeas } from "./StayIdeas";
import { Itinerary } from "./Itinerary";
import { Packing } from "./Packing";
import { Polls } from "./Polls";
import { Photos } from "./Photos";
import { TripMap } from "./TripMap";
import { Notes } from "./Notes";

const SECTIONS = [
  { id: "itinerary", label: "Itinerary", icon: CalendarDays },
  { id: "map", label: "Map", icon: MapPinned },
  { id: "stays", label: "Stays", icon: BedDouble },
  { id: "polls", label: "Polls", icon: Vote },
  { id: "packing", label: "Packing", icon: Backpack },
  { id: "photos", label: "Photos", icon: Images },
  { id: "notes", label: "Notes", icon: NotebookPen },
] as const;
type SectionId = (typeof SECTIONS)[number]["id"];

/** Shared planning tools. We never show invented places, prices or bookings: restaurants link out to a real search. */
export default function Plan() {
  const { trip, packing, polls, pollVotes, stays, me, pins, photos, notes } = useTripContext();
  const [params, setParams] = useSearchParams();
  const section = (SECTIONS.some((x) => x.id === params.get("section")) ? params.get("section") : "itinerary") as SectionId;
  const tabs = useTabInView(section);
  if (!trip) return null;
  const badge: Record<SectionId, number | null> = {
    itinerary: null,
    map: pins.length || null,
    photos: photos.length || null,
    notes: notes.length || null,
    stays: stays.length || null,
    polls: polls.filter((p) => p.status === "open" && !pollVotes.some((v) => v.poll_id === p.id && v.member_id === me?.id)).length || null,
    packing: packing.filter((p) => !p.claimed_by_member).length || null,
  };
  const q = encodeURIComponent(trip.destination);
  return (
    <div>
      <PageHeader title="Plan your trip" subtitle="Your itinerary, map, places to stay, polls, packing list, photos and notes, all shared live with the group." />
      <nav ref={tabs} aria-label="Plan sections" className="mb-6 flex gap-1 overflow-x-auto rounded-2xl bg-slate-100 p-1 [scrollbar-width:none]">
        {SECTIONS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" aria-current={section === id ? "page" : undefined} onClick={() => setParams(id === "itinerary" ? {} : { section: id }, { replace: true })}
            className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-semibold transition ${section === id ? "bg-white text-brand shadow-sm" : "text-slate-600 hover:text-ink"}`}>
            <Icon size={15} /> {label}
            {badge[id] != null && <span className={`rounded-full px-1.5 text-[11px] ${section === id ? "bg-brand text-white" : "bg-slate-300 text-slate-700"}`}>{badge[id]}</span>}
          </button>
        ))}
      </nav>
      {section === "itinerary" && <Itinerary />}
      {section === "stays" && <StayIdeas />}
      {section === "polls" && <Polls />}
      {section === "packing" && <Packing />}
      {section === "map" && <TripMap />}
      {section === "photos" && <Photos />}
      {section === "notes" && <Notes />}
      {section === "itinerary" && (
        <div className="card mt-8 flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand"><Utensils size={22} /></div>
          <div className="flex-1">
            <h3 className="font-bold">Looking for somewhere to eat?</h3>
            <p className="text-sm text-slate-500">See restaurants in {trip.destination} on Google Maps, then add your picks to the plan or start a poll.</p>
          </div>
          <a href={`https://www.google.com/maps/search/restaurants+in+${q}`} target="_blank" rel="noreferrer" className="btn-secondary shrink-0">Find restaurants <ExternalLink size={14} /></a>
        </div>
      )}
    </div>
  );
}
