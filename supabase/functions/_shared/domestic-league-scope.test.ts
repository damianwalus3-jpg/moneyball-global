import { isEligibleApiFootballDomesticSeniorLeague, isEligibleApiFootballGlobalSeniorCompetition, isEligibleApiFootballGlobalTargetCompetition, isEligibleApiFootballSeniorCompetition, isEligibleDomesticSeniorLeague, isEligibleDomesticTopTwoLeague, isEligibleOpenMatchdayTier, isEligibleOpenMatchdayGlobalLeague, isUefaNationsLeagueCompetition, getGlobalCompetitionTypeFromName } from "./domestic-league-scope.ts";

Deno.test("raw source inventory includes senior men's domestic leagues at every tier", () => {
  const accepted: Array<[string,string]> = [
    ["Northern Ireland","Championship"],["France","National 2 - Group C"],
    ["Czech Republic","3. liga - CFL B"],["England","National League - North"],
    ["England","Non League Premier - Isthmian"],["Scotland","Football League - Lowland League"],
    ["Ukraine","Persha Liga"],["Germany","Oberliga - Hessen"],["Bulgaria","Third League - Northeast"],
    ["Bosnia","1st League - RS"],["Poland","III Liga - Group 3"],["Spain","Tercera División RFEF - Group 13"],["Lithuania","TOPLYGA"],["Albania","Abissnet Superiore"],["San Marino","Campionato Sammarinese"],["Finland","Kakkonen"],["Faroe Islands","Meistaradeildin menn"]
  ];
  for (const [country,competition] of accepted) {
    if (!isEligibleDomesticSeniorLeague(country,competition)) throw new Error(`Expected raw senior fixture: ${country} / ${competition}`);
  }
});

Deno.test("raw inventory excludes cups, UEFA, women and youth competitions", () => {
  const rejected: Array<[string,string]> = [
    ["England","EFL Trophy"],["England","Premier League Cup"],["Italy","Coppa Italia Serie D"],
    ["France","Coupe de France"],["Spain","Primera Federación U19"],["England","Professional Development League"],
    ["Sweden","Damallsvenskan"],["Poland","Ekstraliga Women"],["Serbia","Kupa Srbije"],["Poland","Puchar Polski"],["Portugal","Taça de Portugal"],["World","UEFA Nations League"],
    ["World","UEFA Champions League"],["England","Premier League 2"],["England","Premier League - Summer Series"]
  ];
  for (const [country,competition] of rejected) {
    if (isEligibleDomesticSeniorLeague(country,competition)) throw new Error(`Unexpected raw fixture: ${country} / ${competition}`);
  }
  if (!isUefaNationsLeagueCompetition("UEFA Nations League - League B")) throw new Error("Nations League classifier regression");
});

Deno.test("OpenMatchday source scope includes only its published geographic-Europe tiers one and two", () => {
  const accepted: Array<[string,string]> = [
    ["England","Premier League"],["England","Championship"],["Germany","Bundesliga"],
    ["Germany","2. Bundesliga"],["France","Ligue 1"],["France","Ligue 2"],
    ["Italy","Serie A"],["Italy","Serie B"],["Ukraine","Persha Liga"],
    ["Northern Ireland","Championship"],["Scotland","Championship"],["Wales","Cymru North"],
    ["Iceland","Lengjudeild karla"],["Faroe Islands","Meistaradeildin"],
    ["Albania","Abissnet Superiore"],["Bosnia and Herzegovina","WWIN Liga Bosne i Hercegovine"],["Bosnia","1st League - RS"],
    ["Bulgaria","efbet League"],["Lithuania","TOPLYGA"],["Luxembourg","BGL Ligue"],["Latvia","Virsliga"],["Estonia","Meistriliiga"],["Estonia","Esiliiga"],["Belgium","Jupiler Pro League"],["Belgium","Challenger Pro League"],["Switzerland","Challenge League"],["Northern Ireland","NIFL Championship"],["Malta","Maltese Challenge League"]
  ];
  for (const [country,competition] of accepted) {
    if (!isEligibleDomesticTopTwoLeague(country,competition)) throw new Error(`Expected tier 1/2: ${country} / ${competition}`);
  }
  const rejected: Array<[string,string]> = [
    ["France","National 2 - Group C"],["Czech Republic","3. liga - CFL B"],
    ["England","National League - North"],["Scotland","Lowland League"],
    ["Germany","Oberliga - Hessen"],["Bulgaria","Third League - Northeast"],
    ["Poland","III Liga - Group 3"],["Spain","Tercera División RFEF - Group 13"],["Spain","Segunda División RFEF - Group 1"],["England","Non League Premier - Southern South"],["Germany","Regionalliga - Nord"],["Germany","Oberliga - Rheinland-Pfalz / Saar"],["Bulgaria","Third League - Southwest"],["Belarus","Second League - Group A"],["England","EFL Trophy"],["England","Premier League 2"],["Sweden","Damallsvenskan"],
    ["World","UEFA Nations League"],["Turkey","Super Lig"]
  ];
  for (const [country,competition] of rejected) {
    if (isEligibleDomesticTopTwoLeague(country,competition)) throw new Error(`Unexpected tier 1/2: ${country} / ${competition}`);
  }
});

