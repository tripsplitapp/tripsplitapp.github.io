import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { computeBalances, simplifyDebts } from "@shared/money.ts";
import { errorMessage, supabase } from "./supabase";
import { isNetworkError, loadTripSnapshot, saveTripSnapshot } from "./offline";
import { useAuth } from "./auth";
import type { Activity, Expense, JoinRequest, Member, Payment, PaymentRequest, ItineraryItem, PackingItem, Poll, PollOption, PollVote, CategoryBudget, TripPhoto, TripPin, TripNote, ExpenseComment, ExpenseItem, ItemClaim, RecurringExpense, StayIdea, StayVote, Trip } from "./types";

export interface TripData {
  trip: Trip | null;
  members: Member[];          // active members (people only, not the group pot)
  pot: Member | null;         // the group pot, if the trip has one
  allMembers: Member[];       // including removed (for history)
  expenses: Expense[];        // not deleted, not money moved in or out of the pot
  potTransfers: Expense[];    // money moved in or out of the group pot
  recurring: RecurringExpense[]; // active repeating expenses
  offline: boolean;           // showing the copy saved on this device because there's no connection
  deletedExpenses: Expense[];
  payments: Payment[];
  requests: PaymentRequest[];
  joinRequests: JoinRequest[];
  activity: Activity[];
  stays: StayIdea[];
  stayVotes: StayVote[];
  itinerary: ItineraryItem[];
  packing: PackingItem[];
  polls: Poll[];
  pollOptions: PollOption[];
  pollVotes: PollVote[];
  categoryBudgets: CategoryBudget[];
  photos: TripPhoto[];
  pins: TripPin[];
  notes: TripNote[];
  comments: ExpenseComment[];
  items: ExpenseItem[];
  claims: ItemClaim[];
  me: Member | null;
  isOrganizer: boolean;
  balances: Map<string, number>;
  debts: { from: string; to: string; amount_cents: number }[];
  memberName: (id: string | null | undefined) => string;
  loading: boolean;
  error: string | null;
  live: boolean;
  reload: () => Promise<void>;
}

const EXPENSE_SELECT = "*, expense_payers(member_id, amount_cents), expense_participants(member_id, share_cents, percent)";

type RawExpense = Omit<Expense, "payers" | "participants"> & {
  expense_payers: Expense["payers"]; expense_participants: Expense["participants"];
};

