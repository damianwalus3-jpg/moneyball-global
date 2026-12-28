import { teamNamesMatch } from "./api-football-team-matching";

type Row = Record<string, unknown>;

export interface PropLineTarget {
  id: string;
  owner_id: string;
  country: string;
  competition: string | null;
  home_team: string;
  away_team: string;
  kickoff_at: string;
  status?: string;
}

export interface PropLineSport {
  key: string;
  title?: string;
  active?: boolean;
}

/**
 * Return the live active soccer keys exactly as PropLine publishes them.
 * Diagnostic only: a key is not polled until an exact non-European,
 * non-Egypt country/competition alias is approved in FREE_GLOBAL_SOCCER_SCOPES.
 */
export function listActivePropLineSoccerCatalog(
  sports: PropLineSport[],
): Array<{ key: string; title: string }> {
  const seen = new Set<string>();
  const result: Array<{ key: string; title: string }> = [];
  for (const sport of sports) {
    const key = String(sport.key ?? "").trim().toLowerCase();
    if (
      sport.active === false ||
      !/^soccer_[a-z0-9_]{2,100}$/.test(key) ||
      seen.has(key)
    ) continue;
    seen.add(key);
    result.push({
      key,
      title: String(sport.title ?? key).trim().slice(0, 100) || key,
    });
  }
  return result.sort((left, right) => left.key.localeCompare(right.key)).slice(0, 150);
}

export interface PropLineQuote {
  matchId: string;
  fixtureId: string;
  sportKey: string;
  bookmakerKey: string;
  bookmaker: string;
  marketId: string;
  marketName: string;
  selectionId: string;
  selectionLabel: string;
  mappedMarket: "1X2" | "DOUBLE_CHANCE" | "GOALS";
  selection: string;
  odds: number;
  priceTimestamp: string;
  raw: Row;
}

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

function object(value: unknown): Row | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Row
    : null;
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function normalized(value: unknown): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function countryKey(value: unknown): string {
  const name = normalized(value);
  const aliases: Record<string, string> = {
    us: "united states",
    usa: "united states",
    "united states of america": "united states",
    "brasil": "brazil",
    "saudi": "saudi arabia",
    "uae": "united arab emirates",
    "u a e": "united arab emirates",
    "korea republic": "south korea",
  };
  return aliases[name] ?? name;
}

/**
 * Exact country + competition allow-list for PropLine's published free soccer
 * coverage. Returned keys are The Odds API-compatible aliases supported by
 * PropLine; they are checked against /v1/sports before any odds request.
 */