Deno.test("OpenMatchday tier metadata admits only folders one and two", () => {
  for (const folder of ["ENG_1_Premier-League","ENG_2_Championship","DEU_1_Bundesliga","FRA_2_Ligue-2"]) {
    if (!isEligibleOpenMatchdayTier(folder)) throw new Error(`Expected eligible folder: ${folder}`);
  }
  for (const folder of ["ENG_3_League-One","ENG_4_League-Two","ENG_1_FA-Cup","ENG_1_Womens-Super-League","invalid"]) {
    if (isEligibleOpenMatchdayTier(folder)) throw new Error(`Unexpected eligible folder: ${folder}`);
  }
});


Deno.test("API-Football League type accepts every geographic-European domestic tier regardless of local naming", () => {
  const accepted: Array<[string,string,string]> = [
    ["Poland","Senior Football Competition","League"],
    ["England","Regional Premier Series","League"],
    ["Germany","Landesklasse Staffel 4","League"],
    ["France","Division Territoriale A","League"],
    ["Serbia","Prva Liga","League"],
  ];
  for (const [country,competition,type] of accepted) {
    if (!isEligibleApiFootballDomesticSeniorLeague(country,competition,type)) {
      throw new Error(`Expected API-Football domestic league: ${country} / ${competition}`);
    }
  }
  const rejected: Array<[string,string,string]> = [
    ["England","National Cup","League"],
    ["Spain","Copa Regional","Cup"],
    ["World","UEFA Nations League","League"],
    ["Sweden","Damallsvenskan","League"],
    ["England","Premier League 2","League"],
    ["USA","Major League Soccer","League"],
    ["England","Regional Premier Series","Regional"],
  ];
  for (const [country,competition,type] of rejected) {
    if (isEligibleApiFootballDomesticSeniorLeague(country,competition,type)) {
      throw new Error(`Unexpected API-Football competition: ${country} / ${competition} / ${type}`);
    }
  }
});


Deno.test("API-Football senior competition scope is geographic-Europe plus explicit UEFA", () => {
  const accepted: Array<[string,string,string]> = [
    ["Lithuania","UEFA Europa Conference League","Cup"],
    ["World","UEFA Europa League","Cup"],
    ["World","UEFA Nations League","League"],
    ["England","FA Cup","Cup"],
    ["Belgium","Jupiler Pro League","League"],
  ];
  for (const [country,competition,type] of accepted) {
    if (!isEligibleApiFootballSeniorCompetition(country,competition,type)) {
      throw new Error("Expected eligible European/UEFA fixture: " + country + " / " + competition);
    }
  }

  const rejected: Array<[string,string,string]> = [
    ["Azerbaijan","Premyer Liqa","League"],
    ["Israel","Ligat Winner","League"],
    ["Bahrain","Super Cup","Cup"],
    ["World","UAE-Qatar Super Cup","Cup"],
    ["World","Asian Champions League","Cup"],
    ["World","UEFA Youth League","League"],
    ["World","UEFA Women's Champions League","Cup"],
    ["USA","Major League Soccer","League"],
  ];
  for (const [country,competition,type] of rejected) {
    if (isEligibleApiFootballSeniorCompetition(country,competition,type)) {
      throw new Error("Unexpected out-of-scope fixture: " + country + " / " + competition);
    }
  }
});


