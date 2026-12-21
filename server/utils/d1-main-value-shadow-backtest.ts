export interface MainValueHistoricalPick {
  fixture_key: string;
  kickoff_at: string;
  probability_percent: number;
  odds: number;
  hit: boolean;
  odds_captured_at: string;
  odds_provider_polled_at: string;
  odds_price_timestamp: string;
  /** Provider identity is required because OddsPapi's price timestamp is last-change time. */
  odds_source?: string;
}

export interface MainValueMetrics {
  picks: number;
  wins: number;
  losses: number;
  hit_rate_percent: number | null;
  stake_eur: number;
  returned_eur: number;
  net_profit_eur: number;
  roi_percent: number | null;
  average_odds: number | null;
  brier_score: number | null;
}

export interface MainValueSplit {
  days: number;
  baseline: MainValueMetrics;
  value: MainValueMetrics;
  paired_days: number;
  net_profit_change_eur: number;
  roi_change_percentage_points: number | null;
  hit_rate_change_percentage_points: number | null;
}

export interface MainValueShadowBacktest {
  status: "insufficient_history" | "ready";
  policy: {
    baseline: "P>65%, EV>=+3%, sort by probability";
    value: "P>65%, EV>=+3%, odds>=1.40, sort by EV";
    stake_eur: 5;
    picks_per_day: 3;
    quote_max_age_hours: 6;
  };
  eligible_days: number;
  paired_days: number;
  development: MainValueSplit;
  validation: MainValueSplit;
  holdout: MainValueSplit;
  promotion_gate_passed: false;
  promotion_gate_reason: string;
  note: string;
}

interface DailyOutcome {
  baseline: MainValueHistoricalPick[];
  value: MainValueHistoricalPick[];
}

function brusselsDayKey(value: string): string | null {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Brussels", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(ms));
  const map = new Map(parts.map((part) => [part.type, part.value]));
  const year = map.get("year"), month = map.get("month"), day = map.get("day");
  return year && month && day ? year + "-" + month + "-" + day : null;
}

function isValidHistoricalPick(pick: MainValueHistoricalPick): boolean {
  const kickoff = Date.parse(pick.kickoff_at);
  const odds = Number(pick.odds);
  const probability = Number(pick.probability_percent);
  const captured = Date.parse(pick.odds_captured_at);
  const polled = Date.parse(pick.odds_provider_polled_at);
  const priceTimestamp = Date.parse(pick.odds_price_timestamp);
  const provider = String(pick.odds_source ?? "").trim().toLowerCase();
  const withinSixHours = (timestamp: number) =>
    Number.isFinite(timestamp) && timestamp <= kickoff && kickoff - timestamp <= 6 * 60 * 60 * 1000;
  // OddsPapi reports the last time the price changed, not the age of the current
  // quote. Its capture and polling times must be fresh; the last-change time only
  // has to be a valid timestamp no later than kickoff. Other providers still need
  // a price timestamp inside the six-hour window.
  const priceFresh = provider === "oddspapi"
    ? Number.isFinite(priceTimestamp) && priceTimestamp <= kickoff
    : withinSixHours(priceTimestamp);
  return Boolean(pick.fixture_key.trim()) &&
    Number.isFinite(kickoff) && kickoff >= Date.parse("2024-01-01T00:00:00Z") && Number.isFinite(odds) && odds > 1 &&
    Number.isFinite(probability) && probability > 65 && probability <= 100 &&
    withinSixHours(captured) && withinSixHours(polled) && priceFresh;
}

function metrics(picks: MainValueHistoricalPick[]): MainValueMetrics {
  if (!picks.length) return {
    picks: 0, wins: 0, losses: 0, hit_rate_percent: null,
    stake_eur: 0, returned_eur: 0, net_profit_eur: 0,
    roi_percent: null, average_odds: null, brier_score: null,
  };
  const wins = picks.filter((pick) => pick.hit).length;
  const stake = picks.length * 5;
  const returned = picks.reduce((sum, pick) => sum + (pick.hit ? 5 * pick.odds : 0), 0);
  const brier = picks.reduce((sum, pick) => {
    const probability = pick.probability_percent / 100;
    return sum + (probability - (pick.hit ? 1 : 0)) ** 2;
  }, 0) / picks.length;
  const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
  return {
    picks: picks.length, wins, losses: picks.length - wins,
    hit_rate_percent: round(wins / picks.length * 100),
    stake_eur: round(stake), returned_eur: round(returned),
    net_profit_eur: round(returned - stake),
    roi_percent: stake > 0 ? round((returned - stake) / stake * 100) : null,
    average_odds: round(picks.reduce((sum, pick) => sum + pick.odds, 0) / picks.length),
    brier_score: round(brier),
  };
}

