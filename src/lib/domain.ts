import type {
  BankrollTransaction,
  CouponLeg,
  Match,
  Outcome,
  Selection,
  Market,
  Prediction,
  Settlement,
  CouponStatus,
  TransactionType,
} from "./types";
import { brusselsDayKey, GLOBAL_FIXTURE_WINDOW_DAYS, isFutureBrusselsKickoffWithinDays } from "./time";
import { hasMinimumEuropeanTeamHistory } from "./european-history-policy";
import { FIXED_STAKE_EUR } from "../../supabase/functions/_shared/moneyball-stake.ts";
export { FIXED_STAKE_EUR };
import { isEligibleApiFootballGlobalTargetCompetition, isEligibleApiFootballSeniorCompetition, isEligibleDomesticSeniorLeague } from "../../supabase/functions/_shared/domestic-league-scope.ts";
import { isExcludedSeniorTeam, isWomensTeam } from "../../supabase/functions/_shared/team-normalization.ts";
import { isFreshConfirmedManualQuote, isFreshConfirmedProviderQuote } from "../../supabase/functions/_shared/provider-odds-validation.ts";

export const COUPON_SIZE = 3;
export const CANDIDATE_MIN_PROBABILITY = 65;
export const ACTIVE_MODEL_VERSION = "MONEYBALL GLOBAL 3.8";

export type AutomaticCouponType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";

export interface AutomaticCouponGenerationCounts {
  main: number;
  mega: number;
  jackpot: number;
  tadzia: number;
}

/**
 * Reserve strict, high-confidence JACKPOT candidates before MEGA consumes
 * remaining fixtures. MAIN stays first; MEGA receives the residual pool.
 */
export function buildAutomaticCouponGenerationGroups(
  counts: AutomaticCouponGenerationCounts,
): Array<{ type: AutomaticCouponType; count: number }> {
  const values: Array<{ type: AutomaticCouponType; count: number }> = [
    { type: "MAIN", count: counts.main },
    { type: "JACKPOT", count: counts.jackpot },
    { type: "MEGA", count: counts.mega },
    { type: "TADZIA", count: counts.tadzia },
  ];
  return values.flatMap(({ type, count }) => {
    if (!Number.isFinite(count)) return [];
    const safeCount = Math.max(0, Math.floor(count));
    return safeCount > 0 ? [{ type, count: safeCount }] : [];
  });
}


/**
 * Some validation failures are specific to one coupon type and must not
 * poison the shared candidate pool for later, less restrictive groups.
 * MAIN's 1.40 floor does not apply to MEGA; JACKPOT's P>=75% and EV>=5%
 * gates do not apply to MEGA/TADZIA's respective candidate selection.
 */
export function isCouponRejectionGroupSpecific(
  couponType: AutomaticCouponType,
  rejectionCode: string,
): boolean {
  if (couponType === "MAIN") return rejectionCode === "MAIN_ODDS_BELOW_MINIMUM";
  if (couponType === "JACKPOT") {
    return rejectionCode === "JACKPOT_PROBABILITY_TOO_LOW" || rejectionCode === "EXPECTED_VALUE_TOO_LOW";
  }
  if (couponType === "TADZIA") return rejectionCode === "EXPECTED_VALUE_TOO_LOW";
  return false;
}

export function dailyCouponRequestId(dateKey: string, couponType: AutomaticCouponType): string {
  const compactDate = dateKey.replace(/-/g, "");
  if (!/^\d{8}$/.test(compactDate)) throw new Error("Nieprawidłowa data klucza kuponu.");
  const suffix = couponType === "MAIN" ? "0001" : couponType === "MEGA" ? "0002" : couponType === "JACKPOT" ? "0003" : "0004";
  return "00000000-0000-4000-8000-" + compactDate + suffix;
}

/** Separate idempotency namespace for the expanded six-coupon daily package. */
export function dailyCouponPackageRequestId(
  dateKey: string,
  couponType: AutomaticCouponType,
  batchIndex = 0,
  scope: "europe" | "global" = "europe",
): string {
  const compactDate = dateKey.replace(/-/g, "");
  if (!/^\d{8}$/.test(compactDate)) throw new Error("Nieprawidłowa data klucza kuponu.");
  if (!Number.isInteger(batchIndex) || batchIndex < 0 || batchIndex > 98) {
    throw new Error("Nieprawidłowy numer częściowej paczki kuponów.");
  }
  // Keep the original day/type IDs for the first batch. Later batches use
  // the middle two digits as a sequence, while the final digit remains
  // the coupon type, so all four daily namespaces stay collision-free.
  const typeCode = couponType === "MAIN" ? "1" : couponType === "MEGA" ? "2" : couponType === "JACKPOT" ? "3" : "4";
  const scopeCode = scope === "global" ? "2" : "1";
  const suffix = scopeCode + String(batchIndex).padStart(2, "0") + typeCode;
  return "00000000-0000-4000-8000-" + compactDate + suffix;
}

/** GLOBAL coupon writes stay closed until owner-verified G3, live-odds G4 and settlement G6 pass independently. */
export const GLOBAL_COUPON_GENERATION_ENABLED = false;

export const MIN_COUPON_EXPECTED_VALUE = 0.03;
export const MIN_MAIN_SINGLE_ODDS = 1.4;
export const JACKPOT_MIN_LEG_PROBABILITY = 80;
export const JACKPOT_MIN_EXPECTED_VALUE = 0.05;
export const JACKPOT_MIN_LEGS = 3;
export const JACKPOT_MAX_LEGS = 20;

export function hasMinimumJackpotLegProbability(probability: number | null | undefined): boolean {
  const value = Number(probability);
  return probability != null && Number.isFinite(value) && value >= JACKPOT_MIN_LEG_PROBABILITY && value <= 100;
}

export function hasMinimumMainSingleOdds(odds: number | null | undefined): boolean {
  const value = Number(odds);
  return odds != null && Number.isFinite(value) && value + Number.EPSILON >= MIN_MAIN_SINGLE_ODDS;
}

export function hasMinimumCouponExpectedValue(
  prediction: Pick<Prediction, "probability" | "odds">,
  minimum = MIN_COUPON_EXPECTED_VALUE,
): boolean {
  const probability = Number(prediction.probability);
  const odds = Number(prediction.odds);
  if (prediction.probability == null || prediction.odds == null ||
      !Number.isFinite(probability) || !Number.isFinite(odds) ||
      probability <= 0 || probability > 100 || odds <= 1 ||
      !Number.isFinite(minimum) || minimum < 0) return false;
  return (probability / 100) * odds - 1 + Number.EPSILON >= minimum;
}

export function isActivePredictionVersion(version: string | null | undefined): boolean {
  return version === ACTIVE_MODEL_VERSION || (version ?? "").startsWith("MANUAL") || (version ?? "").startsWith("MONEYBALL D1 POISSON");
}

/** Keep the coupon candidate pool isolated by model mode.
 * GLOBAL forecasts have their own D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA
 * model version and are intentionally not part of the active EUROPA version.
 */
export function isActiveCouponGenerationModelVersion(
  version: string | null | undefined,
  scope: "europe" | "global",
): boolean {
  const normalized = String(version ?? "").trim().toUpperCase();
  if (scope === "global") return normalized.includes("GLOBAL_BETA");
  return isActivePredictionVersion(version) && !normalized.includes("GLOBAL_BETA");
}

export const PICKS: Record<Market, Selection[]> = {
  "1X2": ["1", "X", "2"],
  DOUBLE_CHANCE: ["1X", "X2", "12"],
  GOALS: ["BTTS_YES", "BTTS_NO", "OVER_1.5", "UNDER_1.5", "OVER_2.5", "UNDER_2.5", "OVER_3.5", "UNDER_3.5"],
};

export const PICK_LABELS: Record<Selection, string> = {
  "1": "1 · gospodarze",
  X: "X · remis",
  "2": "2 · goście",
  "1X": "1X · gospodarze lub remis",
  X2: "X2 · remis lub goście",
  "12": "12 · bez remisu",
  BTTS_YES: "BTTS TAK · obie strzelą",
  BTTS_NO: "BTTS NIE · nie obie strzelą",
  "OVER_1.5": "Powyżej 1,5 gola",
  "UNDER_1.5": "Poniżej 1,5 gola",
  "OVER_2.5": "Powyżej 2,5 gola",
  "UNDER_2.5": "Poniżej 2,5 gola",
  "OVER_3.5": "Powyżej 3,5 gola",
  "UNDER_3.5": "Poniżej 3,5 gola",
};

export const MARKET_LABELS: Record<Market, string> = {
  "1X2": "1X2",
  DOUBLE_CHANCE: "Double Chance",
  GOALS: "Gole / BTTS",
};

export const SETTLEMENT_LABELS: Record<Settlement, string> = {
  pending: "Oczekuje",
  won: "Wygrany",
  lost: "Przegrany",
  void: "Zwrot",
};

export const MATCH_STATUS_LABELS: Record<string, string> = {
  scheduled: "Zaplanowany",
  live: "W trakcie",
  finished: "Zakończony",
  postponed: "Przełożony",
  cancelled: "Odwołany",
  unknown: "Nieznany",
};

