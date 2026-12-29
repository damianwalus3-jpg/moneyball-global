import { isEuropeanFootballCountry, isGeographicEuropeCountry } from "./geographic-europe.ts";

const normalizeCompetition = (value: unknown) =>
  String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function isUefaNationsLeagueCompetition(competition: unknown): boolean {
  const label = normalizeCompetition(competition);
  return /\buefa\b/.test(label) && /\bnations league\b/.test(label);
}

const OUT_OF_SCOPE_COMPETITION = /\b(?:uefa|fifa|nations league|champions league|europa league|conference league|world cup|international|friendly|qualif(?:ication|ier)|cup|copa|coppa|kupa|kup|puchar|cupa|taca|supercopa|supercoppa|supercup|coupe|pokal|trophy|shield|women|womens|woman|female|frauen|feminine|femminile|femenina|femenino|ladies|girls|damallsvenskan|wsl|liga f|youth|academy|reserve|reserves|development|premier league 2|summer series|reserve league|u(?:15|16|17|18|19|20|21|23)|under ?(?:15|16|17|18|19|20|21|23))\b/;
const DOMESTIC_LEAGUE_MARKER = /\b(?:league|liga|liqa|lliga|ligue|division|divisao|divisie|bundesliga|premiership|premier|championship|superliga|super lig|serie|national|regional|regionalliga|oberliga|esiliiga|meistriliiga|virsliga|eliteserien|allsvenskan|superettan|ekstraklasa|mfl|cfl|nl|lyga|liiga|deild|kakkonen|ykkosliiga|ykkonen|toplyga|dasta|ligat|campionato|superiore|meistaradeildin|besta deild|urvalsdeild|honneur|cymru|federation|federacion|federacao|federacija|kategoria|1st|2nd|3rd|first|second|third)\b/;
const TOP_TWO_COMPETITION = /\b(?:croatian first football league|hnl|cyprus first division|czech first league|czech second league|gibraltar football league|first macedonian football league|nifl premiership|russian premier league|slovak super liga|prvaliga|swiss super league|swiss challenge league|ukrainian premier league|premier league of bosnia and herzegovina|montenegro first league|superliga serbia|premier league|premiership|championship|super league 2|super league|superliga|super lig|pro league|jupiler pro league|challenger pro league|bundesliga|austrian 2 liga|2 liga|ligue 1|ligue 2|serie a|serie b|la liga|laliga|primera division|segunda division|segunda liga|segunda divisao|liga portugal 2|liga portugal|eredivisie|eerste divisie|keuken kampioen divisie|primeira liga|ekstraklasa|i liga|1 lig|2 lig|1 liga|2 liga|liga i|liga ii|liga 1|liga 2|liga e pare|prva liga|first league|second league|fnl|first division|second division|division 1|division 2|div 1|div 2|1st division|2nd division|1st league|2nd league|a lyga|1 lyga|i lyga|1 snl|virsliga|meistriliiga|esiliiga|veikkausliiga|ykkosliiga|allsvenskan|superettan|eliteserien|obos ligaen|1 divisjon|premier division|league of ireland premier|league of ireland first|scottish championship|challenge league|tff first league|national football league|football league|nb i|nb ii|nemzeti bajnoksag i|nemzeti bajnoksag ii|kategoria superiore|kategoria e pare|premyer liqa|i liqa|1 deild|cymru premier|cymru north|cymru south|erovnuli liga|e rovnuli liga|erovnuli liga 2|first nl|prva nl|2 snl|persha liga|first professional football league|second professional football league|bulgarian second league|first division a|first division b|1 division|2 division|divizia nationala|divizia a|1a divisio|2a divisio|primera divisio|segunda divisio|albanian superliga|armenian premier league|belarusian premier league|belarusian first league|premijer liga|first professional league|meistaradeildin|besta deild|urvalsdeild|national division|super liga|super liga 2|super liga Srbije|superliga kosovo|campionato sammarinese|2 mfl|vtora mfl|prva makedonska|super league greece|super liga romania|liga 1 romania|liga 2 romania|montenegro first league|azerbaijan premier league|premyer liqasi|super league albania|lliga multisegur assegurances|lliga grup pirineu|abissnet superiore|bgl ligue|promotion d honneur|albi mall superliga|vbet malta premier league|malta premier league|czech liga|vysshaya liga|pervaya liga|birinci dasta|birinci liqa|azerbaijan first division|azerbaijan first league|liga leumit|ligat haal|ligat ha al|israeli national league|kazakhstan first division|kazakhstan first league|qazaqstan first league|division d honneur|luxembourg division of honour|division of honour|moldovan super liga|moldova liga 1|liga 1 moldova|liga 7777|ligat winner|winner league|meistaradeildin|meistara deildin|lengjudeild karla|1 deild menn|montenegrin second league|second league montenegro|meridianbet 1 cfl|prva mfl|first mfl|wwin liga bih|wwin liga bosne i hercegovine|first league federation of bih|first league of the federation of bih|first league of republika srpska|prva liga federacije bih|prva liga republike srpska|prva liga republike srpske|efbet liga|efbet league|toplyga|cyprus second division|cypriot second division|cyprus league b|league b cyprus|1 deild karla|league of ireland first division|league of ireland premier division|nifl championship|nifl premiership|gibraltar football league|gibraltar second division|malta challenge league|challenge league malta|premier league malta|superliga e shqiperise|armenian first league|bosnian premier league|premijer liga bih|croatian first football league|first football league croatia|hnl|prva hnl|prvaliga|slovak super liga|prva nogometna liga|czech first league|chance liga|dansk superliga|superligaen|danish 1st division|danish first division|finnish first division|greek super league|premier division ireland|island premier league|israeli premier league|lithuanian a lyga|lithuanian i lyga|latvian higher league|latvian first league|maltese premier league|maltese challenge league|norwegian first division|serbian super liga|slovak first football league|nike liga|prva slovenska nogometna liga|druga slovenska nogometna liga|swiss super league|swiss challenge league|turkish first league|ukrainian premier league|welsh premier league)\b/;
const TOP_TWO_EXCLUSIONS = /\b(?:national [2-5]|serie c|serie d|lega pro|serie c1|serie c2|league one|league two|league three|premier league 2|pl2|professional development league|u(?:17|18|19|20|21|23)|under ?(?:17|18|19|20|21|23)|youth|juniors?|academy|juvenil|jugend|reserves?|b team|rfef|cup|copa|trophy|play ?offs?|women|woman|female|frauen|damen|feminine|femminile|femenina|ladies|girls|damallsvenskan|wsl|liga f|summer series|druha liga|(?:3|4|5|6|7|8|9|iii|iv|v|vi)\s*\.?\s*(?:liga|league|division|div|bundesliga|serie|snl|hnl|federal|federation)|third|fourth|fifth|regional|regionalliga|oberliga|national league north|national league south|non league|non-league)\b/i;