Deno.test("Global Beta admits worldwide domestic senior leagues and cups but only named senior club tournaments", () => {
  const accepted: Array<[string,string,string]> = [
    ["United States","Major League Soccer","League"],
    ["Brazil","Serie A","League"],
    ["Japan","J1 League","League"],
    ["Australia","A-League Men","League"],
    ["South Africa","Premier Soccer League","League"],
    ["United States","US Open Cup","Cup"],
    ["Brazil","Copa do Brasil","Cup"],
    ["World","AFC Champions League Elite","Cup"],
    ["World","CAF Champions League","Cup"],
    ["World","CONCACAF Champions Cup","Cup"],
    ["World","Copa Libertadores","Cup"],
    ["World","Copa Sudamericana","Cup"],
    ["World","OFC Champions League","Cup"],
    ["World","FIFA Club World Cup","Cup"],
  ];
  for (const [country,competition,type] of accepted) {
    if (!isEligibleApiFootballGlobalSeniorCompetition(country,competition,type)) {
      throw new Error("Expected Global Beta fixture: " + country + " / " + competition + " / " + type);
    }
  }

  const rejected: Array<[string,string,string]> = [
    ["World","UEFA Europa League","Cup"],
    ["Europe","UEFA Champions League","Cup"],
    ["UEFA","UEFA Europa League","Cup"],
    ["","Major League Soccer","League"],
    ["Unknown","Premier League","League"],
    ["World","Africa Cup of Nations","Cup"],
    ["World","AFC Asian Cup","Cup"],
    ["World","CONCACAF Gold Cup","Cup"],
    ["World","Copa America","Cup"],
    ["World","Unknown Cup","Cup"],
    ["World","FIFA World Cup","Cup"],
    ["World","Asian Champions League","Cup"],
    ["World","International Friendly","Cup"],
    ["United States","Club Friendlies","Cup"],
    ["Brazil","Brazilian Women's League","League"],
    ["Japan","J League U21","League"],
    ["Egypt","Reserve League","League"],
    ["United States","Major League Soccer","Regional"],
  ];
  for (const [country,competition,type] of rejected) {
    if (isEligibleApiFootballGlobalSeniorCompetition(country,competition,type)) {
      throw new Error("Unexpected Global Beta fixture: " + country + " / " + competition + " / " + type);
    }
  }
});

Deno.test("Global Beta never changes the existing Europe-specific API-Football scope", () => {
  if (isEligibleApiFootballSeniorCompetition("United States","Major League Soccer","League")) {
    throw new Error("Global mode must not broaden European production scope");
  }
  if (!isEligibleApiFootballSeniorCompetition("Belgium","Jupiler Pro League","League")) {
    throw new Error("European domestic competition unexpectedly rejected");
  }
});