export const TX_LABELS: Record<TransactionType, string> = {
  deposit: "Wpłata",
  withdrawal: "Wypłata z konta",
  stake: "Stawka kuponu",
  return: "Zwrot / wygrana",
  adjustment: "Korekta (±)",
};

export function isValidPick(market: Market | null | undefined, selection: string | null | undefined): selection is Selection {
  if (typeof market !== "string" || typeof selection !== "string") return false;
  const allowed = PICKS[market as Market];
  return Array.isArray(allowed) && (allowed as string[]).includes(selection);
}

export function outcomeFromScore(home: number, away: number): Outcome {
  if (home > away) return "1";
  if (home < away) return "2";
  return "X";
}

export function settlePick(market: Market, selection: Selection, outcome: Outcome): "won" | "lost" {
  if (market === "GOALS") throw new Error("Rynek GOALS wymaga dokładnego wyniku bramkowego.");
  if (market === "1X2") return selection === outcome ? "won" : "lost";
  if (selection === "1X") return outcome === "1" || outcome === "X" ? "won" : "lost";
  if (selection === "X2") return outcome === "X" || outcome === "2" ? "won" : "lost";
  return outcome === "1" || outcome === "2" ? "won" : "lost";
}

export function settleGoalsPick(selection: Selection, home: number, away: number): "won" | "lost" {
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0)
    throw new Error("Wynik bramkowy musi zawierać nieujemne liczby całkowite.");
  const total = home + away;
  switch (selection) {
    case "BTTS_YES": return home > 0 && away > 0 ? "won" : "lost";
    case "BTTS_NO": return home === 0 || away === 0 ? "won" : "lost";
    case "OVER_1.5": return total >= 2 ? "won" : "lost";
    case "UNDER_1.5": return total <= 1 ? "won" : "lost";
    case "OVER_2.5": return total >= 3 ? "won" : "lost";
    case "UNDER_2.5": return total <= 2 ? "won" : "lost";
    case "OVER_3.5": return total >= 4 ? "won" : "lost";
    case "UNDER_3.5": return total <= 3 ? "won" : "lost";
    default: throw new Error("Nieprawidłowy typ rynku GOALS.");
  }
}

export function couponStatus(legs: (Settlement | null | undefined)[], allowVariableLegCount = false): Settlement {
  const validStandardCount = legs.length === 1 || legs.length === COUPON_SIZE;
  const validVariableCount = allowVariableLegCount && legs.length >= JACKPOT_MIN_LEGS && legs.length <= JACKPOT_MAX_LEGS;
  if (!validStandardCount && !validVariableCount) return "pending";
  const statuses = legs.map((status) => status ?? "pending");
  if (statuses.includes("lost")) return "lost";
  if (statuses.includes("pending")) return "pending";
  if (statuses.every((status) => status === "void")) return "void";
  return "won";
}

export function totalOdds(odds: (number | null | undefined)[]): number | null {
  if (odds.length < 1 || odds.length > JACKPOT_MAX_LEGS || odds.some((odd) => odd == null || !Number.isFinite(Number(odd)) || Number(odd) <= 1))
    return null;
  const total = odds.reduce<number>((acc, odd) => acc * Number(odd), 1);
  return Math.round(total * 1000) / 1000;
}

/** Void legs are treated as 1.00 when calculating the final coupon price. */
export function effectiveOdds(legs: Pick<CouponLeg, "odds" | "status">[]): number | null {
  if (legs.length < 1 || legs.length > JACKPOT_MAX_LEGS) return null;
  const activeOdds = legs.filter((leg) => leg.status !== "void").map((leg) => leg.odds);
  if (activeOdds.length === 0) return 1;
  if (activeOdds.some((odd) => odd == null || Number(odd) <= 1)) return null;
  return Math.round(activeOdds.reduce<number>((acc, odd) => acc * Number(odd), 1) * 1000) / 1000;
}

export function combinedProbability(probabilities: (number | null | undefined)[]): number | null {
  if (probabilities.length < 1 || probabilities.length > JACKPOT_MAX_LEGS || probabilities.some((p) => p == null || Number(p) < 0 || Number(p) > 100))
    return null;
  const result = probabilities.reduce<number>((acc, probability) => acc * (Number(probability) / 100), 1) * 100;
  return Math.round(result * 100) / 100;
}

export function impliedProbability(odds: number | null | undefined): number | null {
  if (odds == null || !Number.isFinite(Number(odds)) || Number(odds) <= 1) return null;
  return Math.round((100 / Number(odds)) * 100) / 100;
}

// Geographic Europe follows the UN Statistics Division M49 regional classification,
// not UEFA membership. This intentionally excludes Western/Central Asian countries
// (including Israel, Cyprus, Armenia, Azerbaijan, Georgia, Kazakhstan and Türkiye).
// Albania is in Southern Europe and must remain eligible.
const EUROPEAN_COUNTRIES = new Set([
  "albania","andorra","austria","belarus","belgium","bosnia","bosnia and herzegovina","bosnia herzegovina","aland islands","guernsey","jersey","svalbard and jan mayen","holy see","vatican city","great britain",
  "bulgaria","croatia","czechia","czech republic","denmark","england","estonia","faroe islands",
  "finland","france","germany","gibraltar","greece","guernsey","hungary","iceland","ireland","republic of ireland","isle of man",
  "italy","kosovo","latvia","liechtenstein","lithuania","luxembourg","malta","moldova","monaco",
  "montenegro","netherlands","macedonia","north macedonia","northern ireland","norway","poland","portugal","romania",
  "russia","san marino","scotland","serbia","slovakia","slovenia","spain","sweden","switzerland",
  "ukraine","wales","united kingdom","united kingdom of great britain and northern ireland","svalbard and jan mayen islands","uk","gb","ala","ggy","imn","jey","sjm","vat","alb","and","aut","blr","bel","bih","bgr","bul","hrv","mco",
  "cro","cze","dnk","eng","est","fro","fin","fra","deu","ger","gib","grc","gre","hun","isl",
  "irl","ita","kos","lva","lie","ltu","lux","mlt","mda","mne","nld","mkd","nir","nor","pol","prt",
  "por","rou","rus","smr","sco","srb","svk","svn","esp","swe","che","sui","ukr","wal","gbr"
]);