/** Country-specific exclusions for competitions whose names can otherwise
 * match broad tier-one/tier-two labels. Keep this shared across GLOBAL and
 * OpenMatchday classification so lower regional divisions fail closed.
 */
function isExcludedCountrySpecificTopTwoCompetition(country: unknown, label: string): boolean {
  const countryKey = normalizeCompetition(country);
  if (["scotland", "sco"].includes(countryKey) && /\b(?:lowland league|highland league)\b/.test(label)) return true;
  if (["denmark", "dnk", "norway", "nor", "belarus", "blr"].includes(countryKey) && /\b2 division\b/.test(label)) return true;
  if (["denmark", "dnk"].includes(countryKey) && /\b2nd division\b/.test(label)) return true;
  if (["russia", "rus", "belarus", "blr"].includes(countryKey) && /\bsecond league\b/.test(label)) return true;
  if (["spain", "esp"].includes(countryKey) && /\b(?:primera division rfef|segunda division rfef)\b/.test(label)) return true;
  if (["switzerland", "sui", "che"].includes(countryKey) && /\b1 liga (?:promotion|classic)\b/.test(label)) return true;
  if (["sweden", "swe"].includes(countryKey) && /\bdivision [12]\b/.test(label)) return true;
  if (["albania", "alb"].includes(countryKey) && /\b2nd division\b/.test(label)) return true;
  if (["croatia", "cro"].includes(countryKey) && /\bsecond nl\b/.test(label)) return true;
  if (["estonia", "est"].includes(countryKey) && /\besiliiga b\b/.test(label)) return true;
  if (["greece", "gre", "grc"].includes(countryKey) && /\bfootball league\b/.test(label)) return true;
  if (["poland", "pol"].includes(countryKey) && /\b(?:ii|2) liga\b/.test(label)) return true;
  return false;
}

