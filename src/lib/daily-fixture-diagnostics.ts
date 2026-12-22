const LABELS: Record<string, string> = {
  eligible: "zakwalifikowane",
  missing_metadata: "brak metadanych meczu lub ligi",
  missing_league_catalog: "brak wpisu w katalogu ligi",
  invalid_league_catalog: "niepełne metadane ligi",
  non_europe_country: "poza zakresem Europy",
  non_global_competition: "nieobsługiwane rozgrywki międzynarodowe",
  cup: "puchar wyłączony z zakresu",
  excluded_competition: "rozgrywki wyłączone",
  excluded_team: "rezerwy lub drużyna młodzieżowa",
  women: "rozgrywki kobiet",
};

/** Translate the provider's stable filter code for the Polish scan report. */
export function labelApiFootballFixtureFilterReason(reason: string): string {
  return LABELS[reason] ?? reason;
}
