import { useEffect, useRef, useState } from "react";
import { CloudOff, CloudUpload, X } from "lucide-react";
import { discardQueued, onQueueChange, readQueue, type QueuedExpense } from "@/lib/offline";
import type { TripData } from "@/lib/useTrip";

/** Shows when a trip is the copy saved on this device, and lists expenses still waiting to upload. */
export default function OfflineBanner({ t }: { t: TripData }) {
  const tripId = t.trip?.id;
  const [queue, setQueue] = useState<QueuedExpense[]>(() => readQueue());
  const reload = useRef(t.reload);
  reload.current = t.reload; // the listener below outlives a switch to another trip
  useEffect(() => onQueueChange(() => { setQueue(readQueue()); void reload.current(); }), []);
  const mine = queue.filter((q) => q.trip_id === tripId);
  if (!t.offline && mine.length === 0) return null;

  return (
    <div className="mb-6 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm">
      {t.offline && (
        <p className="flex items-center gap-2 font-semibold"><CloudOff size={16} /> You're offline. This is the copy saved on this device. You can still add expenses.</p>
      )}
      {mine.length > 0 && (
        <>
          <p className={`flex items-center gap-2 ${t.offline ? "mt-2" : "font-semibold"}`}><CloudUpload size={16} /> {mine.length} {mine.length === 1 ? "expense is" : "expenses are"} waiting to upload{t.offline ? " when you're back online" : ""}:</p>
          <ul className="mt-1 space-y-1 pl-6">
            {mine.map((q) => (
              <li key={q.id} className="flex items-center gap-2">
                <span className="flex-1">{q.label}{q.error && <span className="text-red-600"> · couldn't be saved: {q.error}</span>}</span>
                {q.error && <button className="rounded p-1 hover:bg-slate-200" aria-label="Discard" onClick={() => discardQueued(q.id)}><X size={14} /></button>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