/**
 * API-Football already classifies competitions as League or Cup.
 * For its fixture feed, do not require a league-name keyword allowlist:
 * many valid lower-tier competitions use local names unknown to our catalogue.
 * Geographic country + provider League type + explicit exclusion rules are
 * the complete, auditable gate. Non-API sources keep the stricter helper below.
 */
export function isEligibleApiFootballDomesticSeniorLeague(
  country: unknown,
  competition: unknown,
  leagueType: unknown,
): boolean {
  const label = normalizeCompetition(competition);
  const type = normalizeCompetition(leagueType);
  if (!label || type !== "league" || !isGeographicEuropeCountry(country)) return false;
  if (isUefaNationsLeagueCompetition(competition) || OUT_OF_SCOPE_COMPETITION.test(label)) return false;
  return true;
}

/** Broad source-inventory helper: senior men's domestic league tiers only. */
export function isEligibleDomesticSeniorLeague(country: unknown, competition: unknown): boolean {
  const label = normalizeCompetition(competition);
  if (!label || !isGeographicEuropeCountry(country)) return false;
  if (isUefaNationsLeagueCompetition(competition) || OUT_OF_SCOPE_COMPETITION.test(label)) return false;
  return DOMESTIC_LEAGUE_MARKER.test(label) || TOP_TWO_COMPETITION.test(label);
}

/** OpenMatchday source scope: its published catalogue currently contains tiers 1 and 2 only. */
export function isEligibleDomesticTopTwoLeague(country: unknown, competition: unknown): boolean {
  const label = normalizeCompetition(competition);
  if (!label || !isGeographicEuropeCountry(country)) return false;
  if (isUefaNationsLeagueCompetition(competition) || OUT_OF_SCOPE_COMPETITION.test(label) ||
      TOP_TWO_EXCLUSIONS.test(label) || isExcludedCountrySpecificTopTwoCompetition(country, label)) return false;
  return TOP_TWO_COMPETITION.test(label);
}

/** OpenMatchday folders encode the competition tier explicitly (COUNTRY_TIER_NAME). */
export function isEligibleOpenMatchdayTier(value: unknown): boolean {
  const folder = String(value ?? "").replace(/^om:/i, "").split(":")[0]?.trim() ?? "";
  const match = folder.match(/^[A-Z]{3}_([1-9][0-9]*)_[A-Z0-9-]+$/i);
  if (!match) return false;
  const tier = Number(match[1]);
  return tier >= 1 && tier <= 2 && !/(?:cup|women|womens|female|youth|academy|reserve|reserves|u(?:15|16|17|18|19|20|21|23))/i.test(folder);
}

/** Open-Matchday GLOBAL scope: approved non-European countries, tier 1/2 only. */
export function isEligibleOpenMatchdayGlobalLeague(
  folder: unknown,
  country: unknown,
  competition: unknown,
): boolean {
  return isEligibleOpenMatchdayTier(folder) &&
    isEligibleApiFootballGlobalTargetCompetition(country, competition, "league");
}