/** OpenMatchday catalogue filter: tiers 1/2 only. Other sources use isEuropeanDomesticLeague. */
export function isEuropeanTopTwoLeague(country: string | null | undefined, competition: string | null | undefined): boolean {
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const c = normalize(String(country ?? ""));
  const league = normalize(String(competition ?? ""));
  if (!league) return false;
  // OpenMatchday uses ENG_1/ENG_2 for the two English professional tiers; ENG_3+ are out of scope even if the slug contains 'Premier League'.
  if ((c === "england" || c === "eng") && /^eng (?:[3-9]|[1-9][0-9]+)\b/.test(league)) return false;
  // Exact provider labels for country-specific top-tier competitions.
  if ((c === "croatia" && league === "hnl") || (c === "san marino" && league === "campionato")) return true;
  // Country-specific third-tier labels that otherwise match generic aliases.
  if ((["scotland", "sco"].includes(c) && /\b(lowland league|highland league)\b/.test(league))
    || (["turkey", "turkiye", "tur"].includes(c) && /\b2 lig\b/.test(league))
    || (["denmark", "dnk", "norway", "nor", "belarus", "blr"].includes(c) && /\b2 division\b/.test(league))
    || (["denmark", "dnk"].includes(c) && /\b2nd division\b/.test(league))
    || (["russia", "rus", "belarus", "blr"].includes(c) && /\bsecond league\b/.test(league))
    || (["spain", "esp"].includes(c) && /\b(primera division rfef|segunda division rfef)\b/.test(league))
    || (["switzerland", "sui", "che"].includes(c) && /\b1 liga (promotion|classic)\b/.test(league))
    || (["sweden", "swe"].includes(c) && /\bdivision [12]\b/.test(league))
    || (["albania", "alb"].includes(c) && /\b2nd division\b/.test(league))
    || (["croatia", "cro"].includes(c) && /\bsecond nl\b/.test(league))
    || (["estonia", "est"].includes(c) && /\besiliiga b\b/.test(league))
    || (["greece", "gre", "grc"].includes(c) && /\bfootball league\b/.test(league))
    || (["poland", "pol"].includes(c) && /\b(ii|2) liga\b/.test(league))) return false;
  if (/\bserie c\b|\bserie d\b|\blega pro\b|\bserie c1\b|\bserie c2\b/.test(league)) return false;
  if (/\bleague one\b|\bleague two\b|\bleague three\b/.test(league)) return false;
  if (/\b(uefa|nations league|champions league|europa league|conference league|world cup|international|national [2-5]|rfef|cup|copa|trophy|play ?offs?)\b/.test(league)) return false;
  if (!EUROPEAN_COUNTRIES.has(c)) return false;
  if (/\b(premier league 2|pl2|professional development league|u(?:15|16|17|18|19|20|21|23)|under ?(?:15|16|17|18|19|20|21|23)|youth|juniors?|academy|juvenil|jugend|reserves?|b team|cup|copa|trophy|play ?offs?|women|woman|female|frauen|damen|feminine|femminile|femenina|ladies|girls|damallsvenskan|wsl|liga f|summer series)\b/.test(league)) return false;
  if (/\bdruha liga\b|\b(3|4|5|6|7|8|9|iii|iv|v|vi)\s*\.?\s*(liga|league|division|div|bundesliga|serie|snl|hnl|federal|federation)\b|\b(third|fourth|fifth|regional|regionalliga|oberliga|national league north|national league south|non league|non-league)\b/.test(league)) return false;
  return /\b(?:premier league|premiership|championship|super league 2|super league|superliga|super lig|pro league|jupiler pro league|challenger pro league|bundesliga|austrian 2 liga|2 liga|ligue 1|ligue 2|serie a|serie b|la liga|laliga|primera division|segunda division|segunda liga|segunda divisao|liga portugal 2|liga portugal|eredivisie|eerste divisie|keuken kampioen divisie|primeira liga|ekstraklasa|i liga|1 lig|2 lig|1 liga|2 liga|liga i|liga ii|liga 1|liga 2|liga e pare|prva liga|first league|second league|fnl|first division|second division|division 1|division 2|div 1|div 2|1st division|2nd division|1st league|2nd league|a lyga|1 lyga|i lyga|1 snl|virsliga|meistriliiga|esiliiga|veikkausliiga|ykkosliiga|allsvenskan|superettan|eliteserien|obos ligaen|1 divisjon|premier division|league of ireland premier|league of ireland first|scottish championship|challenge league|tff first league|national football league|football league|nb i|nb ii|nemzeti bajnoksag i|nemzeti bajnoksag ii|kategoria superiore|kategoria e pare|premyer liqa|i liqa|1 deild|cymru premier|cymru north|cymru south|erovnuli liga|e rovnuli liga|erovnuli liga 2|first nl|prva nl|2 snl|persha liga|first professional football league|second professional football league|bulgarian second league|first division a|first division b|1 division|2 division|divizia nationala|divizia a|1a divisio|2a divisio|primera divisio|segunda divisio|albanian superliga|armenian premier league|belarusian premier league|belarusian first league|premijer liga|first professional league|meistaradeildin|besta deild|urvalsdeild|national division|super liga|super liga 2|super liga Srbije|superliga kosovo|campionato sammarinese|2 mfl|vtora mfl|prva makedonska|super league greece|super liga romania|liga 1 romania|liga 2 romania|montenegro first league|azerbaijan premier league|premyer liqasi|super league albania|lliga multisegur assegurances|lliga grup pirineu|abissnet superiore|bgl ligue|promotion d honneur|albi mall superliga|vbet malta premier league|malta premier league|czech liga|vysshaya liga|pervaya liga|birinci dasta|birinci liqa|azerbaijan first division|azerbaijan first league|liga leumit|ligat haal|ligat ha al|israeli national league|kazakhstan first division|kazakhstan first league|qazaqstan first league|division d honneur|luxembourg division of honour|division of honour|moldovan super liga|moldova liga 1|liga 1 moldova|liga 7777|ligat winner|winner league|meistaradeildin|meistara deildin|lengjudeild karla|1 deild menn|montenegrin second league|second league montenegro|meridianbet 1 cfl|prva mfl|first mfl|wwin liga bih|wwin liga bosne i hercegovine|first league federation of bih|first league of the federation of bih|first league of republika srpska|prva liga federacije bih|prva liga republike srpska|prva liga republike srpske|efbet liga|efbet league|toplyga|cyprus second division|cypriot second division|cyprus league b|league b cyprus|1 deild karla|league of ireland first division|league of ireland premier division|nifl championship|nifl premiership|gibraltar football league|gibraltar second division|malta challenge league|challenge league malta|premier league malta|superliga e shqiperise|armenian first league|bosnian premier league|premijer liga bih|croatian first football league|first football league croatia|prva nogometna liga|czech first league|chance liga|dansk superliga|superligaen|danish 1st division|danish first division|finnish first division|greek super league|premier division ireland|island premier league|israeli premier league|lithuanian a lyga|lithuanian i lyga|latvian higher league|latvian first league|maltese premier league|maltese challenge league|norwegian first division|serbian super liga|slovak first football league|nike liga|prva slovenska nogometna liga|druga slovenska nogometna liga|swiss super league|swiss challenge league|turkish first league|ukrainian premier league|welsh premier league)\b/.test(league);
}

export function isEuropeanDomesticLeague(country:string|null|undefined,competition:string|null|undefined):boolean {
  return isEligibleDomesticSeniorLeague(country,competition);
}
/** Stable identity for the same European fixture even when providers assign different match IDs. */
export function europeanFixtureKey(match: Pick<Match, "home_team" | "away_team" | "kickoff_at" | "kickoff_date" | "gender">): string {
  const normalize = (value: string | null | undefined) =>
    String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const kickoffMs = Date.parse(String(match.kickoff_at ?? ""));
  const date = Number.isFinite(kickoffMs)
    ? brusselsDayKey(new Date(kickoffMs))
    : String(match.kickoff_date ?? "");
  return [date, normalize(match.home_team), normalize(match.away_team), match.gender ?? "men"].join("|");
}

/** Stable identity for one selection on one fixture; distinct markets remain independently reusable. */
export function europeanFixtureMarketSelectionKey(
  fixtureKey: string,
  market: unknown,
  selection: unknown,
): string {
  const normalizedMarket = String(market ?? "").trim().toUpperCase();
  const normalizedSelection = String(selection ?? "").trim().toUpperCase();
  // Untyped legacy coupon legs use the fixture key itself as a conservative wildcard.
  if (!normalizedMarket || !normalizedSelection || normalizedSelection === "—") return fixtureKey;
  return fixtureKey + "|" + normalizedMarket + "|" + normalizedSelection;
}

/** Deduplicate the same fixture imported under different provider IDs. Prefer FootyNomad, then the most recently updated row. */
export function dedupeEuropeanMatches(matches: Match[]): Match[] {
  const keyOf = (match: Match) => europeanFixtureKey(match);
  const rank = (match: Match): [number, number, number] => [
    match.source?.toLowerCase() === "footynomad" ? 1 : 0,
    match.kickoff_at ? 1 : 0,
    Date.parse(match.updated_at ?? match.created_at ?? "") || 0,
  ];
  const selected = new Map<string, Match>();
  for (const match of matches) {
    const key = keyOf(match);
    const current = selected.get(key);
    if (!current) {
      selected.set(key, match);
      continue;
    }
    const a = rank(match), b = rank(current);
    if (a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])))) {
      selected.set(key, match);
    }
  }
  return [...selected.values()];
}

/** OpenMatchday's folder ID is the provider's explicit tier metadata, unlike its display league label. */
function isOpenMatchdayLeagueMatch(match: Pick<Match, "country" | "competition"> & Partial<Pick<Match, "source" | "external_id">>): boolean {
  if (String(match.source ?? "").toLowerCase() !== "openmatchday") return false;
  const folder = (String(match.external_id ?? "").match(/^om:([^:]+):/) || [])[1] || "";
  const tier = folder.match(/^[A-Z]{3}_([1-9][0-9]*)_[A-Za-z0-9-]+$/i);
  if (!tier || Number(tier[1]) > 2) return false;
  return isEuropeanTopTwoLeague(match.country, match.competition);
}

function isWomensTeamName(value: string | null | undefined): boolean {
  return isWomensTeam(value);
}

function isExcludedSeniorTeamName(value: string | null | undefined): boolean {
  return isExcludedSeniorTeam(value);
}

/** The application admits all geographic-Europe senior men's domestic tiers; OpenMatchday stays at its published tier 1/2 catalogue. */
export function isEligibleEuropeanMatch(match: Pick<Match, "country" | "competition" | "league" | "gender" | "home_team" | "away_team"> & Partial<Pick<Match, "source" | "external_id">>): boolean {
  if (!["men","male","m","mens","men senior"].includes(String(match.gender ?? "").trim().toLowerCase())) return false;
  if (isWomensTeamName(match.home_team) || isWomensTeamName(match.away_team)) return false;
  if (isExcludedSeniorTeamName(match.home_team) || isExcludedSeniorTeamName(match.away_team)) return false;
  if (String(match.source ?? "").trim().toLowerCase() === "openmatchday") return isOpenMatchdayLeagueMatch(match);
  const source = String(match.source ?? "").trim().toLowerCase().replace(/[_ ]+/g, "-");
  // Historical results imported from the same API-Football provider keep a
  // distinct source label. They must use the exact same senior-European/UEFA
  // scope or active Conference League coupon legs can never be retried.
  if (source === "api-football" || source === "api-football-history") {
    const competition = String(match.competition ?? match.league ?? "");
    const type = /\\b(?:cup|copa|pokal|coppa|coupe|taça|puchar|kupa)\\b/i.test(competition) ? "cup" : "league";
    return isEligibleApiFootballSeniorCompetition(match.country, competition, type);
  }
  return isEuropeanDomesticLeague(match.country, match.competition ?? match.league);
}

