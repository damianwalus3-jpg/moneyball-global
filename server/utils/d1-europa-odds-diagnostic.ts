export interface ApiFootballFixtureStartDiagnosticInput {
  matched_fixtures: number;
  started_or_finished_fixtures: number;
}

/**
 * Explain a no-quote scan accurately when every matched provider event has
 * already kicked off. The importer deliberately skips those rows before
 * examining bookmaker groups, so "no bookmaker data" would be misleading.
 */
export function getApiFootballAllMatchedFixturesStartedDiagnostic(
  input: ApiFootballFixtureStartDiagnosticInput,
): { code: "ALL_MATCHED_FIXTURES_ALREADY_STARTED"; message: string } | null {
  const matched = input.matched_fixtures;
  const started = input.started_or_finished_fixtures;
  if (!Number.isSafeInteger(matched) || matched <= 0 ||
      !Number.isSafeInteger(started) || started < matched) {
    return null;
  }

  return {
    code: "ALL_MATCHED_FIXTURES_ALREADY_STARTED",
    message:
      "Wszystkie " + matched +
      " dopasowane pozycje kursowe dotyczą spotkań, które już się rozpoczęły lub zakończyły. " +
      "Nie można użyć ich jako kursów przedmeczowych. Uruchom skan przed rozpoczęciem spotkań.",
  };
}