const GLOBAL_KNOWN_COUNTRY_NAMES = new Set([
  "afghanistan", "aland islands", "albania", "algeria", "american samoa", "andorra", "angola", "anguilla", "antarctica", "antigua and barbuda", "argentina", "armenia", "aruba", "australia", "austria", "azerbaijan", "bahamas", "bahrain", "bangladesh", "barbados", "belarus", "belgium", "belize", "benin", "bermuda", "bhutan", "bolivia", "bolivia plurinational state of", "bonaire sint eustatius and saba", "bosnia", "bosnia herzegovina", "bosnia and herzegovina", "bosnia-herzegovina", "botswana", "bouvet island", "brazil", "british indian ocean territory", "british virgin islands", "brunei", "brunei darussalam", "bulgaria", "burkina faso", "burma", "burundi", "cabo verde", "cambodia", "cameroon", "canada", "cape verde", "cayman islands", "central african republic", "chad", "chile", "china", "christmas island", "cocos keeling islands", "colombia", "comoros", "congo", "congo dr", "congo the democratic republic of the", "cook islands", "costa rica", "cote d ivoire", "croatia", "cuba", "curacao", "cyprus", "czech republic", "czechia", "democratic republic of the congo", "denmark", "djibouti", "dominica", "dominican republic", "dr congo", "east timor", "ecuador", "egypt", "el salvador", "england", "equatorial guinea", "eritrea", "estonia", "eswatini", "ethiopia", "falkland islands malvinas", "faroe islands", "fiji", "finland", "france", "french guiana", "french polynesia", "french southern territories", "gabon", "gambia", "georgia", "germany", "ghana", "gibraltar", "greece", "greenland", "grenada", "guadeloupe", "guam", "guatemala", "guernsey", "guinea", "guinea bissau", "guyana", "haiti", "heard island and mcdonald islands", "holy see", "holy see vatican city state", "honduras", "hong kong", "hungary", "iceland", "india", "indonesia", "iran", "iran islamic republic of", "iraq", "ireland", "isle of man", "israel", "italy", "ivory coast", "jamaica", "japan", "jersey", "jordan", "kazakhstan", "kenya", "kiribati", "korea democratic people s republic of", "korea republic of", "kosovo", "kuwait", "kyrgyzstan", "lao people s democratic republic", "laos", "latvia", "lebanon", "lesotho", "liberia", "libya", "liechtenstein", "lithuania", "luxembourg", "macao", "macau", "macedonia", "madagascar", "malawi", "malaysia", "maldives", "mali", "malta", "marshall islands", "martinique", "mauritania", "mauritius", "mayotte", "mexico", "micronesia", "micronesia federated states of", "moldova", "moldova republic of", "monaco", "mongolia", "montenegro", "montserrat", "morocco", "mozambique", "myanmar", "namibia", "nauru", "nepal", "netherlands", "new caledonia", "new zealand", "nicaragua", "niger", "nigeria", "niue", "norfolk island", "north korea", "north macedonia", "northern ireland", "northern mariana islands", "norway", "oman", "pakistan", "palau", "palestine", "palestine state of", "panama", "papua new guinea", "paraguay", "peru", "philippines", "pitcairn", "poland", "portugal", "puerto rico", "qatar", "republic of congo", "reunion", "romania", "russia", "russian federation", "rwanda", "saint barthelemy", "saint helena ascension and tristan da cunha", "saint kitts and nevis", "saint lucia", "saint martin french part", "saint pierre and miquelon", "saint vincent and the grenadines", "samoa", "san marino", "sao tome and principe", "saudi arabia", "scotland", "senegal", "serbia", "seychelles", "sierra leone", "singapore", "sint maarten dutch part", "slovakia", "slovenia", "solomon islands", "somalia", "south africa", "south georgia and the south sandwich islands", "south korea", "south sudan", "spain", "sri lanka", "sudan", "suriname", "svalbard and jan mayen", "swaziland", "sweden", "switzerland", "syria", "syrian arab republic", "taiwan", "taiwan province of china", "tajikistan", "tanzania", "tanzania united republic of", "thailand", "the bahamas", "the gambia", "timor leste", "togo", "tokelau", "tonga", "trinidad and tobago", "tunisia", "turkey", "turkiye", "turkmenistan", "turks and caicos islands", "tuvalu", "uae", "uganda", "uk", "ukraine", "united arab emirates", "united kingdom", "united states", "united states minor outlying islands", "united states of america", "uruguay", "usa", "uzbekistan", "vanuatu", "vatican city", "venezuela", "venezuela bolivarian republic of", "viet nam", "vietnam", "virgin islands british", "virgin islands u s", "wales", "wallis and futuna", "western sahara", "yemen", "zambia", "zimbabwe"
]);
export function isKnownGlobalFootballCountry(country: unknown): boolean {
  const key = normalizeCompetition(country);
  return GLOBAL_KNOWN_COUNTRY_NAMES.has(key);
}

const GLOBAL_NON_DOMESTIC_COUNTRIES = new Set([
  "world", "international", "international clubs", "europe", "asia", "africa",
  "north america", "south america", "central america", "oceania", "caribbean",
  "uefa", "caf", "afc", "concacaf", "ofc",
]);
const GLOBAL_EUROPE_SCOPE_LABELS = new Set([
  "europe", "european football", "uefa", "uefa region", "european zone",
]);
const GLOBAL_KNOWN_SENIOR_CLUB_COMPETITIONS = /\b(?:afc champions league(?: elite| two)?|caf champions league|concacaf champions cup|copa libertadores|copa sudamericana|ofc champions league|fifa club world cup)\b/;