export function isFinishedStatus(status: string | null | undefined) {
  return ["finished","ft","aet","pen","cancelled","postponed","abandoned"].includes(String(status ?? "").toLowerCase());
}

/** A coupon price must identify its bookmaker; freshness and confirmation are validated separately. */
function hasBookmakerName(value: unknown): boolean {
  const name = String(value ?? "").trim();
  return name.length > 0 && !/^(unknown|n\/a|none|null)$/i.test(name);
}

/** Model evidence gate shared by manual-odds promotion, coupons and dashboard candidates. */
export function hasSufficientPredictionEvidence(
  prediction: Pick<Prediction, "model_version" | "data_source" | "rationale" | "data_coverage" | "confidence">,
  allowGlobalAnalysis = false,
): boolean {
  const coverage = prediction.data_coverage ?? {};
  const dataSource = String(prediction.data_source ?? "").trim().toUpperCase();
  if (!dataSource || !String(prediction.rationale ?? "").trim()) return false;
  // GLOBAL stays excluded from EUROPA. Only the separately scoped GLOBAL
  // generator may inspect forecasts with both explicit namespace markers.
  const isGlobalAnalysis = coverage["global_analysis_only"] === true ||
    String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true";
  if (isGlobalAnalysis && (!allowGlobalAnalysis ||
      !String(prediction.model_version ?? "").toUpperCase().includes("GLOBAL_BETA") ||
      String(coverage["fixture_scope"] ?? "").toLowerCase() !== "global")) return false;
  if (coverage["baseline_only"] === true || String(coverage["baseline_only"] ?? "").toLowerCase() === "true") return false;
  const books = Number(coverage["books"]);
  const normalized = coverage["normalised"] === true || String(coverage["normalised"] ?? "").toLowerCase() === "true";
  const marketConsensusCovered = Number.isFinite(books) && books >= 3 && (
    coverage["market_consensus_available"] === true
    || /STRIKERAPI_ODDS/.test(dataSource) && normalized
  );
  const modelSource = String(coverage["model_source_type"] ?? (marketConsensusCovered ? "MARKET_CONSENSUS" : "")).trim().toUpperCase();
  if (modelSource === "BASELINE_ONLY" || modelSource === "BEYONDELO_ONLY") return false;
  const modelCoverage = Number(coverage["model_coverage"] ?? (marketConsensusCovered ? prediction.confidence : NaN));
  const homeMatches = Number(coverage["home_history_matches"]);
  const awayMatches = Number(coverage["away_history_matches"]);
  const historyCovered = Number.isFinite(homeMatches) && Number.isFinite(awayMatches) && homeMatches >= 3 && awayMatches >= 3;
  const bookmakerOddsCovered = (coverage["market_odds"] === true || String(coverage["market_odds"] ?? "").toLowerCase() === "true")
    && String(coverage["odds_status"] ?? "").toUpperCase() === "CONFIRMED"
    && String(coverage["odds_phase"] ?? "").toLowerCase() === "prematch"
    && String(coverage["odds_suspended"] ?? "false").toLowerCase() !== "true"
    && hasBookmakerName(coverage["odds_bookmaker"])
    && !/tipsaudit|fair.?market|fair.?odds/i.test(String(coverage["odds_source"] ?? ""));
  return !!modelSource && Number.isFinite(modelCoverage) && modelCoverage >= 55
    && (historyCovered || marketConsensusCovered || bookmakerOddsCovered);
}

export function isValidOddsSourceUrl(value: unknown): boolean {
  try {
    const url = new URL(String(value ?? "").trim());
    return (url.protocol === "http:" || url.protocol === "https:") && !!url.hostname;
  } catch {
    return false;
  }
}

export function isFreshOddsTimestamp(value: unknown, nowMs: number): boolean {
  const capturedAt = Date.parse(String(value ?? ""));
  const ageMs = nowMs - capturedAt;
  return Number.isFinite(capturedAt) && ageMs >= 0 && ageMs <= 6 * 60 * 60 * 1000;
}

/** Coupon payout odds must be confirmed, sourced, prematch, unsuspended and no older than six hours. */
export function hasFreshConfirmedOdds(prediction: Prediction, nowMs: number): boolean {
  const odds = Number(prediction.odds);
  const coverage = prediction.data_coverage;
  if (prediction.odds == null || !Number.isFinite(odds) || odds <= 1 || !coverage) return false;

  const source = String(coverage["odds_source"] ?? "").trim();
  const bookmaker = String(coverage["odds_bookmaker"] ?? "").trim();
  if (!source || !hasBookmakerName(bookmaker) || /tipsaudit|fair.?market|fair.?odds|strikerapi/i.test(source)) return false;
  if (String(coverage["odds_status"] ?? "").toUpperCase() !== "CONFIRMED") return false;
  if (String(coverage["odds_phase"] ?? "").toLowerCase() !== "prematch") return false;

  const suspendedValue = coverage["odds_suspended"];
  const unsuspended = suspendedValue === false || Number(suspendedValue) === 0 ||
    String(suspendedValue ?? "").toLowerCase() === "false";
  if (!unsuspended) return false;

  if (source.toLowerCase() === "manual") {
    return isFreshConfirmedManualQuote(odds, coverage, nowMs);
  }

  return isFreshConfirmedProviderQuote({
    odds,
    bookmaker,
    provider: source,
    phase: coverage["odds_phase"],
    suspended: false,
    mapped_market: prediction.market,
    mapped_selection: prediction.selection,
    captured_at: coverage["odds_captured_at"],
    provider_polled_at: coverage["odds_provider_polled_at"],
    price_timestamp: coverage["odds_price_timestamp"],
  }, nowMs);
}

export function isCouponCandidate(prediction: Prediction, match: Match | undefined, nowMs: number): boolean {
  if (!match || !isEligibleEuropeanMatch(match)) return false;
  if (prediction.verdict !== "WYBRANY" || prediction.settlement_status !== "pending") return false;
  if (prediction.probability == null || !Number.isFinite(Number(prediction.probability)) ||
      Number(prediction.probability) <= CANDIDATE_MIN_PROBABILITY || Number(prediction.probability) > 100) return false;
  if (String(match.status ?? "").toLowerCase() !== "scheduled") return false;
  if (!match.kickoff_at || new Date(match.kickoff_at).getTime() <= nowMs) return false;
  return hasMinimumEuropeanTeamHistory(
    prediction.data_coverage?.["home_history_matches"],
    prediction.data_coverage?.["away_history_matches"],
  ) && hasSufficientPredictionEvidence(prediction) &&
    prediction.selection !== "—" && isValidPick(prediction.market, prediction.selection);
}

/** Candidate gate for the automatic generator: permit only provisional price/EV rejections,
 * because the authoritative coupon endpoint obtains a fresh quote and recalculates EV. */
export const EUROPEAN_MISSING_QUOTE_REJECTION_REASONS = new Set([
  "Brak świeżego, potwierdzonego kursu bukmacherskiego.",
  "Brak świeżego, potwierdzonego kursu bukmacherskiego dla tego rynku i selekcji.",
  "Brak potwierdzonego kursu przedmeczowego dla tego rynku i selekcji.",
  "Brak potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji.",
]);

export const RETRYABLE_COUPON_PRICE_REJECTION_REASONS = new Set([
  ...EUROPEAN_MISSING_QUOTE_REJECTION_REASONS,
  "EV modelu jest niższe niż wymagane +3%.",
  "Świeży kurs istnieje, ale EV modelu jest niższe niż wymagane +3%.",
]);

/** One shared allow-list for browser candidate recovery and the authoritative server writer. */
function isRetryableCouponPriceRejection(reason: string | null | undefined): boolean {
  return typeof reason === "string" && RETRYABLE_COUPON_PRICE_REJECTION_REASONS.has(reason);
}

export function isCouponCandidateForFreshQuote(
  prediction: Prediction,
  match: Match | undefined,
  nowMs: number,
): boolean {
  const retryablePriceRejection = prediction.verdict === "ODRZUCONY" &&
    isRetryableCouponPriceRejection(prediction.rejection_reason);
  if (!match || !isEligibleEuropeanMatch(match)) return false;
  if ((prediction.verdict !== "WYBRANY" && !retryablePriceRejection) ||
      prediction.settlement_status !== "pending") return false;
  if (prediction.probability == null || !Number.isFinite(Number(prediction.probability)) ||
      Number(prediction.probability) <= CANDIDATE_MIN_PROBABILITY || Number(prediction.probability) > 100) return false;
  if (String(match.status ?? "").toLowerCase() !== "scheduled") return false;
  if (!match.kickoff_at || new Date(match.kickoff_at).getTime() <= nowMs) return false;
  return hasMinimumEuropeanTeamHistory(
    prediction.data_coverage?.["home_history_matches"],
    prediction.data_coverage?.["away_history_matches"],
  ) && hasSufficientPredictionEvidence(prediction) &&
    prediction.selection !== "—" && isValidPick(prediction.market, prediction.selection);
}