Deno.test("approved GLOBAL product scope accepts worldwide tier 1/2 leagues and selected major cups only", () => {
  const accepted: Array<[string,string,string]> = [
    ["United States","Major League Soccer","League"],
    ["United States","USL Championship","League"],
    ["Brazil","Serie A","League"],
    ["Brazil","Serie B","League"],
    ["Brazil","Brasileirao Serie A","League"],
    ["Brazil","Brasileirao Serie B","League"],
    ["Argentina","Primera División Argentina","League"],
    ["Colombia","Primera A Colombia","League"],
    ["China","Chinese Super League","League"],
    ["Mexico","Liga MX","League"],
    ["Mexico","Liga de Expansión MX","League"],
    ["Australia","A-League Men","League"],
    ["Morocco","Botola Pro 1","League"],
    ["Algeria","Algerian Ligue 1","League"],
    ["Nigeria","Nigeria Premier League","League"],
    ["Saudi Arabia","Saudi Pro League","League"],
    ["Costa Rica","Primera Division Costa Rica","League"],
    ["Japan","J1 League","League"],
    ["Japan","J2 League","League"],
    ["South Korea","K League 1","League"],
    ["South Korea","K League 2","League"],
    ["Australia","A-League Men","League"],
    ["South Africa","Premier Soccer League","League"],
    ["Saudi Arabia","Saudi Pro League","League"],
    ["Uruguay","Segunda Division Uruguay","League"],
    ["Venezuela","Liga FUTVE 2","League"],
    ["Paraguay","Division Intermedia","League"],
    ["New Zealand","New Zealand National League","League"],
    ["Nigeria","Nigeria Premier League","League"],
    ["South Africa","National First Division","League"],
    ["Indonesia","Liga 1","League"],
    ["Indonesia","BRI Super League","League"],
    ["Indonesia","Liga 2","League"],
    ["Indonesia","Pegadaian Championship","League"],
    ["Indonesia","Championship","League"],
    ["Cambodia","C-League","League"],
    ["Cambodia","Cambodian Premier League","League"],
    ["Hong Kong","Senior Shield","Cup"],
    ["United States","US Open Cup","Cup"],
    ["Brazil","Copa do Brasil","Cup"],
    ["Japan","Emperor's Cup","Cup"],
    ["New Zealand","Chatham Cup","Cup"],
    ["Thailand","Thai FA Cup","Cup"],
    ["India","Indian Super Cup","Cup"],
    ["Nigeria","Nigeria FA Cup","Cup"],
    ["World","AFC Champions League Elite","Cup"],
    ["World","CAF Champions League","Cup"],
    ["World","CONCACAF Champions Cup","Cup"],
    ["World","Copa Libertadores","Cup"],
    ["World","Copa Sudamericana","Cup"],
    ["World","OFC Champions League","Cup"],
    ["World","FIFA Club World Cup","Cup"],
  ];
  for (const [country, competition, type] of accepted) {
    if (!isEligibleApiFootballGlobalTargetCompetition(country, competition, type)) {
      throw new Error("Expected approved GLOBAL competition: " + country + " / " + competition + " / " + type);
    }
  }

  const rejected: Array<[string,string,string]> = [
    // Geographic Europe and UEFA-associated countries are the separate EUROPA product.
    ["Albania","Abissnet Superiore","League"],
    ["Belgium","Jupiler Pro League","League"],
    ["England","Premier League","League"],
    ["England","FA Cup","Cup"],
    ["France","Ligue 1","League"],
    ["Germany","Bundesliga","League"],
    ["Italy","Serie A","League"],
    ["Netherlands","Eredivisie","League"],
    ["Portugal","Primeira Liga","League"],
    ["Scotland","Premiership","League"],
    ["Spain","La Liga","League"],
    ["Turkey","Super Lig","League"],
    ["Türkiye","Süper Lig","League"],
    ["Israel","Israeli Premier League","League"],
    ["Cyprus","Cyprus First Division","League"],
    ["Kazakhstan","Kazakhstan Premier League","League"],
    ["Armenia","Armenian Premier League","League"],
    ["Georgia","Erovnuli Liga","League"],
    ["Egypt","Egypt Cup","Cup"],
    ["World","UEFA Champions League","Cup"],
    ["Europe","UEFA Champions League","Cup"],
    ["UEFA","UEFA Europa League","Cup"],
    ["England","League One","League"],
    ["England","League Two","League"],
    ["Scotland","Lowland League","League"],
    ["Scotland","Highland League","League"],
    ["Scotland","Football League - Lowland League","League"],
    ["Philippines","Liga 1","League"],
    ["Philippines","Liga 2","League"],
    ["Indonesia","Liga 3","League"],
    ["Cambodia","Cambodia League 2","League"],
    ["Philippines","Liga 1","League"],
    ["Hong Kong","Senior Shield","League"],
    ["Japan","Senior Shield","Cup"],
    ["Germany","Regionalliga Nord","League"],
    ["Brazil","Serie C","League"],
    ["Egypt","Egypt Cup","Cup"],
    ["United States","Premier League 2","League"],
    ["Japan","J3 League","League"],
    ["Brazil","Serie D","League"],
    ["Venezuela","Liga FUTVE 3","League"],
    ["South Korea","K League 3","League"],
    ["World","FIFA World Cup","Cup"],
    ["World","Africa Cup of Nations","Cup"],
    ["World","AFC Asian Cup","Cup"],
    ["World","CONCACAF Gold Cup","Cup"],
    ["World","Copa America","Cup"],
    ["United States","Unknown Cup","Cup"],
    ["Peru","Copa Peru","Cup"],
    ["Mexico","Copa MX","Cup"],
    ["England","EFL Trophy","Cup"],
    ["England","Premier League 2","League"],
    ["Brazil","Brazilian Women's League","League"],
    ["Japan","J League U21","League"],
    ["United States","Club Friendlies","Cup"],
    ["World","UEFA Youth League","Cup"],
  ];
  for (const [country, competition, type] of rejected) {
    if (isEligibleApiFootballGlobalTargetCompetition(country, competition, type)) {
      throw new Error("Unexpected approved GLOBAL competition: " + country + " / " + competition + " / " + type);
    }
  }
});



