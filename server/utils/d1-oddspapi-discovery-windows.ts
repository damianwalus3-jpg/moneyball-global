export const ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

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
 * Group only target dates into UTC windows shorter than ten days.
 * OddsPapi permits sportId + from/to only when the interval is under ten days.
 * One settled-soccer fixture request per window replaces one request per
 * tournament, reducing the free-plan discovery quota without weakening match
 * identity checks performed after the response is received.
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
  let startMs: number | null = null;
  let endMs = 0;
  let targetIds: string[] = [];
  const seenTargetIds = new Set<string>();

  const flush = () => {
    if (startMs == null || targetIds.length === 0) return;
    windows.push({
      from: new Date(startMs).toISOString(),
      to: new Date(endMs).toISOString(),
      target_ids: targetIds,
    });
    startMs = null;
    endMs = 0;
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
    if (startMs == null || targetDayMs > endMs) {
      flush();
      startMs = targetDayMs;
      // The final millisecond remains strictly less than ten days after the window start.
      endMs = startMs + ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS * DAY_MS - 1;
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
      to - from >= ODDS_PAPI_FIXTURE_DISCOVERY_WINDOW_DAYS * DAY_MS) {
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
