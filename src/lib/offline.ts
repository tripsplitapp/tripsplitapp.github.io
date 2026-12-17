// Offline mode. Each trip you open is saved on this device, so it still opens with no signal (planes, camping,
// abroad). Expenses added while offline wait in a queue on this device and upload once you're back online.
// Every queued expense carries the same one-time id the form would have sent, so it can never be added twice.
import type { Expense, Member, Payment, Trip } from "./types";

const SNAP = "tripsplit-trip-";
const QUEUE = "tripsplit-offline-queue";

export interface TripSnapshot { trip: Trip; members: Member[]; expenses: Expense[]; payments: Payment[]; saved_at: string }

export interface QueuedExpense {
  id: string;                         // the expense's one-time request id
  trip_id: string;
  label: string;                      // "Dinner · $40.00", shown while it waits
  args: Record<string, unknown>;      // save_expense arguments
  fx?: Record<string, unknown> | null; // set_expense_fx arguments, without p_expense
  queued_at: string;
  error?: string;                     // set if the database refused it
}

export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const msg = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
  return /failed to fetch|networkerror|network request failed|load failed|fetch failed|internet connection/i.test(msg);
}

export function saveTripSnapshot(tripId: string, s: Omit<TripSnapshot, "saved_at">) {
  try { localStorage.setItem(SNAP + tripId, JSON.stringify({ ...s, saved_at: new Date().toISOString() })); }
  catch { /* storage full or blocked: offline copy is a nice-to-have */ }
}

export function loadTripSnapshot(tripId: string): TripSnapshot | null {
  try { const raw = localStorage.getItem(SNAP + tripId); return raw ? (JSON.parse(raw) as TripSnapshot) : null; } catch { return null; }
}

const listeners = new Set<() => void>();
export function onQueueChange(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

export function readQueue(): QueuedExpense[] {
  try { return JSON.parse(localStorage.getItem(QUEUE) ?? "[]") as QueuedExpense[]; } catch { return []; }
}
function writeQueue(q: QueuedExpense[]) {
  try { localStorage.setItem(QUEUE, JSON.stringify(q)); } catch { /* ignore */ }
  listeners.forEach((fn) => fn());
}

export function enqueueExpense(item: Omit<QueuedExpense, "queued_at">) {
  const q = readQueue();
  const entry = { ...item, queued_at: new Date().toISOString() };
  const at = q.findIndex((x) => x.id === item.id);
  if (at >= 0) q[at] = entry; else q.push(entry);
  writeQueue(q);
}

export function discardQueued(id: string) { writeQueue(readQueue().filter((q) => q.id !== id)); }

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;
let flushing = false;

/** Upload everything waiting. Stops at the first network failure; marks items the database refuses. Returns how many uploaded. */
export async function flushQueue(rpc: Rpc): Promise<number> {
  if (flushing) return 0;
  flushing = true;
  let done = 0;
  try {
    for (const item of readQueue()) {
      if (item.error) continue;
      try {
        const id = (await rpc("save_expense", item.args)) as string;
        if (item.fx && id) await rpc("set_expense_fx", { ...item.fx, p_expense: id });
        discardQueued(item.id);
        done++;
      } catch (e) {
        if (isNetworkError(e)) break;
        writeQueue(readQueue().map((q) => (q.id === item.id ? { ...q, error: e instanceof Error ? e.message : String(e) } : q)));
      }
    }
  } finally { flushing = false; }
  return done;
}