function isExcludedFromNonEuropeanGlobalScope(country: unknown, countryKey: string): boolean {
  // Egypt is explicitly outside the active Moneyball GLOBAL scope. EUROPA has
  // its own independent geographic/UEFA gate and is not changed by this rule.
  return countryKey === "egypt" ||
    isEuropeanFootballCountry(country) ||
    GLOBAL_EUROPE_SCOPE_LABELS.has(countryKey);
}
const GLOBAL_UNSUPPORTED_INTERNATIONAL_COMPETITION = /\b(?:friendly|friendlies|international|world cup|nations league|national team|qualifying|qualifier|champions league|europa league|conference league|continental|libertadores|sudamericana|champions cup|intercontinental|africa cup of nations|afcon|asian cup|gold cup|copa america|european championship|uefa euro|nations cup)\b/;
const GLOBAL_EXCLUDED_SENIOR_COMPETITION = /\b(?:premier league 2|pl2|professional development league|summer series|women|womens|woman|female|frauen|feminine|femminile|femenina|femenino|ladies|girls|youth|academy|reserve|reserves|development|u(?:15|16|17|18|19|20|21|23)|under ?(?:15|16|17|18|19|20|21|23))\b/;

const GLOBAL_TOP_TWO_DOMESTIC_LEAGUE = /\b(?:abissnet superiore|armenian premier league|azerbaijan premier league|belarusian premier league|premier league of bosnia and herzegovina|first professional league|croatian first football league|hnl|cyprus first division|czech first league|czech second league|superliga|super liga|veikkausliiga|erovnuli liga|gibraltar football league|besta deild|urvalsdeild|premier division|superliga kosovo|virsliga|a lyga|national division|montenegro first league|first macedonian football league|nifl premiership|eliteserien|ekstraklasa|i liga|liga i|liga ii|russian premier league|campionato sammarinese|superliga serbia|slovak super liga|prvaliga|allsvenskan|superettan|swiss super league|swiss challenge league|ukrainian premier league|cymru premier|malawi super league|zambian super league|nigeria national league|rwanda premier league|zimbabwe premier soccer league|kazakhstan premier league|israeli national league|premier league|serie a|serie b|major league soccer|mls|usl championship|liga mx|liga de expansion mx|brasileirao serie a|brasileirao serie b|campeonato brasileiro serie [ab]|primera division argentina|primera nacional|j1 league|j2 league|k league 1|k league 2|a league men|a league|chinese super league|china league one|saudi pro league|saudi professional league|saudi first division|egyptian premier league|egyptian second division|premier soccer league|south african championship|indian super league|i league|uae pro league|uae first division|qatar stars league|qatar second division|botola pro|botola 2|morocco botola|algerian ligue [12]|tunisian ligue [12]|persian gulf pro league|azadegan league|argentina primera division|argentina primera nacional|primera division peru|liga 1 peru|primera a colombia|primera b colombia|liga betplay|liga profesional bolivia|liga paraguay|primera division uruguay|primera division chile|liga de primera chile|primera b chile|primera division ecuador|liga pro|serie b ecuador|primera division costa rica|liga de ascenso costa rica|liga nacional guatemala|primera division guatemala|honduras liga nacional|liga de ascenso honduras|jamaica premier league|canadian premier league|premier league india|indian super league|torneo betplay|division intermedia|segunda division uruguay|liga futve 2|liga de ascenso|national first division|saudi first division|uae division 1|uae first division|qatar second division|oman professional league|iraqi stars league|kuwait premier league|kuwait division one|bangladesh premier league|nigeria premier league|ghana premier league|kenya premier league|tanzania premier league|uganda premier league|senegal premier league|cameroon elite one|cameroon elite two|ivory coast ligue 1|ligue 1 cote d ivoire|linafoot|zimbabwe premier soccer league|new zealand national league|super lig|turkish super lig|1 lig|thai league 1|thai league 2|malaysia super league|vietnam v league 1|v league 2|indonesia liga 1|liga 2 indonesia|liga 1 indonesia)\b/i;
const GLOBAL_MAJOR_DOMESTIC_CUP = /\b(?:fa cup|efl cup|league cup|copa del rey|coppa italia|coupe de france|dfb pokal|knvb beker|belgian cup|croky cup|taca de portugal|taça de portugal|scottish cup|greek cup|turkish cup|turkiye kupas|turkiye kupasi|us open cup|copa do brasil|copa argentina|copa chile|copa colombia|copa au f|copa paraguay|canadian championship|emperor s cup|j league cup|j league ybc levain cup|korean fa cup|korea fa cup|australia cup|chatham cup|new zealand cup|thailand fa cup|thai fa cup|malaysia fa cup|vietnam national cup|indian super cup|durand cup|ghana fa cup|kenya fkf cup|nigeria fa cup|bahrain king cup|kuwait emir cup|oman sultan qaboos cup|iraq fa cup|bangladesh federation cup|f a cup|chinese fa cup|china fa cup|king s cup|kings cup|saudi king cup|egypt cup|nedbank cup|mtn 8|morocco throne cup|coupe d algerie|algerian cup|tunisian cup|tunisia cup|uae president cup|qatar emir cup|qatar cup|crown prince cup|argentine cup|copa de la liga profesional)\b/i;
const GLOBAL_CUP_TYPE_MARKER = /\b(?:cup|copa|coppa|pokal|coupe|taca|puchar|kupa|kupas|kupasi|trophy|shield|beker|kubok|pohar|champions league|europa league|conference league|libertadores|sudamericana)\b/i;

