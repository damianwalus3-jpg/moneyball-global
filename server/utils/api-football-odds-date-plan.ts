export interface ApiFootballOddsDatePages {
  day: string;
  total_pages: number;
}

export interface ApiFootballOddsPageRequest {
  day: string;
  page: number;
}

export interface ApiFootballOddsPagePlan {
  requests: ApiFootballOddsPageRequest[];
  pages_total: number;
  pagination_complete: boolean;
}

function isDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(value + "T00:00:00.000Z");
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

/** Convert kickoff instants to unique local calendar dates in Europe/Brussels. */
export function getBrusselsApiFootballOddsDays(
  kickoffs: readonly string[],
  fallbackDay: string,
  maximumDays = 7,
): string[] {
  const maximum = Number.isSafeInteger(maximumDays) ? Math.max(1, Math.min(14, maximumDays)) : 7;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Brussels",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const days = new Set<string>();
  for (const kickoff of kickoffs) {
    const timestamp = Date.parse(String(kickoff ?? ""));
    if (!Number.isFinite(timestamp)) continue;
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(timestamp)).map(part => [part.type, part.value]),
    );
    const day = String(parts["year"] ?? "") + "-" + String(parts["month"] ?? "") + "-" + String(parts["day"] ?? "");
    if (isDayKey(day)) days.add(day);
  }
  const sorted = [...days].sort().slice(0, maximum);
  return sorted.length > 0 ? sorted : (isDayKey(fallbackDay) ? [fallbackDay] : []);
}

/**
 * Spend the request budget across every date first, then distribute remaining
 * pages round-robin. This prevents one busy date from consuming the entire
 * seven-day GLOBAL odds budget before later dates receive even page one.
 */
export function buildApiFootballOddsPagePlan(
  datePages: readonly ApiFootballOddsDatePages[],
  maximumRequests = 12,
): ApiFootballOddsPagePlan {
  const limit = Number.isSafeInteger(maximumRequests)
    ? Math.max(1, Math.min(100, maximumRequests))
    : 12;
  const unique = new Map<string, number>();
  for (const entry of datePages) {
    const day = String(entry.day ?? "");
    const total = Number(entry.total_pages);
    if (!isDayKey(day) || !Number.isSafeInteger(total) || total < 1 || total > 100) continue;
    unique.set(day, total);
  }
  const days = [...unique.keys()].sort();
  const requests: ApiFootballOddsPageRequest[] = [];
  const fetchedPages = new Map<string, number>();

  for (const day of days) {
    if (requests.length >= limit) break;
    requests.push({ day, page: 1 });
    fetchedPages.set(day, 1);
  }

  let page = 2;
  while (requests.length < limit) {
    let added = false;
    for (const day of days) {
      if (requests.length >= limit) break;
      if (page > (unique.get(day) ?? 0)) continue;
      requests.push({ day, page });
      fetchedPages.set(day, page);
      added = true;
    }
    if (!added) break;
    page += 1;
  }

  const paginationComplete = days.length === unique.size &&
    days.every(day => (fetchedPages.get(day) ?? 0) >= (unique.get(day) ?? 0));

  return {
    requests,
    pages_total: [...unique.values()].reduce((sum, total) => sum + total, 0),
    pagination_complete: paginationComplete,
  };
}