const FREE_GLOBAL_SOCCER_SCOPES: Array<{
  country: string;
  competitionAliases: string[];
  sportKeys: string[];
}> = [
  {
    country: "united states",
    competitionAliases: ["mls", "major league soccer"],
    sportKeys: ["soccer_mls"],
  },
  {
    country: "brazil",
    competitionAliases: ["brasileirao serie a", "brasileirao", "campeonato brasileiro serie a", "serie a"],
    sportKeys: ["soccer_brasileirao", "soccer_brazil_campeonato", "soccer_brazil_serie_a"],
  },
  {
    country: "brazil",
    competitionAliases: ["brasileirao serie b", "campeonato brasileiro serie b", "serie b"],
    sportKeys: ["soccer_brazil_serie_b"],
  },
  {
    country: "argentina",
    competitionAliases: ["liga profesional", "argentine liga profesional", "primera division", "primera division argentina"],
    sportKeys: ["soccer_argentina_primera", "soccer_argentina_primera_division"],
  },
  {
    country: "saudi arabia",
    competitionAliases: ["saudi pro league", "saudi professional league", "professional league", "pro league"],
    sportKeys: ["soccer_saudi_pro", "soccer_saudi_professional_league", "soccer_saudi_pro_league"],
  },
  {
    country: "japan",
    competitionAliases: ["j1 league", "j league", "j league division 1"],
    sportKeys: ["soccer_japan_j_league", "soccer_japan_j1_league"],
  },
  {
    country: "japan",
    competitionAliases: ["j2 league", "j league division 2"],
    sportKeys: ["soccer_japan_j2_league", "soccer_japan_j2"],
  },
  {
    country: "mexico",
    competitionAliases: ["liga mx", "liga bbva mx", "primera division"],
    sportKeys: ["soccer_liga_mx", "soccer_mexico_ligamx", "soccer_mexico_liga_mx"],
  },
  {
    country: "australia",
    competitionAliases: ["a league", "a league men", "aleague"],
    sportKeys: ["soccer_a_league", "soccer_australia_aleague"],
  },
  // Additional outside-Europe competitions that may be exposed by the live
  // PropLine /sports catalogue. Unknown aliases are ignored; only keys actually
  // returned active by the provider are ever queried.
  {
    country: "libya",
    competitionAliases: ["premier league", "libyan premier league"],
    sportKeys: ["soccer_libya_premier_league", "soccer_libyan_premier_league"],
  },
  {
    country: "jamaica",
    competitionAliases: ["premier league", "jamaica premier league"],
    sportKeys: ["soccer_jamaica_premier_league", "soccer_jamaican_premier_league"],
  },
  {
    country: "morocco",
    competitionAliases: ["botola pro", "botola pro 1", "botola"],
    sportKeys: ["soccer_morocco_botola_pro", "soccer_morocco_botola"],
  },
  {
    country: "bahrain",
    competitionAliases: ["premier league", "bahraini premier league"],
    sportKeys: ["soccer_bahrain_premier_league", "soccer_bahraini_premier_league"],
  },
  {
    country: "south africa",
    competitionAliases: ["premier soccer league", "psl", "betway premiership"],
    sportKeys: ["soccer_south_africa_premier_league", "soccer_south_africa_psl"],
  },
  {
    country: "nigeria",
    competitionAliases: ["premier league", "nigeria premier league", "npfl"],
    sportKeys: ["soccer_nigeria_premier_league", "soccer_nigeria_npfl"],
  },
  {
    country: "iran",
    competitionAliases: ["persian gulf pro league", "iran pro league", "pro league"],
    sportKeys: ["soccer_iran_pro_league", "soccer_iran_persian_gulf_pro_league"],
  },
  {
    country: "iraq",
    competitionAliases: ["stars league", "iraqi stars league"],
    sportKeys: ["soccer_iraq_stars_league"],
  },
  {
    country: "qatar",
    competitionAliases: ["stars league", "qatar stars league"],
    sportKeys: ["soccer_qatar_stars_league"],
  },
  {
    country: "united arab emirates",
    competitionAliases: ["pro league", "uae pro league", "adnoc pro league"],
    sportKeys: ["soccer_uae_pro_league", "soccer_united_arab_emirates_pro_league"],
  },
  {
    country: "china",
    competitionAliases: ["super league", "chinese super league", "csl"],
    sportKeys: ["soccer_china_superleague", "soccer_china_super_league"],
  },
  {
    country: "south korea",
    competitionAliases: ["k league 1", "k league 1 classic", "k league"],
    sportKeys: ["soccer_korea_kleague1", "soccer_south_korea_k_league_1"],
  },
  {
    country: "south america",
    competitionAliases: ["copa libertadores"],
    sportKeys: ["soccer_copa_libertadores"],
  },
  {
    country: "south america",
    competitionAliases: ["copa sudamericana"],
    sportKeys: ["soccer_copa_sudamericana"],
  },
  {
    country: "world",
    competitionAliases: ["copa libertadores"],
    sportKeys: ["soccer_copa_libertadores"],
  },
  {
    country: "world",
    competitionAliases: ["copa sudamericana"],
    sportKeys: ["soccer_copa_sudamericana"],
  },
];

export type PropLineFixtureScope = "global" | "europe";

/**
 * European scopes are a separate allow-list. These are fallback-only quote
 * sources for EUROPA and never affect GLOBAL fixtures or statistics.
 */
