import { Component, type ReactNode } from "react";
import { reportError } from "@/lib/supabase";

/**
 * After an update is published, a tab that was already open asks for page files that no longer exist.
 * Reload once to pick up the new version. Returns false if that was tried a moment ago and didn't help.
 */
function reloadForUpdate(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  if (navigator.onLine === false || !/dynamically imported module|importing a module script failed|unable to preload/i.test(msg)) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem("tripsplit-reloaded") ?? 0) < 60_000) return false;
    sessionStorage.setItem("tripsplit-reloaded", String(Date.now()));
  } catch { return false; }
  window.location.reload();
  return true;
}

/**
 * Shows a message instead of a blank page if something breaks. `resetKey` (the page address) clears it on navigation.
 */
export default class ErrorBoundary extends Component<{ resetKey: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { if (!reloadForUpdate(e)) reportError("page_crash", e, { path: this.props.resetKey }); }
  componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-lg px-4 py-24 text-center">
        <h1 className="text-2xl font-extrabold">This page didn't load</h1>
        <p className="mt-2 text-slate-600">{navigator.onLine === false
          ? "You're offline and this page isn't saved on your device yet. Try again when you have a connection."
          : "Reloading usually fixes it. Nothing you saved is lost."}</p>
        <button className="btn-primary mt-6" onClick={() => window.location.reload()}>Reload</button>
      </div>
    );
  }
}