function compareDays(days: DailyOutcome[]): MainValueSplit {
  const baseline = days.flatMap((day) => day.baseline);
  const value = days.flatMap((day) => day.value);
  const base = metrics(baseline), variant = metrics(value);
  return {
    days: days.length, baseline: base, value: variant, paired_days: days.length,
    net_profit_change_eur: Math.round((variant.net_profit_eur - base.net_profit_eur) * 100) / 100,
    roi_change_percentage_points: base.roi_percent == null || variant.roi_percent == null
      ? null : Math.round((variant.roi_percent - base.roi_percent) * 100) / 100,
    hit_rate_change_percentage_points: base.hit_rate_percent == null || variant.hit_rate_percent == null
      ? null : Math.round((variant.hit_rate_percent - base.hit_rate_percent) * 100) / 100,
  };
}

/**
 * Read-only paired chronological experiment. It never writes coupons or bankroll
 * entries. Both strategies use the same verified candidate pool per Brussels day.
 */
export function buildMainValueShadowBacktest(
  input: readonly MainValueHistoricalPick[],
): MainValueShadowBacktest {
  const byDay = new Map<string, Map<string, MainValueHistoricalPick[]>>();
  for (const pick of input) {
    if (!isValidHistoricalPick(pick)) continue;
    const day = brusselsDayKey(pick.kickoff_at);
    if (!day) continue;
    const dayRows = byDay.get(day) ?? new Map<string, MainValueHistoricalPick[]>();
    const fixtureRows = dayRows.get(pick.fixture_key) ?? [];
    fixtureRows.push(pick);
    dayRows.set(pick.fixture_key, fixtureRows);
    byDay.set(day, dayRows);
  }

  const daily: Array<{ day: string; outcome: DailyOutcome }> = [];
  for (const [day, fixtureRows] of [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // First choose one market/selection per fixture independently for each policy.
    const baselinePool: MainValueHistoricalPick[] = [];
    const valuePool: MainValueHistoricalPick[] = [];
    for (const rows of fixtureRows.values()) {
      const eligible = rows.filter((pick) =>
        (pick.probability_percent / 100) * pick.odds - 1 + Number.EPSILON >= 0.03);
      const bestProbability = [...eligible].sort((a, b) =>
        b.probability_percent - a.probability_percent || a.fixture_key.localeCompare(b.fixture_key))[0];
      if (bestProbability) baselinePool.push(bestProbability);
      const bestValue = eligible.filter((pick) => pick.odds >= 1.4).sort((a, b) =>
        ((b.probability_percent / 100) * b.odds) - ((a.probability_percent / 100) * a.odds) ||
        b.probability_percent - a.probability_percent)[0];
      if (bestValue) valuePool.push(bestValue);
    }
    const baseline = baselinePool.sort((a, b) =>
      b.probability_percent - a.probability_percent || a.fixture_key.localeCompare(b.fixture_key)).slice(0, 3);
    const value = valuePool.sort((a, b) =>
      ((b.probability_percent / 100) * b.odds) - ((a.probability_percent / 100) * a.odds) ||
      b.probability_percent - a.probability_percent ||
      a.fixture_key.localeCompare(b.fixture_key)).slice(0, 3);
    if (baseline.length === 3 && value.length === 3) daily.push({ day, outcome: { baseline, value } });
  }

  const splitAt = Math.floor(daily.length * 0.6);
  const validationEnd = splitAt + Math.floor(daily.length * 0.2);
  const developmentDays = daily.slice(0, splitAt).map((row) => row.outcome);
  const validationDays = daily.slice(splitAt, validationEnd).map((row) => row.outcome);
  const holdoutDays = daily.slice(validationEnd).map((row) => row.outcome);
  const development = compareDays(developmentDays);
  const validation = compareDays(validationDays);
  const holdout = compareDays(holdoutDays);
  const reason = daily.length < 30
    ? "Za mało sparowanych dni: wymagane minimum 30 dni, zanim można ocenić wariant."
    : holdout.value.picks < 90
      ? "Holdout ma mniej niż 90 typów wariantu VALUE; nie wolno promować strategii."
      : "To nadal test obserwacyjny; wymagane są dalsze niezależne okna walidacji przed jakąkolwiek zmianą MAIN.";
  return {
    status: daily.length >= 30 ? "ready" : "insufficient_history",
    policy: {
      baseline: "P>65%, EV>=+3%, sort by probability",
      value: "P>65%, EV>=+3%, odds>=1.40, sort by EV",
      stake_eur: 5, picks_per_day: 3, quote_max_age_hours: 6,
    },
    eligible_days: daily.length,
    paired_days: daily.length,
    development, validation, holdout,
    promotion_gate_passed: false,
    promotion_gate_reason: reason,
    note: "Wariant VALUE używa wyłącznie zweryfikowanych rozliczonych prognoz z rzeczywistym, potwierdzonym kursem przedmeczowym z ostatnich 6 godzin przed kickoffem. ROI liczone jest na stałej stawce testowej 5 EUR. To backtest historyczny, nie obietnica przyszłego zysku.",
  };
}