const FREE_EUROPE_SOCCER_SCOPES: Array<{
  country: string;
  competitionAliases: string[];
  sportKeys: string[];
}> = [
  // The aliases below are aligned with the live /sports catalogue returned by
  // production on 2026-12-28. Unknown or inactive keys still fail closed.
  { country: "england", competitionAliases: ["premier league", "epl"], sportKeys: ["soccer_epl"] },
  { country: "england", competitionAliases: ["championship", "efl championship"], sportKeys: ["soccer_championship"] },
  { country: "england", competitionAliases: ["league one", "efl league one"], sportKeys: ["soccer_england_league1"] },
  { country: "england", competitionAliases: ["league two", "efl league two"], sportKeys: ["soccer_england_league2"] },
  { country: "england", competitionAliases: ["fa cup", "the fa cup"], sportKeys: ["soccer_fa_cup"] },
  { country: "england", competitionAliases: ["efl cup", "carabao cup", "league cup"], sportKeys: ["soccer_england_efl_cup"] },
  { country: "spain", competitionAliases: ["la liga", "laliga", "primera division"], sportKeys: ["soccer_la_liga"] },
  { country: "spain", competitionAliases: ["segunda division", "la liga 2", "segunda"], sportKeys: ["soccer_spain_segunda_division"] },
  { country: "spain", competitionAliases: ["copa del rey"], sportKeys: ["soccer_spain_copa_del_rey"] },
  { country: "italy", competitionAliases: ["serie a"], sportKeys: ["soccer_serie_a"] },
  { country: "italy", competitionAliases: ["serie b"], sportKeys: ["soccer_italy_serie_b"] },
  { country: "italy", competitionAliases: ["coppa italia"], sportKeys: ["soccer_italy_coppa_italia"] },
  { country: "germany", competitionAliases: ["bundesliga", "1 bundesliga"], sportKeys: ["soccer_bundesliga"] },
  { country: "germany", competitionAliases: ["2 bundesliga"], sportKeys: ["soccer_germany_bundesliga2"] },
  { country: "germany", competitionAliases: ["dfb pokal", "dfb-pokal"], sportKeys: ["soccer_germany_dfb_pokal"] },
  { country: "france", competitionAliases: ["ligue 1"], sportKeys: ["soccer_ligue_1"] },
  { country: "france", competitionAliases: ["coupe de france"], sportKeys: ["soccer_france_coupe_de_france"] },
  { country: "netherlands", competitionAliases: ["eredivisie"], sportKeys: ["soccer_eredivisie"] },
  { country: "netherlands", competitionAliases: ["eerste divisie"], sportKeys: ["soccer_netherlands_eerste_divisie"] },
  { country: "portugal", competitionAliases: ["primeira liga", "liga portugal"], sportKeys: ["soccer_primeira_liga"] },
  { country: "belgium", competitionAliases: ["pro league", "belgian pro league", "jupiler pro league"], sportKeys: ["soccer_belgium_pro_league"] },
  { country: "scotland", competitionAliases: ["premiership", "scottish premiership"], sportKeys: ["soccer_scottish_premiership"] },
  { country: "turkey", competitionAliases: ["super lig", "süper lig", "turkish super lig"], sportKeys: ["soccer_turkey_super_lig"] },
  { country: "turkey", competitionAliases: ["turkish cup", "turkiye kupasi"], sportKeys: ["soccer_turkey_cup"] },
  { country: "greece", competitionAliases: ["super league", "super league greece", "greek super league"], sportKeys: ["soccer_greek_super_league"] },
  { country: "greece", competitionAliases: ["super league 2", "greek super league 2"], sportKeys: ["soccer_greek_super_league_2"] },
  { country: "switzerland", competitionAliases: ["super league", "swiss super league"], sportKeys: ["soccer_swiss_super_league"] },
  { country: "sweden", competitionAliases: ["allsvenskan"], sportKeys: ["soccer_sweden_allsvenskan"] },
  { country: "norway", competitionAliases: ["eliteserien"], sportKeys: ["soccer_eliteserien"] },
  { country: "world", competitionAliases: ["uefa champions league", "champions league"], sportKeys: ["soccer_uefa_champions_league"] },
  { country: "world", competitionAliases: ["uefa europa league", "europa league"], sportKeys: ["soccer_uefa_europa_league"] },
  { country: "world", competitionAliases: ["uefa conference league", "conference league"], sportKeys: ["soccer_uefa_conference_league"] },
  { country: "world", competitionAliases: ["uefa nations league", "nations league"], sportKeys: ["soccer_uefa_nations_league"] },
];

export function propLineSportAliasesForTarget(
  country: unknown,
  competition: unknown,
  fixtureScope: PropLineFixtureScope = "global",
): string[] {
  const normalizedCountry = countryKey(country);
  const normalizedCompetition = normalized(competition);
  const scopes = fixtureScope === "europe" ? FREE_EUROPE_SOCCER_SCOPES : FREE_GLOBAL_SOCCER_SCOPES;
  const match = scopes.find(scope =>
    scope.country === normalizedCountry &&
    scope.competitionAliases.some(alias => normalized(alias) === normalizedCompetition),
  );
  return match ? [...match.sportKeys] : [];
}