/** Loads everything for one trip and keeps it in sync in real time. */
export function useTrip(tripId: string | undefined): TripData {
  const { user } = useAuth();
  const userId = user?.id; // depend on who is signed in, not on the user object, which is replaced as details change
  const [trip, setTrip] = useState<Trip | null>(null);
  const [allMembers, setAllMembers] = useState<Member[]>([]);
  const [rawExpenses, setRawExpenses] = useState<Expense[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [requests, setRequests] = useState<PaymentRequest[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [stays, setStays] = useState<StayIdea[]>([]);
  const [stayVotes, setStayVotes] = useState<StayVote[]>([]);
  const [itinerary, setItinerary] = useState<ItineraryItem[]>([]);
  const [packing, setPacking] = useState<PackingItem[]>([]);
  const [polls, setPolls] = useState<Poll[]>([]);
  const [pollOptions, setPollOptions] = useState<PollOption[]>([]);
  const [pollVotes, setPollVotes] = useState<PollVote[]>([]);
  const [categoryBudgets, setCategoryBudgets] = useState<CategoryBudget[]>([]);
  const [photos, setPhotos] = useState<TripPhoto[]>([]);
  const [pins, setPins] = useState<TripPin[]>([]);
  const [notes, setNotes] = useState<TripNote[]>([]);
  const [comments, setComments] = useState<ExpenseComment[]>([]);
  const [items, setItems] = useState<ExpenseItem[]>([]);
  const [claims, setClaims] = useState<ItemClaim[]>([]);
  const [recurring, setRecurring] = useState<RecurringExpense[]>([]);
  const [offline, setOffline] = useState(false);
  const ranRecurring = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const showSnapshot = (id: string) => {
    const saved = loadTripSnapshot(id);
    if (!saved) return false;
    setTrip(saved.trip); setAllMembers(saved.members); setRawExpenses(saved.expenses); setPayments(saved.payments);
    setOffline(true); setError(null); setLoading(false);
    return true;
  };

  const reload = useCallback(async () => {
    if (!tripId || !userId) return;
    // Known to be offline: open the copy saved on this device straight away instead of waiting for requests to fail.
    if (navigator.onLine === false && showSnapshot(tripId)) return;
    // Add any repeating expenses that have come due (once per visit; harmless if the database isn't updated yet).
    if (ranRecurring.current !== tripId && navigator.onLine !== false) {
      ranRecurring.current = tripId;
      await supabase.rpc("run_recurring_expenses", { p_trip: tripId }).then(() => undefined, () => undefined);
    }
    const [t, m, e, p, r, j, a, si, sv, it, pk, pl, po, pv, cb, ph, pn, nt, cm, ei, ic, re] = await Promise.all([
      supabase.from("trips").select("*").eq("id", tripId).maybeSingle(),
      supabase.from("trip_members").select("*").eq("trip_id", tripId).order("created_at"),
      supabase.from("expenses").select(EXPENSE_SELECT).eq("trip_id", tripId).order("expense_date", { ascending: false }).order("created_at", { ascending: false }),
      supabase.from("payments").select("*").eq("trip_id", tripId).order("created_at", { ascending: false }),
      supabase.from("payment_requests").select("*").eq("trip_id", tripId).order("created_at", { ascending: false }),
      supabase.from("join_requests").select("*").eq("trip_id", tripId).eq("status", "pending").order("created_at"),
      supabase.from("activity_logs").select("id, trip_id, actor_user_id, action, details, created_at").eq("trip_id", tripId).order("created_at", { ascending: false }).limit(60),
      supabase.from("stay_ideas").select("*").eq("trip_id", tripId).neq("status", "removed").order("created_at"),
      supabase.from("stay_votes").select("stay_id, trip_id, member_id").eq("trip_id", tripId),
      supabase.from("itinerary_items").select("*").eq("trip_id", tripId).order("day").order("start_time", { nullsFirst: true }),
      supabase.from("packing_items").select("*").eq("trip_id", tripId).order("created_at"),
      supabase.from("polls").select("*").eq("trip_id", tripId).order("created_at", { ascending: false }),
      supabase.from("poll_options").select("*").eq("trip_id", tripId).order("sort_order"),
      supabase.from("poll_votes").select("poll_id, option_id, trip_id, member_id").eq("trip_id", tripId),
      supabase.from("trip_category_budgets").select("*").eq("trip_id", tripId),
      supabase.from("trip_photos").select("*").eq("trip_id", tripId).order("created_at", { ascending: false }),
      supabase.from("trip_pins").select("*").eq("trip_id", tripId).order("created_at"),
      supabase.from("trip_notes").select("*").eq("trip_id", tripId).order("pinned", { ascending: false }).order("updated_at", { ascending: false }),
      supabase.from("expense_comments").select("*").eq("trip_id", tripId).order("created_at"),
      supabase.from("expense_items").select("*").eq("trip_id", tripId).order("sort"),
      supabase.from("expense_item_claims").select("*").eq("trip_id", tripId),
      supabase.from("recurring_expenses").select("*").eq("trip_id", tripId).eq("active", true).order("next_date"),
    ]);
    const firstError = [t, m, e, p, r, j, a].find((x) => x.error)?.error;
    // No connection: show the copy of this trip saved on this device, so expenses can still be added offline.
    if (firstError && isNetworkError(firstError) && showSnapshot(tripId)) return;
    setOffline(false);
    if (firstError) setError(errorMessage(firstError));
    else if (!t.data) setError("You don't have access to this trip, or it doesn't exist.");
    else setError(null);
    setTrip((t.data as Trip) ?? null);
    setAllMembers((m.data as Member[]) ?? []);
    const expensesOut = ((e.data as RawExpense[]) ?? []).map(({ expense_payers, expense_participants, ...rest }) => ({
      ...rest, payers: expense_payers ?? [], participants: expense_participants ?? [],
    }));
    setRawExpenses(expensesOut);
    setPayments((p.data as Payment[]) ?? []);
    setRequests((r.data as PaymentRequest[]) ?? []);
    setJoinRequests((j.data as JoinRequest[]) ?? []);
    setActivity((a.data as Activity[]) ?? []);
    // Stay ideas are optional: if the stay tables are not set up yet, the rest of the trip still works.
    setStays(si.error ? [] : ((si.data as StayIdea[]) ?? []));
    setStayVotes(sv.error ? [] : ((sv.data as StayVote[]) ?? []));
    setItinerary(it.error ? [] : ((it.data as ItineraryItem[]) ?? []));
    setPacking(pk.error ? [] : ((pk.data as PackingItem[]) ?? []));
    setPolls(pl.error ? [] : ((pl.data as Poll[]) ?? []));
    setPollOptions(po.error ? [] : ((po.data as PollOption[]) ?? []));
    setPollVotes(pv.error ? [] : ((pv.data as PollVote[]) ?? []));
    setCategoryBudgets(cb.error ? [] : ((cb.data as CategoryBudget[]) ?? []));
    setPhotos(ph.error ? [] : ((ph.data as TripPhoto[]) ?? []));
    setPins(pn.error ? [] : ((pn.data as TripPin[]) ?? []));
    setNotes(nt.error ? [] : ((nt.data as TripNote[]) ?? []));
    setComments(cm.error ? [] : ((cm.data as ExpenseComment[]) ?? []));
    setItems(ei.error ? [] : ((ei.data as ExpenseItem[]) ?? []));
    setClaims(ic.error ? [] : ((ic.data as ItemClaim[]) ?? []));
    setRecurring(re.error ? [] : ((re.data as RecurringExpense[]) ?? []));
    if (!firstError && t.data) saveTripSnapshot(tripId, { trip: t.data as Trip, members: (m.data as Member[]) ?? [], expenses: expensesOut, payments: (p.data as Payment[]) ?? [] });
    setLoading(false);
  }, [tripId, userId]);

  useEffect(() => { setLoading(true); void reload(); }, [reload]);

  // Realtime: any change to this trip's rows triggers a (debounced) reload. RLS filters what we receive.
  useEffect(() => {
    if (!tripId || !userId) return;
    const schedule = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void reload(), 250); };
    const channel = supabase.channel(`trip-${tripId}`);
    for (const table of ["expenses", "expense_payers", "expense_participants", "payments", "payment_requests", "trip_members", "join_requests", "stay_ideas", "stay_votes", "itinerary_items", "packing_items", "polls", "poll_options", "poll_votes", "trip_category_budgets", "trip_photos", "trip_pins", "trip_notes", "expense_comments", "expense_items", "expense_item_claims", "recurring_expenses"]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `trip_id=eq.${tripId}` }, schedule);
    }
    channel.on("postgres_changes", { event: "*", schema: "public", table: "trips", filter: `id=eq.${tripId}` }, schedule);
    channel.subscribe((status) => setLive(status === "SUBSCRIBED"));
    const onFocus = () => schedule();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => { window.removeEventListener("focus", onFocus); window.removeEventListener("online", onFocus); window.clearTimeout(timer.current); void supabase.removeChannel(channel); };
  }, [tripId, userId, reload]);

  return useMemo(() => {
    const members = allMembers.filter((m) => m.status === "active" && !m.is_pot);
    const pot = allMembers.find((m) => m.status === "active" && m.is_pot) ?? null;
    const allExpenses = rawExpenses.filter((e) => !e.deleted_at);
    const expenses = allExpenses.filter((e) => !e.pot_transfer);
    const potTransfers = allExpenses.filter((e) => e.pot_transfer);
    const deletedExpenses = rawExpenses.filter((e) => e.deleted_at);
    const me = members.find((m) => m.user_id && m.user_id === user?.id) ?? null;
    const balances = computeBalances(allMembers.map((m) => m.id), allExpenses, payments);
    const debts = simplifyDebts(balances);
    const names = new Map(allMembers.map((m) => [m.id, m.display_name]));
    return {
      trip, members, pot, allMembers, expenses, potTransfers, recurring, offline, deletedExpenses, payments, requests, joinRequests, activity, stays, stayVotes, itinerary, packing, polls, pollOptions, pollVotes, categoryBudgets, photos, pins, notes, comments, items, claims, me,
      isOrganizer: me?.role === "organizer", balances, debts,
      memberName: (id) => (id ? names.get(id) ?? "Former member" : "—"),
      loading, error, live, reload,
    };
  }, [trip, allMembers, rawExpenses, recurring, offline, payments, requests, joinRequests, activity, stays, stayVotes, itinerary, packing, polls, pollOptions, pollVotes, categoryBudgets, photos, pins, notes, comments, items, claims, user?.id, loading, error, live, reload]);
}