/** GLOBAL research forecasts can enter only the isolated coupon builder after all model evidence gates pass. */
export function isGlobalCouponCandidateForFreshQuote(
  prediction: Prediction,
  match: Match | undefined,
  nowMs: number,
): boolean {
  const coverage = prediction.data_coverage ?? {};
  const globalMarker = coverage["global_analysis_only"] === true ||
    String(coverage["global_analysis_only"] ?? "").toLowerCase() === "true";
  if (!match || !globalMarker ||
      String(coverage["fixture_scope"] ?? "").toLowerCase() !== "global" ||
      !prediction.model_version.toUpperCase().includes("GLOBAL_BETA") ||
      prediction.decision_status !== "ANALYSIS_ONLY") return false;
  if (!match.country || !match.competition ||
      !(isEligibleApiFootballGlobalTargetCompetition(match.country, match.competition, "League") ||
        isEligibleApiFootballGlobalTargetCompetition(match.country, match.competition, "Cup")) ||
      !["men", "male", "m", "mens", "men senior"].includes(String(match.gender ?? "").trim().toLowerCase()) ||
      isWomensTeam(match.home_team) || isWomensTeam(match.away_team) ||
      isExcludedSeniorTeam(match.home_team) || isExcludedSeniorTeam(match.away_team)) return false;
  const homeHistoryMatches = Number(coverage["home_history_matches"]);
  const awayHistoryMatches = Number(coverage["away_history_matches"]);
  if (!Number.isSafeInteger(homeHistoryMatches) || homeHistoryMatches < 4 ||
      !Number.isSafeInteger(awayHistoryMatches) || awayHistoryMatches < 4) return false;
  if (prediction.settlement_status !== "pending" ||
      prediction.probability == null || !Number.isFinite(Number(prediction.probability)) ||
      Number(prediction.probability) <= CANDIDATE_MIN_PROBABILITY ||
      Number(prediction.probability) > 100) return false;
  if (String(match.status ?? "").toLowerCase() !== "scheduled" ||
      !match.kickoff_at || new Date(match.kickoff_at).getTime() <= nowMs ||
      !isFutureBrusselsKickoffWithinDays(match.kickoff_at, nowMs, GLOBAL_FIXTURE_WINDOW_DAYS)) return false;
  const bettingEquivalent = { ...prediction, verdict: "WYBRANY" as const, rejection_reason: null };
  return hasSufficientPredictionEvidence(bettingEquivalent, true) &&
    prediction.selection !== "—" && isValidPick(prediction.market, prediction.selection);
}

export function isMissingOddsRejectionReason(reason: string | null | undefined): boolean {
  return /Brak (?:aktualnego, )?potwierdzonego kursu/i.test(String(reason ?? ""));
}

/** A manual price may unlock a model pick only when the model already passed every non-odds gate. */
/** A manual price may unlock a model pick only when the model already passed every non-odds gate. */
export function canPromoteManualOdds(
  prediction: Prediction,
  match: Match | undefined,
  nowMs: number,
  quote?: { odds: number; bookmaker: string; captured_at: string; source_url: string | null },
): boolean {
  if (!match || prediction.verdict !== "ODRZUCONY") return false;
  if (!isMissingOddsRejectionReason(prediction.rejection_reason)) return false;
  if (prediction.probability == null || !Number.isFinite(Number(prediction.probability)) ||
      Number(prediction.probability) <= CANDIDATE_MIN_PROBABILITY || Number(prediction.probability) > 100) return false;
  const promoted = quote ? {
    ...prediction,
    verdict: "WYBRANY" as const,
    odds: quote.odds,
    data_coverage: {
      ...(prediction.data_coverage ?? {}),
      market_odds: true,
      odds_source: "manual",
      odds_bookmaker: quote.bookmaker,
      odds_captured_at: quote.captured_at,
      odds_suspended: false,
      odds_phase: "prematch",
      odds_status: "CONFIRMED",
      odds_source_url: quote.source_url,
    },
  } : { ...prediction, verdict: "WYBRANY" as const };
  return hasSufficientPredictionEvidence(promoted)
    && isCouponCandidate(promoted, match, nowMs)
    && hasFreshConfirmedOdds(promoted, nowMs);
}

/** Persistence-boundary rule: only selected predictions strictly above 65% with verified model evidence may enter a coupon. */
export function isEligibleCouponPrediction(
  prediction: Pick<Prediction, "verdict" | "settlement_status" | "probability" | "model_version" | "data_source" | "rationale" | "data_coverage" | "confidence">,
): boolean {
  return prediction.verdict === "WYBRANY"
    && prediction.settlement_status === "pending"
    && prediction.probability != null
    && Number.isFinite(Number(prediction.probability))
    && Number(prediction.probability) > CANDIDATE_MIN_PROBABILITY
    && Number(prediction.probability) <= 100
    && hasMinimumEuropeanTeamHistory(
      prediction.data_coverage?.["home_history_matches"],
      prediction.data_coverage?.["away_history_matches"],
    )
    && hasSufficientPredictionEvidence(prediction);
}

/**
 * A scan-time price/EV rejection is provisional: the coupon writer obtains a
 * fresh provider quote and rechecks EV. Only those two rejection reasons may be
 * retried; model, history, status and probability failures remain ineligible.
 */
export function isEligibleCouponPredictionForFreshQuote(
  prediction: Pick<Prediction, "verdict" | "rejection_reason" | "settlement_status" | "probability" | "model_version" | "data_source" | "rationale" | "data_coverage" | "confidence">,
  allowGlobalAnalysis = false,
): boolean {
  const retryablePriceRejection = prediction.verdict === "ODRZUCONY" &&
    isRetryableCouponPriceRejection(prediction.rejection_reason);
  return (prediction.verdict === "WYBRANY" || retryablePriceRejection)
    && prediction.settlement_status === "pending"
    && prediction.probability != null
    && Number.isFinite(Number(prediction.probability))
    && Number(prediction.probability) > CANDIDATE_MIN_PROBABILITY
    && Number(prediction.probability) <= 100
    && ((allowGlobalAnalysis && (prediction.data_coverage?.["global_analysis_only"] === true ||
        String(prediction.data_coverage?.["global_analysis_only"] ?? "").toLowerCase() === "true") &&
        String(prediction.data_coverage?.["fixture_scope"] ?? "").toLowerCase() === "global") ||
      hasMinimumEuropeanTeamHistory(
        prediction.data_coverage?.["home_history_matches"],
        prediction.data_coverage?.["away_history_matches"],
      ))
    && hasSufficientPredictionEvidence(prediction, allowGlobalAnalysis);
}

export function isKickoffToday(kickoffAt: string | null | undefined, nowMs: number): boolean {
  if (!kickoffAt) return false;
  const kickoff = new Date(kickoffAt);
  if (Number.isNaN(kickoff.getTime())) return false;
  return brusselsDayKey(kickoff) === brusselsDayKey(new Date(nowMs));
}

/** Running balance after each new stake, continuing from the existing ledger (no ledger = 0). */
export function stakeBalances(existing: BankrollTransaction[], stake: number, count: number): number[] {
  let balance = bankrollBalance(existing) ?? 0;
  return Array.from({ length: count }, () => (balance = Math.round((balance - Math.abs(stake)) * 100) / 100));
}

/**
 * Keep alternate market selections from the same fixture available when the
 * server rejects only one prediction. A fixture is excluded only when it has
 * already been used or the server rejects the match itself.
 */
export function couponCandidateMarketSelectionKey(candidate: {
  match_id: string;
  fixture_key?: string;
  market?: string | null;
  selection?: string | null;
}): string {
  return europeanFixtureMarketSelectionKey(
    couponFixtureKey(candidate),
    candidate.market,
    candidate.selection,
  );
}

/**
 * A used selection blocks only the same market/selection on the same canonical
 * fixture. A bare fixture key remains a conservative wildcard for legacy legs.
 */
export function isCouponCandidateAvailable<T extends {
  id: string;
  match_id: string;
  fixture_key?: string;
  market?: string | null;
  selection?: string | null;
}>(
  candidate: T,
  usedMarketSelectionKeys: ReadonlySet<string>,
  rejectedPredictionIds: ReadonlySet<string>,
  rejectedMatchIds: ReadonlySet<string>,
): boolean {
  const fixtureKey = couponFixtureKey(candidate);
  const marketSelectionKey = couponCandidateMarketSelectionKey(candidate);
  return !usedMarketSelectionKeys.has(fixtureKey) &&
    !usedMarketSelectionKeys.has(marketSelectionKey) &&
    !rejectedMatchIds.has(candidate.match_id) &&
    !rejectedMatchIds.has(fixtureKey) &&
    !rejectedPredictionIds.has(candidate.id);
}
function couponFixtureKey(candidate: { match_id: string; fixture_key?: string }): string {
  const fixtureKey = typeof candidate.fixture_key === "string" ? candidate.fixture_key.trim() : "";
  return fixtureKey || candidate.match_id;
}