/**
 * A small number of providers return generic legacy labels whose tier is only
 * meaningful together with the country. Keep these exact country/label pairs
 * here instead of broadening generic "Liga 1", "C-League" or "Senior Shield"
 * labels across unrelated federations.
 */
function isGlobalCountrySpecificTopTwoCompetition(country: unknown, label: string): boolean {
  const countryKey = normalizeCompetition(country);
  // Open-Matchday and other non-API fixture feeds often shorten league names.
  // Keep the exceptions exact by country; never admit generic "Premier League"
  // or "Liga 1" across an unreviewed country.
  if (countryKey === "indonesia") {
    return /^(?:liga 1|bri super league|indonesia super league|liga 2|pegadaian championship|championship)$/.test(label);
  }
  if (countryKey === "cambodia") {
    return /^(?:c league|metfone c league|cambodian premier league)$/.test(label);
  }
  if (countryKey === "algeria") return /^(?:ligue 1)$/.test(label);
  if (countryKey === "argentina") return /^(?:liga profesional|primera nacional)$/.test(label);
  if (countryKey === "bolivia") return /^(?:division profesional)$/.test(label);
  if (countryKey === "chile" || countryKey === "costa rica") return /^(?:primera division)$/.test(label);
  if (countryKey === "colombia") return /^(?:primera a)$/.test(label);
  if (countryKey === "ecuador") return /^(?:ligapro serie a|liga pro serie a)$/.test(label);
  if (countryKey === "iraq") return /^(?:stars league|iraqi stars league)$/.test(label);
  if (countryKey === "peru") return /^(?:liga 1)$/.test(label);
  if (countryKey === "south africa") return /^(?:premiership|south african premiership)$/.test(label);
  if (countryKey === "tanzania") return /^(?:ligi kuu bara)$/.test(label);
  if (countryKey === "united arab emirates" || countryKey === "uae") return /^(?:uae pro league)$/.test(label);
  return false;
}

function isGlobalCountrySpecificMajorCup(country: unknown, label: string): boolean {
  return normalizeCompetition(country) === "hong kong" && label === "senior shield";
}

/** Best-effort classification for FootyNomad labels; the GLOBAL allowlist still decides eligibility. */
export function getGlobalCompetitionTypeFromName(competition: unknown): "Cup" | "League" {
  return GLOBAL_CUP_TYPE_MARKER.test(normalizeCompetition(competition)) ? "Cup" : "League";
}


/**
 * Approved product scope for the independent non-EUROPA GLOBAL mode.
 * Geographic Europe and UEFA-associated countries are intentionally excluded
 * because the separate EUROPA mode handles them. League tiers are admitted
 * only by the reviewed top-two catalogue; cup admission uses an explicit
 * non-UEFA major-cup allowlist.
 */