Deno.test("GLOBAL senior competition gate rejects Europe but accepts non-European federations", () => {
  const rejected = [
    ["England", "Premier League", "League"],
    ["Scotland", "Premiership", "League"],
    ["Belgium", "Jupiler Pro League", "League"],
    ["Turkey", "Super Lig", "League"],
    ["Türkiye", "Süper Lig", "League"],
    ["Israel", "Ligat Winner", "League"],
    ["Cyprus", "Cyprus First Division", "League"],
    ["Kazakhstan", "Kazakhstan Premier League", "League"],
    ["Armenia", "Armenian Premier League", "League"],
    ["Georgia", "Erovnuli Liga", "League"],
    ["Egypt", "Premier League", "League"],
    ["Egypt", "Egyptian Premier League", "League"],
    ["Egypt", "Egypt Cup", "Cup"],
    ["World", "UEFA Champions League", "Cup"],
    ["Europe", "UEFA Champions League", "Cup"],
    ["UEFA", "UEFA Europa League", "Cup"],
  ] as const;
  for (const [country, competition, type] of rejected) {
    if (isEligibleApiFootballGlobalSeniorCompetition(country, competition, type)) {
      throw new Error("European competition leaked into GLOBAL: " + country + " / " + competition);
    }
  }
  const accepted = [
    ["Brazil", "Serie A", "League"],
    ["Japan", "J1 League", "League"],
    ["Saudi Arabia", "Saudi Pro League", "League"],
    ["World", "AFC Champions League Elite", "Cup"],
    ["World", "CAF Champions League", "Cup"],
    ["World", "Copa Libertadores", "Cup"],
  ] as const;
  for (const [country, competition, type] of accepted) {
    if (!isEligibleApiFootballGlobalSeniorCompetition(country, competition, type)) {
      throw new Error("Non-European GLOBAL competition rejected: " + country + " / " + competition);
    }
  }
});

Deno.test("GLOBAL archive feeds are limited to reviewed senior men's top-two domestic leagues outside the EUROPA geographic and UEFA scope", () => {
  const sources: Array<[string,string]> = [
    ["Ghana","Ghana Premier League"],
    ["Kenya","Kenya Premier League"],
    ["Malawi","Malawi Super League"],
    ["Nigeria","Nigeria National League"],
    ["Rwanda","Rwanda Premier League"],
    ["Senegal","Senegal Premier League"],
    ["Tanzania","Tanzanian Premier League"],
    ["Uganda","Uganda Premier League"],
    ["Zambia","Zambian Super League"],
    ["Zimbabwe","Zimbabwe Premier Soccer League"],
  ];
  for (const [country, competition] of sources) {
    if (!isEligibleApiFootballGlobalTargetCompetition(country, competition, "League")) {
      throw new Error("OpenFootball archive source outside non-European GLOBAL top-two allowlist: " + country + " / " + competition);
    }
  }
});