export function buildCouponBatch<T extends { match_id: string; fixture_key?: string; probability: number | null; selection_score?: number }>(
  candidates: T[],
  count: number,
): T[][] {
  const bestByFixture = new Map<string, T>();
  for (const candidate of candidates) {
    const probability = Number(candidate.probability);
    if (candidate.probability == null || !Number.isFinite(probability) ||
        probability <= CANDIDATE_MIN_PROBABILITY || probability > 100) continue;
    const fixtureKey = couponFixtureKey(candidate);
    const current = bestByFixture.get(fixtureKey);
    const candidateScore = Number(candidate.selection_score ?? probability);
    const currentScore = current ? Number(current.selection_score ?? current.probability) : -Infinity;
    if (!current || candidateScore > currentScore ||
        (candidateScore === currentScore && probability > Number(current.probability))) {
      bestByFixture.set(fixtureKey, candidate);
    }
  }
  const sorted = [...bestByFixture.values()].sort((a, b) =>
    Number(b.selection_score ?? b.probability) - Number(a.selection_score ?? a.probability) ||
    Number(b.probability) - Number(a.probability)
  );
  const result: T[][] = [];
  for (let index = 0; index + COUPON_SIZE <= sorted.length && result.length < count; index += COUPON_SIZE)
    result.push(sorted.slice(index, index + COUPON_SIZE));
  return result;
}

export const JACKPOT_TARGET_ODDS = 2.9;
export const JACKPOT_MIN_ODDS = 2.8;
export const JACKPOT_MAX_ODDS = 3.0;

/**
 * Select distinct matches whose frozen odds produce an AKO in the requested 2.80–3.00 band.
 * When requiredLegs is supplied, return only combinations with exactly that many legs.
 * Otherwise require minimumLegs (default 1), up to 20 legs. Among valid combinations,
 * maximize combined model probability; price distance and leg count break ties.
 */
export function buildJackpotCoupon<T extends {
  match_id: string;
  fixture_key?: string;
  probability: number | null;
  odds: number | null;
  selection_score?: number;
}>(candidates: T[], requiredLegs?: number, minimumLegs = 1): T[] {
  if (!Number.isSafeInteger(minimumLegs) || minimumLegs < 1 || minimumLegs > JACKPOT_MAX_LEGS ||
      (requiredLegs != null && (!Number.isSafeInteger(requiredLegs) || requiredLegs < minimumLegs || requiredLegs > JACKPOT_MAX_LEGS))) return [];
  const bestByFixture = new Map<string, T>();
  for (const candidate of candidates) {
    const probability = Number(candidate.probability);
    const odds = Number(candidate.odds);
    if (candidate.probability == null || !Number.isFinite(probability) ||
        probability <= CANDIDATE_MIN_PROBABILITY || probability > 100 ||
        candidate.odds == null || !Number.isFinite(odds) || odds <= 1) continue;
    const fixtureKey = couponFixtureKey(candidate);
    const current = bestByFixture.get(fixtureKey);
    if (!current || probability > Number(current.probability)) bestByFixture.set(fixtureKey, candidate);
  }

  const pool = [...bestByFixture.values()].sort((a, b) =>
    Number(b.probability) - Number(a.probability)
  );
  type State = { legs: T[]; odds: number; probability: number };
  let states: State[] = [{ legs: [], odds: 1, probability: 1 }];
  const maxStates = 8000;
  const maxStatesPerLegCount = requiredLegs == null
    ? Math.max(100, Math.floor(maxStates / JACKPOT_MAX_LEGS))
    : maxStates;

  for (const candidate of pool) {
    const price = Number(candidate.odds);
    const probability = Number(candidate.probability) / 100;
    const additions: State[] = [];
    for (const state of states) {
      const maximumLegs = requiredLegs ?? 20;
      if (state.legs.length >= maximumLegs) continue;
      const combined = state.odds * price;
      if (combined <= JACKPOT_MAX_ODDS) {
        additions.push({
          legs: [...state.legs, candidate],
          odds: combined,
          probability: state.probability * probability,
        });
      }
    }
    states = [...states, ...additions];

    // Collapse nearly identical prices, retaining the more likely combination.
    const byPrice = new Map<string, State>();
    for (const state of states) {
      if (state.legs.length === 0) continue;
      const bucket = Math.round(Math.log(state.odds) * 5000);
      // Exact-leg automatic selection must retain separate partial states for
      // each leg count; otherwise a two-leg state can erase a valid three-leg
      // state with a nearly identical combined price.
      const key = requiredLegs == null && minimumLegs === 1 ? String(bucket) : state.legs.length + ":" + bucket;
      const current = byPrice.get(key);
      if (!current || state.probability > current.probability ||
          (state.probability === current.probability && state.legs.length < current.legs.length)) {
        byPrice.set(key, state);
      }
    }
    states = [...byPrice.values()];
    if (states.length > maxStates) {
      if (requiredLegs == null && minimumLegs === 1) {
        states.sort((a, b) =>
          Math.abs(Math.log(a.odds / JACKPOT_TARGET_ODDS)) -
            Math.abs(Math.log(b.odds / JACKPOT_TARGET_ODDS)) ||
          b.probability - a.probability ||
          a.legs.length - b.legs.length
        );
        states = states.slice(0, maxStates);
      } else {
        // Keep a separate search budget for each leg count. A large number of
        // one/two-leg partial states must not crowd out every exact three-leg
        // candidate before the target-odds filter is applied.
        const byLegCount = new Map<number, State[]>();
        for (const state of states) {
          const bucket = byLegCount.get(state.legs.length) ?? [];
          bucket.push(state);
          byLegCount.set(state.legs.length, bucket);
        }
        states = [...byLegCount.values()].flatMap((bucket) => {
          bucket.sort((a, b) =>
            Math.abs(Math.log(a.odds / JACKPOT_TARGET_ODDS)) -
              Math.abs(Math.log(b.odds / JACKPOT_TARGET_ODDS)) ||
            b.probability - a.probability
          );
          return bucket.slice(0, maxStatesPerLegCount);
        });
      }
    }
  }

  const qualified = states.filter((state) =>
    (requiredLegs == null ? state.legs.length >= minimumLegs : state.legs.length === requiredLegs) &&
    state.odds >= JACKPOT_MIN_ODDS && state.odds <= JACKPOT_MAX_ODDS
  );
  // The target price is a constraint, not the objective. Inside the allowed
  // 2.80–3.00 band, maximize the model's combined hit probability first.
  // Distance from the 2.90 target only breaks equal-probability ties.
  qualified.sort((a, b) =>
    b.probability - a.probability ||
    Math.abs(a.odds - JACKPOT_TARGET_ODDS) - Math.abs(b.odds - JACKPOT_TARGET_ODDS) ||
    a.legs.length - b.legs.length
  );
  return qualified[0]?.legs ?? [];
}

/**
 * Prepare a JACKPOT candidate even when the immutable historical prediction
 * quote cannot form the target band. The creation endpoint rechecks exact
 * fresh provider quotes, JACKPOT EV >= +5% per leg, and the 2.80–3.00 combined-odds band.
 * Historical odds are only a search hint, never a creation gate.
 */
export function buildJackpotCouponCandidatesForLiveQuotes<T extends {
  match_id: string;
  fixture_key?: string;
  probability: number | null;
  odds: number | null;
  selection_score?: number;
}>(candidates: T[], minimumLegs = JACKPOT_MIN_LEGS): T[] {
  if (minimumLegs !== JACKPOT_MIN_LEGS) return [];
  // JACKPOT PRIME uses exactly three distinct fixtures. The historical odds
  // field is immutable and is not a suitable ranking source; the live coupon
  // writer separately verifies the 2.80–3.00 AKO using confirmed prices.
  const highConfidenceCandidates = candidates.filter((candidate) =>
    hasMinimumJackpotLegProbability(candidate.probability)
  );
  const bestByFixture = new Map<string, T>();
  for (const candidate of highConfidenceCandidates) {
    const probability = Number(candidate.probability);
    if (candidate.probability == null || !Number.isFinite(probability) ||
        probability < JACKPOT_MIN_LEG_PROBABILITY || probability > 100) continue;
    const fixtureKey = couponFixtureKey(candidate);
    const current = bestByFixture.get(fixtureKey);
    const candidateScore = Number(candidate.selection_score ?? probability);
    const currentScore = current ? Number(current.selection_score ?? current.probability) : -Infinity;
    if (!current || candidateScore > currentScore ||
        (candidateScore === currentScore && probability > Number(current.probability))) {
      bestByFixture.set(fixtureKey, candidate);
    }
  }

  if (bestByFixture.size < minimumLegs) return [];
  return [...bestByFixture.values()]
    .sort((left, right) =>
      Number(right.selection_score ?? right.probability) - Number(left.selection_score ?? left.probability) ||
      Number(right.probability) - Number(left.probability)
    )
    .slice(0, minimumLegs);
}

