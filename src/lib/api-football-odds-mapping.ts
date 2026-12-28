export type ApiFootballMappedMarket = {
  market: "1X2" | "DOUBLE_CHANCE" | "GOALS";
  selection: string;
};

function normalizeApiFootballLabel(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\\u0300-\\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\\s+/g, " ");
}

/**
 * Keep API-Football market mapping identical in the device-side probe decision
 * and the authenticated D1 odds importer. Unsupported Asian/alternate lines
 * must never be treated as usable Moneyball coupon prices.
 */
export function mapApiFootballOddsSelection(
  betName: unknown,
  selectionValue: unknown,
): ApiFootballMappedMarket | null {
  const marketName = normalizeApiFootballLabel(betName);
  const label = normalizeApiFootballLabel(selectionValue);

  if (marketName === "match winner") {
    const selection = label === "home" ? "1" : label === "draw" ? "X" : label === "away" ? "2" : null;
    return selection ? { market: "1X2", selection } : null;
  }

  if (marketName === "double chance") {
    const compact = label.replace(/\\s+/g, "");
    const selection = compact === "homedraw" ? "1X"
      : compact === "drawaway" ? "X2"
      : compact === "homeaway" ? "12"
      : null;
    return selection ? { market: "DOUBLE_CHANCE", selection } : null;
  }

  if (marketName === "both teams score") {
    const selection = label === "yes" ? "BTTS_YES" : label === "no" ? "BTTS_NO" : null;
    return selection ? { market: "GOALS", selection } : null;
  }

  if (marketName === "goals over under" || marketName === "over under") {
    const raw = String(selectionValue ?? "");
    const direction = /^over\\b/i.test(raw) ? "OVER" : /^under\\b/i.test(raw) ? "UNDER" : null;
    const line = (raw.match(/([0-9]+(?:[.,][0-9]+)?)/) ?? [])[1]?.replace(",", ".");
    return direction && ["1.5", "2.5", "3.5"].includes(line ?? "")
      ? { market: "GOALS", selection: direction + "_" + line }
      : null;
  }

  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/**
 * True only when a fresh provider snapshot contains a named bookmaker and at
 * least one valid price on a market/selection the D1 importer can map. A fresh
 * bookmaker row with Asian or otherwise unsupported markets is not coverage.
 */
export function hasSupportedApiFootballMarketQuote(item: Record<string, unknown>): boolean {
  const bookmakers = Array.isArray(item["bookmakers"]) ? item["bookmakers"] : [];
  for (const rawBookmaker of bookmakers) {
    const bookmaker = asRecord(rawBookmaker);
    if (!bookmaker) continue;
    const name = String(bookmaker["name"] ?? "").trim();
    if (!name || /^(unknown|n\\/a|none|null)$/i.test(name)) continue;

    const bets = Array.isArray(bookmaker["bets"]) ? bookmaker["bets"] : [];
    for (const rawBet of bets) {
      const bet = asRecord(rawBet);
      if (!bet) continue;
      const values = Array.isArray(bet["values"]) ? bet["values"] : [];
      for (const rawValue of values) {
        const value = asRecord(rawValue);
        if (!value || !mapApiFootballOddsSelection(bet["name"], value["value"])) continue;
        const odds = Number(value["odd"]);
        if (Number.isFinite(odds) && odds > 1) return true;
      }
    }
  }
  return false;
}