Deno.test("FootyNomad recognizes explicitly approved continental club tournaments as cups", () => {
  const competitions = [
    "AFC Champions League Elite",
    "CAF Champions League",
    "OFC Champions League",
    "Copa Libertadores",
    "Copa Sudamericana",
  ];
  for (const competition of competitions) {
    const type = getGlobalCompetitionTypeFromName(competition);
    if (type !== "Cup") throw new Error("Expected cup classification for " + competition);
    if (!isEligibleApiFootballGlobalTargetCompetition("World", competition, type)) {
      throw new Error("Expected approved continental club cup: " + competition);
    }
  }
  for (const competition of ["UEFA Champions League", "UEFA Europa League", "UEFA Europa Conference League"]) {
    if (isEligibleApiFootballGlobalTargetCompetition("World", competition, getGlobalCompetitionTypeFromName(competition))) {
      throw new Error("UEFA competition must remain in EUROPA only: " + competition);
    }
  }
  if (isEligibleApiFootballGlobalTargetCompetition("World", "UEFA Youth League", getGlobalCompetitionTypeFromName("UEFA Youth League"))) {
    throw new Error("Youth club competitions must remain excluded");
  }
});

Deno.test("FootyNomad competition labels classify known cup markers before the explicit GLOBAL allowlist", () => {
  const cases: Array<[string, "Cup" | "League"]> = [
    ["Premier League", "League"],
    ["J1 League", "League"],
    ["Greek Cup", "Cup"],
    ["Emperor's Cup", "Cup"],
    ["Türkiye Kupası", "Cup"],
    ["Copa do Brasil", "Cup"],
    ["DFB Pokal", "Cup"],
    ["Cup", "Cup"],
  ];
  for (const [label, expected] of cases) {
    const actual = getGlobalCompetitionTypeFromName(label);
    if (actual !== expected) throw new Error(`Unexpected type for ${label}: ${actual}`);
  }
  if (isEligibleApiFootballGlobalTargetCompetition("Japan", "Cup", getGlobalCompetitionTypeFromName("Cup"))) {
    throw new Error("An ambiguous generic Cup label must remain excluded by the allowlist");
  }
  if (!isEligibleApiFootballGlobalTargetCompetition("Brazil", "Copa do Brasil", getGlobalCompetitionTypeFromName("Copa do Brasil"))) {
    throw new Error("A named approved non-European domestic cup should be accepted");
  }
  if (!isEligibleApiFootballGlobalTargetCompetition("Japan", "Emperor's Cup", getGlobalCompetitionTypeFromName("Emperor's Cup"))) {
    throw new Error("A named approved Japanese cup should be accepted");
  }
});


Deno.test("Open-Matchday GLOBAL exact country/league allowlist admits supported senior tier-one/two feeds only", () => {
  const accepted: Array<[string,string,string]> = [
    ["ALG_1_ligue-1", "Algeria", "Ligue 1"],
    ["ARG_1_liga-profesional", "Argentina", "Liga Profesional"],
    ["ARG_2_primera-nacional", "Argentina", "Primera Nacional"],
    ["BOL_1_division-profesional", "Bolivia", "División Profesional"],
    ["CHI_1_primera-division", "Chile", "Primera División"],
    ["COL_1_primera-a", "Colombia", "Primera A"],
    ["CRC_1_primera-division", "Costa Rica", "Primera División"],
    ["ECU_1_liga-pro", "Ecuador", "LigaPro Serie A"],
    ["IRQ_1_stars-league", "Iraq", "Stars League"],
    ["PER_1_liga-1", "Peru", "Liga 1"],
    ["RSA_1_premiership", "South Africa", "Premiership"],
    ["TAN_1_ligi-kuu-bara", "Tanzania", "Ligi Kuu Bara"],
    ["UAE_1_uae-league", "United Arab Emirates", "UAE Pro League"],
    ["BRA_2_serie-b", "Brazil", "Brasileirão Série B"],
    ["USA_2_usl-championship", "United States", "USL Championship"],
  ];
  for (const [folder,country,competition] of accepted) {
    if (!isEligibleOpenMatchdayGlobalLeague(folder,country,competition)) {
      throw new Error(`Expected Open-Matchday GLOBAL: ${folder} / ${country} / ${competition}`);
    }
  }
  const rejected: Array<[string,string,string]> = [
    ["EGY_1_premier-league", "Egypt", "Premier League"],
    ["ENG_1_premier-league", "England", "Premier League"],
    ["UEFA_1_champions-league", "World", "UEFA Champions League"],
    ["USA_3_usl-league-two", "United States", "USL League Two"],
    ["ALG_CUP_algerian-cup", "Algeria", "Algerian Cup"],
    ["ALG_U21_pro-league", "Algeria", "U21 Pro League"],
    ["ALG_1_ligue-1", "Algeria", "Women Ligue 1"],
  ];
  for (const [folder,country,competition] of rejected) {
    if (isEligibleOpenMatchdayGlobalLeague(folder,country,competition)) {
      throw new Error(`Unexpected Open-Matchday GLOBAL: ${folder} / ${country} / ${competition}`);
    }
  }
});