export function buildSingleCouponBatch<T extends { match_id: string; fixture_key?: string; probability: number | null; selection_score?: number }>(
  candidates: T[],
  count: number,
): T[][] {
  const bestByFixture = new Map<string, T>();
  for (const candidate of candidates) {
    const probability = Number(candidate.probability);
    if (candidate.probability == null || !Number.isFinite(probability) ||
        probability <= CANDIDATE_MIN_PROBABILITY || probability > 100) continue;
    const fixtureKey = couponFixtureKey(candidate);
    const current = bestByFixture.get(fixtureKey);
    const candidateScore = Number(candidate.selection_score ?? probability);
    const currentScore = current ? Number(current.selection_score ?? current.probability) : -Infinity;
    if (!current || candidateScore > currentScore ||
        (candidateScore === currentScore && probability > Number(current.probability))) {
      bestByFixture.set(fixtureKey, candidate);
    }
  }
  return [...bestByFixture.values()]
    .sort((a, b) =>
      Number(b.selection_score ?? b.probability) - Number(a.selection_score ?? a.probability) ||
      Number(b.probability) - Number(a.probability)
    )
    .slice(0, Math.max(0, Math.floor(count)))
    .map((candidate) => [candidate]);
}

/**
 * Build MAIN singles on distinct fixtures. Alternative markets stay available
 * in the source pool until one selection from that fixture is accepted; after
 * a successful coupon, the automatic daily package reserves the whole fixture.
 */
export function buildSingleCouponBatchSeries<T extends {
  id: string;
  match_id: string;
  fixture_key?: string;
  market?: string | null;
  selection?: string | null;
  probability: number | null;
  selection_score?: number;
}>(
  candidates: T[],
  count: number,
): T[][] {
  const remaining = [...candidates];
  const output: T[][] = [];
  for (let index = 0; index < Math.max(0, Math.floor(count)); index += 1) {
    const next = buildSingleCouponBatch(remaining, 1)[0];
    if (!next?.length) break;
    output.push(next);
    const selectedFixtures = new Set(next.map(couponFixtureKey));
    for (let cursor = remaining.length - 1; cursor >= 0; cursor -= 1) {
      const candidate = remaining[cursor];
      if (candidate && selectedFixtures.has(couponFixtureKey(candidate))) remaining.splice(cursor, 1);
    }
  }
  return output;
}

/** Build MEGA coupons on disjoint fixture sets; alternatives remain available for server-rejection retries. */
export function buildCouponBatchSeries<T extends {
  id: string;
  match_id: string;
  fixture_key?: string;
  market?: string | null;
  selection?: string | null;
  probability: number | null;
  selection_score?: number;
}>(
  candidates: T[],
  count: number,
): T[][] {
  const remaining = [...candidates];
  const output: T[][] = [];
  for (let index = 0; index < Math.max(0, Math.floor(count)); index += 1) {
    const next = buildCouponBatch(remaining, 1)[0];
    if (!next?.length) break;
    output.push(next);
    const selectedFixtures = new Set(next.map(couponFixtureKey));
    for (let cursor = remaining.length - 1; cursor >= 0; cursor -= 1) {
      const candidate = remaining[cursor];
      if (candidate && selectedFixtures.has(couponFixtureKey(candidate))) remaining.splice(cursor, 1);
    }
  }
  return output;
}

/** Build the complete daily package without reusing any fixture across coupons. */
export interface AutomaticCouponPackage<T> {
  main: T[][];
  mega: T[][];
  jackpot: T[];
}

export interface AutomaticCouponPackageCounts {
  main: number;
  mega: number;
  jackpot: 0 | 1;
}

/** Count distinct fixtures needed to fill all remaining groups: MAIN is single, MEGA and JACKPOT have three legs. */
export function requiredUniqueMatchesForAutomaticCouponPackage(
  counts: AutomaticCouponPackageCounts,
): number {
  return Math.max(0, Math.floor(counts.main)) +
    Math.max(0, Math.floor(counts.mega)) * COUPON_SIZE +
    Math.max(0, Math.floor(counts.jackpot)) * COUPON_SIZE;
}

/** Build only the missing groups of the daily package while keeping every fixture unique. */
export function buildAutomaticCouponPackage<T extends {
  match_id: string;
  fixture_key?: string;
  probability: number | null;
  odds: number | null;
}>(
  candidates: T[],
  counts: AutomaticCouponPackageCounts = { main: 3, mega: 2, jackpot: 1 },
): AutomaticCouponPackage<T> | null {
  const { main: mainCount, mega: megaCount, jackpot: jackpotCount } = counts;
  if (![mainCount, megaCount, jackpotCount].every((value) => Number.isInteger(value) && value >= 0) ||
      mainCount > 3 || megaCount > 2 || jackpotCount > 1) return null;

  const eligible = candidates.filter((candidate) =>
    candidate.probability != null &&
    Number.isFinite(Number(candidate.probability)) &&
    Number(candidate.probability) > CANDIDATE_MIN_PROBABILITY &&
    Number(candidate.probability) <= 100 &&
    candidate.odds != null &&
    Number.isFinite(Number(candidate.odds)) &&
    Number(candidate.odds) > 1
  );
  const requiredMatches = requiredUniqueMatchesForAutomaticCouponPackage({
    main: mainCount,
    mega: megaCount,
    jackpot: jackpotCount,
  });
  if (new Set(eligible.map(couponFixtureKey)).size < requiredMatches) return null;

  const main = buildSingleCouponBatch(eligible, mainCount);
  if (main.length !== mainCount) return null;

  const usedFixtureKeys = new Set(main.flat().map(couponFixtureKey));
  const afterMain = eligible.filter((candidate) => !usedFixtureKeys.has(couponFixtureKey(candidate)));
  const mega = buildCouponBatch(afterMain, megaCount);
  if (mega.length !== megaCount) return null;
  mega.flat().forEach((candidate) => usedFixtureKeys.add(couponFixtureKey(candidate)));

  const afterMega = eligible.filter((candidate) => !usedFixtureKeys.has(couponFixtureKey(candidate)));
  const jackpot = jackpotCount === 1 ? buildJackpotCoupon(afterMega, undefined, JACKPOT_MIN_LEGS) : [];
  if (jackpotCount === 1 && !jackpot.length) return null;
  if (jackpot.some((candidate) => usedFixtureKeys.has(couponFixtureKey(candidate)))) return null;

  return { main, mega, jackpot };
}

export function validateCoupon(
  legs: { match_id: string; probability: number | null; odds?: number | null }[],
  usedMatchIds: Set<string> = new Set(),
  targetLegs: 1 | 3 = COUPON_SIZE,
  requireOdds = false,
): string[] {
  const errors: string[] = [];
  if (legs.length !== targetLegs)
    errors.push(targetLegs === 1 ? "Kupon pojedynczy musi mieć dokładnie 1 zdarzenie." : "Kupon musi mieć dokładnie 3 zdarzenia.");
  if (new Set(legs.map((leg) => leg.match_id)).size !== legs.length)
    errors.push("Każde zdarzenie musi dotyczyć innego meczu.");
  if (legs.some((leg) => leg.probability == null || Number(leg.probability) <= CANDIDATE_MIN_PROBABILITY))
    errors.push("Wszystkie zdarzenia muszą mieć prawdopodobieństwo powyżej 65%.");
  if (legs.some((leg) => usedMatchIds.has(leg.match_id)))
    errors.push("Mecz jest już użyty w innym kuponie tej partii.");
  if (requireOdds && legs.some((leg) => leg.odds == null || !Number.isFinite(Number(leg.odds)) || Number(leg.odds) <= 1))
    errors.push("Kupon MAIN/MEGA/JACKPOT wymaga potwierdzonego kursu większego niż 1,00 dla każdego zdarzenia.");
  return errors;
}

export function validateBatch(coupons: { match_id: string; probability: number | null; odds?: number | null }[][], targetLegs: 1 | 3 = COUPON_SIZE, requireOdds = false): string[] {
  const used = new Set<string>();
  const errors: string[] = [];
  coupons.forEach((legs, index) => {
    for (const error of validateCoupon(legs, used, targetLegs, requireOdds)) errors.push(`Kupon ${index + 1}: ${error}`);
    legs.forEach((leg) => used.add(leg.match_id));
  });
  return errors;
}

export interface ProbabilityQualitySummary {
  sample: number;
  brier: number | null;
  logLoss: number | null;
  averageProbability: number | null;
  observedRate: number | null;
  calibrationGap: number | null;
}

/**
 * Binary proper-scoring diagnostics for settled, verified event forecasts.
 * This is not a full three-class 1X2 score: it evaluates the probability of
 * the recorded selection (e.g. home win, 1X, Over 2.5) as a yes/no event.
 */
