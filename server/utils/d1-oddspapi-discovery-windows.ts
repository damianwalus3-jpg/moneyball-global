export const ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS = 9;
export const ODDS_PAPI_FIXTURE_KICKOFF_TOLERANCE_MS = 4 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PROVIDER_WINDOW_MS = 10 * DAY_MS;

export interface OddsPapiFixtureDiscoveryTarget {
  id: string;
  kickoff_at: string;
}

export interface OddsPapiSettledFixtureDiscoveryWindow {
  from: string;
  to: string;
  target_ids: string[];
}

/**
 * Group targeted UTC dates into non-overlapping windows whose API interval is
 * under ten days, including the existing four-hour fixture-kickoff tolerance
 * on both edges. Each window can therefore be queried with one /fixtures call.
 */
export function buildOddsPapiSettledFixtureDiscoveryWindows(
  targets: readonly OddsPapiFixtureDiscoveryTarget[],
): OddsPapiSettledFixtureDiscoveryWindow[] {
  const valid = targets.flatMap(target => {
    const kickoff = Date.parse(String(target.kickoff_at ?? ""));
    const id = String(target.id ?? "").trim();
    if (!id || !Number.isFinite(kickoff)) return [];
    return [{ id, kickoff }];
  }).sort((left, right) =>
    left.kickoff - right.kickoff || left.id.localeCompare(right.id)
  );

  const windows: OddsPapiSettledFixtureDiscoveryWindow[] = [];
  let targetStartDayMs: number | null = null;
  let windowFromMs = 0;
  let windowToMs = 0;
  let targetIds: string[] = [];
  const seenTargetIds = new Set<string>();

  const flush = () => {
    if (targetStartDayMs == null || targetIds.length === 0) return;
    windows.push({
      from: new Date(windowFromMs).toISOString(),
      to: new Date(windowToMs).toISOString(),
      target_ids: targetIds,
    });
    targetStartDayMs = null;
    windowFromMs = 0;
    windowToMs = 0;
    targetIds = [];
  };

  for (const target of valid) {
    if (seenTargetIds.has(target.id)) continue;
    const targetDate = new Date(target.kickoff);
    const targetDayMs = Date.UTC(
      targetDate.getUTCFullYear(),
      targetDate.getUTCMonth(),
      targetDate.getUTCDate(),
    );
    if (targetStartDayMs == null ||
        targetDayMs >= targetStartDayMs + ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS * DAY_MS) {
      flush();
      targetStartDayMs = targetDayMs;
      windowFromMs = targetStartDayMs - ODDS_PAPI_FIXTURE_KICKOFF_TOLERANCE_MS;
      windowToMs = targetStartDayMs +
        ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS * DAY_MS +
        ODDS_PAPI_FIXTURE_KICKOFF_TOLERANCE_MS - 1;
    }
    targetIds.push(target.id);
    seenTargetIds.add(target.id);
  }
  flush();

  return windows;
}

export function buildOddsPapiSettledFixturesWindowPath(
  window: OddsPapiSettledFixtureDiscoveryWindow,
): string {
  const from = Date.parse(window.from);
  const to = Date.parse(window.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from ||
      to - from >= MAX_PROVIDER_WINDOW_MS) {
    throw new Error("ODDSPAPI_INVALID_FIXTURE_DISCOVERY_WINDOW");
  }
  if (!Array.isArray(window.target_ids) || window.target_ids.length === 0) {
    throw new Error("ODDSPAPI_EMPTY_FIXTURE_DISCOVERY_WINDOW");
  }
  const params = new URLSearchParams({
    sportId: "10",
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    statusId: "2",
    language: "en",
  });
  return "/fixtures?" + params.toString();
}
