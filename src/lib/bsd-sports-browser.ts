const BSD_SPORTS_KEY = "moneyball.bsd-sports.token.v1";

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try { return window.localStorage; } catch { return null; }
}

export function readBrowserBsdSportsKey(): string {
  const target = storage();
  if (!target) return "";
  try { return target.getItem(BSD_SPORTS_KEY)?.trim() ?? ""; } catch { return ""; }
}

export function saveBrowserBsdSportsKey(value: string): void {
  const token = value.trim();
  if (token.length < 16 || token.length > 512 || /\s/.test(token)) {
    throw new Error("Token BSD Sports musi mieć od 16 do 512 znaków bez spacji.");
  }
  const target = storage();
  if (!target) throw new Error("Ta przeglądarka nie pozwala zapisać lokalnego tokenu.");
  try { target.setItem(BSD_SPORTS_KEY, token); }
  catch { throw new Error("Nie udało się zapisać tokenu BSD Sports na tym urządzeniu."); }
}

export function clearBrowserBsdSportsKey(): void {
  const target = storage();
  if (!target) return;
  try { target.removeItem(BSD_SPORTS_KEY); } catch { /* Safe no-op in restricted WebViews. */ }
}