export interface PropLineScopeDiagnostic {
  country: string;
  competition: string;
  fixture_count: number;
  reason: "competition_not_mapped" | "sport_not_active";
  candidate_sport_keys: string[];
}

/**
 * Explain why a target league cannot use PropLine without guessing provider keys.
 * A scope is reported only when none of its exact allow-listed aliases is active
 * in the live /sports catalogue returned by PropLine.
 */
export function diagnosePropLineSportCoverage(
  sports: PropLineSport[],
  targets: PropLineTarget[],
  fixtureScope: PropLineFixtureScope = "global",
): PropLineScopeDiagnostic[] {
  const active = new Set(sports
    .filter(sport => sport.active !== false && typeof sport.key === "string")
    .map(sport => sport.key.trim().toLowerCase())
    .filter(Boolean));
  const groups = new Map<string, {
    country: string;
    competition: string;
    fixture_count: number;
  }>();
  for (const target of targets) {
    const country = String(target.country ?? "").trim();
    const competition = String(target.competition ?? "").trim();
    const key = countryKey(country) + "|" + normalized(competition);
    if (!country || !competition) continue;
    const existing = groups.get(key);
    if (existing) existing.fixture_count++;
    else groups.set(key, { country, competition, fixture_count: 1 });
  }
  const diagnostics: PropLineScopeDiagnostic[] = [];
  for (const group of groups.values()) {
    const aliases = propLineSportAliasesForTarget(group.country, group.competition, fixtureScope);
    const activeAliases = aliases.filter(key => active.has(key.toLowerCase()));
    if (activeAliases.length) continue;
    diagnostics.push({
      ...group,
      reason: aliases.length ? "sport_not_active" : "competition_not_mapped",
      candidate_sport_keys: aliases,
    });
  }
  return diagnostics.sort((left, right) =>
    left.country.localeCompare(right.country) ||
    left.competition.localeCompare(right.competition));
}

export function selectPropLineSportKeys(
  sports: PropLineSport[],
  targets: PropLineTarget[],
  fixtureScope: PropLineFixtureScope = "global",
): Map<string, PropLineTarget[]> {
  const active = new Set(sports
    .filter(sport => sport.active !== false && typeof sport.key === "string")
    .map(sport => sport.key.trim().toLowerCase())
    .filter(Boolean));
  const output = new Map<string, PropLineTarget[]>();
  for (const target of targets) {
    for (const key of propLineSportAliasesForTarget(target.country, target.competition, fixtureScope)) {
      if (!active.has(key)) continue;
      const rows = output.get(key) ?? [];
      if (!rows.some(row => row.id === target.id)) rows.push(target);
      output.set(key, rows);
      break;
    }
  }
  return output;
}

export function americanToDecimalOdds(value: unknown): number | null {
  const american = Number(value);
  if (!Number.isFinite(american) || american === 0) return null;
  const decimal = american > 0
    ? 1 + american / 100
    : 1 + 100 / Math.abs(american);
  return Number.isFinite(decimal) && decimal > 1 && decimal <= 1000
    ? Math.round(decimal * 10000) / 10000
    : null;
}

function decimalPrice(outcome: Row): number | null {
  const explicit = Number(outcome["price_decimal"]);
  if (outcome["price_decimal"] != null && Number.isFinite(explicit) && explicit > 1 && explicit <= 1000) {
    return Math.round(explicit * 10000) / 10000;
  }
  return americanToDecimalOdds(outcome["price"]);
}

function selectionForOutcome(
  outcome: Row,
  homeTeam: string,
  awayTeam: string,
): "1" | "X" | "2" | null {
  const side = normalized(outcome["side"]);
  if (side === "home" || side === "1") return "1";
  if (side === "draw" || side === "tie" || side === "x") return "X";
  if (side === "away" || side === "2") return "2";
  const name = String(outcome["name"] ?? "");
  if (teamNamesMatch(name, homeTeam)) return "1";
  if (teamNamesMatch(name, awayTeam)) return "2";
  if (["draw", "tie", "x"].includes(normalized(name))) return "X";
  return null;
}

