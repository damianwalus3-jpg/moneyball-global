import { describe, expect, it } from "vitest";
import {
  advanceOddsRelayG3Import,
  buildOddsRelayEventStateParams,
  diagnoseOddsRelayG3ClosingMarkets,
  diagnoseOddsRelayG3ClosingEventMatches,
  filterOddsRelayGlobalFallbackTargets,
  getOddsRelayG3TargetRegionAssignment,
  getOddsRelayG3EventStateWindow,
  isCurrentOddsRelayG3Plan,
  splitOddsRelayG3EventStateWindow,
  matchOddsRelayG3SportKeys,
  migrateOddsRelayG3PlanProgressV6,
  ODDSRELAY_G3_PLAN_VERSION,
  oddsRelayEventMatchesG3Target,
  oddsRelayGlobalFallbackEventStateMatchesG3Target,
  withOddsRelayG3ImportLease,
  oddsRelayEventStateMatchesG3Target,
  parseOddsRelayG3ClosingEvents,
  resolveOddsRelayG3Region,
  summarizeOddsRelayG3PublicHealth,
  ODDSRELAY_G3_HISTORY_START_DAY,
  ODDSRELAY_G3_TOKEN_RESERVE,
} from "./d1-global-g3-oddsrelay";

const target = {
  id: "target-1",
  owner_id: "owner-1",
  external_id: "123",
  source: "API-Football-Global-History",
  country: "Ghana",
  competition: "Premier League",
  gender: "men",
  home_team: "Asante Kotoko",
  away_team: "Hearts of Oak",
  kickoff_at: "2026-12-12T15:00:00.000Z",
  sport_keys: ["soccer_ghana_premier_league"],
};

