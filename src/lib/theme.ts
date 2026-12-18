// Light / dark theme. The choice is saved on this device; with no choice saved we follow the device setting.
export type Theme = "light" | "dark";
const KEY = "tripsplit-theme";

export function savedTheme(): Theme | null {
  try { const t = localStorage.getItem(KEY); return t === "light" || t === "dark" ? t : null; } catch { return null; }
}

export function currentTheme(): Theme {
  return savedTheme() ?? (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}

export function applyTheme(theme: Theme) {
  document.documentElement.classList.toggle("dark", theme === "dark");
  document.documentElement.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0B1220" : "#2563EB");
}

export function setTheme(theme: Theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* private mode: still apply for this visit */ }
  applyTheme(theme);
}

/** Apply the saved or device theme now, and keep following the device if the user hasn't chosen. */
export function setupTheme() {
  applyTheme(currentTheme());
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => { if (!savedTheme()) applyTheme(currentTheme()); });
}