function doubleChanceSelection(
  outcome: Row,
  homeTeam: string,
  awayTeam: string,
): "1X" | "12" | "X2" | null {
  const side = normalized(outcome["side"]).replace(/\s+/g, "");
  const name = normalized(outcome["name"]);
  const compact = name.replace(/\s+/g, "");
  if (["1x", "homedraw", "drawhome"].includes(side) ||
      ["1x", "homedraw", "drawhome"].includes(compact)) return "1X";
  if (["12", "homeaway", "awayhome"].includes(side) ||
      ["12", "homeaway", "awayhome"].includes(compact)) return "12";
  if (["x2", "drawaway", "awaydraw"].includes(side) ||
      ["x2", "drawaway", "awaydraw"].includes(compact)) return "X2";
  const hasDraw = /\b(draw|tie)\b/.test(name);
  const hasHome = teamNamesMatch(String(outcome["name"] ?? ""), homeTeam) ||
    /\b(home)\b/.test(name);
  const hasAway = teamNamesMatch(String(outcome["name"] ?? ""), awayTeam) ||
    /\b(away)\b/.test(name);
  if (hasHome && hasDraw) return "1X";
  if (hasHome && hasAway) return "12";
  if (hasAway && hasDraw) return "X2";
  return null;
}

function normalizedTotalLine(value: unknown): string | null {
  const point = Number(value);
  if (!Number.isFinite(point) || point < 0.5 || point > 20) return null;
  return String(Math.round(point * 100) / 100);
}

function totalSelection(outcome: Row): "OVER" | "UNDER" | null {
  const side = normalized(outcome["side"]);
  const name = normalized(outcome["name"]);
  if (side === "over" || name === "over") return "OVER";
  if (side === "under" || name === "under") return "UNDER";
  return null;
}

function yesNoSelection(outcome: Row): "BTTS_YES" | "BTTS_NO" | null {
  const side = normalized(outcome["side"]);
  const name = normalized(outcome["name"]);
  if (side === "yes" || name === "yes") return "BTTS_YES";
  if (side === "no" || name === "no") return "BTTS_NO";
  return null;
}

function selectOutcome(
  outcome: Row,
  nowMs: number,
  marketUpdatedAt: number,
): { outcome: Row; odds: number; timestamp: string } | null {
  const timestamp = String(outcome["last_seen_at"] ?? "");
  const seenAt = Date.parse(timestamp);
  if (!Number.isFinite(seenAt) || seenAt > nowMs ||
      nowMs - seenAt > SIX_HOURS_MS || seenAt + 1000 < marketUpdatedAt) return null;
  const odds = decimalPrice(outcome);
  if (odds == null) return null;
  return { outcome, odds, timestamp: new Date(seenAt).toISOString() };
}

function responseEvents(payload: unknown): Row[] {
  if (Array.isArray(payload)) return payload.map(object).filter((row): row is Row => row !== null);
  const root = object(payload);
  if (!root) return [];
  for (const key of ["events", "data", "results"]) {
    if (Array.isArray(root[key])) {
      return (root[key] as unknown[]).map(object).filter((row): row is Row => row !== null);
    }
  }
  return [];
}

function eventCandidates(
  event: Row,
  targets: PropLineTarget[],
  sportKey: string,
  nowMs: number,
): Array<{ target: PropLineTarget; fixtureId: string }> {
  if (event["live"] === true || event["is_outright"] === true) return [];
  const fixtureId = String(event["id"] ?? "").trim();
  const home = String(event["home_team"] ?? "").trim();
  const away = String(event["away_team"] ?? "").trim();
  const kickoffAt = String(event["commence_time"] ?? "");
  const kickoff = Date.parse(kickoffAt);
  if (!fixtureId || !home || !away || !Number.isFinite(kickoff) || kickoff <= nowMs) return [];
  return targets.filter(target => {
    const targetKickoff = Date.parse(target.kickoff_at);
    if (!Number.isFinite(targetKickoff) ||
        Math.abs(targetKickoff - kickoff) > FOUR_HOURS_MS) return false;
    const orderedMatch =
      teamNamesMatch(target.home_team, home) &&
      teamNamesMatch(target.away_team, away);
    const reversedMatch =
      teamNamesMatch(target.home_team, away) &&
      teamNamesMatch(target.away_team, home);
    // Fuzzy names may occasionally match both orientations; ambiguity fails closed.
    return orderedMatch && !reversedMatch;
  }).map(target => ({ target, fixtureId }));
}

/**
 * Parse one bulk PropLine board into exact, timestamped market selections.
 * Accept only traditional sportsbooks and complete outcome sets: 1X2 and
 * Double Chance triples, plus game-total and BTTS pairs. Team totals are
 * deliberately excluded from the game-total market.
 */