describe("OddsRelay GLOBAL historical importer", () => {
  it("exposes only aggregate OddsRelay G3 health and marks an old discovery plan as stale", () => {
    const current = summarizeOddsRelayG3PublicHealth({
      status: "running",
      imported_rows: 12,
      updated_at: "2026-12-29T16:30:00.000Z",
      last_id: JSON.stringify({
        version: 6,
        owner_id: "owner-secret",
        phase: "import",
        archive_from: "2026-11-16",
        archive_to: "2026-12-28",
        history_rows_total: 1803,
        eligible_targets_total: 525,
        validation_targets_total: 164,
        holdout_targets_total: 361,
        targets_with_sport_keys: 500,
        targets_unmapped: 25,
        jobs: [{ complete: true }, { complete: false }],
        stats: {
          discovery_requests: 12,
          discovery_events_seen: 340,
          discovery_target_links: 95,
          discovery_window_splits: 3,
          closing_events_with_id: 10,
          closing_events_with_event_id_alias: 2,
          closing_events_with_sport_key: 9,
          closing_events_matching_provider_event_id: 8,
          closing_events_matching_id_and_sport_key: 7,
          closing_events_matching_id_sport_and_teams: 5,
          closing_events_matching_full_identity: 4,
          closing_market_diagnostics: {
            events_with_bookmakers: 4,
            bookmakers_seen: 5,
            bookmakers_with_provider_key: 4,
            bookmakers_with_title: 5,
            bookmakers_with_derived_key: 1,
            bookmakers_without_usable_identity: 0,
            bookmakers_with_h2h: 4,
            h2h_markets_seen: 4,
            outcomes_seen: 12,
            outcomes_with_recognized_selection: 12,
            outcomes_with_valid_price: 12,
            outcomes_with_valid_close_at: 12,
            outcomes_with_valid_first_seen: 12,
            outcomes_with_all_valid_fields: 12,
            h2h_markets_with_all_1x2_selections: 4,
            h2h_markets_with_complete_timed_triplets: 4,
            h2h_markets_missing_selection: 0,
            h2h_markets_duplicate_selection: 0,
            h2h_markets_invalid_price: 0,
            h2h_markets_invalid_close_at: 0,
            h2h_markets_invalid_first_seen: 0,
            h2h_markets_close_after_kickoff: 0,
            h2h_markets_first_seen_after_kickoff: 0,
            h2h_markets_timestamp_spread: 0,
          },
          pages_fetched: 2,
          events_seen: 80,
          events_matched: 21,
          unmatched_events: 5,
          ambiguous_events: 0,
          quotes_saved: 12,
          complete_bookmaker_triplets: 4,
          tokens_spent: 150,
          tokens_remaining: 4850,
        },
        last_step_reason: "BOUNDED_STEP_COMPLETE",
        last_step_at: "2026-12-29T16:30:00.000Z",
      }),
    }, "owner-secret");
    expect(current).toMatchObject({
      status: "running",
      phase: "import",
      plan_version: 6,
      plan_current: true,
      targets_total: 525,
      jobs_total: 2,
      jobs_completed: 1,
      discovery_target_links: 95,
      discovery_window_splits: 3,
      closing_events_with_id: 10,
      closing_events_with_event_id_alias: 2,
      closing_events_with_sport_key: 9,
      closing_events_matching_provider_event_id: 8,
      closing_events_matching_id_and_sport_key: 7,
      closing_events_matching_id_sport_and_teams: 5,
      closing_events_matching_full_identity: 4,
      quotes_saved_total: 12,
      complete_bookmaker_triplets: 4,
      closing_market_diagnostics: {
        events_with_bookmakers: 4,
        bookmakers_seen: 5,
        bookmakers_with_provider_key: 4,
        bookmakers_with_title: 5,
        bookmakers_with_derived_key: 1,
        bookmakers_without_usable_identity: 0,
        h2h_markets_with_complete_timed_triplets: 4,
      },
      tokens_spent: 150,
      tokens_remaining: 4850,
    });
    expect(JSON.stringify(current)).not.toContain("owner-secret");
    expect(JSON.stringify(current)).not.toContain("target-1");

    const stale = summarizeOddsRelayG3PublicHealth({
      status: "complete",
      imported_rows: 0,
      updated_at: "2026-12-29T15:00:00.000Z",
      last_id: JSON.stringify({
        version: 2,
        owner_id: "owner-secret",
        phase: "complete",
        stats: { tokens_spent: 250 },
      }),
    }, "owner-secret");
    expect(stale).toMatchObject({
      status: "stale_plan",
      phase: "stale_plan",
      plan_version: 2,
      plan_current: false,
      tokens_spent: 250,
    });
  });

  it("rebuilds plans created before the corrected OddsRelay event-state mapping", () => {
    expect(ODDSRELAY_G3_PLAN_VERSION).toBe(6);
    expect(isCurrentOddsRelayG3Plan({
      version: 2,
      owner_id: "owner-1",
      phase: "complete",
    }, "owner-1")).toBe(false);
    expect(isCurrentOddsRelayG3Plan({
      version: 3,
      owner_id: "owner-1",
      phase: "complete",
    }, "owner-1")).toBe(false);
    expect(isCurrentOddsRelayG3Plan({
      version: 4,
      owner_id: "owner-1",
      phase: "import",
    }, "owner-1")).toBe(false);
    expect(isCurrentOddsRelayG3Plan({
      version: 5,
      owner_id: "owner-1",
      phase: "import",
    }, "owner-1")).toBe(false);
    expect(isCurrentOddsRelayG3Plan({
      version: 6,
      owner_id: "owner-1",
      phase: "import",
    }, "owner-1")).toBe(true);
    expect(isCurrentOddsRelayG3Plan({
      version: 6,
      owner_id: "another-owner",
      phase: "import",
    }, "owner-1")).toBe(false);
  });

  it("routes countries without a supported local OddsRelay region to the Global fallback", () => {
    expect(getOddsRelayG3TargetRegionAssignment("Libya", ["global", "gh"])).toEqual({
      primary_region: null,
      use_global_fallback: true,
    });
    expect(getOddsRelayG3TargetRegionAssignment("Ghana", ["global", "gh"])).toEqual({
      primary_region: "gh",
      use_global_fallback: true,
    });
    expect(getOddsRelayG3TargetRegionAssignment("France", ["global", "gh"])).toEqual({
      primary_region: null,
      use_global_fallback: false,
    });
    expect(getOddsRelayG3TargetRegionAssignment("Egypt", ["global", "gh"])).toEqual({
      primary_region: null,
      use_global_fallback: false,
    });
  });

  it("matches the separate Global event-state feed only by exact teams, competition and kickoff", () => {
    const event = {
      id: "global-event-1",
      sport_key: "soccer_ghana_premier_league",
      competition_key: "soccer_ghana_premier_league",
      sport_title: "Ghana Premier League",
      country: "Ghana",
      home_team: "Asante Kotoko FC",
      away_team: "Hearts of Oak",
      commence_time: target.kickoff_at,
    };
    expect(oddsRelayGlobalFallbackEventStateMatchesG3Target(event, target)).toBe(true);
    expect(oddsRelayGlobalFallbackEventStateMatchesG3Target(
      { ...event, away_team: "Accra Lions" }, target,
    )).toBe(false);
    expect(oddsRelayGlobalFallbackEventStateMatchesG3Target(
      { ...event, competition_key: "soccer_ghana_fa_cup", sport_title: "Ghana FA Cup" }, target,
    )).toBe(false);
    expect(oddsRelayGlobalFallbackEventStateMatchesG3Target(
      { ...event, commence_time: "2026-12-12T20:01:00.000Z" }, target,
    )).toBe(false);
    expect(oddsRelayGlobalFallbackEventStateMatchesG3Target(
      { ...event, country: "South Africa", competition_key: "soccer_premier_league", sport_title: "Premier League" },
      target,
    )).toBe(false);

    const iranTarget = {
      ...target,
      country: "Iran",
      competition: "Persian Gulf Pro League",
      home_team: "Persepolis",
      away_team: "Esteghlal",
    };
    expect(oddsRelayGlobalFallbackEventStateMatchesG3Target({
      id: "iran-event-1",
      sport_key: "soccer_iran",
      competition_key: "soccer_iran_pro_league",
      sport_title: "Persian Gulf Pro League",
      country: "Iran",
      home_team: "Persepolis FC",
      away_team: "Esteghlal FC",
      commence_time: iranTarget.kickoff_at,
    }, iranTarget)).toBe(true);
  });

  it("does not resend Global fallback requests for targets already priced locally", () => {
    const first = { ...target, id: "covered" };
    const second = { ...target, id: "uncovered" };
    expect(filterOddsRelayGlobalFallbackTargets(
      [first, second],
      ["covered"],
    ).map(item => item.id)).toEqual(["uncovered"]);
    expect(filterOddsRelayGlobalFallbackTargets(
      [first, second],
      ["covered", "uncovered"],
    )).toEqual([]);
  });

  it("migrates v5 paid progress into v6 and safely resumes identical Global fallback jobs", () => {
    const next = {
      version: 6,
      owner_id: "owner-1",
      phase: "import",
      job_cursor: 0,
      targets_with_quotes: [],
      targets_with_complete_triplets: [],
      jobs: [
        {
          region: "gh",
          date: "2026-12-12",
          sport_keys: ["soccer_ghana_premier_league"],
          targets: [{ id: "target-1" }],
          cursor: null,
          complete: false,
          pages: 0,
          is_fallback: false,
        },
        {
          region: "global",
          date: "2026-12-12",
          sport_keys: ["soccer_ghana_premier_league"],
          targets: [{ id: "target-1" }],
          cursor: null,
          complete: false,
          pages: 0,
          is_fallback: true,
          fallback_targets_filtered: false,
        },
      ],
      stats: {
        quote_requests: 0,
        priced_requests: 0,
        tokens_spent: 0,
        tokens_remaining: null,
        pages_fetched: 0,
        events_seen: 0,
        events_matched: 0,
        unmatched_events: 0,
        ambiguous_events: 0,
        closing_events_with_id: 0,
        closing_events_with_event_id_alias: 0,
        closing_events_with_sport_key: 0,
        closing_events_matching_provider_event_id: 0,
        closing_events_matching_id_and_sport_key: 0,
        closing_events_matching_id_sport_and_teams: 0,
        closing_events_matching_full_identity: 0,
        closing_market_diagnostics: { events_with_bookmakers: 0 },
        quotes_saved: 0,
        complete_bookmaker_triplets: 0,
        invalid_closing_markets: 0,
        provider_errors: 0,
        discovery_requests: 20,
        discovery_events_seen: 100,
        discovery_target_links: 10,
        discovery_window_splits: 1,
        global_fallback_targets_mapped: 1,
        global_fallback_events_seen: 50,
      },
    };
    const previous = {
      version: 5,
      owner_id: "owner-1",
      phase: "import",
      job_cursor: 1,
      targets_with_quotes: ["target-1"],
      targets_with_complete_triplets: ["target-1"],
      jobs: [{
        region: "gh",
        date: "2026-12-12",
        sport_keys: ["soccer_ghana_premier_league"],
        targets: [{ id: "target-1" }],
        cursor: "saved-cursor",
        complete: true,
        pages: 3,
      }],
      stats: {
        quote_requests: 3,
        priced_requests: 3,
        tokens_spent: 2000,
        tokens_remaining: 48050,
        pages_fetched: 3,
        events_seen: 22,
        events_matched: 0,
        unmatched_events: 13,
        ambiguous_events: 0,
        closing_events_with_id: 22,
        closing_events_with_event_id_alias: 0,
        closing_events_with_sport_key: 22,
        closing_events_matching_provider_event_id: 22,
        closing_events_matching_id_and_sport_key: 22,
        closing_events_matching_id_sport_and_teams: 22,
        closing_events_matching_full_identity: 22,
        closing_market_diagnostics: { events_with_bookmakers: 0 },
        quotes_saved: 0,
        complete_bookmaker_triplets: 0,
        invalid_closing_markets: 0,
        provider_errors: 0,
        discovery_requests: 142,
        discovery_events_seen: 133443,
        discovery_target_links: 43,
        discovery_window_splits: 1,
      },
    };
    const migrated = migrateOddsRelayG3PlanProgressV6(next, previous);
    const jobs = migrated["jobs"] as Array<Record<string, unknown>>;
    expect(jobs[0]).toMatchObject({
      cursor: "saved-cursor",
      complete: true,
      pages: 3,
    });
    expect(jobs[1]).toMatchObject({
      is_fallback: true,
      fallback_targets_filtered: false,
      complete: false,
    });
    expect(migrated).toMatchObject({
      job_cursor: 1,
      phase: "import",
      targets_with_quotes: ["target-1"],
      targets_with_complete_triplets: ["target-1"],
    });
    expect(migrated["stats"]).toMatchObject({
      tokens_spent: 2000,
      tokens_remaining: 48050,
      pages_fetched: 3,
      events_seen: 22,
      discovery_requests: 162,
      discovery_events_seen: 133543,
      global_fallback_targets_mapped: 1,
      global_fallback_events_seen: 50,
    });

    const replayNext = structuredClone(next);
    const replayPrevious = structuredClone(previous) as Record<string, unknown>;
    const replayStats = replayPrevious["stats"] as Record<string, unknown>;
    replayStats["closing_market_diagnostics"] = {
      events_with_bookmakers: 4,
      h2h_markets_with_complete_timed_triplets: 31,
    };
    const replayed = migrateOddsRelayG3PlanProgressV6(replayNext, replayPrevious);
    const replayJobs = replayed["jobs"] as Array<Record<string, unknown>>;
    expect(replayed).toMatchObject({
      local_pages_replayed_for_parser_fix: true,
      job_cursor: 0,
      phase: "import",
      stats: {
        tokens_spent: 2000,
        tokens_remaining: 48050,
      },
    });
    expect(replayJobs[0]).toMatchObject({
      cursor: null,
      complete: false,
      pages: 0,
    });
    expect(replayJobs[1]).toMatchObject({
      is_fallback: true,
      complete: false,
    });
  });

  it("uses only a region explicitly available to the key", () => {
    expect(resolveOddsRelayG3Region("Ghana", ["gh", "za"])).toBe("gh");
    expect(resolveOddsRelayG3Region("Nigeria", ["gh", "global"])).toBe("global");
    expect(resolveOddsRelayG3Region("Nigeria", ["gh"])).toBeNull();
  });

  it("never routes European countries or Egypt into the GLOBAL provider region", () => {
    for (const country of [
      "Belgium", "England", "Scotland", "France", "Germany",
      "Spain", "Netherlands", "Ireland", "Poland", "Turkey", "Egypt",
    ]) {
      expect(resolveOddsRelayG3Region(country, ["global", "gh", "za"])).toBeNull();
    }
    expect(resolveOddsRelayG3Region("Ghana", ["global", "gh"])).toBe("gh");
    expect(resolveOddsRelayG3Region("Jamaica", ["global"])).toBe("global");
  });

  it("maps competition to a football sport key inside its region catalogue", () => {
    expect(matchOddsRelayG3SportKeys(target, [
      { key: "soccer_ghana_premier_league", title: "Ghana Premier League", group: "Ghana" },
      { key: "soccer_ghana_cup", title: "Ghana Cup", group: "Ghana" },
      { key: "basketball_ghana_league", title: "Ghana League", group: "Ghana" },
    ], "gh")).toEqual(["soccer_ghana_premier_league"]);
  });

  it("does not map global competition names without country evidence", () => {
    expect(matchOddsRelayG3SportKeys(target, [
      { key: "soccer_global_premier_league", title: "Premier League", group: "Global" },
    ], "global")).toEqual([]);
  });

  it("batches historical event-state discovery into aligned windows of at most seven days", () => {
    expect(getOddsRelayG3EventStateWindow(
      "2026-11-18", "2026-11-16", "2026-12-28",
    )).toEqual({ from: "2026-11-16", to: "2026-11-22" });
    expect(getOddsRelayG3EventStateWindow(
      "2026-11-29", "2026-11-16", "2026-12-28",
    )).toEqual({ from: "2026-11-23", to: "2026-11-29" });
    expect(getOddsRelayG3EventStateWindow(
      "2026-12-25", "2026-11-16", "2026-12-28",
    )).toEqual({ from: "2026-12-21", to: "2026-12-27" });
  });

  it("splits an overfull seven-day event-state window into contiguous subwindows", () => {
    expect(splitOddsRelayG3EventStateWindow(
      "2026-12-14",
      "2026-12-20",
    )).toEqual({
      left: { from: "2026-12-14", to: "2026-12-16" },
      right: { from: "2026-12-17", to: "2026-12-20" },
    });
    expect(splitOddsRelayG3EventStateWindow(
      "2026-12-14",
      "2026-12-16",
    )).toEqual({
      left: { from: "2026-12-14", to: "2026-12-14" },
      right: { from: "2026-12-15", to: "2026-12-16" },
    });
    expect(splitOddsRelayG3EventStateWindow(
      "2026-12-14",
      "2026-12-14",
    )).toBeNull();
  });

  it("queries event-state with the broad soccer filter and exact seven-day time window", () => {
    const params = buildOddsRelayEventStateParams("gh", "2026-11-16", "2026-11-22");
    expect(params.get("region")).toBe("gh");
    expect(params.get("sports")).toBe("soccer");
    expect(params.get("states")).toBe("started,merged");
    expect(params.get("commenceTimeFrom")).toBe("2026-11-16T00:00:00.000Z");
    expect(params.get("commenceTimeTo")).toBe("2026-11-22T23:59:59.999Z");
    expect(params.get("sports")).not.toBe("soccer_ghana_premier_league");
    expect(() => buildOddsRelayEventStateParams("gh", "2026-11-16", "2026-11-23"))
      .toThrow("ODDSRELAY_G3_EVENT_STATE_WINDOW_MUST_BE_1_TO_7_DAYS");
  });

  it("resolves competition keys to the actual historical sport_key through event-state rows", () => {
    const eventState = {
      id: "or-event-current",
      previous_ids: ["or-event-before-merge"],
      competition_key: "soccer_ghana_premier_league",
      sport_key: "soccer_ghana_premier_league_alt",
      home_team: "Asante Kotoko FC",
      away_team: "Hearts of Oak",
      commence_time: target.kickoff_at,
    };
    expect(oddsRelayEventStateMatchesG3Target(
      eventState,
      target,
      ["soccer_ghana_premier_league"],
    )).toBe(true);
    expect(oddsRelayEventStateMatchesG3Target(
      { ...eventState, competition_key: "soccer_nigeria_premier_league" },
      target,
      ["soccer_ghana_premier_league"],
    )).toBe(false);
    expect(oddsRelayEventStateMatchesG3Target(
      { ...eventState, away_team: "Accra Lions" },
      target,
      ["soccer_ghana_premier_league"],
    )).toBe(false);
  });

  it("requires the mapped sport key, same ordered teams and near kickoff", () => {
    const event = {
      id: "event-1",
      sport_key: "soccer_ghana_premier_league",
      home_team: "Asante Kotoko FC",
      away_team: "Hearts of Oak",
      commence_time: "2026-12-12T15:30:00Z",
    };
    expect(oddsRelayEventMatchesG3Target(event, target, target.sport_keys)).toBe(true);
    expect(oddsRelayEventMatchesG3Target(
      { ...event, id: "wrong-provider-event" },
      { ...target, provider_event_ids: ["or-event-1", "or-event-before-merge"] },
      target.sport_keys,
    )).toBe(false);
    expect(oddsRelayEventMatchesG3Target(
      { ...event, id: "or-event-before-merge" },
      { ...target, provider_event_ids: ["or-event-1", "or-event-before-merge"] },
      target.sport_keys,
    )).toBe(true);
    expect(oddsRelayEventMatchesG3Target({ ...event, sport_key: "soccer_nigeria_premier_league" }, target, target.sport_keys)).toBe(false);
    expect(oddsRelayEventMatchesG3Target({ ...event, away_team: "Accra Lions" }, target, target.sport_keys)).toBe(false);
    expect(oddsRelayEventMatchesG3Target({ ...event, commence_time: "2026-12-13T21:00:00Z" }, target, target.sport_keys)).toBe(false);
  });

  it("shows which closing identity stage fails without exposing provider IDs", () => {
    const targetWithIds = {
      ...target,
      provider_event_ids: ["stable-id-1", "previous-id-1"],
    };
    const exact = {
      id: "stable-id-1",
      previous_ids: ["previous-id-1"],
      sport_key: "soccer_ghana_premier_league",
      home_team: "Asante Kotoko FC",
      away_team: "Hearts of Oak",
      commence_time: target.kickoff_at,
    };
    expect(diagnoseOddsRelayG3ClosingEventMatches([exact], [targetWithIds])).toEqual({
      events_with_id: 1,
      events_with_event_id_alias: 0,
      events_with_sport_key: 1,
      matching_provider_event_id: 1,
      matching_id_and_sport_key: 1,
      matching_id_sport_and_teams: 1,
      matching_full_identity: 1,
    });
    const wrongSport = diagnoseOddsRelayG3ClosingEventMatches(
      [{ ...exact, sport_key: "soccer_nigeria_premier_league" }],
      [targetWithIds],
    );
    expect(wrongSport).toMatchObject({
      matching_provider_event_id: 1,
      matching_id_and_sport_key: 0,
      matching_id_sport_and_teams: 0,
      matching_full_identity: 0,
    });
    const wrongTeam = diagnoseOddsRelayG3ClosingEventMatches(
      [{ ...exact, away_team: "Accra Lions" }],
      [targetWithIds],
    );
    expect(wrongTeam).toMatchObject({
      matching_id_and_sport_key: 1,
      matching_id_sport_and_teams: 0,
      matching_full_identity: 0,
    });
    const wrongTime = diagnoseOddsRelayG3ClosingEventMatches(
      [{ ...exact, commence_time: "2026-12-13T21:00:00.000Z" }],
      [targetWithIds],
    );
    expect(wrongTime).toMatchObject({
      matching_id_sport_and_teams: 1,
      matching_full_identity: 0,
    });
    const aliasOnly = diagnoseOddsRelayG3ClosingEventMatches(
      [{ event_id: "stable-id-1", sport_key: "soccer_ghana_premier_league" }],
      [targetWithIds],
    );
    expect(aliasOnly.events_with_event_id_alias).toBe(1);
    expect(aliasOnly.matching_provider_event_id).toBe(0);
  });

  it("diagnoses complete H2H closing markets and invalid close-time evidence", () => {
    const event = {
      id: "closing-event-1",
      sport_key: "soccer_ghana_premier_league",
      home_team: "Asante Kotoko FC",
      away_team: "Hearts of Oak",
      commence_time: target.kickoff_at,
      bookmakers: [{
        key: "book",
        title: "Book",
        markets: [{
          key: "h2h",
          outcomes: [
            { name: "Asante Kotoko", close_price: 2.2, close_at: "2026-12-12T14:00:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: "Draw", close_price: 3.0, close_at: "2026-12-12T14:01:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: "Hearts of Oak", close_price: 3.3, close_at: "2026-12-12T14:00:30Z", first_seen: "2026-12-12T00:00:00Z" },
          ],
        }],
      }],
    };
    expect(diagnoseOddsRelayG3ClosingMarkets([event], [target])).toMatchObject({
      events_with_bookmakers: 1,
      bookmakers_seen: 1,
      bookmakers_with_provider_key: 1,
      bookmakers_with_title: 1,
      bookmakers_with_derived_key: 0,
      bookmakers_without_usable_identity: 0,
      bookmakers_with_h2h: 1,
      h2h_markets_seen: 1,
      outcomes_seen: 3,
      outcomes_with_recognized_selection: 3,
      outcomes_with_valid_price: 3,
      outcomes_with_valid_close_at: 3,
      outcomes_with_valid_first_seen: 3,
      outcomes_with_all_valid_fields: 3,
      h2h_markets_with_all_1x2_selections: 1,
      h2h_markets_with_complete_timed_triplets: 1,
    });

    const lateClose = structuredClone(event);
    const outcomes = lateClose.bookmakers[0]?.markets[0]?.outcomes;
    if (!outcomes) throw new Error("Missing test closing outcomes");
    outcomes[0]!.close_at = "2026-12-12T15:01:00Z";
    expect(diagnoseOddsRelayG3ClosingMarkets([lateClose], [target])).toMatchObject({
      h2h_markets_close_after_kickoff: 1,
      h2h_markets_with_complete_timed_triplets: 0,
    });
  });

  it("accepts only a complete source-timestamped pre-kickoff H2H bookmaker triplet", () => {
    const event = {
      id: "event-1",
      sport_key: "soccer_ghana_premier_league",
      home_team: "Asante Kotoko FC",
      away_team: "Hearts of Oak",
      commence_time: target.kickoff_at,
      bookmakers: [{
        key: "betway_za",
        title: "Betway",
        markets: [{
          key: "h2h",
          outcomes: [
            { name: "Asante Kotoko", close_price: 2.2, close_at: "2026-12-12T14:00:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: "Draw", close_price: 3.0, close_at: "2026-12-12T14:01:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: "Hearts of Oak", close_price: 3.3, close_at: "2026-12-12T14:00:30Z", first_seen: "2026-12-12T00:00:00Z" },
          ],
        }],
      }],
    };
    const parsed = parseOddsRelayG3ClosingEvents([event], [target]);
    expect(parsed.matched_targets).toEqual(["target-1"]);
    expect(parsed.complete_triplets).toBe(1);
    expect(parsed.quotes).toHaveLength(3);
    expect(parsed.quotes.map(row => row.selection)).toEqual(["1", "X", "2"]);
    expect(parsed.quotes[0]?.closing_batch_id).toContain("event-1");
    expect(parsed.quotes[0]?.provider_commence_time).toBe(target.kickoff_at);
    expect(parsed.invalid_markets).toBe(0);
  });

  it("derives a stable bookmaker key from the provider's real name when key is omitted", () => {
    const event = {
      id: "event-bookmaker-name-only",
      sport_key: "soccer_ghana_premier_league",
      home_team: "Asante Kotoko FC",
      away_team: "Hearts of Oak",
      commence_time: target.kickoff_at,
      bookmakers: [{
        name: "Betway Ghana",
        markets: [{
          key: "h2h",
          outcomes: [
            { name: "Asante Kotoko", close_price: 2.2, close_at: "2026-12-12T14:00:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: "Draw", close_price: 3.0, close_at: "2026-12-12T14:01:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: "Hearts of Oak", close_price: 3.3, close_at: "2026-12-12T14:00:30Z", first_seen: "2026-12-12T00:00:00Z" },
          ],
        }],
      }],
    };
    const diagnostics = diagnoseOddsRelayG3ClosingMarkets([event], [target]);
    expect(diagnostics).toMatchObject({
      bookmakers_seen: 1,
      bookmakers_with_provider_key: 0,
      bookmakers_with_title: 1,
      bookmakers_with_derived_key: 1,
      bookmakers_without_usable_identity: 0,
    });
    const parsed = parseOddsRelayG3ClosingEvents([event], [target]);
    expect(parsed.complete_triplets).toBe(1);
    expect(parsed.quotes).toHaveLength(3);
    expect(parsed.quotes[0]).toMatchObject({
      bookmaker: "Betway Ghana",
      bookmaker_key: "betway_ghana",
    });

    const noIdentity = {
      ...event,
      bookmakers: [{
        markets: event.bookmakers[0]!.markets,
      }],
    };
    expect(diagnoseOddsRelayG3ClosingMarkets([noIdentity], [target]).bookmakers_without_usable_identity)
      .toBe(1);
    expect(parseOddsRelayG3ClosingEvents([noIdentity], [target]).quotes).toHaveLength(0);
  });

  it("rejects a closing quote after kickoff and incomplete triplets", () => {
    const base = {
      id: "event-2",
      sport_key: "soccer_ghana_premier_league",
      home_team: target.home_team,
      away_team: target.away_team,
      commence_time: target.kickoff_at,
      bookmakers: [{
        key: "book",
        title: "Book",
        markets: [{
          key: "h2h",
          outcomes: [
            { name: target.home_team, close_price: 2.2, close_at: "2026-12-12T15:01:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: "Draw", close_price: 3.0, close_at: "2026-12-12T14:01:00Z", first_seen: "2026-12-12T00:00:00Z" },
            { name: target.away_team, close_price: 3.3, close_at: "2026-12-12T14:00:30Z", first_seen: "2026-12-12T00:00:00Z" },
          ],
        }],
      }],
    };
    expect(parseOddsRelayG3ClosingEvents([base], [target]).quotes).toHaveLength(0);
    const afterProviderKickoff = {
      ...base,
      commence_time: "2026-12-12T14:30:00Z",
      bookmakers: [{
        key: "book",
        title: "Book",
        markets: [{
          key: "h2h",
          outcomes: [
            { name: target.home_team, close_price: 2.2, close_at: "2026-12-12T14:45:00Z", first_seen: "2026-12-12T12:00:00Z" },
            { name: "Draw", close_price: 3.0, close_at: "2026-12-12T14:44:00Z", first_seen: "2026-12-12T12:00:00Z" },
            { name: target.away_team, close_price: 3.3, close_at: "2026-12-12T14:43:00Z", first_seen: "2026-12-12T12:00:00Z" },
          ],
        }],
      }],
    };
    expect(parseOddsRelayG3ClosingEvents([afterProviderKickoff], [target]).quotes).toHaveLength(0);
    const incomplete = structuredClone(base);
    const incompleteMarket = incomplete.bookmakers[0]?.markets?.[0];
    if (!incompleteMarket) throw new Error("Missing test bookmaker market");
    incompleteMarket.outcomes.pop();
    expect(parseOddsRelayG3ClosingEvents([incomplete], [target]).quotes).toHaveLength(0);
  });

  it("retains the configured archive window and protected token reserve", () => {
    expect(ODDSRELAY_G3_HISTORY_START_DAY).toBe("2026-11-16");
    expect(ODDSRELAY_G3_TOKEN_RESERVE).toBe(2500);
  });
});

describe("OddsRelay GLOBAL scheduled/manual import lease", () => {
  function leaseDatabase(acquireChanges: number) {
    const calls: Array<{ sql: string; values: unknown[] }> = [];
    const db = {
      prepare(sql: string) {
        return {
          bind(...values: unknown[]) {
            return {
              async run() {
                calls.push({ sql, values });
                return { success: true, meta: { changes: sql.startsWith("INSERT") ? acquireChanges : 1 } };
              },
            };
          },
        };
      },
    };
    return { db: db as never, calls };
  }

  it("serializes the lease acquisition and releases it after one operation", async () => {
    const { db, calls } = leaseDatabase(1);
    let operationCalls = 0;
    const result = await withOddsRelayG3ImportLease(db, "owner-1", async () => {
      operationCalls++;
      return "advanced";
    }, new Date("2026-12-29T12:00:00.000Z"));

    expect(result).toEqual({ acquired: true, value: "advanced" });
    expect(operationCalls).toBe(1);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.sql).toContain("ON CONFLICT(dataset) DO UPDATE");
    expect(calls[0]?.sql).toContain("json_extract(moneyball_import_state.last_id,'$.lease_until')");
    expect(calls[1]?.sql).toContain("json_extract(last_id,'$.lease_token')");
  });

  it("does not execute provider work while another process owns the lease", async () => {
    const { db, calls } = leaseDatabase(0);
    let operationCalls = 0;
    const result = await withOddsRelayG3ImportLease(db, "owner-1", async () => {
      operationCalls++;
      return "must-not-run";
    });
    expect(result.acquired).toBe(false);
    expect(operationCalls).toBe(0);
    expect(calls).toHaveLength(1);
  });

  it("returns a busy response before any OddsRelay state or provider request when the lease is held", async () => {
    const { db, calls } = leaseDatabase(0);
    const progress = await advanceOddsRelayG3Import(
      db,
      db,
      "owner-1",
      "test-key-not-used",
    );
    expect(progress).toMatchObject({
      ok: true,
      source: "OddsRelay",
      status: "busy",
      last_step_reason: "IMPORT_ALREADY_RUNNING",
    });
    expect(calls).toHaveLength(1);
  });
});