export function isEligibleApiFootballGlobalTargetCompetition(
  country: unknown,
  competition: unknown,
  leagueType: unknown,
): boolean {
  const countryKey = normalizeCompetition(country);
  const label = normalizeCompetition(competition);
  const type = normalizeCompetition(leagueType);
  if (!countryKey ||
      ["unknown", "none", "null", "n a", "not available", "test country"].includes(countryKey) ||
      isExcludedFromNonEuropeanGlobalScope(country, countryKey) ||
      !label || !["league", "cup"].includes(type) ||
      GLOBAL_EXCLUDED_SENIOR_COMPETITION.test(label)) return false;

  if (GLOBAL_NON_DOMESTIC_COUNTRIES.has(countryKey)) {
    return type === "cup" && GLOBAL_KNOWN_SENIOR_CLUB_COMPETITIONS.test(label);
  }
  if (!isKnownGlobalFootballCountry(country)) return false;
  if (type === "league") {
    if (GLOBAL_UNSUPPORTED_INTERNATIONAL_COMPETITION.test(label)) return false;
    if (isGeographicEuropeCountry(country)) {
      // Keep the broader reviewed top-two competition catalogue, but apply the
      // same explicit country-specific exclusions as the geographic-Europe
      // tier helper. A generic substring must not admit lower regional tiers.
      return !TOP_TWO_EXCLUSIONS.test(label) &&
        !isExcludedCountrySpecificTopTwoCompetition(country, label) &&
        TOP_TWO_COMPETITION.test(label);
    }
    return isGlobalCountrySpecificTopTwoCompetition(country, label) ||
      GLOBAL_TOP_TWO_DOMESTIC_LEAGUE.test(label);
  }

  return (isGlobalCountrySpecificMajorCup(country, label) || GLOBAL_MAJOR_DOMESTIC_CUP.test(label)) &&
    !GLOBAL_UNSUPPORTED_INTERNATIONAL_COMPETITION.test(label);
}

/**
 * Global Beta scope: provider-classified domestic senior men's leagues and
 * cups outside the EUROPA country scope (geographic Europe plus UEFA
 * association countries), plus a small explicit allowlist of senior
 * non-European continental club tournaments.
 *
 * This gate is analysis-only. It must not be used by the Europe coupon or
 * result-settlement policy.
 */
export function isEligibleApiFootballGlobalSeniorCompetition(
  country: unknown,
  competition: unknown,
  leagueType: unknown,
): boolean {
  const countryKey = normalizeCompetition(country);
  const label = normalizeCompetition(competition);
  const type = normalizeCompetition(leagueType);
  if (!countryKey || ["unknown", "none", "null", "n a", "not available", "test country"].includes(countryKey) ||
      isExcludedFromNonEuropeanGlobalScope(country, countryKey) ||
      !label || !["league", "cup"].includes(type)) return false;
  if (GLOBAL_EXCLUDED_SENIOR_COMPETITION.test(label)) return false;

  const knownInternationalClubCompetition = GLOBAL_KNOWN_SENIOR_CLUB_COMPETITIONS.test(label);
  if (GLOBAL_NON_DOMESTIC_COUNTRIES.has(countryKey)) {
    return knownInternationalClubCompetition;
  }
  if (GLOBAL_UNSUPPORTED_INTERNATIONAL_COMPETITION.test(label)) return false;
  return true;
}

/** All API-Football senior men's competitions in Europe, including domestic cups
 * and UEFA club/national-team competitions. Youth and women's competitions are
 * excluded by explicit competition markers and team checks at the call site.
 */
export function isEligibleApiFootballSeniorCompetition(
  country: unknown,
  competition: unknown,
  leagueType: unknown,
): boolean {
  const label = normalizeCompetition(competition);
  const type = normalizeCompetition(leagueType);
  if (!label || !["league", "cup"].includes(type)) return false;
  // Domestic competitions must be in geographic Europe (UN M49), not merely
  // a UEFA-member association. A continental exception is allowed only when
  // the competition label explicitly identifies UEFA; generic "Super Cup"
  // labels from Asia/Middle East must never broaden the production scope.
  const explicitUefaCompetition = /\buefa\b/.test(label);
  if (!isGeographicEuropeCountry(country) && !explicitUefaCompetition) return false;
  if (/\b(?:women|womens|woman|female|frauen|feminine|femminile|femenina|femenino|ladies|girls|youth|academy|reserve|reserves|development|u(?:15|16|17|18|19|20|21|23)|under ?(?:15|16|17|18|19|20|21|23))\b/.test(label)) return false;
  return true;
}