export function parsePropLineBulkOdds(
  payload: unknown,
  targets: PropLineTarget[],
  sportKey: string,
  nowMs = Date.now(),
): PropLineQuote[] {
  const events = responseEvents(payload);
  const candidatesByEvent = new Map<Row, Array<{ target: PropLineTarget; fixtureId: string }>>();
  const targetsPerFixture = new Map<string, Set<string>>();
  const providerEventsPerFixture = new Map<string, Set<Row>>();
  const fixturesPerTarget = new Map<string, Set<string>>();
  for (const event of events) {
    const candidates = eventCandidates(event, targets, sportKey, nowMs);
    candidatesByEvent.set(event, candidates);
    for (const candidate of candidates) {
      const byFixture = targetsPerFixture.get(candidate.fixtureId) ?? new Set<string>();
      byFixture.add(candidate.target.id);
      targetsPerFixture.set(candidate.fixtureId, byFixture);
      const eventRows = providerEventsPerFixture.get(candidate.fixtureId) ?? new Set<Row>();
      eventRows.add(event);
      providerEventsPerFixture.set(candidate.fixtureId, eventRows);
      const byTarget = fixturesPerTarget.get(candidate.target.id) ?? new Set<string>();
      byTarget.add(candidate.fixtureId);
      fixturesPerTarget.set(candidate.target.id, byTarget);
    }
  }

  // Bind the owner target to the exact event object that passed matching.
  // Never reuse a target lookup by fixture ID alone: duplicate/reversed event
  // objects can otherwise inherit a valid sibling event's match assignment.
  const targetByEvent = new Map<Row, PropLineTarget>();
  for (const [event, candidates] of candidatesByEvent) {
    if (candidates.length !== 1) continue;
    const candidate = candidates[0]!;
    if (targetsPerFixture.get(candidate.fixtureId)?.size !== 1 ||
        providerEventsPerFixture.get(candidate.fixtureId)?.size !== 1 ||
        fixturesPerTarget.get(candidate.target.id)?.size !== 1) continue;
    targetByEvent.set(event, candidate.target);
  }

  // Traditional sportsbooks only: exclude DFS, exchanges, prediction markets,
  // copy-books and sweepstakes entries.
  const traditionalSportsbooks = new Set([
    "admiralbet", "admiralbet_de", "ballybet", "bet105", "bet365", "bet9ja", "bet99",
    "betathome", "betclic", "betclic_pt", "betmgm", "betonlineag", "betparx",
    "betr_au", "betrivers", "betus", "betway_za", "betika", "betpoint",
    "bovada", "caesars", "codere", "coderemx", "danskespil", "draftkings",
    "eplay24", "eurobet", "fanatics", "fanduel", "fortuna_cz", "fortuna_pl",
    "genybet", "germania", "hardrock", "heritage", "hollywoodbets",
    "jazzsports", "jouezsport", "ladbrokes", "ladbrokes_be", "livescorebet",
    "lottomatica", "lowvig", "lvbet", "marcaapuestas", "maxbet", "merkurbets",
    "meridianbet", "merkurxbet", "miseojeu", "mozzart", "napoleon", "netbet_ro",
    "norsktipping", "novibet", "olybet", "onexbet", "paddypower", "palmerbet",
    "pamestoixima", "pinnacle", "placard", "playalberta", "playnow", "playup",
    "pmu", "psk", "sazka", "sbobet", "snai", "soccerbet", "solverde",
    "sportium", "sportna", "sportpesa", "sportybet_ng", "starsports", "sts",
    "stoiximan", "strendus", "superbet_pl", "superbet_ro", "supabets",
    "supersport", "synot", "tab_au", "teapuesto", "thescorebet", "tipico",
    "tipp3", "tippmix", "toto", "tonybet", "totalbet", "unibet", "veikkaus",
    "williamhill_it", "winamax", "winmasters", "wplay", "youwager",
  ]);
  const output: PropLineQuote[] = [];
  const expectedSelections: Record<string, string[]> = {
    h2h: ["1", "X", "2"],
    double_chance: ["1X", "12", "X2"],
    both_teams_to_score: ["BTTS_YES", "BTTS_NO"],
  };

  for (const event of events) {
    const fixtureId = String(event["id"] ?? "").trim();
    const target = targetByEvent.get(event);
    if (!fixtureId || !target) continue;
    const eventHome = String(event["home_team"] ?? "").trim();
    const eventAway = String(event["away_team"] ?? "").trim();
    const bookmakers = list(event["bookmakers"]).map(object)
      .filter((row): row is Row => row !== null);

    for (const bookmaker of bookmakers) {
      const bookmakerKey = String(bookmaker["key"] ?? "").trim().toLowerCase();
      const bookmakerName = String(bookmaker["title"] ?? bookmaker["key"] ?? "").trim();
      if (!bookmakerKey || !bookmakerName || !traditionalSportsbooks.has(bookmakerKey)) continue;
      const markets = list(bookmaker["markets"]).map(object)
        .filter((row): row is Row => row !== null);

      for (const market of markets) {
        const marketKey = String(market["key"] ?? "").trim().toLowerCase();
        if (!["h2h", "double_chance", "totals", "both_teams_to_score"].includes(marketKey)) continue;
        if (market["suspended_at"] != null && String(market["suspended_at"]).trim()) continue;
        // The totals key also carries team totals; only team=null is a game total.
        if (marketKey === "totals" && market["team"] != null && String(market["team"]).trim()) continue;
        const marketUpdatedAt = Date.parse(String(market["last_update"] ?? ""));
        if (!Number.isFinite(marketUpdatedAt) || marketUpdatedAt > nowMs ||
            nowMs - marketUpdatedAt > SIX_HOURS_MS) continue;

        const outcomes = list(market["outcomes"]).map(object)
          .filter((row): row is Row => row !== null);

        // A provider can return several points (1.5, 2.5, 3.5...) inside one
        // totals market object. Validate each whole-match line independently
        // so an incomplete 2.5 line cannot hide a valid 1.5 Over/Under pair.
        if (marketKey === "totals") {
          const lineValues = [...new Set(outcomes
            .map(outcome => normalizedTotalLine(outcome["point"]))
            .filter((value): value is string => value !== null))].sort((a, b) => Number(a) - Number(b));
          for (const line of lineValues) {
            const lineSelected = new Map<string, { outcome: Row; odds: number; timestamp: string }>();
            for (const outcome of outcomes.filter(row => normalizedTotalLine(row["point"]) === line)) {
              const selection = totalSelection(outcome);
              if (!selection || lineSelected.has(selection)) continue;
              const candidate = selectOutcome(outcome, nowMs, marketUpdatedAt);
              if (candidate) lineSelected.set(selection, candidate);
            }
            if (lineSelected.size !== 2 || !lineSelected.has("OVER") || !lineSelected.has("UNDER")) continue;
            const times = [...lineSelected.values()].map(item => Date.parse(item.timestamp));
            if (Math.max(...times) - Math.min(...times) > ONE_HOUR_MS) continue;
            const lineMarketId = "totals_" + line.replace(".", "_");
            for (const side of ["OVER", "UNDER"] as const) {
              const item = lineSelected.get(side)!;
              const mappedSelection = side + "_" + line;
              output.push({
                matchId: target.id,
                fixtureId,
                sportKey,
                bookmakerKey,
                bookmaker: bookmakerName,
                marketId: lineMarketId,
                marketName: "Total Goals " + line,
                selectionId: mappedSelection,
                selectionLabel: String(item.outcome["name"] ?? mappedSelection),
                mappedMarket: "GOALS",
                selection: mappedSelection,
                odds: item.odds,
                priceTimestamp: item.timestamp,
                raw: {
                  event_id: fixtureId,
                  sport_key: sportKey,
                  commence_time: event["commence_time"] ?? null,
                  home_team: eventHome,
                  away_team: eventAway,
                  live: event["live"] ?? false,
                  bookmaker_key: bookmakerKey,
                  bookmaker_title: bookmakerName,
                  market_key: marketKey,
                  market_id: lineMarketId,
                  market_name: "Total Goals " + line,
                  team: null,
                  line,
                  market_last_update: market["last_update"] ?? null,
                  outcome: {
                    name: item.outcome["name"] ?? null,
                    side: item.outcome["side"] ?? null,
                    point: item.outcome["point"] ?? null,
                    american_price: item.outcome["price"] ?? null,
                    decimal_price: item.outcome["price_decimal"] ?? null,
                    last_seen_at: item.outcome["last_seen_at"] ?? null,
                    last_change_at: item.outcome["last_change_at"] ?? null,
                    book_updated_at: item.outcome["book_updated_at"] ?? null,
                  },
                },
              });
            }
          }
          continue;
        }

        const selected = new Map<string, { outcome: Row; odds: number; timestamp: string }>();
        let mappedMarket: PropLineQuote["mappedMarket"];
        let marketId = marketKey;
        let marketName = "Match Winner";

        if (marketKey === "h2h") {
          mappedMarket = "1X2";
          marketName = "Match Winner";
          for (const outcome of outcomes) {
            const selection = selectionForOutcome(outcome, eventHome, eventAway);
            if (!selection || selected.has(selection)) continue;
            const candidate = selectOutcome(outcome, nowMs, marketUpdatedAt);
            if (candidate) selected.set(selection, candidate);
          }
        } else if (marketKey === "double_chance") {
          mappedMarket = "DOUBLE_CHANCE";
          marketName = "Double Chance";
          for (const outcome of outcomes) {
            const selection = doubleChanceSelection(outcome, eventHome, eventAway);
            if (!selection || selected.has(selection)) continue;
            const candidate = selectOutcome(outcome, nowMs, marketUpdatedAt);
            if (candidate) selected.set(selection, candidate);
          }
        } else if (marketKey === "both_teams_to_score") {
          mappedMarket = "GOALS";
          marketName = "Both Teams to Score";
          for (const outcome of outcomes) {
            const selection = yesNoSelection(outcome);
            if (!selection || selected.has(selection)) continue;
            const candidate = selectOutcome(outcome, nowMs, marketUpdatedAt);
            if (candidate) selected.set(selection, candidate);
          }
        } else {
          mappedMarket = "GOALS";
          const lineValues = [...new Set(outcomes
            .map(outcome => normalizedTotalLine(outcome["point"]))
            .filter((value): value is string => value !== null))];
          if (lineValues.length !== 1) continue;
          const line = lineValues[0]!;
          marketId = "totals_" + line.replace(".", "_");
          marketName = "Total Goals " + line;
          for (const outcome of outcomes) {
            const side = totalSelection(outcome);
            if (!side || selected.has(side)) continue;
            const candidate = selectOutcome(outcome, nowMs, marketUpdatedAt);
            if (candidate) selected.set(side, candidate);
          }
        }

        const required = marketKey === "totals" ? ["OVER", "UNDER"] : expectedSelections[marketKey] ?? [];
        if (!required.length || selected.size !== required.length ||
            !required.every(key => selected.has(key))) continue;
        const times = [...selected.values()].map(item => Date.parse(item.timestamp));
        if (Math.max(...times) - Math.min(...times) > ONE_HOUR_MS) continue;

        const totalLine = marketKey === "totals"
          ? normalizedTotalLine(outcomes[0]?.["point"])
          : null;
        if (marketKey === "totals" && !totalLine) continue;
        for (const selection of required) {
          const item = selected.get(selection)!;
          const outcome = item.outcome;
          const mappedSelection = marketKey === "totals"
            ? selection + "_" + totalLine
            : selection;
          output.push({
            matchId: target.id,
            fixtureId,
            sportKey,
            bookmakerKey,
            bookmaker: bookmakerName,
            marketId,
            marketName,
            selectionId: mappedSelection,
            selectionLabel: String(outcome["name"] ?? mappedSelection),
            mappedMarket,
            selection: mappedSelection,
            odds: item.odds,
            priceTimestamp: item.timestamp,
            raw: {
              event_id: fixtureId,
              sport_key: sportKey,
              commence_time: event["commence_time"] ?? null,
              home_team: eventHome,
              away_team: eventAway,
              live: event["live"] ?? false,
              bookmaker_key: bookmakerKey,
              bookmaker_title: bookmakerName,
              market_key: marketKey,
              market_id: marketId,
              market_name: marketName,
              team: market["team"] ?? null,
              line: totalLine,
              market_last_update: market["last_update"] ?? null,
              outcome: {
                name: outcome["name"] ?? null,
                side: outcome["side"] ?? null,
                point: outcome["point"] ?? null,
                american_price: outcome["price"] ?? null,
                decimal_price: outcome["price_decimal"] ?? null,
                last_seen_at: outcome["last_seen_at"] ?? null,
                last_change_at: outcome["last_change_at"] ?? null,
                book_updated_at: outcome["book_updated_at"] ?? null,
              },
            },
          });
        }
      }
    }
  }
  return output;
}
