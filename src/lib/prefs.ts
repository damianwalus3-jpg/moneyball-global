// UI-only display preferences. This module has no backend or database configuration.
const PREFS_KEY = "moneyball.prefs.v1";

export interface Prefs {
  currency: string;
}

export function readPrefs(): Prefs {
  if (typeof window === "undefined") return { currency: "" };
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { currency: "" };
    const currency = (raw as Record<string, unknown>)["currency"];
    return { currency: typeof currency === "string" ? currency : "" };
  } catch {
    return { currency: "" };
  }
}

export function savePrefs(prefs: Prefs): void {
  if (typeof window === "undefined") return;
  const currency = typeof prefs.currency === "string" ? prefs.currency.trim().slice(0, 12) : "";
  window.localStorage.setItem(PREFS_KEY, JSON.stringify({ currency }));
}