Deno.test("Open-Matchday GLOBAL manifest exact allowlist keeps every selected non-European tier-one/two league eligible", () => {
  const cases: Array<[string,string,string]> = [
    ["ALG_1_ligue-1","Algeria","Ligue 1"],
    ["ARG_1_liga-profesional","Argentina","Liga Profesional"],
    ["ARG_2_primera-nacional","Argentina","Primera Nacional"],
    ["AUS_1_a-league","Australia","A-League"],
    ["BHR_1_premier-league","Bahrain","Premier League"],
    ["BOL_1_division-profesional","Bolivia","División Profesional"],
    ["BRA_1_serie-a","Brazil","Brasileirão Série A"],
    ["BRA_2_serie-b","Brazil","Brasileirão Série B"],
    ["CHI_1_primera-division","Chile","Primera División"],
    ["CHN_1_super-league","China","Chinese Super League"],
    ["COL_1_primera-a","Colombia","Primera A"],
    ["CRC_1_primera-division","Costa Rica","Primera División"],
    ["ECU_1_liga-pro","Ecuador","LigaPro Serie A"],
    ["GHA_1_premier-league","Ghana","Premier League"],
    ["HKG_1_premier-league","Hong Kong","Premier League"],
    ["IDN_1_liga-1","Indonesia","Liga 1"],
    ["IND_1_super-league","India","Indian Super League"],
    ["IRQ_1_stars-league","Iraq","Stars League"],
    ["ISR_1_premier-league","Israel","Premier League"],
    ["JAM_1_premier-league","Jamaica","Premier League"],
    ["JOR_1_premier-league","Jordan","Premier League"],
    ["JPN_1_j1-league","Japan","J1 League"],
    ["KAZ_1_premier-league","Kazakhstan","Premier League"],
    ["KOR_1_k-league-1","South Korea","K League 1"],
    ["KUW_1_premier-league","Kuwait","Premier League"],
    ["MAR_1_botola-pro","Morocco","Botola Pro"],
    ["MEX_1_liga-mx","Mexico","Liga MX"],
    ["MEX_2_liga-expansion","Mexico","Liga de Expansión MX"],
    ["NGA_1_npfl","Nigeria","Nigeria Premier League"],
    ["PER_1_liga-1","Peru","Liga 1"],
    ["RSA_1_premiership","South Africa","Premiership"],
    ["SAU_1_pro-league","Saudi Arabia","Saudi Pro League"],
    ["TAN_1_ligi-kuu-bara","Tanzania","Ligi Kuu Bara"],
    ["THA_1_thai-league-1","Thailand","Thai League 1"],
    ["UAE_1_uae-league","United Arab Emirates","UAE Pro League"],
    ["USA_1_mls","United States","Major League Soccer"],
    ["USA_2_usl-championship","United States","USL Championship"],
  ];
  for (const [folder,country,competition] of cases) {
    if (!isEligibleOpenMatchdayGlobalLeague(folder,country,competition)) {
      throw new Error(`Open-Matchday GLOBAL source allowlist rejected ${folder}: ${country} / ${competition}`);
    }
  }
  if (cases.length !== 37) throw new Error("Open-Matchday GLOBAL manifest unexpectedly changed");
});
