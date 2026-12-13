import { isConfigured, supabase } from "./supabase";

/**
 * Counts a page view for the admin usage dashboard. Privacy-friendly: a random id kept in this
 * browser, no IP address or fingerprint, and nothing at all when the browser sends Do Not Track.
 */
const KEY = "tripsplit.visitor";
let last = "";

function visitorId(): string | null {
  try {
    let id = localStorage.getItem(KEY);
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(KEY, id); }
    return id;
  } catch { return null; }
}

export function logVisit(path: string) {
  if (!isConfigured || path.startsWith("/admin") || path === last) return;
  if (navigator.doNotTrack === "1" || (window as unknown as { doNotTrack?: string }).doNotTrack === "1") return;
  const id = visitorId();
  if (!id) return;
  last = path;
  // Fire and forget: a failed count must never affect the page.
  void supabase.rpc("log_visit", { p_visitor: id, p_path: path }).then(() => undefined, () => undefined);
}