export function probabilityQuality(
  predictions: Pick<Prediction, "probability" | "settlement_status" | "verified">[],
): ProbabilityQualitySummary {
  const rows = predictions.filter((prediction) => {
    const probability = Number(prediction.probability);
    return prediction.verified &&
      (prediction.settlement_status === "won" || prediction.settlement_status === "lost") &&
      prediction.probability != null &&
      Number.isFinite(probability) && probability >= 0 && probability <= 100;
  });
  if (rows.length === 0) {
    return { sample: 0, brier: null, logLoss: null, averageProbability: null, observedRate: null, calibrationGap: null };
  }
  const epsilon = 1e-6;
  let brier = 0;
  let logLoss = 0;
  let probabilitySum = 0;
  let wins = 0;
  for (const row of rows) {
    const p = Number(row.probability) / 100;
    const actual = row.settlement_status === "won" ? 1 : 0;
    const clipped = Math.min(1 - epsilon, Math.max(epsilon, p));
    brier += (p - actual) ** 2;
    logLoss -= actual * Math.log(clipped) + (1 - actual) * Math.log(1 - clipped);
    probabilitySum += p;
    wins += actual;
  }
  const averageProbability = probabilitySum / rows.length;
  const observedRate = wins / rows.length;
  return {
    sample: rows.length,
    brier: brier / rows.length,
    logLoss: logLoss / rows.length,
    averageProbability,
    observedRate,
    calibrationGap: Math.abs(averageProbability - observedRate),
  };
}


export interface Multiclass1X2QualitySummary {
  sample: number;
  brier: number | null;
  logLoss: number | null;
  averageProbability: Record<"1" | "X" | "2", number> | null;
  observedRate: Record<"1" | "X" | "2", number> | null;
  meanProbabilitySum: number | null;
}

/**
 * Full three-class Brier/log-loss. A sample is included only when one match
 * has exactly one verified, settled forecast for each of 1/X/2 and exactly
 * one outcome is marked won. Incomplete or contradictory matches are omitted.
 */
export function multiclass1X2Quality(
  predictions: Pick<Prediction, "match_id" | "market" | "selection" | "probability" | "settlement_status" | "verified">[],
): Multiclass1X2QualitySummary {
  const empty: Multiclass1X2QualitySummary = {
    sample: 0, brier: null, logLoss: null, averageProbability: null, observedRate: null, meanProbabilitySum: null,
  };
  const groups = new Map<string, typeof predictions>();
  for (const row of predictions) {
    if (row.market !== "1X2" || !["1", "X", "2"].includes(row.selection)) continue;
    const group = groups.get(row.match_id) ?? [];
    group.push(row);
    groups.set(row.match_id, group);
  }
  const totals = { "1": 0, X: 0, "2": 0 };
  const observed = { "1": 0, X: 0, "2": 0 };
  let brier = 0;
  let logLoss = 0;
  let probabilitySum = 0;
  let sample = 0;
  for (const group of groups.values()) {
    if (group.length !== 3 || group.some((row) =>
      !row.verified ||
      (row.settlement_status !== "won" && row.settlement_status !== "lost") ||
      row.probability == null ||
      !Number.isFinite(Number(row.probability)) ||
      Number(row.probability) < 0 ||
      Number(row.probability) > 100
    )) continue;
    const bySelection = new Map(group.map((row) => [row.selection, row]));
    if (bySelection.size !== 3 || !["1", "X", "2"].every((key) => bySelection.has(key as "1" | "X" | "2"))) continue;
    const sum = (["1", "X", "2"] as const).reduce((total, key) => total + Number(bySelection.get(key)!.probability), 0);
    if (Math.abs(sum - 100) > 1) continue;
    const winners = (["1", "X", "2"] as const).filter((key) => bySelection.get(key)!.settlement_status === "won");
    if (winners.length !== 1) continue;
    const actual = winners[0];
    if (!actual) continue;
    let matchBrier = 0;
    for (const key of ["1", "X", "2"] as const) {
      const p = Number(bySelection.get(key)!.probability) / 100;
      const y = key === actual ? 1 : 0;
      matchBrier += (p - y) ** 2;
      totals[key] += p;
      observed[key] += y;
    }
    brier += matchBrier;
    logLoss -= Math.log(Math.max(1e-6, Number(bySelection.get(actual)!.probability) / 100));
    probabilitySum += sum;
    sample++;
  }
  if (!sample) return empty;
  const averageProbability = { "1": totals["1"] / sample, X: totals.X / sample, "2": totals["2"] / sample };
  const observedRate = { "1": observed["1"] / sample, X: observed.X / sample, "2": observed["2"] / sample };
  return { sample, brier: brier / sample, logLoss: logLoss / sample, averageProbability, observedRate, meanProbabilitySum: probabilitySum / sample };
}

export function probabilityQualityBySelection(
  predictions: Pick<Prediction, "probability" | "settlement_status" | "verified" | "selection">[],
): (ProbabilityQualitySummary & { selection: Selection })[] {
  const groups = new Map<Selection, typeof predictions>();
  for (const prediction of predictions) {
    if (prediction.selection === "—" || !isValidPick(
      prediction.selection === "1" || prediction.selection === "X" || prediction.selection === "2" ? "1X2"
        : prediction.selection === "1X" || prediction.selection === "X2" || prediction.selection === "12" ? "DOUBLE_CHANCE" : "GOALS",
      prediction.selection,
    )) continue;
    const selection = prediction.selection;
    if (!groups.has(selection)) groups.set(selection, []);
    groups.get(selection)!.push(prediction);
  }
  return [...groups.entries()].map(([selection, rows]) => ({ selection, ...probabilityQuality(rows) }))
    .sort((a, b) => a.selection.localeCompare(b.selection));
}

export interface HitRate {
  total: number;
  won: number;
  lost: number;
  void: number;
  pending: number;
  settled: number;
  rate: number | null;
}

export function hitRate(statuses: (Settlement | CouponStatus | null | undefined)[]): HitRate {
  const result = { total: statuses.length, won: 0, lost: 0, void: 0, pending: 0 };
  for (const status of statuses) result[(status === "cancelled" ? "void" : status ?? "pending") as Settlement]++;
  const settled = result.won + result.lost;
  return { ...result, settled, rate: settled ? Math.round((result.won / settled) * 1000) / 10 : null };
}

/**
 * Overall model hit rate for one market: every valid pick of the active model
 * counts, regardless of the coupon verdict (WYBRANY/ODRZUCONY). Only won/lost
 * enter the rate; pending and void do not.
 */
export function modelHitRate(
  predictions: Pick<Prediction, "market" | "selection" | "settlement_status" | "model_version">[],
  market: "1X2" | "DOUBLE_CHANCE",
): HitRate {
  return hitRate(
    predictions
      .filter((p) => p.market === market && isValidPick(market, p.selection) && isActivePredictionVersion(p.model_version))
      .map((p) => p.settlement_status),
  );
}

export function groupHitRates<T>(
  items: T[],
  keyFn: (item: T) => string,
  statusFn: (item: T) => Settlement | CouponStatus | null | undefined,
): (HitRate & { key: string })[] {
  const groups = new Map<string, (Settlement | CouponStatus | null | undefined)[]>();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(statusFn(item));
  }
  return [...groups.entries()]
    .map(([key, statuses]) => ({ key, ...hitRate(statuses) }))
    .sort((a, b) => b.settled - a.settled || a.key.localeCompare(b.key));
}

export const TX_SIGN: Record<TransactionType, 1 | -1> = {
  deposit: 1,
  withdrawal: -1,
  stake: -1,
  return: 1,
  adjustment: 1,
};

/** Transaction amounts are positive except adjustment, whose sign is preserved. */
export function signedAmount(transaction: Pick<BankrollTransaction, "transaction_type" | "amount">): number {
  const amount = Number(transaction.amount) || 0;
  if (transaction.transaction_type === "adjustment") return amount;
  return TX_SIGN[transaction.transaction_type] * Math.abs(amount);
}

/** Uses the latest stored balance_after; falls back to the signed ledger. */
export function bankrollBalance(transactions: BankrollTransaction[]): number | null {
  if (transactions.length === 0) return null;
  const ordered = [...transactions].sort((a, b) =>
    a.occurred_at.localeCompare(b.occurred_at) || a.id.localeCompare(b.id)
  );
  const latest = [...ordered].reverse().find((transaction) => transaction.balance_after != null);
  if (latest?.balance_after != null) return Math.round(Number(latest.balance_after) * 100) / 100;
  return Math.round(ordered.reduce((sum, transaction) => sum + signedAmount(transaction), 0) * 100) / 100;
}

export function couponPayout(
  stake: number | null,
  legs: Pick<CouponLeg, "odds" | "status">[],
  allowVariableLegCount = false,
): number | null {
  if (stake == null || (legs.length !== 1 && legs.length !== COUPON_SIZE &&
      !(allowVariableLegCount && legs.length >= JACKPOT_MIN_LEGS && legs.length <= JACKPOT_MAX_LEGS))) return null;
  const status = couponStatus(legs.map((leg) => leg.status), allowVariableLegCount);
  if (status === "lost") return 0;
  if (status === "void") return Number(stake);
  if (status !== "won") return null;
  const activeOdds = legs.filter((leg) => leg.status !== "void").map((leg) => leg.odds);
  if (activeOdds.length === 0) return Number(stake);
  if (activeOdds.some((odd) => odd == null || !Number.isFinite(Number(odd)) || Number(odd) <= 1)) return null;
  const exactCombinedOdds = activeOdds.reduce<number>((acc, odd) => acc * Number(odd), 1);
  return Math.round(Number(stake) * exactCombinedOdds * 100) / 100;
}
