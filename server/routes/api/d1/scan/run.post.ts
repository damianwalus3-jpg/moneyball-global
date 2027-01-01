import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, validOrigin, type D1DatabaseBinding, type D1WorkerEnv } from "../../../../utils/d1-auth";
import { runD1StatementBatches } from "../../../../utils/d1-write-batches";
import { persistD1ApiFootballHistoryRows } from "../../../../utils/d1-api-football-history-persistence";
import { footyNomadSectionAt } from "../../../../../supabase/functions/_shared/footynomad-section";
import { isEuropeanFootballCountry, isGeographicEuropeCountry } from "../../../../../supabase/functions/_shared/geographic-europe";
import { isEligibleApiFootballSeniorCompetition, isEligibleApiFootballGlobalTargetCompetition, isEligibleDomesticSeniorLeague, getGlobalCompetitionTypeFromName } from "../../../../../supabase/functions/_shared/domestic-league-scope";
import { isExcludedSeniorTeam, isWomensTeam } from "../../../../../supabase/functions/_shared/team-normalization";
import { isEligibleApiFootballHistoryLookupRecord } from "../../../../utils/d1-owner-history-eligibility";
import { bookmakerPreferenceTier, compareProviderQuotes, isFreshConfirmedProviderQuote, selectGlobalProviderQuoteForMinimumExpectedValue, selectProviderQuoteForMinimumExpectedValue } from "../../../../../supabase/functions/_shared/provider-odds-validation";
import { buildMarketConsensusSnapshotsIfComplete } from "../../../../utils/provider-market-consensus";
import { applyGlobalG3MarketBlend, GLOBAL_G3_PRODUCTION_MARKET_WEIGHT } from "../../../../utils/d1-global-market-blend";
import { calculatePoissonPicks, modelCoverage, summarizeTeamForm, type HistoricalMatchRow, type TeamFormSummary } from "../../../../utils/d1-prediction-engine";
import { hasEuropeanCouponHistory, MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES } from "../../../../../src/lib/european-history-policy";
import { EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM, readD1EuropeanArchiveHistory, readD1EuropeanArchiveLeagueHistory, mergeEuropeanArchiveHistory } from "../../../../utils/d1-european-archive-history";
import { calculateEuropeanLiveEloSnapshot, groupEuropeanLiveEloHistoryByLeague, resolveEuropeanLiveEloLeagueId } from "../../../../utils/d1-european-live-elo";
import { mirrorD1MatchesToOdds } from "../../../../utils/d1-odds-match-mirror";
import { loadLatestConfirmedPrematchQuoteObservations, selectLatestConfirmedPrematchQuoteForExpectedValue } from "../../../../utils/d1-historical-coupon-odds";
import { stableGlobalPrematchQuoteSnapshotId, stableOddsQuoteId } from "../../../../utils/d1-odds-identity";
import { isGlobalG3FinalSixHourPrematchSnapshot } from "../../../../utils/d1-global-prematch-snapshot";
import { canResumePartialOddsScan } from "../../../../utils/d1-scan-cooldown";
import { classifyApiFootballFailure, classifyApiFootballNetworkFailure, fetchApiFootball, readRateLimitRemaining, type ApiFootballFailure } from "../../../../utils/api-football";
import { findMatchingTeamFixture, findMatchingTeamFixtureInScope, isUpcomingPreMatchFixture, sameFixtureCompetitionScope, teamNamesMatch } from "../../../../utils/api-football-team-matching";
import { mapApiFootballFixtures } from "../../../../utils/api-football-fixtures";
import { mapPersistedDailyEuropeanFixture, mapPersistedDailyGlobalFixture, mergeSupplementalDailyFixtures } from "../../../../utils/d1-daily-fixture-merge";
import { buildDecisionQuoteSnapshotCoverage, findFrozenPredictionQuote, findReusableUnpricedPrediction, isPendingRejectedPrediction, shouldDeferUnpricedPredictionUntilOddsComplete, type ExistingPredictionQuote, type FrozenPredictionQuote } from "../../../../utils/d1-odds-lock";
import { GLOBAL_BETA_MAX_MATCHES_PER_TEAM, GLOBAL_BETA_MIN_HISTORY_COVERAGE_PERCENT, GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES, globalBetaAnalysisDisposition, selectGlobalBetaAnalysisPicks, summarizeGlobalBetaCountryHistoryCoverage } from "../../../../utils/d1-global-beta-analysis";
import { API_FOOTBALL_ODDS_MAX_AGE_MS, classifyApiFootballOddsUpdate } from "../../../../utils/api-football-odds-freshness";
import { validateApiFootballPaginationPage } from "../../../../../src/lib/api-football-pagination";
import { calculateOddsPapiMonthlyAppRequestLimit, ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE, getOddsPapiAccountAccessFailure, isOddsPapiKeyConfigured, isOddsPapiSoccerFixtureInAppScope, isOddsPapiStandardSoccerMarket, isOddsPapiStoredQuoteMappingValid, isValidOddsPapiChangedAt, mapOddsPapiSelection, oddsPapiFixtureMatchesApp, oddsPapiRequestUrl, redactOddsPapiSecret, resolveOddsPapiAccountAccess } from "../../../../utils/d1-oddspapi";
import { classifyD1ScanMarketDecision, createD1ScanMarketRejectionCounts, selectOddsFallbackModelPicks } from "../../../../utils/d1-scan-market-diagnostics";
import { getOwnerVerifiedHistorySources, getOwnerVerifiedHistoryStartAt, isEligibleOwnerVerifiedGlobalHistoryRecord, isEligibleOwnerVerifiedHistoryRecord } from "../../../../utils/d1-owner-history-eligibility";
import { hasCompleteOddsPagination } from "../../../../utils/d1-scan-completion";
import { calculateQuoteMetrics } from "../../../../../src/lib/quote-metrics";
import { addCalendarDaysToDayKey, GLOBAL_FIXTURE_WINDOW_DAYS } from "../../../../../src/lib/time";
import { importD1PropLineOdds, type PropLineImportStats } from "../../../../utils/d1-propline-import";
import { classifyD1ApiFootballCooldownReadError, getSafeD1ApiFootballCooldownErrorDetail, readD1ApiFootballCircuitBreaker } from "../../../../utils/d1-api-football-circuit-breaker";
import { withD1PreflightReadRetry } from "../../../../utils/d1-preflight-read-retry";
import { buildD1ScanExistingFixturesQuery } from "../../../../utils/d1-scan-fixture-query";
import { GLOBAL_WORKER_ODDS_MAX_PAGES_PER_SCAN, groupUpcomingGlobalOddsFixtures } from "../../../../utils/d1-global-worker-odds-window";
import { mapApiFootballOddsSelection } from "../../../../../src/lib/api-football-odds-mapping";

type Fixture = {
  external_id:string; source:string; competition:string|null; country:string; gender:string;
  home_team:string; away_team:string; kickoff_at:string; kickoff_date:string; status:string;
};
type MatchRow = Fixture & { id:string; owner_id:string };
type QuoteRow = Record<string,unknown> & {
  id:string; match_id:string; provider:string; bookmaker:string; odds:number; phase:string;
  suspended:number|boolean; price_timestamp:string; provider_polled_at:string; captured_at:string;
  raw_quote?:string|null; mapped_market:string; mapped_selection:string;
  source_quote_id?:string; record_kind?:"BASELINE_CACHE"|"LIVE_OBSERVATION";
};
function d1ScanPreflightFailed(stage: string, error: unknown) {
  const diagnosticCode = classifyD1ApiFootballCooldownReadError(error);
  const diagnosticDetail = getSafeD1ApiFootballCooldownErrorDetail(error);
  console.error("[d1-scan] preflight failed", {
    stage,
    diagnostic_code: diagnosticCode,
    diagnostic_detail: diagnosticDetail,
  });
  return jsonResponse({
    ok: false,
    error: "D1_SCAN_PREFLIGHT_FAILED",
    message: "Baza D1 chwilowo nie odpowiedziała podczas kontroli startowej skanu. Bezpieczny odczyt został ponowiony; spróbuj ponownie za chwilę.",
    diagnostic_stage: stage,
    diagnostic_code: diagnosticCode,
    diagnostic_hint: diagnosticDetail,
  }, 503);
}

const STAKE=5, MODEL="MONEYBALL D1 POISSON 1.0", SIX_HOURS=API_FOOTBALL_ODDS_MAX_AGE_MS;
// Selected on the development block and confirmed on chronological validation + untouched holdout.
const PRODUCTION_POISSON_RECENCY_HALF_LIFE_DAYS=730;
const EUROPEAN_ELO_SHADOW_BLEND_WEIGHT=0.3;
// This Elo model is SHADOW_ONLY and never selects live coupons. Its archive
// context read is disabled on the live Worker scan until production D1/CPU
// headroom is stable; chronological Elo diagnostics run through offline jobs.
const EUROPEAN_ELO_SHADOW_MAX_LEAGUES_PER_SCAN=0;
const EUROPEAN_ELO_SHADOW_MAX_FIXTURES_PER_LEAGUE=500;
function dayKey(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
function clean(s:string){return s.replace(/<[^>]*>/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&nbsp;/g," ").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/\s+/g," ").trim();}
function teamKey(v:unknown){return String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/\b(fc|cf|sc|ac|afc|club)\b/g," ").replace(/[^a-z0-9]+/g," ").trim().replace(/\s+/g," ");}
function mapMarket(bet:Record<string,unknown>,v:Record<string,unknown>){
  return mapApiFootballOddsSelection(bet["name"],v["value"]);
}
async function readFixturesForDay(
  queryDay:string,
  windowStart:string,
  windowEnd:string,
  scanScope:"europe"|"global",
):Promise<Fixture[]>{
  const res=await fetch("https://footynomad.com/fixtures/"+queryDay,{headers:{"User-Agent":"MONEYBALL-GLOBAL/2.0","Accept":"text/html"},signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw new Error("FootyNomad HTTP "+res.status);
  const html=await res.text(),re=/<a\b([^>]*\bhref=["'](?:https?:\/\/footynomad\.com)?\/fixture\/[^"']+["'][^>]*)>([\s\S]*?)<\/a>/gi,fixtures:Fixture[]=[];
  let m:RegExpExecArray|null;
  while((m=re.exec(html))!==null){
    const attrs=m[1]??"",body=m[2]??"",href=(attrs.match(/href=["']([^"']+)/i)??[])[1]??"",external=(href.match(/\/fixture\/(\d+)/)??[])[1]??"";
    const home=clean((body.match(/<span[^>]*class=["'][^"']*ticket-home[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)??[])[1]??"");
    const away=clean((body.match(/<span[^>]*class=["'][^"']*ticket-away[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)??[])[1]??"");
    const time=(body.match(/<time[^>]*datetime=["']([^"']+)/i)??[])[1]??"";
    if(!external||!home||!away||!time)continue;
    const section=footyNomadSectionAt(html,m.index);
    const country=section.countryHtml?clean(section.countryHtml).replace(/\s+\d+$/,"").trim():"";
    const competition=clean((section.summaryHtml.match(/href=["']\/league\/[^"']+["'][^>]*>([\s\S]*?)<\/a>/i)??[])[1]??"");
    const globalCompetitionType=scanScope==="global"?getGlobalCompetitionTypeFromName(competition):"League";
    if(!country||!(scanScope==="global"
      ?isEligibleApiFootballGlobalTargetCompetition(country,competition,globalCompetitionType)
      :(isGeographicEuropeCountry(country)&&isEligibleDomesticSeniorLeague(country,competition))))continue;
    if(isExcludedSeniorTeam(home)||isExcludedSeniorTeam(away)||isWomensTeam(home+" "+away+" "+competition))continue;
    const kickoff=new Date(time);if(!Number.isFinite(kickoff.getTime()))continue;
    const kickoffDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(kickoff);
    if(kickoffDate<windowStart||kickoffDate>windowEnd)continue;
    const cls=(attrs.match(/class=["']([^"']+)/i)??[])[1]??"";
    const status=cls.includes("ticket-live")?"live":cls.includes("ticket-ft")?"finished":cls.includes("ticket-pst")?"postponed":cls.includes("ticket-canc")?"cancelled":"scheduled";
    fixtures.push({external_id:external,source:"FootyNomad",competition:competition||null,country,gender:"men",home_team:home,away_team:away,kickoff_at:kickoff.toISOString(),kickoff_date:kickoffDate,status});
  }
  return fixtures;
}

/** GLOBAL and EUROPA both use one Brussels calendar day; competition geography is independent. */
async function readFixtures(day:string,scanScope:"europe"|"global"="europe"):Promise<Fixture[]>{
  const windowDays=scanScope==="global"?GLOBAL_FIXTURE_WINDOW_DAYS:1;
  const endDay=addCalendarDaysToDayKey(day,windowDays-1);
  const queryDays=Array.from({length:windowDays},(_,offset)=>addCalendarDaysToDayKey(day,offset));
  const pages=await Promise.all(queryDays.map(queryDay=>readFixturesForDay(queryDay,day,endDay,scanScope)));
  const unique=new Map<string,Fixture>();
  for(const fixture of pages.flat())unique.set(fixture.source+":"+fixture.external_id,fixture);
  return [...unique.values()].sort((a,b)=>a.kickoff_at.localeCompare(b.kickoff_at)||a.external_id.localeCompare(b.external_id));
}
type ApiFootballHistoryStats={
  teams_requested:number;
  fixtures_received:number;
  results_saved:number;
  fixtures_skipped:number;
  persistence_warnings:Array<{external_fixture_id:string;stage:"MATCHES"|"RESULTS";code:string;statement_offset?:number;detail?:string}>;
  skipped_reason:string|null;
};
async function syncApiFootballHistory(db:D1DatabaseBinding,owner:string,raw:unknown,scanScope:"europe"|"global"="europe",onStage:(stage:"MATCHES"|"RESULTS")=>void=()=>undefined):Promise<ApiFootballHistoryStats>{
  const stats:ApiFootballHistoryStats={
    teams_requested:0,fixtures_received:0,results_saved:0,fixtures_skipped:0,
    persistence_warnings:[],skipped_reason:null,
  };
  if(!Array.isArray(raw)){stats.skipped_reason="HISTORY_PAYLOAD_MISSING";return stats;}
  const historySource=scanScope==="global"?"API-Football-Global-History":"API-Football-History";
  const rows=new Map<string,{competition:string;country:string;home_team:string;away_team:string;kickoff_at:string;home_score:number;away_score:number}>();
  for(const item of raw){
    if(!item||typeof item!=="object")continue;
    const x=item as Record<string,unknown>,id=String(x["external_id"]??"").trim();
    const country=String(x["country"]??"").trim(),competition=String(x["competition"]??"").trim();
    const leagueType=String(x["league_type"]??"").trim();
    const home=String(x["home_team"]??"").trim(),away=String(x["away_team"]??"").trim();
    const kickoff=new Date(String(x["kickoff_at"]??"")),hs=Number(x["home_score"]),as=Number(x["away_score"]);
    const eligibleHistory=isEligibleApiFootballHistoryLookupRecord({
      scan_scope:scanScope,country,competition,league_type:leagueType,home_team:home,away_team:away,gender:"men",
    });
    if(!id||!country||!competition||!home||!away||home===away||!Number.isFinite(kickoff.getTime())||kickoff.getTime()>=Date.now()||
      (scanScope==="global"&&kickoff.getTime()<Date.parse(getOwnerVerifiedHistoryStartAt(scanScope)))||
      !Number.isSafeInteger(hs)||hs<0||!Number.isSafeInteger(as)||as<0||!eligibleHistory)continue;
    rows.set(id,{competition,country,home_team:home,away_team:away,kickoff_at:kickoff.toISOString(),home_score:hs,away_score:as});
  }
  stats.fixtures_received=raw.length;
  if(!rows.size){stats.skipped_reason="NO_ELIGIBLE_FINISHED_RESULTS";return stats;}
  stats.teams_requested=Number(new Set((raw as Record<string,unknown>[]).map(x=>String(x["team_id"]??"")).filter(Boolean)).size);
  try {
    const persisted=await persistD1ApiFootballHistoryRows(db,owner,rows,historySource,undefined,onStage);
    stats.results_saved=persisted.results_saved;
    stats.fixtures_skipped=persisted.fixtures_skipped;
    stats.persistence_warnings=persisted.persistence_warnings;
    if(stats.fixtures_skipped>0)stats.skipped_reason="D1_HISTORY_PARTIAL_FOREIGN_KEY_ROWS";
  } catch(error) {
    const detail=error instanceof Error?error.message:"UNKNOWN_D1_HISTORY_ERROR";
    throw new Error(
      "HISTORY_ROWS: raw="+raw.length+
      "; eligible="+rows.size+
      "; scope="+scanScope+
      "; "+detail.slice(0,250)
    );
  }
  return stats;
}
async function readHistory(db:D1DatabaseBinding,owner:string,scanScope:"europe"|"global"="europe"):Promise<HistoricalMatchRow[]>{
  const sources=getOwnerVerifiedHistorySources(scanScope);
  const sourcePlaceholders=sources.map(()=>"?").join(",");
  const historyStartAt=getOwnerVerifiedHistoryStartAt(scanScope);
  const r=await db.prepare(
    "SELECT m.id,m.source,m.external_id,m.gender,m.home_team,m.away_team,m.competition,m.country,COALESCE(r.finished_at,m.kickoff_at) AS kickoff_at,r.home_score,r.away_score " +
    "FROM match_results r JOIN matches m ON m.id=r.match_id AND m.owner_id=r.owner_id " +
    "WHERE r.owner_id=? AND r.verified=1 AND r.home_score IS NOT NULL AND r.away_score IS NOT NULL " +
    "AND lower(trim(COALESCE(m.gender,''))) IN ('men','male','m','mens','men senior') " +
    "AND lower(trim(COALESCE(m.source,''))) IN ("+sourcePlaceholders+") " +
    "AND m.country IS NOT NULL AND trim(m.country)!='' AND m.competition IS NOT NULL AND trim(m.competition)!='' " +
    "AND (r.finished_at>=? OR (r.finished_at IS NULL AND m.kickoff_at>=?)) " +
    "ORDER BY COALESCE(r.finished_at,m.kickoff_at) DESC LIMIT 5000"
  ).bind(owner,...sources,historyStartAt,historyStartAt).all<Record<string,unknown>>();
  const eligible = scanScope === "global" ? isEligibleOwnerVerifiedGlobalHistoryRecord : isEligibleOwnerVerifiedHistoryRecord;
  return (r.results??[])
    .filter(eligible)
    .map(x=>({id:String(x["id"]),home_team:String(x["home_team"]),away_team:String(x["away_team"]),competition:String(x["competition"]),country:String(x["country"]),kickoff_at:x["kickoff_at"]==null?null:String(x["kickoff_at"]),home_score:Number(x["home_score"]),away_score:Number(x["away_score"]),source_type:"OWNER_VERIFIED" as const}));
}
async function readExistingPredictions(
  db:D1DatabaseBinding,
  owner:string,
  matchIds:string[],
  predictionsA?:D1DatabaseBinding,
  predictionsB?:D1DatabaseBinding,
):Promise<Array<ExistingPredictionQuote & {storage:"main"|"a"|"b"}>>{
  const ids=[...new Set(matchIds.filter(Boolean))],output:Array<ExistingPredictionQuote & {storage:"main"|"a"|"b"}>=[];
  const stores:Array<{name:"main"|"a"|"b";db:D1DatabaseBinding}>= [{name:"main",db},...(predictionsA?[{name:"a" as const,db:predictionsA}]:[]),...(predictionsB?[{name:"b" as const,db:predictionsB}]:[])];
  for(let offset=0;offset<ids.length;offset+=70){
    const chunk=ids.slice(offset,offset+70),placeholders=chunk.map(()=>"?").join(",");
    const results=await Promise.all(stores.map(async store=>{
      const result=await store.db.prepare(
        "SELECT id,match_id,model_version,market,selection,odds,created_at,verdict,rejection_reason,settlement_status,verified,data_coverage FROM predictions WHERE owner_id=? AND match_id IN ("+placeholders+") ORDER BY created_at ASC,id ASC"
      ).bind(owner,...chunk).all<Record<string,unknown>>();
      return (result.results??[]).map(row=>({
        id:String(row["id"]),match_id:String(row["match_id"]),model_version:row["model_version"]==null?null:String(row["model_version"]),market:String(row["market"]),
        selection:String(row["selection"]),odds:row["odds"]==null?null:Number(row["odds"]),
        created_at:String(row["created_at"]??""),verdict:row["verdict"]==null?null:String(row["verdict"]),
        rejection_reason:row["rejection_reason"]==null?null:String(row["rejection_reason"]),
        settlement_status:row["settlement_status"]==null?null:String(row["settlement_status"]),
        verified:row["verified"]===true||Number(row["verified"])===1,
        data_coverage:row["data_coverage"] as Record<string,unknown>|string|null,storage:store.name,
      }));
    }));
    for(const rows of results)output.push(...rows);
  }
  return [...new Map(output.map(row=>[row.id,row])).values()].sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
}
function coverageRecord(value:ExistingPredictionQuote["data_coverage"]):Record<string,unknown>{
  if(value&&typeof value==="object"&&!Array.isArray(value))return value;
  if(typeof value==="string"){try{const parsed:unknown=JSON.parse(value);if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed))return parsed as Record<string,unknown>;}catch{/* invalid legacy coverage */}}
  return {};
}
function frozenQuoteRow(frozen:FrozenPredictionQuote):QuoteRow{
  const coverage=coverageRecord(frozen.data_coverage);
  return {
    id:String(coverage["odds_quote_id"]??frozen.id),
    match_id:frozen.match_id,
    provider:frozen.odds_source,
    bookmaker:frozen.odds_bookmaker,
    odds:frozen.odds,
    phase:String(coverage["odds_phase"]??"prematch"),
    suspended:false,
    price_timestamp:String(coverage["odds_price_timestamp"]??""),
    provider_polled_at:String(coverage["odds_provider_polled_at"]??""),
    captured_at:frozen.odds_captured_at,
    mapped_market:frozen.market,
    mapped_selection:frozen.selection,
  };
}
async function saveMatches(
  db:D1DatabaseBinding,
  owner:string,
  scan:string,
  fixtures:Fixture[],
  existing:Array<Record<string,unknown>&{
    home_team:unknown;away_team:unknown;kickoff_at:unknown;country?:unknown;competition?:unknown;
  }>,
):Promise<MatchRow[]>{
  const byExternal=new Map<string,Record<string,unknown>>();
  for(const row of existing){
    if(row["external_id"]!=null)byExternal.set(String(row["source"]??"")+":"+String(row["external_id"]),row);
  }
  const now=new Date().toISOString(),saved:MatchRow[]=[],writes:ReturnType<D1DatabaseBinding["prepare"]>[]=[];
  const same=(left:unknown,right:unknown)=>String(left??"")===String(right??"");
  for(const f of fixtures){
    const exact=byExternal.get(f.source+":"+f.external_id);
    const old=exact??findMatchingTeamFixtureInScope(
      f.home_team,f.away_team,Date.parse(f.kickoff_at),f.country,f.competition,existing,
    );
    if(old){
      const id=String(old["id"]),oldStatus=String(old["status"]??"scheduled").toLowerCase();
      // A supplemental FootyNomad row must never replace or mutate a
      // previously stored API-Football identity. API-Football remains the
      // authority for kickoff/status and its stable ID keeps frozen odds and
      // provider forecasts attached to the original fixture row.
      if(f.source==="FootyNomad"&&String(old["source"]??"")==="API-Football"){
        saved.push({...old,id,owner_id:owner} as MatchRow);
        continue;
      }
      const status=f.source==="API-Football"?f.status:(["finished","ft","aet","pen","live","inplay","1h","2h","ht"].includes(oldStatus)?oldStatus:f.status);
      const changed=!same(old["scan_run_id"],scan)||!same(old["external_id"],f.external_id)||!same(old["source"],f.source)||
        !same(old["competition"],f.competition)||!same(old["country"],f.country)||!same(old["gender"],f.gender)||
        !same(old["home_team"],f.home_team)||!same(old["away_team"],f.away_team)||
        !same(old["kickoff_at"],f.kickoff_at)||!same(old["kickoff_date"],f.kickoff_date)||
        !same(old["status"],status);
      // Do not rewrite an unchanged fixture on every continuation page. This
      // avoids hundreds of pointless UPDATEs against the same D1 database.
      if(changed){
        writes.push(db.prepare("UPDATE matches SET scan_run_id=?,external_id=?,source=?,competition=?,country=?,gender=?,home_team=?,away_team=?,kickoff_at=?,kickoff_date=?,status=?,updated_at=? WHERE id=? AND owner_id=?")
          .bind(scan,f.external_id,f.source,f.competition,f.country,f.gender,f.home_team,f.away_team,f.kickoff_at,f.kickoff_date,status,now,id,owner));
      }
      saved.push({...f,id,owner_id:owner,status});
    }else{
      const id=crypto.randomUUID();
      writes.push(db.prepare("INSERT INTO matches (id,owner_id,scan_run_id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,created_at,updated_at,league,kickoff_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id,owner,scan,f.external_id,f.source,f.competition,f.country,f.gender,f.home_team,f.away_team,f.kickoff_at,f.status,now,now,f.competition,f.kickoff_date));
      const row={...f,id,owner_id:owner};saved.push(row);byExternal.set(f.source+":"+f.external_id,row);
    }
  }
  await runD1StatementBatches(db,writes,{batchSize:40,pauseMs:75});
  return saved;
}
class ApiFootballRequestError extends Error {
  constructor(readonly diagnostic:ApiFootballFailure) { super(diagnostic.message); this.name="ApiFootballRequestError"; }
}
function hasApiFootballErrors(errors:unknown):boolean{
  if(errors==null||errors===false||errors==="")return false;
  if(Array.isArray(errors))return errors.length>0;
  if(typeof errors==="object")return Object.keys(errors as Record<string,unknown>).length>0;
  return Boolean(String(errors).trim());
}
type ApiFootballAccountStatus={plan:string|null;subscription_active:boolean|null;requests_current:number|null;requests_limit_day:number|null;requests_remaining:number|null;requests_per_minute_remaining:number|null};
async function readApiFootballAccountStatus(env:D1WorkerEnv):Promise<ApiFootballAccountStatus>{
  let response:Response;
  try{response=await fetchApiFootball({apiKey:env.API_FOOTBALL_KEY??"",proxyUrl:env.API_FOOTBALL_PROXY_URL,proxyToken:env.API_FOOTBALL_PROXY_TOKEN},"/status",15000);}
  catch{throw new ApiFootballRequestError(classifyApiFootballNetworkFailure());}
  const payload=await response.json().catch(()=>null) as Record<string,unknown>|null;
  if(!response.ok||!payload||hasApiFootballErrors(payload["errors"]))throw new ApiFootballRequestError(classifyApiFootballFailure(response.status,payload?.["errors"]));
  const account=payload["response"]&&typeof payload["response"]==="object"?payload["response"] as Record<string,unknown>:null;
  const subscription=account?.["subscription"]&&typeof account["subscription"]==="object"?account["subscription"] as Record<string,unknown>:null;
  const requests=account?.["requests"]&&typeof account["requests"]==="object"?account["requests"] as Record<string,unknown>:null;
  if(!subscription)throw new ApiFootballRequestError({code:"INVALID_RESPONSE",message:"API-Football odpowiedziało na status, ale nie zwróciło informacji o subskrypcji.",http_status:response.status});
  const active=typeof subscription["active"]==="boolean"?subscription["active"] as boolean:null;
  if(active===false)throw new ApiFootballRequestError({code:"PLAN_ACCESS",message:"Subskrypcja API-Football jest nieaktywna lub wygasła.",http_status:response.status});
  const current=Number(requests?.["current"]),limit=Number(requests?.["limit_day"]);
  return {plan:subscription["plan"]==null?null:String(subscription["plan"]),subscription_active:active,requests_current:Number.isFinite(current)?current:null,requests_limit_day:Number.isFinite(limit)?limit:null,requests_remaining:Number.isFinite(current)&&Number.isFinite(limit)?Math.max(0,limit-current):null,requests_per_minute_remaining:readRateLimitRemaining(response.headers)};
}
type OddsImportStats={imported:number;pages_fetched:number;pages_total:number;pagination_complete:boolean;provider_fixtures:number;matched_fixtures:number;matched_by_fixture_id:number;team_names_matched:number;started_or_finished_fixtures:number;time_mismatch_fixtures:number;scope_mismatch_fixtures:number;unmatched_samples:string[];bookmakers_with_quotes:number;mapped_quotes:number;odds_rows_with_bookmakers:number;odds_rows_without_bookmakers:number;stale_odds_updates:number;missing_odds_updates:number;future_odds_updates:number;observed_bookmakers:string[];accepted_bookmakers:string[];available_bookmakers:Array<{id:number;name:string}>;bookmaker_catalog_names:string[];bookmaker_catalog_total:number;bookmaker_catalog_status:string;bookmaker_catalog_error:{code:string;message:string;http_status:number|null}|null;dates_queried?:string[];dates_skipped?:string[];page_limit?:number};
async function importOdds(
  env:D1WorkerEnv,
  day:string,
  matches:MatchRow[],
  oddsDb:D1DatabaseBinding,
  providedPayloads?:Array<Record<string,unknown>>,
  providedBookmakerCatalog:Array<Record<string,unknown>>=[],
  bookmakerCatalogTotal=0,
  bookmakerCatalogStatus="not_checked",
  bookmakerCatalogError:Record<string,unknown>|null=null,
  maxPages=100,
  archiveGlobalSnapshots=false,
):Promise<OddsImportStats>{
  const catalogById=new Map<string,string>();
  const availableBookmakers:Array<{id:number;name:string}>=[];
  const bookmakerCatalogNames=[...new Set(providedBookmakerCatalog.map(entry=>String(entry["name"]??"").trim()).filter(Boolean))].slice(0,20);
  for(const entry of providedBookmakerCatalog){
    const id=Number(entry["id"]),name=String(entry["name"]??"").trim();
    if(!Number.isSafeInteger(id)||id<=0||!name)continue;
    catalogById.set(String(id),name);
    availableBookmakers.push({id,name});
  }
  const normalizedCatalogError=bookmakerCatalogError?{
    code:String(bookmakerCatalogError["code"]??"PROVIDER_ERROR"),
    message:String(bookmakerCatalogError["message"]??"Katalog bukmacherów API-Football jest niedostępny."),
    http_status:typeof bookmakerCatalogError["http_status"]==="number"?bookmakerCatalogError["http_status"]:null,
  }:null;
  if(!providedPayloads&&!env.API_FOOTBALL_KEY)return {
    imported:0,pages_fetched:0,pages_total:0,pagination_complete:false,provider_fixtures:0,matched_fixtures:0,matched_by_fixture_id:0,team_names_matched:0,
    started_or_finished_fixtures:0,time_mismatch_fixtures:0,scope_mismatch_fixtures:0,unmatched_samples:[],bookmakers_with_quotes:0,mapped_quotes:0,
    odds_rows_with_bookmakers:0,odds_rows_without_bookmakers:0,stale_odds_updates:0,missing_odds_updates:0,future_odds_updates:0,
    observed_bookmakers:[],accepted_bookmakers:[],available_bookmakers:availableBookmakers,bookmaker_catalog_names:bookmakerCatalogNames,bookmaker_catalog_total:bookmakerCatalogTotal,
    bookmaker_catalog_status:bookmakerCatalogStatus,bookmaker_catalog_error:normalizedCatalogError,
  };
  const payloads:Array<Record<string,unknown>>=providedPayloads?[...providedPayloads]:[];
  let pagesFetched=0,pagesTotal=0,paginationComplete=false;
  const pageLimit=Number.isSafeInteger(maxPages)?Math.max(1,Math.min(100,maxPages)):100;
  if(!providedPayloads)for(let page=1;page<=pageLimit;page++){
    let res:Response;
    try{res=await fetchApiFootball({apiKey:env.API_FOOTBALL_KEY??"",proxyUrl:env.API_FOOTBALL_PROXY_URL,proxyToken:env.API_FOOTBALL_PROXY_TOKEN},"/odds?date="+encodeURIComponent(day)+"&timezone=Europe%2FBrussels&page="+page,25000);}
    catch{throw new ApiFootballRequestError(classifyApiFootballNetworkFailure());}
    const payload=await res.json().catch(()=>null) as {errors?:unknown;response?:Array<Record<string,unknown>>;paging?:{current?:unknown;total?:unknown}}|null;
    if(!res.ok||!payload||hasApiFootballErrors(payload.errors))throw new ApiFootballRequestError(classifyApiFootballFailure(res.status,payload?.errors));
    const pagination=validateApiFootballPaginationPage({
      requestedPage:page,
      reportedTotal:payload.paging?.total,
      expectedTotal:pagesTotal>0?pagesTotal:null,
    });
    if(!pagination.ok)throw new ApiFootballRequestError({
      code:"INVALID_RESPONSE",
      message:"API-Football zwróciło brakujące, nieprawidłowe lub zmienne liczniki stron kursów ("+pagination.reason+").",
      http_status:res.status,
    });
    payloads.push(...(payload.response??[]));
    pagesFetched=page;
    pagesTotal=pagination.total;
    if(page>=pagesTotal){paginationComplete=true;break;}
  }
  const now=Date.now(),nowIso=new Date(now).toISOString();
  const columns=["id","owner_id","match_id","provider","provider_fixture_id","bookmaker","sport","market_group_id","market_id","market_name","selection_id","selection_label","selection_side","selection_line","selection_handicap","odds","suspended","phase","price_timestamp","provider_polled_at","captured_at","mapped_market","mapped_selection"];
  const rows:Array<Array<string|number|null>>=[];
  const immutableGlobalSnapshotWrites:ReturnType<D1DatabaseBinding["prepare"]>[]=[];
  let matchedFixtures=0,matchedByFixtureId=0,teamNamesMatched=0,startedOrFinishedFixtures=0,timeMismatchFixtures=0,scopeMismatchFixtures=0;
  let oddsRowsWithBookmakers=0,oddsRowsWithoutBookmakers=0,staleOddsUpdates=0,missingOddsUpdates=0,futureOddsUpdates=0;
  const unmatchedSamples:string[]=[],observedBookmakers=new Set<string>(),acceptedBookmakers=new Set<string>();
  const apiMatchesByFixtureId=new Map(matches.filter(x=>x.source==="API-Football").map(x=>[x.external_id,x]));
  for(const item of payloads){
    const fixture=item["fixture"] as Record<string,unknown>|undefined,teams=item["teams"] as Record<string,unknown>|undefined;
    const league=item["league"] as Record<string,unknown>|undefined;
    const h=teams?.["home"] as Record<string,unknown>|undefined,a=teams?.["away"] as Record<string,unknown>|undefined;
    const homeName=String(h?.["name"]??""),awayName=String(a?.["name"]??"");
    const fixtureId=String(fixture?.["id"]??"");
    const providerCountry=String(league?.["country"]??"").trim();
    const providerCompetition=String(league?.["name"]??"").trim();
    const kickoff=Date.parse(String(fixture?.["date"]??""));
    if(!Number.isFinite(kickoff))continue;
    let match:MatchRow|undefined=fixtureId?apiMatchesByFixtureId.get(fixtureId):undefined;
    if(match){matchedByFixtureId++;}
    else{
      const sameTeamsAcrossAllScopes=matches.filter(x=>teamNamesMatch(x.home_team,homeName)&&teamNamesMatch(x.away_team,awayName));
      // Without provider country and competition, a fuzzy team/time fallback
      // is ambiguous. Never assign its price to an arbitrary same-named fixture.
      const scopedMatches=providerCountry&&providerCompetition
        ?matches.filter(x=>sameFixtureCompetitionScope(x,providerCountry,providerCompetition))
        :[];
      const sameTeams=scopedMatches.filter(x=>teamNamesMatch(x.home_team,homeName)&&teamNamesMatch(x.away_team,awayName));
      if(sameTeams.length>0)teamNamesMatched++;
      else if(sameTeamsAcrossAllScopes.length>0)scopeMismatchFixtures++;
      match=findMatchingTeamFixture(homeName,awayName,kickoff,scopedMatches)??undefined;
      if(!match){
        if(sameTeams.length>0)timeMismatchFixtures++;
        if(unmatchedSamples.length<5&&homeName&&awayName)unmatchedSamples.push(homeName+" — "+awayName);
        continue;
      }
    }
    matchedFixtures++;
    if(kickoff<=now){startedOrFinishedFixtures++;continue;}
    const books=Array.isArray(item["bookmakers"])?item["bookmakers"] as Array<Record<string,unknown>>:[];
    if(books.length>0)oddsRowsWithBookmakers++;else oddsRowsWithoutBookmakers++;
    const resolvedBooks=books.map((book)=>{
      const bookId=String(book["id"]??"");
      const rawName=String(book["name"]??"").trim();
      const catalogName=catalogById.get(bookId)??"";
      const name=rawName||catalogName;
      if(name&&observedBookmakers.size<30)observedBookmakers.add(name);
      return {book,name,identified:Boolean(name)};
    });
    const update=String(item["update"]??"");
    const updateFreshness=classifyApiFootballOddsUpdate(update,now);
    if(updateFreshness==="missing"){missingOddsUpdates++;continue;}
    if(updateFreshness==="future"){futureOddsUpdates++;continue;}
    if(updateFreshness==="stale"){staleOddsUpdates++;continue;}
    for(const resolved of resolvedBooks){
      if(!resolved.identified||!resolved.name)continue;
      const book=resolved.book,name=resolved.name;
      const bookId=String(book["id"]??"");
      const bets=Array.isArray(book["bets"])?book["bets"] as Array<Record<string,unknown>>:[];
      for(const bet of bets){
        const values=Array.isArray(bet["values"])?bet["values"] as Array<Record<string,unknown>>:[];
        for(const v of values){
          const mapped=mapMarket(bet,v),odds=Number(v["odd"]);
          if(!mapped||!Number.isFinite(odds)||odds<=1)continue;
          const marketId=String(bet["id"]??bet["name"]??"");
          const selectionId=String(v["value"]??"")+"|"+String(v["handicap"]??"");
          const quoteId=await stableOddsQuoteId({
            provider:"API-Football",fixtureId,bookmaker:name,marketGroupId:marketId,
            marketId,mappedMarket:mapped.market,mappedSelection:mapped.selection,
          });
          rows.push([quoteId,match.owner_id,match.id,"API-Football",fixtureId,name,"soccer",marketId,marketId,String(bet["name"]??""),selectionId,String(v["value"]??""),null,null,null,odds,0,"prematch",update,nowIso,nowIso,mapped.market,mapped.selection]);
          if (archiveGlobalSnapshots && mapped.market==="1X2" && ["1","X","2"].includes(mapped.selection)) {
            const country=String(match.country??"").trim();
            const competition=String(match.competition??"").trim();
            const gender=String(match.gender??"").trim().toLowerCase();
            const globalScopeEligible=Boolean(
              country && competition &&
              !isGeographicEuropeCountry(country) &&
              isEligibleApiFootballGlobalTargetCompetition(
                country,competition,getGlobalCompetitionTypeFromName(competition),
              ) &&
              ["men","male","m","mens","men senior"].includes(gender) &&
              !isExcludedSeniorTeam(match.home_team) &&
              !isExcludedSeniorTeam(match.away_team) &&
              !isWomensTeam(match.home_team+" "+match.away_team+" "+competition)
            );
            const finalSixHourSnapshotEligible=globalScopeEligible &&
              isGlobalG3FinalSixHourPrematchSnapshot({
                kickoff_at:String(match.kickoff_at??""),
                price_timestamp:update,
                provider_polled_at:nowIso,
                captured_at:nowIso,
              });
            if(finalSixHourSnapshotEligible){
              const snapshotId=await stableGlobalPrematchQuoteSnapshotId({
                ownerId:match.owner_id,
                matchId:match.id,
                provider:"API-Football",
                fixtureId,
                bookmaker:name,
                marketGroupId:marketId,
                marketId,
                mappedMarket:"1X2",
                mappedSelection:mapped.selection,
              });
              const rawSnapshot=JSON.stringify({
                source:"API-Football Pro pre-match odds API",
                source_url:"https://www.api-football.com/documentation-v3",
                source_endpoint:"GET /odds?date="+day+"&timezone=Europe%2FBrussels",
                source_history_window_days:7,
                timestamp_field:"update",
                price_timestamp:update,
                fixture_scope:"global",
                evidence_window:"last_6h_before_kickoff",
                event_id:fixtureId,
                country,
                competition,
                home_team:homeName,
                away_team:awayName,
                bookmaker_id:bookId,
                bookmaker:name,
                market_id:marketId,
                market_name:String(bet["name"]??""),
                selection_id:selectionId,
                selection:mapped.selection,
                observed_at:nowIso,
                archive_policy:"FIRST_CONFIRMED_PREMATCH_SNAPSHOT",
              });
              immutableGlobalSnapshotWrites.push(oddsDb.prepare(
                "INSERT OR IGNORE INTO global_prematch_quote_snapshots_v2 (" +
                  "snapshot_id,owner_id,match_id,provider,provider_fixture_id,bookmaker,odds,suspended,phase," +
                  "price_timestamp,provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection,snapshot_window" +
                ") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
              ).bind(
                snapshotId,match.owner_id,match.id,"API-Football",fixtureId,name,
                odds,0,"prematch",update,nowIso,nowIso,rawSnapshot,"1X2",mapped.selection,"FINAL_6H_PREMATCH",
              ));
            }
          }
          acceptedBookmakers.add(name);
        }
      }
    }
  }
  // Keep each multi-row statement below D1's 100 bound-variable ceiling
  // (4 rows x 23 columns = 92), then send bounded batches instead of hundreds
  // of individual D1 requests. Stable quote IDs make continuation writes safe
  // to repeat after a failed/partial scan.
  const quoteWrites:ReturnType<D1DatabaseBinding["prepare"]>[]=[];
  for(let offset=0;offset<rows.length;offset+=4){
    const chunk=rows.slice(offset,offset+4),values=chunk.map(()=> "("+columns.map(()=>"?").join(",")+")").join(",");
    quoteWrites.push(oddsDb.prepare(
      "INSERT INTO provider_odds ("+columns.join(",")+") VALUES "+values+
      " ON CONFLICT(id) DO UPDATE SET " +
      "owner_id=excluded.owner_id,match_id=excluded.match_id,provider_fixture_id=excluded.provider_fixture_id,"+
      "bookmaker=excluded.bookmaker,market_name=excluded.market_name,selection_id=excluded.selection_id,"+
      "selection_label=excluded.selection_label,odds=excluded.odds,suspended=excluded.suspended,phase=excluded.phase,"+
      "price_timestamp=excluded.price_timestamp,provider_polled_at=excluded.provider_polled_at,captured_at=excluded.captured_at,"+
      "mapped_market=excluded.mapped_market,mapped_selection=excluded.mapped_selection"
    ).bind(...chunk.flat()));
  }
  await runD1StatementBatches(
    oddsDb,
    [...quoteWrites,...immutableGlobalSnapshotWrites],
    {batchSize:40,pauseMs:100,operationName:"api_football_odds_and_global_final6h_snapshots"},
  );
  return {imported:rows.length,pages_fetched:pagesFetched,pages_total:pagesTotal,pagination_complete:providedPayloads?false:paginationComplete,provider_fixtures:payloads.length,matched_fixtures:matchedFixtures,matched_by_fixture_id:matchedByFixtureId,team_names_matched:teamNamesMatched,started_or_finished_fixtures:startedOrFinishedFixtures,time_mismatch_fixtures:timeMismatchFixtures,scope_mismatch_fixtures:scopeMismatchFixtures,unmatched_samples:unmatchedSamples,bookmakers_with_quotes:acceptedBookmakers.size,mapped_quotes:rows.length,odds_rows_with_bookmakers:oddsRowsWithBookmakers,odds_rows_without_bookmakers:oddsRowsWithoutBookmakers,stale_odds_updates:staleOddsUpdates,missing_odds_updates:missingOddsUpdates,future_odds_updates:futureOddsUpdates,observed_bookmakers:[...observedBookmakers],accepted_bookmakers:[...acceptedBookmakers],available_bookmakers:availableBookmakers,bookmaker_catalog_names:bookmakerCatalogNames,bookmaker_catalog_total:bookmakerCatalogTotal,bookmaker_catalog_status:bookmakerCatalogStatus,bookmaker_catalog_error:normalizedCatalogError};
}

type OddsPapiImportStats = {
  status: "imported" | "no_quotes" | "no_key" | "provider_error";
  requests: number;
  tournaments_checked: number;
  provider_fixtures: number;
  matched_fixtures: number;
  fixtures_queried: number;
  fixtures_with_quotes: number;
  quotes_saved: number;
  invalid_market_rows_removed: number;
  older_price_change_timestamps: number;
  missing_timestamps: number;
  bookmakers_available: number;
  bookmakers_with_quotes: number;
  bookmaker_names: string[];
  quota_skipped_fixtures: number;
  error?: string;
};

async function fetchOddsPapiPayload(path: string, apiKey: string): Promise<unknown> {
  const response = await fetch(oddsPapiRequestUrl(path, apiKey), {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(30000),
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const rawDetail = payload && typeof payload === "object"
      ? String((payload as Record<string, unknown>)["message"] ?? (payload as Record<string, unknown>)["error"] ?? "")
      : "";
    const detail = redactOddsPapiSecret(rawDetail, apiKey);
    throw new Error("ODDSPAPI_HTTP_" + response.status + (detail ? ": " + detail.slice(0, 180) : ""));
  }
  if (payload == null) throw new Error("ODDSPAPI_INVALID_RESPONSE");
  return payload;
}

function oddsPapiList(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload.filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === "object" && !Array.isArray(item),
  );
  if (payload && typeof payload === "object") {
    const value = payload as Record<string, unknown>;
    for (const key of ["data", "response", "results"]) {
      if (Array.isArray(value[key])) return (value[key] as unknown[]).filter((item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === "object" && !Array.isArray(item),
      );
      if (value[key] && typeof value[key] === "object" && !Array.isArray(value[key])) {
        return [value[key] as Record<string, unknown>];
      }
    }
    if (value["fixtureId"] != null) return [value];
  }
  return [];
}

async function reserveOddsPapiMonthlyBudget(
  db: D1DatabaseBinding,
  calls = 1,
  providerLimit = 250,
  providerRequestCount = 0,
  now = new Date(),
  protectedReserveRequests = ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE,
  locallyTrackedAtProviderSnapshot?: number,
): Promise<number> {
  const safeCalls = Math.max(1, Math.min(250, Math.floor(calls)));
  const safeLimit = Number.isSafeInteger(providerLimit) && providerLimit > 0
    ? providerLimit
    : 250;
  const safeProviderCount = Number.isSafeInteger(providerRequestCount) && providerRequestCount >= 0
    ? providerRequestCount
    : 0;
  const dataset = "oddspapi_bwin_be_monthly_" + now.toISOString().slice(0, 7);
  const updatedAt = now.toISOString();
  const current = await db.prepare(
    "SELECT imported_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
  ).bind(dataset).first<{ imported_rows: number }>();
  const locallyTracked = current == null ? 0 : Number(current.imported_rows);
  // API account count includes this app's previous calls and any calls made elsewhere.
  // Protect the unmetered-history importer’s required /markets + date-window
  // discovery calls first. This applies to both app scopes because they share
  // one provider key/monthly quota; it never changes fixtures or odds selection.
  // Check the first insert explicitly:
  // SQLite's ON CONFLICT WHERE clause runs only on conflict, not on a new dataset row.
  const maximumAppCalls = calculateOddsPapiMonthlyAppRequestLimit(
    safeLimit,
    safeProviderCount,
    locallyTracked,
    protectedReserveRequests,
    locallyTrackedAtProviderSnapshot,
  );
  if (maximumAppCalls < safeCalls) throw new Error("ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED");
  const reservation = await db.prepare(
    "INSERT INTO moneyball_import_state (dataset,last_id,imported_rows,expected_rows,status,updated_at) " +
      "VALUES (?,NULL,?,?, 'active',?) " +
      "ON CONFLICT(dataset) DO UPDATE SET imported_rows=moneyball_import_state.imported_rows+excluded.imported_rows," +
      "expected_rows=excluded.expected_rows,status='active',updated_at=excluded.updated_at " +
      "WHERE moneyball_import_state.imported_rows+excluded.imported_rows<=excluded.expected_rows " +
      "RETURNING imported_rows",
  ).bind(dataset, safeCalls, maximumAppCalls, updatedAt).first<{ imported_rows: number }>();
  if (!reservation) throw new Error("ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED");
  return Number(reservation.imported_rows);
}
function oddsPapiDelay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function importOddsPapi(
  apiKey: string,
  day: string,
  matches: MatchRow[],
  mainDb: D1DatabaseBinding,
  oddsDb: D1DatabaseBinding,
  scanScope: "europe" | "global" = "europe",
): Promise<OddsPapiImportStats> {
  let requests = 0;
  let invalidMarketRowsRemoved = 0;
  const emptyStats = {
    requests: 0,
    tournaments_checked: 0,
    provider_fixtures: 0,
    matched_fixtures: 0,
    fixtures_queried: 0,
    fixtures_with_quotes: 0,
    quotes_saved: 0,
    invalid_market_rows_removed: 0,
    older_price_change_timestamps: 0,
    missing_timestamps: 0,
    bookmakers_available: 0,
    bookmakers_with_quotes: 0,
    bookmaker_names: [] as string[],
    quota_skipped_fixtures: 0,
  };
  if (!apiKey.trim()) return { ...emptyStats, status: "no_key" };
  if (!matches.length) return { ...emptyStats, status: "no_quotes" };

  try {
    // /account is explicitly free and reveals the bookmakers included in this key.
    const accountPayload = await fetchOddsPapiPayload("/account", apiKey);
    requests++;
    // OddsPapi requires at least 500 ms between calls to /account and other endpoints.
    await oddsPapiDelay(550);
    const accountAccessFailure = getOddsPapiAccountAccessFailure(accountPayload);
    const accountAccess = resolveOddsPapiAccountAccess(accountPayload);
    if (!accountAccess) {
      throw new Error(accountAccessFailure ?? "ODDSPAPI_ACTIVE_SUBSCRIPTION_QUOTA_OR_BOOKMAKERS_UNVERIFIED");
    }
    if (!accountAccess.is_free_plan) {
      // The user explicitly requested a zero-cost source. Never spend a paid
      // OddsPapi subscription accidentally from the automated scan.
      throw new Error("ODDSPAPI_PAID_PLAN_NOT_ALLOWED");
    }
    const allowedBookmakers = new Set(accountAccess.bookmaker_slugs);
    const monthlyRequestLimit = accountAccess.request_limit;
    const monthlyRequestCount = accountAccess.request_count;
    const monthlyQuotaSnapshotAt = new Date();
    const monthlyQuotaDataset = "oddspapi_bwin_be_monthly_" + monthlyQuotaSnapshotAt.toISOString().slice(0, 7);
    const monthlyQuotaSnapshotRow = await mainDb.prepare(
      "SELECT imported_rows FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(monthlyQuotaDataset).first<{ imported_rows: number }>();
    const monthlyRequestLocallyTrackedAtAccountSnapshot = monthlyQuotaSnapshotRow == null
      ? 0
      : Number(monthlyQuotaSnapshotRow.imported_rows);
    if (!Number.isSafeInteger(monthlyRequestLocallyTrackedAtAccountSnapshot) ||
        monthlyRequestLocallyTrackedAtAccountSnapshot < 0 ||
        monthlyRequestLocallyTrackedAtAccountSnapshot > monthlyRequestCount) {
      throw new Error("ODDSPAPI_MONTHLY_LOCAL_QUOTA_COUNTER_UNVERIFIED");
    }

    // Query a broad UTC window around the Brussels day; fixture matching below applies
    // country, home/away order and a strict four-hour kickoff tolerance.
    const utcDay = Date.parse(day + "T00:00:00.000Z");
    if (!Number.isFinite(utcDay)) throw new Error("ODDSPAPI_INVALID_SCAN_DATE");
    const from = new Date(utcDay - 2 * 60 * 60 * 1000).toISOString();
    const to = new Date(utcDay + 26 * 60 * 60 * 1000).toISOString();
    await reserveOddsPapiMonthlyBudget(
        mainDb, 1, monthlyRequestLimit, monthlyRequestCount, monthlyQuotaSnapshotAt,
        ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE, monthlyRequestLocallyTrackedAtAccountSnapshot,
      );
    requests++;
    const fixturePayload = await fetchOddsPapiPayload(
      "/fixtures?sportId=10&from=" + encodeURIComponent(from) +
        "&to=" + encodeURIComponent(to) + "&statusId=0&hasOdds=true&language=en",
      apiKey,
    );
    const providerFixtures = oddsPapiList(fixturePayload).filter(item =>
      isOddsPapiSoccerFixtureInAppScope(item, scanScope),
    );
    const usedFixtureIds = new Set<string>();
    const matched: Array<{ match: MatchRow; fixture: Record<string, unknown> }> = [];
    const now = Date.now();

    for (const match of matches) {
      if (!isUpcomingPreMatchFixture(match.status, match.kickoff_at)) continue;
      const candidates = providerFixtures
        .filter(fixture => !usedFixtureIds.has(String(fixture["fixtureId"] ?? "")) &&
          oddsPapiFixtureMatchesApp(fixture, match, now))
        .sort((left, right) =>
          Math.abs(Date.parse(String(left["startTime"] ?? "")) - Date.parse(match.kickoff_at)) -
          Math.abs(Date.parse(String(right["startTime"] ?? "")) - Date.parse(match.kickoff_at))
        );
      const selected = candidates[0];
      if (!selected) continue;
      const fixtureId = String(selected["fixtureId"] ?? "");
      if (!fixtureId) continue;
      usedFixtureIds.add(fixtureId);
      matched.push({ match, fixture: selected });
    }

    if (!matched.length) {
      return {
        ...emptyStats, status: "no_quotes", requests, provider_fixtures: providerFixtures.length,
        tournaments_checked: new Set(providerFixtures.map(item => String(item["tournamentId"] ?? ""))).size,
        matched_fixtures: 0, bookmakers_available: allowedBookmakers.size,
      };
    }

    await reserveOddsPapiMonthlyBudget(
        mainDb, 1, monthlyRequestLimit, monthlyRequestCount, monthlyQuotaSnapshotAt,
        ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE, monthlyRequestLocallyTrackedAtAccountSnapshot,
      );
    await oddsPapiDelay(550);
    requests++;
    const marketPayload = await fetchOddsPapiPayload("/markets?language=en", apiKey);
    const markets = oddsPapiList(marketPayload).filter(isOddsPapiStandardSoccerMarket);
    const marketById = new Map(markets.map(market => [String(market["marketId"]), market]));

    // Purge only contaminated OddsPapi cache rows for fixtures matched in this
    // scan. Coupon legs, bankroll transactions and the append-only observation
    // ledger remain untouched. loadQuotes() independently revalidates raw
    // provider metadata as a fail-closed second line of defence.
    const matchedOwnerId = matched[0]!.match.owner_id;
    const matchedIds = [...new Set(matched.map(item => item.match.id))];
    for (let offset = 0; offset < matchedIds.length; offset += 70) {
      const matchChunk = matchedIds.slice(offset, offset + 70);
      const placeholders = matchChunk.map(() => "?").join(",");
      const priorRows = await oddsDb.prepare(
        "SELECT id,raw_quote,mapped_market,mapped_selection FROM provider_odds " +
          "WHERE owner_id=? AND provider='OddsPapi' AND match_id IN (" + placeholders + ")"
      ).bind(matchedOwnerId, ...matchChunk).all<{
        id:string;raw_quote:string|null;mapped_market:string|null;mapped_selection:string|null;
      }>();
      const invalidIds = (priorRows.results ?? [])
        .filter(row => !isOddsPapiStoredQuoteMappingValid(row.raw_quote, row.mapped_market, row.mapped_selection))
        .map(row => row.id);
      if (invalidIds.length) {
        const cleanup = invalidIds.map(id => oddsDb.prepare(
          "DELETE FROM provider_odds WHERE owner_id=? AND id=? AND provider='OddsPapi'"
        ).bind(matchedOwnerId, id));
        await runD1StatementBatches(oddsDb, cleanup, {
          batchSize: 40, pauseMs: 50, operationName: "oddspapi_invalid_market_cleanup",
        });
        invalidMarketRowsRemoved += invalidIds.length;
      }
    }

    const columns = [
      "id", "owner_id", "match_id", "provider", "provider_fixture_id", "bookmaker",
      "sport", "market_group_id", "market_id", "market_name", "selection_id",
      "selection_label", "selection_side", "selection_line", "selection_handicap",
      "odds", "suspended", "phase", "price_timestamp", "provider_polled_at",
      "captured_at", "raw_quote", "mapped_market", "mapped_selection",
    ];
    const rows: Array<Array<string | number | null>> = [];
    const bookmakerNames = new Set<string>();
    let olderPriceChangeTimestamps = 0;
    let missingTimestamps = 0;
    let fixturesQueried = 0;
    let fixturesWithQuotes = 0;
    let quotaSkippedFixtures = 0;

    for (let index = 0; index < matched.length; index++) {
      const { match, fixture } = matched[index]!;
      const fixtureId = String(fixture["fixtureId"] ?? "");
      try {
        await reserveOddsPapiMonthlyBudget(
        mainDb, 1, monthlyRequestLimit, monthlyRequestCount, monthlyQuotaSnapshotAt,
        ODDSPAPI_GLOBAL_G3_DISCOVERY_REQUEST_RESERVE, monthlyRequestLocallyTrackedAtAccountSnapshot,
      );
      } catch (error) {
        if (error instanceof Error && error.message === "ODDSPAPI_MONTHLY_BUDGET_EXHAUSTED") {
          quotaSkippedFixtures = matched.length - index;
          break;
        }
        throw error;
      }
      await oddsPapiDelay(300);
      requests++;
      const oddsPayload = await fetchOddsPapiPayload(
        "/odds?fixtureId=" + encodeURIComponent(fixtureId) + "&language=en&verbosity=3",
        apiKey,
      );
      fixturesQueried++;
      // Timestamp this fixture's observation after its own response returns.
      const capturedAt = new Date().toISOString();
      const oddsFixture = oddsPapiList(oddsPayload).find(item =>
        String(item["fixtureId"] ?? "") === fixtureId &&
        oddsPapiFixtureMatchesApp(item, match, now)
      );
      if (!oddsFixture) continue;

      const bookmakerOdds = oddsFixture["bookmakerOdds"] &&
        typeof oddsFixture["bookmakerOdds"] === "object"
        ? oddsFixture["bookmakerOdds"] as Record<string, unknown>
        : {};
      let fixtureAddedQuotes = false;
      for (const [bookmakerSlug, bookmakerValue] of Object.entries(bookmakerOdds)) {
        if (allowedBookmakers.size && !allowedBookmakers.has(bookmakerSlug)) continue;
        if (!bookmakerValue || typeof bookmakerValue !== "object" || Array.isArray(bookmakerValue)) continue;
        const bookmaker = bookmakerValue as Record<string, unknown>;
        if (bookmaker["bookmakerIsActive"] !== true || bookmaker["suspended"] !== false) continue;
        const fixtureMarkets = bookmaker["markets"] && typeof bookmaker["markets"] === "object"
          ? bookmaker["markets"] as Record<string, unknown>
          : {};
        const bookmakerName = bookmakerSlug.replace(/\+/g, " ").trim();
        for (const [marketId, marketValue] of Object.entries(fixtureMarkets)) {
          const market = marketById.get(marketId);
          if (!market || market["playerProp"] !== false || !marketValue ||
              typeof marketValue !== "object" || Array.isArray(marketValue) ||
              (marketValue as Record<string, unknown>)["marketActive"] !== true) continue;
          const outcomes = (marketValue as Record<string, unknown>)["outcomes"];
          if (!outcomes || typeof outcomes !== "object" || Array.isArray(outcomes)) continue;
          for (const [outcomeId, outcomeValue] of Object.entries(outcomes as Record<string, unknown>)) {
            if (!outcomeValue || typeof outcomeValue !== "object" || Array.isArray(outcomeValue)) continue;
            const outcomeRecord = outcomeValue as Record<string, unknown>;
            const outcomeMeta = Array.isArray(market["outcomes"])
              ? (market["outcomes"] as Array<Record<string, unknown>>)
                  .find(item => String(item["outcomeId"]) === outcomeId)
              : undefined;
            const outcomeName = String(outcomeMeta?.["outcomeName"] ?? outcomeRecord["outcomeName"] ?? "");
            const mapped = mapOddsPapiSelection(market, outcomeName);
            if (!mapped) continue;
            const players = outcomeRecord["players"];
            if (!players || typeof players !== "object" || Array.isArray(players)) continue;
            const player = (players as Record<string, unknown>)["0"];
            if (!player || typeof player !== "object" || Array.isArray(player)) continue;
            const price = player as Record<string, unknown>;
            if (price["active"] !== true) continue;
            const odds = Number(price["price"]);
            if (!Number.isFinite(odds) || odds <= 1) continue;
            const bookmakerChangedAt = price["bookmakerChangedAt"] == null
              ? null
              : String(price["bookmakerChangedAt"]);
            const changedAt = String(price["changedAt"] ?? "");
            // OddsPapi timestamps are last-price-change times. An older price is still
            // usable while all three live flags are true; the current response capture
            // is the quote's freshness timestamp, and the original change times remain
            // in raw_quote for audit/latency analysis.
            if (!isValidOddsPapiChangedAt(changedAt, now) ||
                (bookmakerChangedAt != null && !isValidOddsPapiChangedAt(bookmakerChangedAt, now))) {
              missingTimestamps++;
              continue;
            }
            const changedAtMs = Date.parse(changedAt);
            if (Number.isFinite(changedAtMs) && now - changedAtMs > SIX_HOURS) {
              // A long-unchanged quote is still valid when OddsPapi marks the
              // bookmaker, market and selection active and the snapshot is current.
              olderPriceChangeTimestamps++;
            }
            const priceTimestamp = changedAt;
            const handicap = market["handicap"] == null ? null : String(market["handicap"]);
            const numericHandicap = handicap == null ? null : Number(handicap.replace(",", "."));
            const quoteId = await stableOddsQuoteId({
              provider: "OddsPapi",
              fixtureId,
              bookmaker: bookmakerName,
              marketGroupId: marketId,
              marketId,
              mappedMarket: mapped.market,
              mappedSelection: mapped.selection,
            });
            rows.push([
              quoteId, match.owner_id, match.id, "OddsPapi", fixtureId, bookmakerName,
              "soccer", marketId, marketId, String(market["marketName"] ?? "Unknown"),
              outcomeId, outcomeName, outcomeName, handicap,
              numericHandicap != null && Number.isFinite(numericHandicap) ? numericHandicap : null,
              odds, 0, "prematch", priceTimestamp, capturedAt, capturedAt,
              JSON.stringify({
                fixtureId,
                fixturePath: bookmaker["fixturePath"],
                bookmakerSlug,
                market,
                outcome: outcomeMeta,
                player: price,
                bookmakerChangedAt,
                changedAt,
                observedAt: capturedAt,
                freshnessFlags: {
                  bookmakerIsActive: true,
                  bookmakerSuspended: false,
                  marketActive: true,
                  priceActive: true,
                },
              }),
              mapped.market, mapped.selection,
            ]);
            bookmakerNames.add(bookmakerName);
            fixtureAddedQuotes = true;
          }
        }
      }
      if (fixtureAddedQuotes) fixturesWithQuotes++;
    }

    const quoteWrites: ReturnType<D1DatabaseBinding["prepare"]>[] = [];
    for (let offset = 0; offset < rows.length; offset += 4) {
      const chunk = rows.slice(offset, offset + 4);
      const values = chunk.map(() => "(" + columns.map(() => "?").join(",") + ")").join(",");
      quoteWrites.push(oddsDb.prepare(
        "INSERT INTO provider_odds (" + columns.join(",") + ") VALUES " + values +
          " ON CONFLICT(id) DO UPDATE SET " +
          "owner_id=excluded.owner_id,match_id=excluded.match_id,provider_fixture_id=excluded.provider_fixture_id," +
          "bookmaker=excluded.bookmaker,market_name=excluded.market_name,selection_id=excluded.selection_id," +
          "selection_label=excluded.selection_label,selection_side=excluded.selection_side,selection_line=excluded.selection_line," +
          "selection_handicap=excluded.selection_handicap,odds=excluded.odds,suspended=excluded.suspended,phase=excluded.phase," +
          "price_timestamp=excluded.price_timestamp,provider_polled_at=excluded.provider_polled_at,captured_at=excluded.captured_at," +
          "raw_quote=excluded.raw_quote,mapped_market=excluded.mapped_market,mapped_selection=excluded.mapped_selection"
      ).bind(...chunk.flat()));
    }
    await runD1StatementBatches(oddsDb, quoteWrites, { batchSize: 40, pauseMs: 100 });

    return {
      status: rows.length > 0 ? "imported" : "no_quotes",
      requests,
      invalid_market_rows_removed: invalidMarketRowsRemoved,
      tournaments_checked: new Set(providerFixtures.map(item => String(item["tournamentId"] ?? ""))).size,
      provider_fixtures: providerFixtures.length,
      matched_fixtures: matched.length,
      fixtures_queried: fixturesQueried,
      fixtures_with_quotes: fixturesWithQuotes,
      quotes_saved: rows.length,
      older_price_change_timestamps: olderPriceChangeTimestamps,
      missing_timestamps: missingTimestamps,
      bookmakers_available: allowedBookmakers.size,
      bookmakers_with_quotes: bookmakerNames.size,
      bookmaker_names: [...bookmakerNames].sort(),
      quota_skipped_fixtures: quotaSkippedFixtures,
    };
  } catch (error) {
    return {
      ...emptyStats,
      requests,
      invalid_market_rows_removed: invalidMarketRowsRemoved,
      status: "provider_error",
      error: redactOddsPapiSecret(
        error instanceof Error ? error.message : "ODDSPAPI_PROVIDER_ERROR",
        apiKey,
      ).slice(0, 240),
    };
  }
}
type OpenMatchdayOddsImportStats = {
  fixtures_with_quotes: number;
  quotes_saved: number;
  stale_or_missing_quotes: number;
  rejected_quotes: number;
};

async function importOpenMatchdayNamedOdds(
  oddsDb:D1DatabaseBinding,
  owner:string,
  matches:MatchRow[],
  feedRows:Record<string,unknown>[],
):Promise<OpenMatchdayOddsImportStats>{
  const stats:OpenMatchdayOddsImportStats={
    fixtures_with_quotes:0,quotes_saved:0,
    stale_or_missing_quotes:0,rejected_quotes:0,
  };
  if(!feedRows.length||!matches.length)return stats;
  const matchByExternalId=new Map<string,MatchRow>(
    matches.filter(match=>match.source==="Open-Matchday")
      .map(match=>[String(match.external_id??""),match] as const),
  );
  const quoteRows:Array<Array<string|number|null>>=[];
  const columns=["id","owner_id","match_id","provider","provider_fixture_id","bookmaker","sport","market_group_id","market_id","market_name","selection_id","selection_label","selection_side","selection_line","selection_handicap","odds","suspended","phase","price_timestamp","provider_polled_at","captured_at","mapped_market","mapped_selection"];
  const nowMs=Date.now();
  const sixHoursMs=6*60*60*1000;

  for(const feedRow of feedRows){
    if(String(feedRow["source"]??"")!=="Open-Matchday")continue;
    const externalId=String(feedRow["external_id"]??"").trim();
    const feedCountry=String(feedRow["country"]??"").trim();
    const feedCompetition=String(feedRow["competition"]??"").trim();
    const feedHome=String(feedRow["home_team"]??"").trim();
    const feedAway=String(feedRow["away_team"]??"").trim();
    const feedKickoff=Date.parse(String(feedRow["kickoff_at"]??""));
    let match=matchByExternalId.get(externalId);
    if(!match&&feedCountry&&feedCompetition&&feedHome&&feedAway&&Number.isFinite(feedKickoff)){
      const matchesInScope=matches.filter(candidate=>
        sameFixtureCompetitionScope(candidate,feedCountry,feedCompetition)&&
        teamNamesMatch(candidate.home_team,feedHome)&&
        teamNamesMatch(candidate.away_team,feedAway)&&
        Math.abs(Date.parse(String(candidate.kickoff_at??""))-feedKickoff)<=4*60*60*1000
      );
      // A quote can be attached to a canonical API-Football/FootyNomad match
      // only when the country, competition, ordered teams and kickoff identify
      // exactly one fixture. We never replace the canonical fixture identity.
      if(matchesInScope.length===1)match=matchesInScope[0];
    }
    if(!match)continue;
    const country=String(match.country??"").trim();
    const competition=String(match.competition??"").trim();
    const gender=String(match.gender??"").trim().toLowerCase();
    const globalEligible=Boolean(
      country&&competition&&!isGeographicEuropeCountry(country)&&
      isEligibleApiFootballGlobalTargetCompetition(country,competition,getGlobalCompetitionTypeFromName(competition))&&
      ["men","male","m","mens","men senior"].includes(gender)&&
      !isExcludedSeniorTeam(match.home_team)&&!isExcludedSeniorTeam(match.away_team)&&
      !isWomensTeam(match.home_team+" "+match.away_team+" "+competition)
    );
    if(!globalEligible)continue;
    let raw:Record<string,unknown>;
    try{
      const parsed=JSON.parse(String(feedRow["raw"]??"")) as unknown;
      if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))continue;
      raw=parsed as Record<string,unknown>;
    }catch{continue;}
    if(raw["source"]!=="open-matchday"||raw["source_license"]!=="NON_COMMERCIAL_PERSONAL")continue;
    const quotes=Array.isArray(raw["odds_quotes"])?raw["odds_quotes"] as Array<Record<string,unknown>>:[];
    const update=Date.parse(String(raw["odds_update_utc"]??""));
    const fetched=Date.parse(String(feedRow["fetched_at"]??""));
    const kickoff=Date.parse(String(match.kickoff_at??""));
    const fresh=Number.isFinite(update)&&Number.isFinite(fetched)&&Number.isFinite(kickoff)&&
      update<=nowMs&&fetched<=nowMs&&update<kickoff&&
      nowMs-update<=sixHoursMs&&nowMs-fetched<=sixHoursMs;
    if(!fresh||!quotes.length){stats.stale_or_missing_quotes+=quotes.length?quotes.length:1;continue;}
    let fixtureQuoteCount=0;
    for(const quote of quotes){
      const bookmaker=String(quote["bookmaker"]??"").trim();
      if(!bookmaker||/^(consensus|unknown|n\/a|none|null)$/i.test(bookmaker)){
        stats.rejected_quotes++;continue;
      }
      const eventId=String(raw["odds_event_id"]??externalId).trim();
      const bookmakerPrices=[
        {side:"Home",selection:"1",odds:Number(quote["home"])},
        {side:"Draw",selection:"X",odds:Number(quote["draw"])},
        {side:"Away",selection:"2",odds:Number(quote["away"])},
      ];
      for(const price of bookmakerPrices){
        if(!Number.isFinite(price.odds)||price.odds<=1||price.odds>1000){
          stats.rejected_quotes++;continue;
        }
        const mapped=mapApiFootballOddsSelection("Match Winner",price.side);
        if(!mapped||mapped.market!=="1X2"){stats.rejected_quotes++;continue;}
        const quoteId=await stableOddsQuoteId({
          provider:"Open-Matchday",
          fixtureId:externalId,
          bookmaker,
          marketGroupId:"MATCH_WINNER",
          marketId:"MATCH_WINNER",
          mappedMarket:"1X2",
          mappedSelection:price.selection,
        });
        quoteRows.push([
          quoteId,owner,match.id,"Open-Matchday",eventId,bookmaker,"soccer",
          "MATCH_WINNER","MATCH_WINNER","Match Winner",
          price.side+"|",price.side,null,null,null,price.odds,0,"prematch",
          new Date(update).toISOString(),new Date(fetched).toISOString(),
          new Date(fetched).toISOString(),"1X2",price.selection,
        ]);
        fixtureQuoteCount++;

      }
    }
    if(fixtureQuoteCount>0)stats.fixtures_with_quotes++;
  }

  const statements:ReturnType<D1DatabaseBinding["prepare"]>[]=[];
  for(let offset=0;offset<quoteRows.length;offset+=4){
    const chunk=quoteRows.slice(offset,offset+4);
    const values=chunk.map(()=> "("+columns.map(()=>"?").join(",")+")").join(",");
    statements.push(oddsDb.prepare(
      "INSERT INTO provider_odds ("+columns.join(",")+") VALUES "+values+
      " ON CONFLICT(id) DO UPDATE SET owner_id=excluded.owner_id,match_id=excluded.match_id,"+
      "provider_fixture_id=excluded.provider_fixture_id,bookmaker=excluded.bookmaker,"+
      "market_name=excluded.market_name,selection_id=excluded.selection_id,selection_label=excluded.selection_label,"+
      "odds=excluded.odds,suspended=excluded.suspended,phase=excluded.phase,"+
      "price_timestamp=excluded.price_timestamp,provider_polled_at=excluded.provider_polled_at,"+
      "captured_at=excluded.captured_at,mapped_market=excluded.mapped_market,mapped_selection=excluded.mapped_selection"
    ).bind(...chunk.flat()));
  }
  if(statements.length){
    await runD1StatementBatches(
      oddsDb,statements,
      {batchSize:40,pauseMs:100,operationName:"open_matchday_global_named_odds"},
    );
  }
  stats.quotes_saved=quoteRows.length;
  return stats;
}

async function loadQuotes(oddsDb:D1DatabaseBinding,owner:string,matchIds:string[]):Promise<Map<string,QuoteRow[]>>{
  const output=new Map<string,QuoteRow[]>();
  const capturedSince=new Date(Date.now()-SIX_HOURS).toISOString();
  for(let offset=0;offset<matchIds.length;offset+=70){
    const chunk=matchIds.slice(offset,offset+70);if(!chunk.length)continue;
    const params=chunk.map(()=>"?").join(",");
    let pageOffset=0;
    while(true){
      const result=await oddsDb.prepare(
        "SELECT id,match_id,provider,bookmaker,odds,suspended,phase,price_timestamp,provider_polled_at,captured_at,raw_quote,mapped_market,mapped_selection " +
        "FROM provider_odds WHERE owner_id=? AND match_id IN ("+params+") AND captured_at>=? " +
        "ORDER BY match_id,captured_at DESC,id DESC LIMIT 2000 OFFSET ?"
      ).bind(owner,...chunk,capturedSince,pageOffset).all<QuoteRow>();
      const rows=result.results??[];
      for(const row of rows){
        const quote={...row,suspended:Number(row.suspended)===0||row.suspended===false?false:true} as QuoteRow;
        if(!isFreshConfirmedProviderQuote(quote))continue;
        if(String(quote.provider).trim().toLowerCase()==="oddspapi"&&
          !isOddsPapiStoredQuoteMappingValid(quote.raw_quote,quote.mapped_market,quote.mapped_selection))continue;
        const list=output.get(row.match_id)??[];list.push(quote);output.set(row.match_id,list);
      }
      if(rows.length<2000)break;
      pageOffset+=rows.length;
    }
  }
  for(const list of output.values())list.sort(compareProviderQuotes);
  return output;
}

/** EUROPA uses the latest immutable, verified pre-match observation without an age cap.
 * GLOBAL retains its separate recent-price G3/G4 policy. If the optional history
 * table is temporarily unavailable, continue with the established recent cache
 * path rather than failing the whole scan.
 */
async function loadQuotesForScan(
  oddsDb:D1DatabaseBinding,
  owner:string,
  matches:readonly MatchRow[],
  scope:"europe"|"global",
):Promise<Map<string,QuoteRow[]>>{
  if(scope==="global")return loadQuotes(oddsDb,owner,matches.map(match=>match.id));
  try{
    return await loadLatestConfirmedPrematchQuoteObservations(oddsDb,owner,matches) as Map<string,QuoteRow[]>;
  }catch(error){
    console.warn("[d1-scan-historical-prematch-odds-read-fallback]",{
      reason:error instanceof Error?error.message:"UNKNOWN",
      fallback:"RECENT_PROVIDER_ODDS_CACHE",
    });
    return loadQuotes(oddsDb,owner,matches.map(match=>match.id));
  }
}
function formLabel(form:TeamFormSummary){return form.wins+"W-"+form.draws+"D-"+form.losses+"L, gole "+form.goals_for+":"+form.goals_against+" ("+form.matches+" meczów)";}
function formSnapshot(form:TeamFormSummary):Record<string,unknown>{
  return Object.fromEntries(Object.entries(form).filter(([key])=>key!=="recent_matches"));
}
export default defineHandler(async(event)=>{
  const request=event.req as unknown as Request;
  try {
  if(!validOrigin(request))return jsonResponse({ok:false,error:"INVALID_ORIGIN"},403);
  const env=getD1Environment(request),db=env?.DB,oddsDb=env?.ODDS;
  if(!db||!oddsDb)return jsonResponse({ok:false,error:"D1_SHARD_BINDING_UNAVAILABLE"},503);
  let user;
  try {
    user = await withD1PreflightReadRetry(() => getSessionUser(db, request));
  } catch (error) {
    return d1ScanPreflightFailed("session_lookup", error);
  }
  if (!user) return jsonResponse({ ok: false, error: "UNAUTHENTICATED" }, 401);
  const today=dayKey();
  const scanInput=await request.json().catch(()=>({})) as {
    api_football_source?:unknown;api_football_date?:unknown;api_football_scan_scope?:unknown;
    api_football_fixture_source?:unknown;api_football_fixtures?:unknown;
    api_football_fixture_error?:unknown;api_football_history?:unknown;api_football_history_stats?:unknown;api_football_fixtures_total?:unknown;
    api_football_fixtures_eligible?:unknown;api_football_filter_diagnostics?:unknown;
    api_football_bookmakers_catalog?:unknown;api_football_bookmakers_catalog_total?:unknown;
    api_football_bookmakers_catalog_status?:unknown;api_football_bookmakers_catalog_error?:unknown;
    api_football_bookmaker_queries?:unknown;api_football_account?:unknown;api_football_account_error?:unknown;api_football_odds_coverage?:unknown;
    api_football_odds?:unknown;api_football_predictions?:unknown;api_football_prediction_stats?:unknown;api_football_error?:unknown;
    api_football_odds_pages_fetched?:unknown;api_football_odds_pages_total?:unknown;
    api_football_odds_fixture_probes?:unknown;
    api_football_odds_complete?:unknown;
  };
  const browserMode=scanInput.api_football_source==="browser";
  const workerMode=scanInput.api_football_source==="worker";
  const tomorrowAnalysisOnly=browserMode&&scanInput.api_football_scan_scope==="europe_tomorrow";
  const scanScope:"europe"|"global"=(browserMode||workerMode)&&scanInput.api_football_scan_scope==="global"?"global":"europe";
  const requestedScanDate=typeof scanInput.api_football_date==="string"?scanInput.api_football_date:today;
  const day=requestedScanDate;
  const globalAnalysisOnly=scanScope==="global";
  const scanModelVersion=globalAnalysisOnly?MODEL+" GLOBAL_BETA G3_MARKET_80":MODEL;
  if((browserMode||workerMode)&&scanInput.api_football_date!==day)return jsonResponse({ok:false,error:"API_FOOTBALL_DATE_MISMATCH"},400);
  if((browserMode||workerMode)&&!tomorrowAnalysisOnly&&day!==today)return jsonResponse({ok:false,error:"API_FOOTBALL_DATE_MISMATCH"},400);
  if(tomorrowAnalysisOnly&&day!==addCalendarDaysToDayKey(today,1))return jsonResponse({ok:false,error:"API_FOOTBALL_DATE_MISMATCH"},400);
  if(workerMode&&scanInput.api_football_scan_scope==="europe_tomorrow")return jsonResponse({ok:false,error:"INVALID_SCAN_SCOPE"},400);
  // Worker-mode GLOBAL requests use the server-side Pro secret. Respect the
  // shared API-Football circuit breaker before any /status or /odds request.
  const workerApiFootballCooldown=workerMode&&scanScope==="global"
    ?await readD1ApiFootballCircuitBreaker(db)
    :null;
  const browserFixtureError=scanInput.api_football_fixture_error&&typeof scanInput.api_football_fixture_error==="object"
    ?scanInput.api_football_fixture_error as Record<string,unknown>:null;
  const browserOddsError=scanInput.api_football_error&&typeof scanInput.api_football_error==="object"
    ?scanInput.api_football_error as Record<string,unknown>:null;
  const browserAccountError=scanInput.api_football_account_error&&typeof scanInput.api_football_account_error==="object"
    ?scanInput.api_football_account_error as Record<string,unknown>:null;
  const providerPredictionStatsForRateLimit=browserMode&&scanInput.api_football_prediction_stats&&typeof scanInput.api_football_prediction_stats==="object"
    ?scanInput.api_football_prediction_stats as Record<string,unknown>:null;
  const providerPredictionError=providerPredictionStatsForRateLimit?.["error"]&&typeof providerPredictionStatsForRateLimit["error"]==="object"
    ?providerPredictionStatsForRateLimit["error"] as Record<string,unknown>:null;
  const hasBrowserFixturePayload=browserMode&&scanInput.api_football_fixture_source==="api-football"
    &&Array.isArray(scanInput.api_football_fixtures);
  const hasCanonicalBrowserFixtures=hasBrowserFixturePayload&&!browserFixtureError;
  const browserFixtures=hasCanonicalBrowserFixtures
    ?mapApiFootballFixtures((scanInput.api_football_fixtures as unknown[]).filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,3000),day,scanScope,scanScope==="global"?GLOBAL_FIXTURE_WINDOW_DAYS:1)
    :null;
  const browserOdds=browserMode
    ?(Array.isArray(scanInput.api_football_odds)
      ?scanInput.api_football_odds.filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,1000)
      :[])
    :undefined;
  const browserApiFootballPredictions=browserMode&&Array.isArray(scanInput.api_football_predictions)
    ?scanInput.api_football_predictions.filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,100)
    :[];
  const validProviderPercent=(value:unknown):number|null=>{
    const number=Number(value);
    return value!=null&&value!==""&&Number.isFinite(number)&&number>=0&&number<=100
      ?Math.round(number*10)/10:null;
  };
  const apiFootballPredictionByFixture=new Map<string,Record<string,unknown>>();
  for(const item of browserApiFootballPredictions){
    const fixtureId=Number(item["fixture_id"]);
    const status=String(item["status"]??"");
    const capturedAt=String(item["captured_at"]??"");
    const capturedMs=Date.parse(capturedAt);
    if(!Number.isSafeInteger(fixtureId)||fixtureId<=0||!["available","no_data"].includes(status)||
      !Number.isFinite(capturedMs)||capturedMs>Date.now()+5*60_000)continue;
    const winnerId=Number(item["winner_id"]);
    apiFootballPredictionByFixture.set(String(fixtureId),{
      source:"API_FOOTBALL_PRO_SHADOW",
      status,
      captured_at:new Date(capturedMs).toISOString(),
      winner_id:Number.isSafeInteger(winnerId)&&winnerId>0?winnerId:null,
      winner_name:typeof item["winner_name"]==="string"?String(item["winner_name"]).slice(0,100):null,
      winner_comment:typeof item["winner_comment"]==="string"?String(item["winner_comment"]).slice(0,160):null,
      home_percent:validProviderPercent(item["home_percent"]),
      draw_percent:validProviderPercent(item["draw_percent"]),
      away_percent:validProviderPercent(item["away_percent"]),
      win_or_draw:typeof item["win_or_draw"]==="boolean"?item["win_or_draw"]:null,
      under_over:typeof item["under_over"]==="string"?String(item["under_over"]).slice(0,20):null,
      home_goals:typeof item["home_goals"]==="string"?String(item["home_goals"]).slice(0,20):null,
      away_goals:typeof item["away_goals"]==="string"?String(item["away_goals"]).slice(0,20):null,
      advice:typeof item["advice"]==="string"?String(item["advice"]).slice(0,240):null,
    });
  }
  const providerPredictionStatsInput=browserMode&&scanInput.api_football_prediction_stats&&typeof scanInput.api_football_prediction_stats==="object"
    ?scanInput.api_football_prediction_stats as Record<string,unknown>:{};
  const apiFootballPredictionStats=browserMode?{
    upcoming_fixtures_considered:Math.max(0,Math.min(5000,Number(providerPredictionStatsInput["upcoming_fixtures_considered"]??0)||0)),
    forecasts_available:[...apiFootballPredictionByFixture.values()].filter(item=>item["status"]==="available").length,
    no_data:Math.max(0,Math.min(5000,Number(providerPredictionStatsInput["no_data"]??0)||0)),
    requests_made:Math.max(0,Math.min(100,Number(providerPredictionStatsInput["requests_made"]??0)||0)),
    cache_hits:Math.max(0,Math.min(5000,Number(providerPredictionStatsInput["cache_hits"]??0)||0)),
    fixtures_pending:Math.max(0,Math.min(5000,Number(providerPredictionStatsInput["fixtures_pending"]??0)||0)),
    complete:providerPredictionStatsInput["complete"]===true,
    error:providerPredictionStatsInput["error"]&&typeof providerPredictionStatsInput["error"]==="object"
      ?{
        code:String((providerPredictionStatsInput["error"] as Record<string,unknown>)["code"]??"PROVIDER_ERROR"),
        message:String((providerPredictionStatsInput["error"] as Record<string,unknown>)["message"]??"API-Football prediction request failed.").slice(0,240),
      }:null,
  }:null;
  const browserBookmakerCatalog=browserMode
    ?(Array.isArray(scanInput.api_football_bookmakers_catalog)
      ?scanInput.api_football_bookmakers_catalog.filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,500)
      :[])
    :[];
  const browserBookmakerCatalogTotal=Math.max(0,Number(scanInput.api_football_bookmakers_catalog_total??0)||0);
  const browserBookmakerCatalogStatus=browserMode?String(scanInput.api_football_bookmakers_catalog_status??"not_checked"):"not_checked";
  const browserBookmakerCatalogError=browserMode&&scanInput.api_football_bookmakers_catalog_error&&typeof scanInput.api_football_bookmakers_catalog_error==="object"
    ?scanInput.api_football_bookmakers_catalog_error as Record<string,unknown>:null;
  const nullableApiNumber=(value:unknown):number|null=>value==null||value===""?null:Number.isFinite(Number(value))?Number(value):null;
  const browserApiAccount=browserMode&&scanInput.api_football_account&&typeof scanInput.api_football_account==="object"
    ?(()=>{
      const value=scanInput.api_football_account as Record<string,unknown>;
      return {
        plan:value["plan"]==null?null:String(value["plan"]),
        subscription_active:typeof value["subscription_active"]==="boolean"?value["subscription_active"]:null,
        requests_current:nullableApiNumber(value["requests_current"]),
        requests_limit_day:nullableApiNumber(value["requests_limit_day"]),
        requests_remaining:nullableApiNumber(value["requests_remaining"]),
        requests_per_minute_remaining:nullableApiNumber(value["requests_per_minute_remaining"]),
      };
    })():null;
  const browserApiAccountError=browserMode&&scanInput.api_football_account_error&&typeof scanInput.api_football_account_error==="object"
    ?scanInput.api_football_account_error as Record<string,unknown>:null;
  const allowedBookmakerQueryStatuses=["returned","empty","error","not_in_catalog","skipped_quota"];
  const browserBookmakerQueries=browserMode&&Array.isArray(scanInput.api_football_bookmaker_queries)
    ?scanInput.api_football_bookmaker_queries.filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,5).map((item)=>{
      const status=String(item["status"]??"");
      const error=item["error"]&&typeof item["error"]==="object"?item["error"] as Record<string,unknown>:null;
      return {
        id:nullableApiNumber(item["id"]),
        name:String(item["name"]??"unknown").slice(0,80),
        status:allowedBookmakerQueryStatuses.includes(status)?status:"error",
        fixtures:Math.max(0,Number(item["fixtures"]??0)||0),
        pages_fetched:Math.max(0,Number(item["pages_fetched"]??0)||0),
        pages_total:Math.max(0,Number(item["pages_total"]??0)||0),
        ...(error?{error:{code:String(error["code"]??"PROVIDER_ERROR"),message:String(error["message"]??"Provider query failed."),http_status:nullableApiNumber(error["http_status"])}}:{}),
      };
    })
    :[];
  const browserOddsCoverage=browserMode&&scanInput.api_football_odds_coverage&&typeof scanInput.api_football_odds_coverage==="object"
    ?(()=>{
      const value=scanInput.api_football_odds_coverage as Record<string,unknown>;
      const leagues=Array.isArray(value["leagues"])?value["leagues"].filter((item):item is Record<string,unknown>=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,200).map((item)=>({
        league_id:String(item["league_id"]??""),
        name:String(item["name"]??""),
        country:String(item["country"]??""),
        season:nullableApiNumber(item["season"]),
        odds_available:typeof item["odds_available"]==="boolean"?item["odds_available"]:null,
      })): [];
      return {
        covered:Math.max(0,Number(value["covered"]??0)||0),
        not_covered:Math.max(0,Number(value["not_covered"]??0)||0),
        unknown:Math.max(0,Number(value["unknown"]??0)||0),
        leagues,
      };
    })()
    :null;
  const browserFixtureOddsProbes=browserMode&&scanInput.api_football_odds_fixture_probes&&typeof scanInput.api_football_odds_fixture_probes==="object"
    ?(()=>{
      const value=scanInput.api_football_odds_fixture_probes as Record<string,unknown>;
      const error=value["error"]&&typeof value["error"]==="object"?value["error"] as Record<string,unknown>:null;
      return {
        candidates:Math.max(0,Math.min(500,Number(value["candidates"]??0)||0)),
        attempted:Math.max(0,Math.min(100,Number(value["attempted"]??0)||0)),
        returned:Math.max(0,Math.min(100,Number(value["returned"]??0)||0)),
        empty:Math.max(0,Math.min(100,Number(value["empty"]??0)||0)),
        bookmaker_rows:Math.max(0,Math.min(1000,Number(value["bookmaker_rows"]??0)||0)),
        pages_fetched:Math.max(0,Math.min(100,Number(value["pages_fetched"]??0)||0)),
        pages_total:Math.max(0,Math.min(100,Number(value["pages_total"]??0)||0)),
        skipped_cooldown:Math.max(0,Math.min(500,Number(value["skipped_cooldown"]??0)||0)),
        skipped_quota:Math.max(0,Math.min(500,Number(value["skipped_quota"]??0)||0)),
        deferred_for_pagination:Math.max(0,Math.min(500,Number(value["deferred_for_pagination"]??0)||0)),
        ...(error?{error:{
          code:String(error["code"]??"PROVIDER_ERROR").slice(0,80),
          message:String(error["message"]??"Fixture-specific odds lookup failed.").slice(0,240),
          http_status:nullableApiNumber(error["http_status"]),
        }}:{}),
      };
    })()
    :null;
  const rawOddsPagesFetched=scanInput.api_football_odds_pages_fetched;
  const rawOddsPagesTotal=scanInput.api_football_odds_pages_total;
  let oddsPagesFetched=Number(rawOddsPagesFetched??0);
  let oddsPagesTotal=Number(rawOddsPagesTotal??0);
  let oddsPaginationComplete=browserMode
    ?hasCompleteOddsPagination({
      complete:scanInput.api_football_odds_complete,
      pagesFetched:rawOddsPagesFetched,
      pagesTotal:rawOddsPagesTotal,
      eligibleFixtures:browserFixtures?.length??0,
    })
    :!env.API_FOOTBALL_KEY;
  const scanSource=globalAnalysisOnly?"API-Football Global Beta · analysis only":tomorrowAnalysisOnly?"API-Football Europe Tomorrow + D1 Poisson":browserMode?"API-Football Europe + D1 Poisson":"FootyNomad + D1 Poisson";
  const latest = await withD1PreflightReadRetry(() => db.prepare(
    "SELECT id,started_at,status,notes FROM scan_runs WHERE owner_id=? AND scan_date=? AND source=? ORDER BY started_at DESC LIMIT 1",
  ).bind(user.id,day,scanSource).first<{
    id:string;started_at:string;status:string;notes:string|null;
  }>()).catch(error => d1ScanPreflightFailed("latest_scan_query", error));
  if (latest instanceof Response) return latest;
  const last=Date.parse(String(latest?.started_at??""));
  const nowMs=Date.now();
  const canResume=canResumePartialOddsScan({
    browserMode,
    currentOddsComplete:oddsPaginationComplete,
    currentPagesFetched:Number.isInteger(oddsPagesFetched)?oddsPagesFetched:0,
    currentPagesTotal:Number.isInteger(oddsPagesTotal)?oddsPagesTotal:0,
    latestStatus:latest?.status??null,
    latestNotes:latest?.notes??null,
    nowMs,
    lastStartedAt:latest?.started_at??null,
  });
  // Only an actually running scan blocks a new request. Completed/failed scans
  // must not lock the user out for ten minutes; provider quota checks and the
  // partial-odds resume guard still protect every API-Football request.
  if(latest?.status==="started"&&Number.isFinite(last)&&nowMs-last<10*60*1000&&!canResume)
    return jsonResponse({ok:false,error:"SCAN_COOLDOWN_ACTIVE",next_scan_at:new Date(last+10*60*1000).toISOString()},429);
  const scanId=crypto.randomUUID(),started=new Date().toISOString();
  let scanStage="CREATE_SCAN_RUN";
  const logScanStage=(stage:string,details:Record<string,unknown>={})=>{
    scanStage=stage;
    console.log("[d1-scan-stage]",{
      scan_id:scanId,scope:scanScope,stage,at:new Date().toISOString(),...details,
    });
  };
  logScanStage("CREATE_SCAN_RUN",{browser_mode:browserMode,history_payload_rows:Array.isArray(scanInput.api_football_history)?scanInput.api_football_history.length:0});
  try{
    await db.prepare("INSERT INTO scan_runs (id,owner_id,scan_date,source,started_at,completed_at,status,matches_found,notes,created_at,matches_count) VALUES (?,?,?,?,?,NULL,'started',0,NULL,?,0)")
      .bind(scanId,user.id,day,scanSource,started,started).run();
    logScanStage("LOAD_FIXTURE_INPUTS");
    const globalWindowEndDay=addCalendarDaysToDayKey(day,GLOBAL_FIXTURE_WINDOW_DAYS-1);
    const existingFixturesQuery=buildD1ScanExistingFixturesQuery(
      user.id,day,globalAnalysisOnly?"global":"europe",globalWindowEndDay,
    );
    const existingQuery=db.prepare(existingFixturesQuery.sql)
      .bind(...existingFixturesQuery.bindings)
      .all<Record<string,unknown>&{
        home_team:unknown;away_team:unknown;kickoff_at:unknown;country?:unknown;competition?:unknown;
      }>();
    const feedQueryPromise=globalAnalysisOnly
      ? db.prepare(
        "SELECT scan_date,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status,fetched_at,raw " +
        "FROM moneyball_global_fixture_feed WHERE scan_date BETWEEN ? AND ?"
      ).bind(day,globalWindowEndDay).all<Record<string,unknown>>()
        .then(result=>({rows:result.results??[],error:null as string|null}))
        .catch(error=>({rows:[],error:(error instanceof Error?error.message:"DAILY_FIXTURE_FEED_UNAVAILABLE").slice(0,200)}))
      : db.prepare(
        "SELECT scan_date,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,status " +
        "FROM moneyball_global_fixture_feed WHERE scan_date=?"
      ).bind(day).all<Record<string,unknown>>()
        .then(result=>({rows:result.results??[],error:null as string|null}))
        .catch(error=>({rows:[],error:(error instanceof Error?error.message:"DAILY_FIXTURE_FEED_UNAVAILABLE").slice(0,200)}));
    const [primaryFixtures,footySupplemental,existing,feedQuery]=await Promise.all([
      globalAnalysisOnly
        ?(hasCanonicalBrowserFixtures?Promise.resolve(browserFixtures??[]):readFixtures(day,"global"))
        :hasCanonicalBrowserFixtures?Promise.resolve(browserFixtures??[]):readFixtures(day),
      // A successful API-Football response is not proof that its daily feed
      // contains every eligible competition. Supplement BOTH scopes with the
      // independently filtered FootyNomad feed, including when the primary
      // response is valid but empty. The merge below keeps API-Football primary
      // and removes same-fixture duplicates across the two providers.
      hasCanonicalBrowserFixtures
        ?readFixtures(day,globalAnalysisOnly?"global":"europe").then(fixtures=>({fixtures,error:null as string|null}))
          .catch(error=>({fixtures:[],error:(error instanceof Error?error.message:"FOOTYNOMAD_FETCH_ERROR").slice(0,200)}))
        :Promise.resolve({fixtures:[],error:null as string|null}),
      existingQuery,
      feedQueryPromise,
    ]);
    const fixtureMerge=hasCanonicalBrowserFixtures
      ?mergeSupplementalDailyFixtures(primaryFixtures,footySupplemental.fixtures)
      :{fixtures:primaryFixtures,supplemental_received:0,supplemental_added:0,supplemental_duplicates:0};
    const feedCandidates=feedQuery.rows.flatMap((row)=>{
      const fixture=globalAnalysisOnly
        ?mapPersistedDailyGlobalFixture(row,day,GLOBAL_FIXTURE_WINDOW_DAYS)
        :mapPersistedDailyEuropeanFixture(row,day);
      return fixture?[fixture]:[];
    });
    const feedMerge=mergeSupplementalDailyFixtures(fixtureMerge.fixtures,feedCandidates);
    const persistedCandidates=(existing.results??[]).flatMap((row)=>{
      const fixture=globalAnalysisOnly
        ?mapPersistedDailyGlobalFixture(row,day,GLOBAL_FIXTURE_WINDOW_DAYS)
        :mapPersistedDailyEuropeanFixture(row,day);
      return fixture?[fixture]:[];
    });
    const persistedMerge=mergeSupplementalDailyFixtures(feedMerge.fixtures,persistedCandidates);
    const fixtures=persistedMerge.fixtures;
    const footyNomadFixtureCandidates=hasCanonicalBrowserFixtures
      ?footySupplemental.fixtures.length:primaryFixtures.length;
    const footyNomadFixtureError=hasCanonicalBrowserFixtures?footySupplemental.error:null;
    // Previously discovered same-day fixtures from every persisted app source
    // are part of this scan too, not just records used for duplicate matching.
    logScanStage("PERSIST_DAILY_FIXTURES");
    const matches=await saveMatches(db,user.id,scanId,fixtures,existing.results??[]);
    console.log("[d1-scan-input-counts]",{
      scan_id:scanId,scope:scanScope,fixtures_received:fixtures.length,
      existing_fixture_rows:(existing.results??[]).length,fixtures_saved:matches.length,
    });
    // Persist the provider's independent forecast against the fixture itself.
    // It must not depend on a Moneyball prediction row or bookmaker odds.
    const providerForecastStatements:ReturnType<D1DatabaseBinding["prepare"]>[]=[];
    for(const match of matches){
      const forecast=apiFootballPredictionByFixture.get(String(match.external_id??""));
      if(!forecast)continue;
      providerForecastStatements.push(db.prepare(
        "INSERT INTO api_football_forecasts (id,owner_id,match_id,external_fixture_id,source,status,captured_at,winner_id,winner_name,winner_comment,home_percent,draw_percent,away_percent,win_or_draw,under_over,home_goals,away_goals,advice) " +
        "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) " +
        "ON CONFLICT(owner_id,match_id,source) DO UPDATE SET " +
        "external_fixture_id=excluded.external_fixture_id,status=excluded.status,captured_at=excluded.captured_at," +
        "winner_id=excluded.winner_id,winner_name=excluded.winner_name,winner_comment=excluded.winner_comment," +
        "home_percent=excluded.home_percent,draw_percent=excluded.draw_percent,away_percent=excluded.away_percent," +
        "win_or_draw=excluded.win_or_draw,under_over=excluded.under_over,home_goals=excluded.home_goals," +
        "away_goals=excluded.away_goals,advice=excluded.advice,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') " +
        "WHERE excluded.captured_at > api_football_forecasts.captured_at"
      ).bind(
        crypto.randomUUID(),user.id,match.id,String(forecast["fixture_id"]??match.external_id),
        "API_FOOTBALL_PRO",String(forecast["status"]),String(forecast["captured_at"]),
        typeof forecast["winner_id"]==="number"?forecast["winner_id"]:null,
        typeof forecast["winner_name"]==="string"?forecast["winner_name"]:null,
        typeof forecast["winner_comment"]==="string"?forecast["winner_comment"]:null,
        typeof forecast["home_percent"]==="number"?forecast["home_percent"]:null,
        typeof forecast["draw_percent"]==="number"?forecast["draw_percent"]:null,
        typeof forecast["away_percent"]==="number"?forecast["away_percent"]:null,
        typeof forecast["win_or_draw"]==="boolean"?(forecast["win_or_draw"]?1:0):null,
        typeof forecast["under_over"]==="string"?forecast["under_over"]:null,
        typeof forecast["home_goals"]==="string"?forecast["home_goals"]:null,
        typeof forecast["away_goals"]==="string"?forecast["away_goals"]:null,
        typeof forecast["advice"]==="string"?forecast["advice"]:null
      ));
    }
    logScanStage("PERSIST_API_FOOTBALL_FORECASTS");
    await runD1StatementBatches(db,providerForecastStatements,{batchSize:40,pauseMs:75});
    const clientHistoryStats=browserMode&&scanInput.api_football_history_stats&&typeof scanInput.api_football_history_stats==="object"
      ?scanInput.api_football_history_stats as Record<string,unknown>
      :{};
    const browserHistoryLookupRequested=Array.isArray(scanInput.api_football_history)||
      Object.keys(clientHistoryStats).length>0;
    const browserHistoryAlreadyImported=clientHistoryStats["server_imported_history"]===true;
    logScanStage("PERSIST_GLOBAL_OR_EUROPE_HISTORY",{
      browser_history_already_imported:browserHistoryAlreadyImported,
      raw_rows:Array.isArray(scanInput.api_football_history)?scanInput.api_football_history.length:0,
    });
    console.log("[d1-scan-history-payload]",{
      scan_id:scanId,scope:scanScope,
      raw_rows:Array.isArray(scanInput.api_football_history)?scanInput.api_football_history.length:0,
      history_lookup_requested:browserHistoryLookupRequested,
      history_already_imported:browserHistoryAlreadyImported,
    });
    const historySyncBase=browserMode&&browserHistoryLookupRequested
      ? browserHistoryAlreadyImported
        ? {
          teams_requested:Math.max(0,Number(clientHistoryStats["teams_requested"]??0)||0),
          fixtures_received:Math.max(0,Number(clientHistoryStats["server_imported_fixtures_received"]??0)||0),
          results_saved:Math.max(0,Number(clientHistoryStats["server_imported_results_saved"]??0)||0),
          fixtures_skipped:Math.max(0,Number(clientHistoryStats["server_imported_fixtures_skipped"]??0)||0),
          persistence_warnings:Array.isArray(clientHistoryStats["server_imported_persistence_warnings"])
            ?clientHistoryStats["server_imported_persistence_warnings"].filter(item=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,50)
            :[],
          skipped_reason:Number(clientHistoryStats["server_imported_fixtures_skipped"]??0)>0
            ?"D1_HISTORY_PARTIAL_FOREIGN_KEY_ROWS":null,
        }
        : await syncApiFootballHistory(
          db,user.id,scanInput.api_football_history,scanScope,
          (stage)=>logScanStage(stage==="MATCHES"?"PERSIST_GLOBAL_OR_EUROPE_HISTORY_MATCHES":"PERSIST_GLOBAL_OR_EUROPE_HISTORY_RESULTS"),
        )
      : {
        teams_requested:0,fixtures_received:0,results_saved:0,fixtures_skipped:0,
        persistence_warnings:[],skipped_reason:"PERSISTENT_D1_HISTORY",
      };
    const historyRequested=Math.max(0,Number(clientHistoryStats["teams_requested"]??historySyncBase.teams_requested)||0);
    const historyCached=Math.max(0,Number(clientHistoryStats["cached_teams"]??0)||0);
    const historyPending=Math.max(0,Number(clientHistoryStats["teams_pending"]??0)||0);
    const historyTotal=Math.max(0,Number(clientHistoryStats["teams_total"]??(historyRequested+historyCached+historyPending))||0);
    const historyClientError=clientHistoryStats["error"]&&typeof clientHistoryStats["error"]==="object"
      ?clientHistoryStats["error"] as Record<string,unknown>:null;
    const historyComplete=!browserHistoryLookupRequested||
      (clientHistoryStats["complete"]===true&&historyPending===0&&!historyClientError&&
        historySyncBase.fixtures_skipped===0&&
        !(historySyncBase.fixtures_received>0&&historySyncBase.results_saved===0));
    const historySync=browserHistoryLookupRequested?{
      teams_total:historyTotal,
      teams_requested:historyRequested,
      requests_made:Math.max(0,Number(clientHistoryStats["requests_made"]??historyRequested)||0),
      teams_pending:historyPending,
      fixtures_received:Math.max(0,Number(clientHistoryStats["fixtures_received"]??historySyncBase.fixtures_received)||0),
      cached_teams:historyCached,
      teams_with_minimum_history:Math.max(0,Number(clientHistoryStats["teams_with_minimum_history"]??0)||0),
      teams_with_short_history:Math.max(0,Number(clientHistoryStats["teams_with_short_history"]??0)||0),
      short_history_samples:Array.isArray(clientHistoryStats["short_history_samples"])
        ?clientHistoryStats["short_history_samples"].filter(item=>Boolean(item)&&typeof item==="object"&&!Array.isArray(item)).slice(0,50)
        :[],
      history_ready:clientHistoryStats["history_ready"]===true,
      request_budget:Math.max(0,Number(clientHistoryStats["request_budget"]??0)||0),
      request_interval_ms:Math.max(0,Number(clientHistoryStats["request_interval_ms"]??0)||0),
      account_plan:typeof clientHistoryStats["account_plan"]==="string"?clientHistoryStats["account_plan"]:null,
      daily_quota_limit:clientHistoryStats["daily_quota_limit"]==null?null:Math.max(0,Number(clientHistoryStats["daily_quota_limit"])||0),
      daily_quota_remaining:clientHistoryStats["daily_quota_remaining"]==null?null:Math.max(0,Number(clientHistoryStats["daily_quota_remaining"])||0),
      minute_quota_remaining:clientHistoryStats["minute_quota_remaining"]==null?null:Math.max(0,Number(clientHistoryStats["minute_quota_remaining"])||0),
      results_saved:historySyncBase.results_saved,
      fixtures_skipped:historySyncBase.fixtures_skipped,
      persistence_warnings:historySyncBase.persistence_warnings,
      complete:historyComplete,
      skipped_reason:historyClientError?String(historyClientError["code"]??"HISTORY_PROVIDER_ERROR"):historyPending>0?"HISTORY_REQUEST_BUDGET_PARTIAL":historySyncBase.skipped_reason??(historyComplete?null:"HISTORY_INCOMPLETE"),
      error:historyClientError?{
        code:String(historyClientError["code"]??"HISTORY_PROVIDER_ERROR"),
        message:String(historyClientError["message"]??"Nie udało się pobrać historii wszystkich drużyn."),
      }:null,
    }:null;
    let verifiedHistory: HistoricalMatchRow[];
    let archivedHistory: Awaited<ReturnType<typeof readD1EuropeanArchiveHistory>>;
    if(scanScope==="europe"){
      // EUROPA shares D1 with results-sync. Serialize the two largest history
      // reads; if the archive read hits the resource window, continue with
      // owner-verified history only rather than fanning out into per-target
      // retry queries that multiply the same archive scan.
      logScanStage("EUROPE_OWNER_VERIFIED_HISTORY_READ");
      verifiedHistory=await readHistory(db,user.id,scanScope);
      logScanStage("EUROPE_SHARED_ARCHIVE_HISTORY_READ");
      archivedHistory=await readD1EuropeanArchiveHistory(
        db,matches,"EUROPEAN_ARCHIVE",EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,false,
      );
    }else{
      // Keep GLOBAL's existing behavior and its separate history policy.
      [verifiedHistory,archivedHistory]=await Promise.all([
        readHistory(db,user.id,scanScope),
        readD1EuropeanArchiveHistory(
          db,matches,"GLOBAL_ARCHIVE",GLOBAL_BETA_MAX_MATCHES_PER_TEAM,
        ),
      ]);
    }
    const mergedHistory = mergeEuropeanArchiveHistory(verifiedHistory,archivedHistory.rows);
    console.log("[d1-scan-history-loaded]",{
      scan_id:scanId,scope:scanScope,owner_verified_rows:verifiedHistory.length,
      archive_rows:archivedHistory.rows.length,merged_rows:mergedHistory.rows.length,
      archive_degraded_reason:archivedHistory.degraded_reason??null,
    });
    const history = mergedHistory.rows;
    const europeanEloLeagueIdByMatch=new Map<string,number>();
    const europeanEloLeagueIdsSelectedForScan=new Set<number>();
    let europeanEloLeagueHistoryRows:HistoricalMatchRow[]=[];
    let europeanEloLeagueHistoryRowsById=new Map<number,HistoricalMatchRow[]>();
    let europeanEloLeagueIdsQueried=0,europeanEloLeagueHistoryReadStatus="NOT_REQUESTED";
    let europeanEloLeagueHistoryReadError:string|null=null;
    if(scanScope==="europe"){
      if(archivedHistory.degraded_reason==="D1_RESOURCE_LIMIT"){
        // Elo is an optional shadow. Do not start a second large archive read
        // after the primary archive query has already hit the D1 resource gate.
        europeanEloLeagueHistoryReadStatus="SKIPPED_ARCHIVE_RESOURCE_LIMIT";
      }else if(EUROPEAN_ELO_SHADOW_MAX_LEAGUES_PER_SCAN===0){
        // The live Poisson decisions remain unchanged. Defer this diagnostic
        // until an offline run so it cannot consume production Worker CPU.
        europeanEloLeagueHistoryReadStatus="SKIPPED_RESOURCE_BUDGET";
      }else{
        const upcomingEuropeanMatches=matches.filter(match=>isUpcomingPreMatchFixture(match.status,match.kickoff_at));
        const leagueFrequency=new Map<number,number>();
        for(const match of upcomingEuropeanMatches){
          const leagueId=resolveEuropeanLiveEloLeagueId({
            country:match.country,competition:match.competition,
            home_team:match.home_team,away_team:match.away_team,kickoff_at:match.kickoff_at,
          },history);
          if(leagueId==null)continue;
          europeanEloLeagueIdByMatch.set(match.id,leagueId);
          leagueFrequency.set(leagueId,(leagueFrequency.get(leagueId)??0)+1);
        }
        const selectedLeagueIds=[...leagueFrequency.entries()]
          .sort((a,b)=>b[1]-a[1]||a[0]-b[0])
          .slice(0,EUROPEAN_ELO_SHADOW_MAX_LEAGUES_PER_SCAN)
          .map(([leagueId])=>leagueId);
        europeanEloLeagueIdsQueried=selectedLeagueIds.length;
        for(const leagueId of selectedLeagueIds)europeanEloLeagueIdsSelectedForScan.add(leagueId);
        if(selectedLeagueIds.length===0)europeanEloLeagueHistoryReadStatus="NO_EXACT_LEAGUE_HISTORY";
        else{
          const latestTargetKickoff=upcomingEuropeanMatches
            .map(match=>Date.parse(match.kickoff_at))
            .filter(Number.isFinite)
            .reduce((latest,value)=>Math.max(latest,value),0);
          try{
            logScanStage("EUROPE_ELO_SHADOW_FULL_LEAGUE_CONTEXT_READ");
            const eloArchive=await readD1EuropeanArchiveLeagueHistory(
              db,selectedLeagueIds,new Date(latestTargetKickoff).toISOString(),
              EUROPEAN_ELO_SHADOW_MAX_FIXTURES_PER_LEAGUE,
            );
            europeanEloLeagueHistoryRows=eloArchive.rows;
            europeanEloLeagueHistoryRowsById=groupEuropeanLiveEloHistoryByLeague(europeanEloLeagueHistoryRows);
            europeanEloLeagueHistoryReadStatus="READY";
          }catch(error){
            europeanEloLeagueHistoryReadStatus="D1_READ_FAILED";
            europeanEloLeagueHistoryReadError=(error instanceof Error?error.message:"UNKNOWN_ELO_ARCHIVE_ERROR").slice(0,180);
            europeanEloLeagueHistoryRows=[];
          }
        }
      }
    }
    // provider_odds.match_id references matches inside the separate ODDS database.
    // Mirror fresh fixtures before any odds insert so the shard FK can be satisfied.
    if(scanScope==="europe")logScanStage("EUROPE_MIRROR_SCAN_MATCHES_TO_ODDS");
    await mirrorD1MatchesToOdds(db,oddsDb,matches);
    console.log("[d1-scan-odds-mirror]",{scan_id:scanId,fixtures:matches.length});
    let imported=0,apiStatus=env.API_FOOTBALL_KEY?"configured":"not_configured";
    let apiDiagnostic:{code:string;message:string;http_status:number|null}|null=null;
    let apiAccount:ApiFootballAccountStatus|null=browserApiAccount;
    let importDiagnostic:OddsImportStats|null=null;
    let oddsProviderStats:OddsPapiImportStats|null=null;
    let propLineProviderStats:PropLineImportStats|null=globalAnalysisOnly&&!env.PROPLINE_API_KEY?.trim()
      ?{
        status:"no_key",requests:0,sports_checked:0,provider_fixtures:0,
        matched_fixtures:0,fixtures_with_quotes:0,quotes_saved:0,
        bookmakers_with_quotes:0,bookmaker_names:[],available_soccer_sport_catalog:[],unsupported_scopes:[],
      }
      :null;
    const oddsPapiKeyConfigured=isOddsPapiKeyConfigured(env.ODDSPAPI_API_KEY);
    const propLineApiKeyConfigured=Boolean(env.PROPLINE_API_KEY?.trim());
    if(browserMode&&globalAnalysisOnly&&browserFixtureError){
      // A deliberately skipped odds feed must never hide a real fixture-provider
      // failure. Keep the fixture failure visible while the scan uses FootyNomad.
      const code=String(browserFixtureError["code"]??"PROVIDER_ERROR");
      const messages:Record<string,string>={
        RATE_LIMIT:"API-Football jest w cooldownie lub zgłosiło limit. GLOBAL użył awaryjnego terminarza FootyNomad; zapytania API-Football nie zostały ponowione.",
        AUTHENTICATION_ERROR:"API-Football odrzuciło lokalny klucz. GLOBAL użył awaryjnego terminarza FootyNomad.",
        PLAN_ACCESS:"Subskrypcja API-Football nie obejmuje żądanego terminarza. GLOBAL użył awaryjnego terminarza FootyNomad.",
        NETWORK_ERROR:"Nie udało się połączyć z API-Football. GLOBAL użył awaryjnego terminarza FootyNomad.",
        INVALID_RESPONSE:"API-Football zwróciło nieprawidłowy terminarz. GLOBAL użył awaryjnego terminarza FootyNomad.",
        PROVIDER_ERROR:"API-Football nie dostarczyło terminarza. GLOBAL użył awaryjnego terminarza FootyNomad.",
      };
      apiStatus="provider_error";
      apiDiagnostic={code:messages[code]?code:"PROVIDER_ERROR",message:messages[code]??messages["PROVIDER_ERROR"]!,http_status:nullableApiNumber(browserFixtureError["http_status"])};
    }else if(browserMode){
      const browserError=[
        browserFixtureError,
        browserOddsError&&String(browserOddsError["code"])!=="PAGINATION_LIMIT"?browserOddsError:null,
        browserAccountError&&String(browserAccountError["code"])==="RATE_LIMIT"?browserAccountError:null,
        providerPredictionError&&String(providerPredictionError["code"])==="RATE_LIMIT"?providerPredictionError:null,
      ].find((candidate)=>candidate!=null)??null;
      if(browserError){
        const code=String(browserError["code"]??"PROVIDER_ERROR");
        const safeMessages:Record<string,string>={
          RATE_LIMIT:"API-Football zgłosiło limit dzienny/minutowy lub blokadę ochronną. Nie ponawiaj skanu, dopóki nie sprawdzisz licznika w panelu dostawcy.",
          AUTHENTICATION_ERROR:"API-Football odrzuciło klucz zapisany w tej przeglądarce.",
          PLAN_ACCESS:"Twoje konto API-Football nie ma dostępu do tego endpointu.",
          PROVIDER_ERROR:"API-Football zwróciło błąd podczas pobierania terminarza lub kursów.",
          NETWORK_ERROR:"Przeglądarka nie połączyła się z API-Football. Możliwy jest problem z internetem lub CORS.",
          INVALID_RESPONSE:"API-Football zwróciło nieprawidłową odpowiedź.",
          PAGINATION_LIMIT:"API-Football ma więcej stron kursów niż limit jednego skanu. Pokrycie kursów jest niepełne."
        };
        apiStatus="provider_error";
        apiDiagnostic={
          code:safeMessages[code]?code:"PROVIDER_ERROR",
          message:safeMessages[code]??safeMessages["PROVIDER_ERROR"]!,
          http_status:typeof browserError["http_status"]==="number"?browserError["http_status"]:null
        };
      }else if(!hasCanonicalBrowserFixtures){
        apiStatus="provider_error";
        apiDiagnostic={code:"FIXTURE_SOURCE_MISSING",message:"Nie otrzymano pełnego dziennego terminarza API-Football. Skan użył awaryjnego terminarza FootyNomad.",http_status:null};
      }else if((browserFixtures??[]).length===0){
        apiStatus="checked_no_quotes";
        apiDiagnostic={code:globalAnalysisOnly?"NO_GLOBAL_SENIOR_FIXTURES":"NO_EUROPEAN_SENIOR_FIXTURES",message:"API-Football zwróciło "+Number(scanInput.api_football_fixtures_total??0)+" wszystkich meczów, ale po filtrze "+(globalAnalysisOnly?"seniorskich rozgrywek poza Europą":"europejskich krajowych lig seniorów mężczyzn")+" nie znaleziono spotkań na ten dzień.",http_status:200};
      }else{
        importDiagnostic=await importOdds(env,day,matches,oddsDb,browserOdds??[],browserBookmakerCatalog,browserBookmakerCatalogTotal,browserBookmakerCatalogStatus,browserBookmakerCatalogError,100,globalAnalysisOnly);
        // Both scopes use the same strict provider quote importer. The scan
        // scope remains in the scan/prediction namespace; GLOBAL never becomes
        // coupon-eligible merely because real bookmaker odds were imported.
        importDiagnostic.pages_fetched=oddsPagesFetched;
        importDiagnostic.pages_total=oddsPagesTotal;
        importDiagnostic.pagination_complete=oddsPaginationComplete;
        imported=importDiagnostic.imported;
        apiStatus=!oddsPaginationComplete?"checked_partial":imported>0?"checked":"checked_no_quotes";
        if(!oddsPaginationComplete)apiDiagnostic={code:"PAGINATION_INCOMPLETE",message:"GLOBAL: pobrano "+oddsPagesFetched+" z "+oddsPagesTotal+" stron kursów; pokrycie pozostaje częściowe.",http_status:200};
        else if(imported>0)apiDiagnostic={code:"ODDS_IMPORTED",message:(globalAnalysisOnly?"GLOBAL: ":"")+"Terminarz API-Football objął "+matches.length+" meczów. Kursy dopasowano po niezmiennym ID wydarzenia; zaimportowano "+imported+" kursów.",http_status:200};
        else if(importDiagnostic.provider_fixtures===0&&browserBookmakerQueries.some(query=>query.status==="skipped_quota"))apiDiagnostic={code:"BOOKMAKER_QUERIES_SKIPPED_QUOTA",message:"Zapytania o kursy bukmacherów pominięto z powodu limitu lub braku potwierdzenia planu API-Football. Sprawdź pakiet i pozostały limit; nie ponawiaj skanu.",http_status:200};
        else if(importDiagnostic.provider_fixtures===0)apiDiagnostic={code:"NO_PREMATCH_ODDS_RETURNED",message:"Terminarz "+matches.length+" meczów został pobrany, ale API-Football nie udostępniło kursów przedmeczowych na tę datę.",http_status:200};
        else if(importDiagnostic.matched_fixtures===0&&importDiagnostic.team_names_matched>0)apiDiagnostic={code:"FIXTURE_TIME_MISMATCH",message:"Kraj i liga pasowały, ale godzina rozpoczęcia różniła się dla "+importDiagnostic.team_names_matched+" par drużyn.",http_status:200};
        else if(importDiagnostic.matched_fixtures===0&&importDiagnostic.scope_mismatch_fixtures>0)apiDiagnostic={code:"FIXTURE_SCOPE_MISMATCH",message:"Nazwy drużyn pasowały, ale kraj lub rozgrywki dostawcy nie odpowiadały meczu w terminarzu. Takich kursów celowo nie przypisano.",http_status:200};
        else if(importDiagnostic.matched_fixtures===0)apiDiagnostic={code:"NO_FIXTURE_MATCH",message:"Kursy API-Football nie wskazywały żadnego wydarzenia z dziennego terminarza. Przykładowe pozycje API: "+importDiagnostic.unmatched_samples.join("; ")+".",http_status:200};
        else if(importDiagnostic.stale_odds_updates>0&&importDiagnostic.observed_bookmakers.length>0&&importDiagnostic.mapped_quotes===0)apiDiagnostic={code:"STALE_BOOKMAKER_ODDS",message:"API zwróciło kursy z "+importDiagnostic.observed_bookmakers.join(", ")+", ale wszystkie dopasowane aktualizacje kursów przekroczyły limit świeżości 6 godzin ("+importDiagnostic.stale_odds_updates+" pozycji). Nie zatwierdzono nieaktualnych kursów.",http_status:200};
        else if(importDiagnostic.missing_odds_updates>0&&importDiagnostic.odds_rows_with_bookmakers===0)apiDiagnostic={code:"ODDS_UPDATE_TIMESTAMP_MISSING",message:"API dopasowało mecze, ale nie podało wiarygodnego czasu aktualizacji kursów; bez niego nie można potwierdzić świeżości.",http_status:200};
        else if(importDiagnostic.odds_rows_with_bookmakers===0)apiDiagnostic={code:"NO_BOOKMAKER_DATA_FOR_FIXTURES",message:"API dopasowało "+importDiagnostic.matched_fixtures+" pozycji kursowych, ale nie zwróciło żadnej grupy bukmacherskiej dla tych meczów.",http_status:200};
        else if(importDiagnostic.bookmakers_with_quotes===0)apiDiagnostic={code:"NO_MAPPED_BOOKMAKER_MARKETS",message:"Dopasowano mecze i wykryto bukmacherów ("+(importDiagnostic.observed_bookmakers.join(", ")||"brak nazw")+"), ale ich aktualne kursy nie zawierały obsługiwanych rynków MONEYBALL lub brakowało nazwy bukmachera.",http_status:200};
        else apiDiagnostic={code:"ODDS_IMPORTED",message:"Zaimportowano kursy od: "+importDiagnostic.accepted_bookmakers.join(", ")+".",http_status:200};
      }
    }else if(workerApiFootballCooldown?.blocked){
      apiStatus="provider_error";
      apiDiagnostic={
        code:workerApiFootballCooldown.failure_code??"RATE_LIMIT",
        message:"API-Football Worker jest objęty wspólnym cooldownem do "+String(workerApiFootballCooldown.blocked_until??"nieustalonego czasu")+". Pomijam jego zapytania; GLOBAL może użyć PropLine bez naruszania limitu.",
        http_status:null,
      };
    }else if(env.API_FOOTBALL_KEY){
      try{
        apiAccount=await readApiFootballAccountStatus(env);
        // Query API-Football's date-scoped odds endpoint for each Brussels
        // fixture date in the GLOBAL seven-day window. One shared 12-page cap
        // covers the whole scan (not 12 pages per date). Any omitted date or
        // truncated provider pagination keeps the scan explicitly partial.
        if(globalAnalysisOnly){
          const oddsGroups=groupUpcomingGlobalOddsFixtures(matches,day,globalWindowEndDay);
          const oddsDates=oddsGroups.map(group=>group.date);
          const dateStats:OddsImportStats[]=[];
          const skippedDates:string[]=[];
          let remainingPages=GLOBAL_WORKER_ODDS_MAX_PAGES_PER_SCAN;
          for(let index=0;index<oddsDates.length;index++){
            const oddsDate=oddsDates[index]!;
            if(remainingPages<=0){
              skippedDates.push(...oddsDates.slice(index));
              break;
            }
            const dateGroup=oddsGroups[index]!;
            const result=await importOdds(
              env,oddsDate,dateGroup.matches,oddsDb,
              undefined,[],0,"not_checked",null,remainingPages,true,
            );
            dateStats.push(result);
            remainingPages=Math.max(0,remainingPages-result.pages_fetched);
            if(!result.pagination_complete){
              skippedDates.push(...oddsDates.slice(index+1));
              break;
            }
          }
          const sum=(field:"imported"|"pages_fetched"|"pages_total"|"provider_fixtures"|"matched_fixtures"|"matched_by_fixture_id"|"team_names_matched"|"started_or_finished_fixtures"|"time_mismatch_fixtures"|"scope_mismatch_fixtures"|"bookmakers_with_quotes"|"mapped_quotes"|"odds_rows_with_bookmakers"|"odds_rows_without_bookmakers"|"stale_odds_updates"|"missing_odds_updates"|"future_odds_updates"|"bookmaker_catalog_total")=>
            dateStats.reduce((total,item)=>total+item[field],0);
          const unique=(items:string[])=>[...new Set(items)];
          const availableById=new Map<number,{id:number;name:string}>();
          for(const item of dateStats)for(const bookmaker of item.available_bookmakers)availableById.set(bookmaker.id,bookmaker);
          importDiagnostic={
            imported:sum("imported"),
            pages_fetched:sum("pages_fetched"),
            pages_total:sum("pages_total"),
            pagination_complete:oddsDates.length===0||
              (dateStats.length===oddsDates.length&&dateStats.every(item=>item.pagination_complete)&&skippedDates.length===0),
            provider_fixtures:sum("provider_fixtures"),
            matched_fixtures:sum("matched_fixtures"),
            matched_by_fixture_id:sum("matched_by_fixture_id"),
            team_names_matched:sum("team_names_matched"),
            started_or_finished_fixtures:sum("started_or_finished_fixtures"),
            time_mismatch_fixtures:sum("time_mismatch_fixtures"),
            scope_mismatch_fixtures:sum("scope_mismatch_fixtures"),
            unmatched_samples:unique(dateStats.flatMap(item=>item.unmatched_samples)).slice(0,10),
            bookmakers_with_quotes:unique(dateStats.flatMap(item=>item.accepted_bookmakers)).length,
            mapped_quotes:sum("mapped_quotes"),
            odds_rows_with_bookmakers:sum("odds_rows_with_bookmakers"),
            odds_rows_without_bookmakers:sum("odds_rows_without_bookmakers"),
            stale_odds_updates:sum("stale_odds_updates"),
            missing_odds_updates:sum("missing_odds_updates"),
            future_odds_updates:sum("future_odds_updates"),
            observed_bookmakers:unique(dateStats.flatMap(item=>item.observed_bookmakers)).slice(0,60),
            accepted_bookmakers:unique(dateStats.flatMap(item=>item.accepted_bookmakers)).slice(0,60),
            available_bookmakers:[...availableById.values()],
            bookmaker_catalog_names:unique(dateStats.flatMap(item=>item.bookmaker_catalog_names)).slice(0,60),
            bookmaker_catalog_total:Math.max(0,...dateStats.map(item=>item.bookmaker_catalog_total)),
            bookmaker_catalog_status:dateStats.some(item=>item.bookmaker_catalog_status!=="not_checked")
              ?dateStats.find(item=>item.bookmaker_catalog_status!=="not_checked")!.bookmaker_catalog_status
              :"not_checked",
            bookmaker_catalog_error:dateStats.find(item=>item.bookmaker_catalog_error)?.bookmaker_catalog_error??null,
            dates_queried:dateStats.map((_item,index)=>oddsDates[index]!).filter(Boolean),
            dates_skipped:skippedDates,
            page_limit:GLOBAL_WORKER_ODDS_MAX_PAGES_PER_SCAN,
          };
        }else{
          importDiagnostic=await importOdds(env,day,matches,oddsDb);
        }
        imported=importDiagnostic.imported;
        oddsPagesFetched=importDiagnostic.pages_fetched;
        oddsPagesTotal=importDiagnostic.pages_total;
        oddsPaginationComplete=importDiagnostic.pagination_complete;
        apiStatus=!oddsPaginationComplete?"checked_partial":imported>0?"checked":"checked_no_quotes";
        if(!oddsPaginationComplete)apiDiagnostic={code:"PAGINATION_INCOMPLETE",message:"Pobrano "+oddsPagesFetched+" z "+oddsPagesTotal+" stron kursów. Nie oznaczam analizy cen jako kompletnej.",http_status:200};
        else if(imported>0)apiDiagnostic={code:"ODDS_IMPORTED",message:"API-Football zaakceptowało klucz i zwróciło "+imported+" obsługiwanych kursów.",http_status:200};
        else if(importDiagnostic.provider_fixtures===0)apiDiagnostic={code:"NO_PREMATCH_ODDS_RETURNED",message:"Klucz i subskrypcja są aktywne, ale API nie zwróciło kursów przedmeczowych dla tej daty.",http_status:200};
        else if(importDiagnostic.matched_fixtures===0&&importDiagnostic.team_names_matched>0)apiDiagnostic={code:"FIXTURE_TIME_MISMATCH",message:"Nazwy drużyn dopasowano w "+importDiagnostic.team_names_matched+" pozycjach API, ale godzina rozpoczęcia różni się o ponad 4 godziny.",http_status:200};
        else if(importDiagnostic.matched_fixtures===0)apiDiagnostic={code:"NO_FIXTURE_MATCH",message:"API zwróciło "+importDiagnostic.provider_fixtures+" pozycji, ale nie rozpoznano tych samych drużyn. Przykładowe pozycje API: "+importDiagnostic.unmatched_samples.join("; ")+".",http_status:200};
        else if(importDiagnostic.bookmakers_with_quotes===0)apiDiagnostic={code:"NO_MAPPED_BOOKMAKER_MARKETS",message:"Mecze dopasowano, ale nie znaleziono świeżych kursów w obsługiwanych rynkach od żadnego bukmachera.",http_status:200};
        else apiDiagnostic={code:"ODDS_IMPORTED",message:"Zaimportowano kursy od: "+importDiagnostic.accepted_bookmakers.join(", ")+".",http_status:200};
      }catch(error){
        const diagnostic=error instanceof ApiFootballRequestError?error.diagnostic:{code:"PROVIDER_ERROR",message:"Nieoczekiwany błąd podczas komunikacji z API-Football.",http_status:null};
        apiStatus="provider_error";
        apiDiagnostic={code:diagnostic.code,message:diagnostic.message,http_status:diagnostic.http_status};
      }
    }
    // Import Open-Matchday named prices only for GLOBAL. This provider is
    // independent of API-Football/PropLine and never feeds the EUROPA scope.
    const openMatchdayOddsStats:{
      fixtures_with_quotes:number;quotes_saved:number;
      stale_or_missing_quotes:number;rejected_quotes:number;error:string|null;
    }={
      fixtures_with_quotes:0,quotes_saved:0,
      stale_or_missing_quotes:0,rejected_quotes:0,error:null,
    };
    if(globalAnalysisOnly){
      try{
        const importedOpenMatchday=await importOpenMatchdayNamedOdds(
          oddsDb,user.id,matches,feedQuery.rows,
        );
        Object.assign(openMatchdayOddsStats,importedOpenMatchday);
      }catch(error){
        openMatchdayOddsStats.error=(error instanceof Error?error.message:"OPEN_MATCHDAY_ODDS_IMPORT_FAILED").slice(0,180);
      }
    }

    // Load the primary source before deciding which fixtures need a secondary search.
    // The fallback is fixture-scoped and is also triggered when a likely pick has
    // no exact market/selection price or no source clears the +3% EV requirement.
    if(scanScope==="europe")logScanStage("EUROPE_READ_PRIMARY_QUOTES");
    let quotes=await loadQuotesForScan(oddsDb,user.id,matches,scanScope);
    console.log("[d1-scan-primary-quotes]",{
      scan_id:scanId,fixtures:matches.length,quotes:[...quotes.values()].reduce((sum,list)=>sum+list.length,0),
    });

    // The odds-fallback eligibility pass and the prediction persistence pass
    // need identical history/form/Poisson inputs. Build them once per fixture
    // and reuse them instead of scanning all history rows and recalculating the
    // same model twice in one Worker invocation.
    type CachedMatchModelInputs={
      home:TeamFormSummary;
      away:TeamFormSummary;
      coverage:ReturnType<typeof modelCoverage>;
      picks:ReturnType<typeof calculatePoissonPicks>;
    };
    const matchModelInputsById=new Map<string,CachedMatchModelInputs>();
    let modelInputComputations=0,modelInputCacheHits=0;
    const getMatchModelInputs=(match:MatchRow):CachedMatchModelInputs=>{
      const cached=matchModelInputsById.get(match.id);
      if(cached){modelInputCacheHits++;return cached;}
      modelInputComputations++;
      const maxMatches=globalAnalysisOnly?GLOBAL_BETA_MAX_MATCHES_PER_TEAM:EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM;
      const home=summarizeTeamForm(history,match.home_team,match.kickoff_at,undefined,match.country,maxMatches,globalAnalysisOnly?match.competition:undefined);
      const away=summarizeTeamForm(history,match.away_team,match.kickoff_at,undefined,match.country,maxMatches,globalAnalysisOnly?match.competition:undefined);
      const value={
        home,
        away,
        coverage:modelCoverage(home,away),
        picks:calculatePoissonPicks(home,away,{recency_half_life_days:PRODUCTION_POISSON_RECENCY_HALF_LIFE_DAYS}),
      };
      matchModelInputsById.set(match.id,value);
      return value;
    };
    const findMatchesNeedingOddsFallback=(candidates:MatchRow[]):MatchRow[]=>{
      const output:MatchRow[]=[];
      for(const match of candidates){
        if(!isUpcomingPreMatchFixture(match.status,match.kickoff_at))continue;
        const available=quotes.get(match.id)??[];
        const {picks}=getMatchModelInputs(match);
        // Quote discovery is deliberately independent of the coupon probability
        // floor. Even sub-65% markets need an exact live price/EV on the analysis
        // card; the separate decision gate still rejects them for coupons.
        const quoteCandidates=selectOddsFallbackModelPicks(picks);
        const needsMarketPrice=quoteCandidates.some(pick=>{
          const matching=available.filter(quote=>
            String(quote.mapped_market).toUpperCase()===pick.market.toUpperCase()&&
            String(quote.mapped_selection).toUpperCase()===pick.selection.toUpperCase()
          );
          if(!matching.length)return true;
          // EUROPA does not poll again merely because an already-confirmed
          // historical quote misses EV. Use that exact latest observation and
          // let the normal EV gate decide the financial coupon; Global keeps
          // its established fresh-price discovery policy.
          if(scanScope==="europe")return false;
          return !matching.some(quote=>
            Number.isFinite(Number(quote.odds))&&
            ((Number(pick.probability)/100)*Number(quote.odds)-1)*100+Number.EPSILON>=3
          );
        });
        if(quoteCandidates.length>0&&(needsMarketPrice||!available.length))output.push(match);
      }
      return output;
    };
    const matchesNeedingOddsFallback=(oddsPapiKeyConfigured||propLineApiKeyConfigured)
      ?findMatchesNeedingOddsFallback(matches)
      :[];
    const emptyOddsPapiStats: OddsPapiImportStats = {
      status:"no_quotes",requests:0,tournaments_checked:0,provider_fixtures:0,
      matched_fixtures:0,fixtures_queried:0,fixtures_with_quotes:0,quotes_saved:0,
      invalid_market_rows_removed:0,
      older_price_change_timestamps:0,missing_timestamps:0,bookmakers_available:0,bookmakers_with_quotes:0,
      bookmaker_names:[],quota_skipped_fixtures:0,
    };
    if (scanScope === "global") {
      // PropLine has the larger free daily allowance. Use it first for the
      // competitions already available in its catalogue, then spend the much
      // smaller OddsPapi monthly allowance only on still-unpriced GLOBAL
      // fixtures/selections outside PropLine coverage.
      const matchesStillNeedingPropLine = propLineApiKeyConfigured
        ? findMatchesNeedingOddsFallback(matchesNeedingOddsFallback)
        : [];
      if (matchesStillNeedingPropLine.length > 0) {
        propLineProviderStats = await importD1PropLineOdds(
          env.PROPLINE_API_KEY!, matchesStillNeedingPropLine, oddsDb,
        );
        quotes = await loadQuotesForScan(oddsDb,user.id,matches,scanScope);
      }

      const matchesStillNeedingOddsPapi = oddsPapiKeyConfigured
        ? findMatchesNeedingOddsFallback(matchesNeedingOddsFallback)
        : [];
      if (matchesStillNeedingOddsPapi.length > 0) {
        oddsProviderStats = await importOddsPapi(
          env.ODDSPAPI_API_KEY!, day, matchesStillNeedingOddsPapi, db, oddsDb, scanScope,
        );
        quotes = await loadQuotesForScan(oddsDb,user.id,matches,scanScope);
      } else if (oddsPapiKeyConfigured) {
        oddsProviderStats = emptyOddsPapiStats;
      }
    } else {
      // EUROPA uses PropLine as a secondary exact-market quote source after
      // the primary provider cache. Country/competition routing is controlled
      // by the independent European allow-list; GLOBAL rows never enter it.
      const matchesStillNeedingPropLine = propLineApiKeyConfigured
        ? findMatchesNeedingOddsFallback(matchesNeedingOddsFallback)
        : [];
      if (matchesStillNeedingPropLine.length > 0) {
        propLineProviderStats = await importD1PropLineOdds(
          env.PROPLINE_API_KEY!, matchesStillNeedingPropLine, oddsDb, false, "europe",
        );
        quotes = await loadQuotesForScan(oddsDb,user.id,matches,scanScope);
      }

      const matchesStillNeedingOddsPapi = oddsPapiKeyConfigured
        ? findMatchesNeedingOddsFallback(matchesNeedingOddsFallback)
        : [];
      if (matchesStillNeedingOddsPapi.length > 0) {
        oddsProviderStats = await importOddsPapi(
          env.ODDSPAPI_API_KEY!, day, matchesStillNeedingOddsPapi, db, oddsDb, scanScope,
        );
        quotes = await loadQuotesForScan(oddsDb,user.id,matches,scanScope);
      } else if (oddsPapiKeyConfigured) {
        oddsProviderStats = emptyOddsPapiStats;
      }
    }
    const quoteCount=[...quotes.values()].reduce((sum,list)=>sum+list.length,0);
    if(scanScope==="europe")logScanStage("EUROPE_READ_EXISTING_PREDICTIONS");
    const priorPredictions=await readExistingPredictions(db,user.id,matches.map(x=>x.id),env.PREDICTIONS_A,env.PREDICTIONS_B);
    console.log("[d1-scan-prior-predictions]",{scan_id:scanId,rows:priorPredictions.length});
    const lockStatements:{store:"main"|"a"|"b";statement:ReturnType<D1DatabaseBinding["prepare"]>}[]=[];
    const predictionsWithLockedOdds=new Set<string>();
    let approved=0,rejected=0,lockedPredictionsReused=0,refreshedUnpricedPredictions=0,refreshedLockedRejections=0,modelMarketsEvaluated=0,modelMarketsWithQuotes=0,modelMarketsWithoutFreshQuotes=0,modelMarketsRawEvAtLeast3Pct=0,modelMarketsRawEvBelow3Pct=0,deferredUnpricedPredictions=0,globalAnalysisForecastsCreated=0,globalAnalysisForecastsUpdated=0;
    const marketRejectionBreakdown=createD1ScanMarketRejectionCounts();
    let bwinQuotesSelected=0,belgianAlternativeQuotesSelected=0,otherBookmakerFallbackQuotesSelected=0;
    let fixturesAnalyzed=0,fixturesWithModelPicks=0,fixturesWithoutHistory=0,fixturesWithQuotes=0,fixturesWithoutQuotes=0,archiveHistoryMatchesUsed=0,globalAnalysisFixturesNotPreMatch=0;
    let europeanFixturesWithCouponHistory=0,europeanFixturesBelowCouponHistoryGate=0;
    const europeanHistoryGateSamples:Array<{country:string;competition:string;home:string;away:string;home_history_matches:number;away_history_matches:number;coverage:number}>=[];
    let europeanEloShadowFixturesReady=0,europeanEloShadowFixturesUnavailable=0;
    const europeanEloShadowUnavailableSamples:Array<{country:string;competition:string;home:string;away:string;reason:string;home_history_matches:number;away_history_matches:number}>=[];
    const withoutHistorySamples:Array<{country:string;competition:string;home:string;away:string;home_history_matches:number;away_history_matches:number;coverage:number}>=[];
    const globalBetaHistoryCoverageRows:Array<{country:string;competition:string;homeMatches:number;awayMatches:number;coveragePercent:number;hasHistory:boolean}>=[];
    const withoutQuoteSamples:Array<{home:string;away:string;competition:string}>=[];
    const statements:ReturnType<D1DatabaseBinding["prepare"]>[]=[];
    const now=new Date().toISOString();
    const predictionByKey=new Map<string,ExistingPredictionQuote[]>();
    for(const row of priorPredictions){
      const key=row.match_id+"|"+String(row.model_version??"")+"|"+row.market.toUpperCase()+"|"+row.selection.toUpperCase();
      const list=predictionByKey.get(key)??[];list.push(row);predictionByKey.set(key,list);
    }
    for(const match of matches){
      if(!isUpcomingPreMatchFixture(match.status,match.kickoff_at)){
        if(globalAnalysisOnly)globalAnalysisFixturesNotPreMatch++;
        continue;
      }
      fixturesAnalyzed++;
      const {home,away,coverage,picks}=getMatchModelInputs(match),available=quotes.get(match.id)??[];
      archiveHistoryMatchesUsed+=home.archive_matches+away.archive_matches;
      let europeanEloSnapshot:ReturnType<typeof calculateEuropeanLiveEloSnapshot>|null=null;
      let europeanEloShadowPicks:ReturnType<typeof calculatePoissonPicks>=[];
      let europeanEloShadowStatus="NOT_APPLICABLE";
      if(!globalAnalysisOnly){
        if(archivedHistory.degraded_reason==="D1_RESOURCE_LIMIT"){
          europeanEloShadowStatus="D1_ARCHIVE_RESOURCE_LIMIT";
        }else if(europeanEloLeagueHistoryReadStatus==="SKIPPED_RESOURCE_BUDGET"){
          europeanEloShadowStatus="SKIPPED_RESOURCE_BUDGET";
        }else if(!hasEuropeanCouponHistory(home.matches,away.matches,coverage)){
          europeanEloShadowStatus="BASELINE_HISTORY_GATE_BLOCKED";
        }else{
          const leagueId=europeanEloLeagueIdByMatch.get(match.id)??null;
          if(leagueId==null)europeanEloShadowStatus="NO_EXACT_LEAGUE_HISTORY";
          else if(europeanEloLeagueHistoryReadStatus==="D1_READ_FAILED")
            europeanEloShadowStatus="D1_READ_FAILED";
          else if(!europeanEloLeagueIdsSelectedForScan.has(leagueId))
            europeanEloShadowStatus="LEAGUE_CONTEXT_LIMIT_REACHED";
          else if(europeanEloLeagueHistoryReadStatus!=="READY")
            europeanEloShadowStatus=europeanEloLeagueHistoryReadStatus;
          else{
            europeanEloSnapshot=calculateEuropeanLiveEloSnapshot({
              country:match.country,competition:match.competition,
              home_team:match.home_team,away_team:match.away_team,kickoff_at:match.kickoff_at,
            },leagueId,europeanEloLeagueHistoryRowsById.get(leagueId)??[]);
            if(europeanEloSnapshot){
              europeanEloShadowPicks=calculatePoissonPicks(home,away,{
                recency_half_life_days:PRODUCTION_POISSON_RECENCY_HALF_LIFE_DAYS,
                elo_home_expectation:europeanEloSnapshot.home_expectation,
                elo_blend_weight:EUROPEAN_ELO_SHADOW_BLEND_WEIGHT,
              });
              europeanEloShadowStatus=europeanEloShadowPicks.length?"READY":"MODEL_NOT_CALCULATED";
            }else europeanEloShadowStatus="INSUFFICIENT_COMPLETE_LEAGUE_HISTORY";
          }
        }
        if(europeanEloShadowStatus==="READY")europeanEloShadowFixturesReady++;
        else{
          europeanEloShadowFixturesUnavailable++;
          if(europeanEloShadowUnavailableSamples.length<10)europeanEloShadowUnavailableSamples.push({
            country:match.country,competition:match.competition??"Nieznane rozgrywki",
            home:match.home_team,away:match.away_team,reason:europeanEloShadowStatus,
            home_history_matches:home.matches,away_history_matches:away.matches,
          });
        }
      }
      const europeanEloShadowCoverage=globalAnalysisOnly?undefined:{
        model_id:"POISSON_730D_ELO_30_SHADOW",
        mode:"SHADOW_ONLY",
        status:europeanEloShadowStatus,
        blend_weight:EUROPEAN_ELO_SHADOW_BLEND_WEIGHT,
        league_id:europeanEloSnapshot?.league_id??europeanEloLeagueIdByMatch.get(match.id)??null,
        home_expectation:europeanEloSnapshot?.home_expectation??null,
        home_league_matches:europeanEloSnapshot?.home_matches??0,
        away_league_matches:europeanEloSnapshot?.away_matches??0,
        league_history_rows:europeanEloSnapshot?.league_history_rows??0,
        markets:europeanEloShadowPicks.map(shadowPick=>({
          market:shadowPick.market,
          selection:shadowPick.selection,
          probability:shadowPick.probability,
          baseline_probability:picks.find(basePick=>basePick.market===shadowPick.market&&basePick.selection===shadowPick.selection)?.probability??null,
        })),
      };
      if(!globalAnalysisOnly){
        if(hasEuropeanCouponHistory(home.matches,away.matches,coverage))europeanFixturesWithCouponHistory++;
        else{
          europeanFixturesBelowCouponHistoryGate++;
          if(europeanHistoryGateSamples.length<50)europeanHistoryGateSamples.push({
            country:match.country,competition:match.competition??"Nieznane rozgrywki",
            home:match.home_team,away:match.away_team,
            home_history_matches:home.matches,away_history_matches:away.matches,coverage,
          });
        }
      }
      // Snapshot capture is stricter than legacy scan defaults: the caller must explicitly confirm every odds page was fetched.
      const marketConsensusSnapshots=buildMarketConsensusSnapshotsIfComplete(available,oddsPaginationComplete,Date.parse(now));
      const globalG3MarketBlend=globalAnalysisOnly
        ?applyGlobalG3MarketBlend(picks,marketConsensusSnapshots,match.id,match.kickoff_at,Date.parse(now),GLOBAL_G3_PRODUCTION_MARKET_WEIGHT)
        :null;
      // Global Beta uses the same strict minimum history floor, but never invents
      // placeholder market rows when a team lacks enough verified same-country results.
      const globalModelPicks=globalAnalysisOnly
        ?selectGlobalBetaAnalysisPicks(globalG3MarketBlend?.picks??picks,{homeMatches:home.matches,awayMatches:away.matches,coveragePercent:coverage})
        :picks;
      const globalHistoryReady=!globalAnalysisOnly||globalModelPicks.length>0;
      if(globalAnalysisOnly){
        globalBetaHistoryCoverageRows.push({
          country:match.country,
          competition:match.competition??"Nieznane rozgrywki",
          homeMatches:home.matches,
          awayMatches:away.matches,
          coveragePercent:coverage,
          hasHistory:globalHistoryReady,
        });
        if(globalHistoryReady)fixturesWithModelPicks++;
        else{
          fixturesWithoutHistory++;
          if(withoutHistorySamples.length<10)withoutHistorySamples.push({
            country:match.country,
            competition:match.competition??"Nieznane rozgrywki",
            home:match.home_team,
            away:match.away_team,
            home_history_matches:home.matches,
            away_history_matches:away.matches,
            coverage,
          });
        }
      }else if(picks.length)fixturesWithModelPicks++;
      else{
        fixturesWithoutHistory++;
        if(withoutHistorySamples.length<10)withoutHistorySamples.push({country:match.country,competition:match.competition??"Nieznane rozgrywki",home:match.home_team,away:match.away_team,home_history_matches:home.matches,away_history_matches:away.matches,coverage});
      }
      if(available.length)fixturesWithQuotes++;
      else{fixturesWithoutQuotes++;if(withoutQuoteSamples.length<10)withoutQuoteSamples.push({home:match.home_team,away:match.away_team,competition:match.competition??"Nieznane"});}
      const markets=globalAnalysisOnly
        ?(globalHistoryReady?globalModelPicks:[])
        :picks.length?picks:[
          {market:"1X2",selection:"—",probability:null},
          {market:"DOUBLE_CHANCE",selection:"—",probability:null},
          {market:"GOALS",selection:"—",probability:null},
        ];
      for(const pick of markets){
        if(pick.probability!=null&&pick.selection!=="—")modelMarketsEvaluated++;
        const predictionKey=match.id+"|"+scanModelVersion+"|"+pick.market.toUpperCase()+"|"+pick.selection.toUpperCase();
        const previous=predictionByKey.get(predictionKey)??[];
        const frozen=findFrozenPredictionQuote(previous,match.id,pick.market,pick.selection,scanModelVersion);
        const shouldRefreshFrozenRejection=Boolean(frozen&&isPendingRejectedPrediction(frozen));
        const existingCoverage=frozen?coverageRecord(frozen.data_coverage):{};
        const storedGlobalBlend=existingCoverage["global_g3_market_blend"]&&typeof existingCoverage["global_g3_market_blend"]==="object"&&!Array.isArray(existingCoverage["global_g3_market_blend"])
          ?existingCoverage["global_g3_market_blend"] as Record<string,unknown>:{};
        const currentGlobalBlendApplies=Boolean(globalAnalysisOnly&&pick.market!=="GOALS"&&globalG3MarketBlend?.evidence.status==="APPLIED");
        const storedGlobalBlendApplied=storedGlobalBlend["status"]==="APPLIED"&&storedGlobalBlend["applied_to_pick"]===true&&
          Number(storedGlobalBlend["weight"])===GLOBAL_G3_PRODUCTION_MARKET_WEIGHT;
        const needsGlobalBlendUpgrade=Boolean(frozen&&currentGlobalBlendApplies&&!storedGlobalBlendApplied);
        const freshMarketConsensusSnapshot=pick.probability==null?null:
          marketConsensusSnapshots.find(item=>item.market===pick.market&&item.selection===pick.selection)??null;
        const savedMarketConsensusSnapshot=existingCoverage["market_consensus_snapshot"];
        const marketConsensusSnapshot=savedMarketConsensusSnapshot&&typeof savedMarketConsensusSnapshot==="object"&&!Array.isArray(savedMarketConsensusSnapshot)
          ?savedMarketConsensusSnapshot as typeof freshMarketConsensusSnapshot
          :freshMarketConsensusSnapshot;
        if(frozen)lockedPredictionsReused++;
        const matchingQuotes=available.filter(q=>
          String(q.mapped_market??"").toUpperCase()===pick.market&&
          String(q.mapped_selection??"")===pick.selection
        );
        const toDecisionQuoteSnapshotOption=(option:{
          id?:string;odds:number;provider:string;bookmaker:string;phase:string;suspended:number|boolean;
          mapped_market:string;mapped_selection:string;captured_at:string;provider_polled_at:string;price_timestamp:string;
          source_quote_id?:string;record_kind?:"BASELINE_CACHE"|"LIVE_OBSERVATION";
        })=>({
          id:String(option.id??[option.provider,option.bookmaker,option.mapped_market,option.mapped_selection,option.odds,option.captured_at].map(value=>String(value??"")).join("|")),
          odds:Number(option.odds),
          provider:String(option.provider??""),
          bookmaker:String(option.bookmaker??""),
          phase:String(option.phase??""),
          suspended:option.suspended===true||String(option.suspended??"").toLowerCase()==="true"||Number(option.suspended)===1,
          mapped_market:String(option.mapped_market??""),
          mapped_selection:String(option.mapped_selection??""),
          captured_at:String(option.captured_at??""),
          provider_polled_at:String(option.provider_polled_at??""),
          price_timestamp:String(option.price_timestamp??""),
          ...(option.source_quote_id?{source_quote_id:String(option.source_quote_id)}:{}),
          ...(option.record_kind?{record_kind:option.record_kind}:{}),
        });
        let quote=pick.probability==null?null:
          (globalAnalysisOnly
            ?selectGlobalProviderQuoteForMinimumExpectedValue(matchingQuotes,Number(pick.probability),0.03)
            :selectLatestConfirmedPrematchQuoteForExpectedValue(
              matchingQuotes,
              Number(pick.probability),
              String(match.kickoff_at??""),
              0.03,
              1,
            ))??null;
        // GLOBAL keeps the first confirmed exact-market snapshot for this fixture/model/pick.
        // Subsequent scans reuse it; newly fetched prices must not silently replace the coupon price.
        const lockedDecisionId=String(existingCoverage["decision_quote_id"]??"").trim();
        if(globalAnalysisOnly&&frozen&&lockedDecisionId&&
          String(existingCoverage["decision_quote_status"]??"").toUpperCase()==="FRESH_CONFIRMED"&&
          String(existingCoverage["decision_quote_market"]??"").toUpperCase()===pick.market&&
          String(existingCoverage["decision_quote_selection"]??"").toUpperCase()===pick.selection){
          quote={
            id:lockedDecisionId,
            odds:Number(existingCoverage["decision_quote_odds"]),
            provider:String(existingCoverage["decision_quote_source"]??""),
            bookmaker:String(existingCoverage["decision_quote_bookmaker"]??""),
            phase:String(existingCoverage["decision_quote_phase"]??""),
            suspended:existingCoverage["decision_quote_suspended"]===true,
            mapped_market:pick.market,
            mapped_selection:pick.selection,
            captured_at:String(existingCoverage["decision_quote_captured_at"]??""),
            provider_polled_at:String(existingCoverage["decision_quote_provider_polled_at"]??""),
            price_timestamp:String(existingCoverage["decision_quote_price_timestamp"]??""),
          } as typeof matchingQuotes[number];
        }
        if(pick.probability!=null&&pick.selection!=="—"){
          if(!quote)modelMarketsWithoutFreshQuotes++;
          else{
            const rawDecisionEv=(Number(pick.probability)/100)*Number(quote.odds)-1;
            if(Number.isFinite(rawDecisionEv)&&rawDecisionEv+Number.EPSILON>=0.03)modelMarketsRawEvAtLeast3Pct++;
            else modelMarketsRawEvBelow3Pct++;
          }
        }
        if(frozen&&!shouldRefreshFrozenRejection&&!needsGlobalBlendUpgrade){
          const storedVerdict=String(frozen.verdict??"ODRZUCONY");
          if(storedVerdict==="WYBRANY")approved++;else rejected++;
          const shadowForecast=apiFootballPredictionByFixture.get(String(match.external_id??""));
          const needsShadowForecast=Boolean(shadowForecast&&!existingCoverage["api_football_pro_forecast"]);
          const needsMarketConsensusSnapshot=Boolean(marketConsensusSnapshot&&!existingCoverage["market_consensus_snapshot"]);
          const storedDecisionQuoteId=String(existingCoverage["decision_quote_id"]??"").trim();
          const storedDecisionQuote=globalAnalysisOnly&&storedDecisionQuoteId&&
            String(existingCoverage["decision_quote_status"]??"").toUpperCase()==="FRESH_CONFIRMED"&&
            String(existingCoverage["decision_quote_market"]??"").toUpperCase()===pick.market&&
            String(existingCoverage["decision_quote_selection"]??"").toUpperCase()===pick.selection
            ?{
              odds:Number(existingCoverage["decision_quote_odds"]),
              provider:String(existingCoverage["decision_quote_source"]??""),
              bookmaker:String(existingCoverage["decision_quote_bookmaker"]??""),
              phase:String(existingCoverage["decision_quote_phase"]??""),
              suspended:existingCoverage["decision_quote_suspended"]===true,
              mapped_market:pick.market,
              mapped_selection:pick.selection,
              captured_at:String(existingCoverage["decision_quote_captured_at"]??""),
              provider_polled_at:String(existingCoverage["decision_quote_provider_polled_at"]??""),
              price_timestamp:String(existingCoverage["decision_quote_price_timestamp"]??""),
              id:storedDecisionQuoteId,
            }:null;
          const currentDecisionQuote=storedDecisionQuote??(quote&&pick.probability!=null&&pick.selection!=="—"?quote:null);
          if(currentDecisionQuote){
            modelMarketsWithQuotes++;
            const tier=bookmakerPreferenceTier(currentDecisionQuote.bookmaker);
            if(tier===0)bwinQuotesSelected++;
            else if(tier===1)belgianAlternativeQuotesSelected++;
            else otherBookmakerFallbackQuotesSelected++;
          }
          const lockedCoverage={
            ...existingCoverage,
            ...(europeanEloShadowCoverage?{european_elo_shadow:europeanEloShadowCoverage}:{}),
            ...(needsShadowForecast?{api_football_pro_forecast:shadowForecast,api_football_pro_forecast_usage:"SHADOW_ONLY_NOT_BLENDED"}:{}),
            ...(needsMarketConsensusSnapshot?{market_consensus_snapshot:{...marketConsensusSnapshot,kickoff_at:match.kickoff_at},market_consensus_usage:"SHADOW_ONLY_NOT_USED_FOR_DECISION"}:{}),
            odds_locked:true,
            odds_lock_policy:"FIRST_CONFIRMED_PREMATCH_SNAPSHOT",
            odds_locked_at:existingCoverage["odds_locked_at"]??now,
            odds_status:existingCoverage["odds_status"]??"CONFIRMED",
            ...buildDecisionQuoteSnapshotCoverage(
              currentDecisionQuote?toDecisionQuoteSnapshotOption(currentDecisionQuote):null,
              currentDecisionQuote?matchingQuotes.map(toDecisionQuoteSnapshotOption):[],
              now,pick.market,pick.selection,
            ),
          };
          const storeDb=frozen.storage==="a"?env.PREDICTIONS_A:frozen.storage==="b"?env.PREDICTIONS_B:db;
          if(storeDb){
            lockStatements.push({
              store:frozen.storage??"main",
              statement:storeDb.prepare(
                "UPDATE predictions SET data_coverage=? WHERE id=? AND owner_id=? AND match_id=? AND market=? AND selection=? AND odds=? AND settlement_status='pending' AND verified=0 AND json_valid(data_coverage)=1"
              ).bind(JSON.stringify(lockedCoverage),frozen.id,user.id,match.id,pick.market,pick.selection,frozen.odds),
            });
          }
          continue;
        }
        const lockedQuote=frozen?frozenQuoteRow(frozen):quote;
        if(quote&&pick.probability!=null&&pick.selection!=="—"){
          modelMarketsWithQuotes++;
          const tier=bookmakerPreferenceTier(quote.bookmaker);
          if(tier===0)bwinQuotesSelected++;
          else if(tier===1)belgianAlternativeQuotesSelected++;
          else otherBookmakerFallbackQuotesSelected++;
        }
        if(!globalAnalysisOnly&&shouldDeferUnpricedPredictionUntilOddsComplete(oddsPaginationComplete,Boolean(quote))){
          deferredUnpricedPredictions++;
          continue;
        }
        const probability=pick.probability==null?0:Number(pick.probability);
        // Keep full precision for the +3% approval gate. Round only the stored/displayed EV.
        const rawEvPercent=quote&&Number.isFinite(Number(quote.odds))
          ?(probability/100*Number(quote.odds)-1)*100:null;
        const ev=rawEvPercent==null?null:Math.round((rawEvPercent+Number.EPSILON)*100)/100;
        // Legacy fields are tied to the first locked quote. Current decision metrics stay separate.
        const historicalQuoteMetrics=calculateQuoteMetrics(pick.probability,lockedQuote?.odds??null,STAKE);
        const decisionQuoteMetrics=calculateQuoteMetrics(pick.probability,quote?.odds??null,STAKE);
        const rejectionReason=globalAnalysisOnly?null:classifyD1ScanMarketDecision({
          probability:pick.probability==null?null:probability,
          homeMatches:home.matches,
          awayMatches:away.matches,
          coveragePercent:coverage,
          freshQuoteAvailable:Boolean(quote),
          expectedValuePercent:rawEvPercent,
        });
        if(rejectionReason)marketRejectionBreakdown[rejectionReason]++;
        const rejectionMessages={
          MODEL_NOT_CALCULATED:"Brak minimum 3 zweryfikowanych wyników każdej drużyny — model nie wyliczył prognozy.",
          INSUFFICIENT_HISTORY:"Za mało zweryfikowanej historii: wymagane minimum "+MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES+" meczów każdej drużyny i pokrycie co najmniej 55%.",
          PROBABILITY_BELOW_THRESHOLD:"Prawdopodobieństwo modelu nie przekracza 65%.",
          NO_FRESH_QUOTE:"Brak potwierdzonego kursu przedmeczowego dla dokładnego rynku i selekcji.",
          EV_BELOW_THRESHOLD:"Ostatni potwierdzony kurs przedmeczowy nie zapewnia wymaganego EV +3%.",
        } as const;
        const globalDisposition=globalAnalysisOnly?globalBetaAnalysisDisposition():null;
        const rejection=globalDisposition?globalDisposition.rejectionReason:rejectionReason?rejectionMessages[rejectionReason]:null;
        // The stored verdict remains non-selectable; the explicit decision
        // marker and coupon gate identify this row as a research forecast only.
        const verdict=globalDisposition?.verdict??(rejection?"ODRZUCONY":"WYBRANY");
        const decisionStatus=globalDisposition?.decisionStatus??(verdict==="WYBRANY"?"FINAL":"REJECTED");
        const coverageData={
          fixture_scope:scanScope,global_analysis_only:globalAnalysisOnly,history_scope_policy:globalAnalysisOnly?"NON_EUROPEAN_SAME_COUNTRY_ELIGIBLE_DOMESTIC_COMPETITIONS_AND_EXACT_NON_EUROPEAN_INTERNATIONAL_COMPETITION":"EUROPEAN_COUNTRY_SCOPE",model_source_type:globalAnalysisOnly?"D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA_G3_MARKET_80":"D1_VERIFIED_HISTORY_POISSON",model_method:pick.probability==null?"NOT_CALCULATED":globalAnalysisOnly&&globalG3MarketBlend?.evidence.status==="APPLIED"&&pick.market!=="GOALS"?"POISSON_MARKET_BLEND_G3_80":pick.model_method,
          global_g3_market_blend:globalAnalysisOnly?{...(globalG3MarketBlend?.evidence??{status:"NOT_APPLIED",reason:"BLEND_NOT_EVALUATED",weight:GLOBAL_G3_PRODUCTION_MARKET_WEIGHT,bookmaker_count:0,bookmaker_keys:[],captured_at:null,baseline_probabilities:null,market_probabilities:null,blended_probabilities:null}),applied_to_pick:globalG3MarketBlend?.evidence.status==="APPLIED"&&pick.market!=="GOALS"}:null,
          model_coverage:coverage,home_history_matches:home.matches,away_history_matches:away.matches,
          european_elo_shadow:europeanEloShadowCoverage,
          expected_home_goals:pick.probability==null?null:pick.expected_home_goals,
          expected_away_goals:pick.probability==null?null:pick.expected_away_goals,
          expected_total_goals:pick.probability==null?null:pick.expected_total_goals,
          home_form:formSnapshot(home),away_form:formSnapshot(away),history_source:globalAnalysisOnly
            ?(historySyncBase.results_saved>0?"D1_VERIFIED_MATCH_RESULTS_SAME_COUNTRY+API_FOOTBALL_GLOBAL_HISTORY":"D1_VERIFIED_MATCH_RESULTS_SAME_COUNTRY")
              +((home.archive_matches+away.archive_matches)>0?"+SHARED_GLOBAL_PUBLIC_RESULTS_ARCHIVE":"")
            :(home.archive_matches+away.archive_matches)>0?"D1_VERIFIED_MATCH_RESULTS+EUROPEAN_SEASON_ARCHIVE":"D1_VERIFIED_MATCH_RESULTS",history_start_date:getOwnerVerifiedHistoryStartAt(scanScope).slice(0,10),history_matches_per_team:globalAnalysisOnly?GLOBAL_BETA_MAX_MATCHES_PER_TEAM:EUROPEAN_ARCHIVE_MAX_MATCHES_PER_TEAM,home_archive_history_matches:home.archive_matches,away_archive_history_matches:away.archive_matches,ev_percent:historicalQuoteMetrics.ev_percent,market_odds:lockedQuote!=null,odds_status:lockedQuote?"CONFIRMED":"MISSING",
          odds_source:lockedQuote?String(lockedQuote.provider):null,odds_bookmaker:lockedQuote?String(lockedQuote.bookmaker):null,
          odds_bookmaker_preference:lockedQuote?(bookmakerPreferenceTier(lockedQuote.bookmaker)===0?"BWIN_PRIMARY":bookmakerPreferenceTier(lockedQuote.bookmaker)===1?"BELGIAN_ALTERNATIVE":"OTHER_BOOKMAKER_FALLBACK"):null,
          odds_selection_policy:"PREFERRED_BOOKMAKER_THEN_EV_QUALIFIED_FALLBACK",
          global_analysis_disposition:globalAnalysisOnly?"GLOBAL_MODEL_FORECAST_PENDING_INDEPENDENT_COUPON_GATES":null,
          odds_captured_at:lockedQuote?String(lockedQuote.captured_at):null,odds_provider_polled_at:lockedQuote?String(lockedQuote.provider_polled_at):null,
          odds_price_timestamp:lockedQuote?String(lockedQuote.price_timestamp):null,odds_phase:lockedQuote?String(lockedQuote.phase):null,
          odds_suspended:lockedQuote?false:null,odds_source_url:frozen?(existingCoverage["odds_source_url"]??null):null,
          odds_locked:lockedQuote!=null,odds_lock_policy:lockedQuote?"FIRST_CONFIRMED_PREMATCH_SNAPSHOT":null,
          odds_locked_at:lockedQuote?(frozen?String(existingCoverage["odds_locked_at"]??now):now):null,
          odds_quote_id:lockedQuote?(frozen?String(existingCoverage["odds_quote_id"]??""):toDecisionQuoteSnapshotOption(quote as typeof matchingQuotes[number]).id):null,
          decision_quote_status:quote
            ?(quote.record_kind?"CONFIRMED_PREMATCH":"FRESH_CONFIRMED")
            :"NO_FRESH_QUOTE",
          decision_quote_record_kind:quote?.record_kind??null,
          decision_quote_source_quote_id:quote?.source_quote_id??null,
          decision_quote_decided_at:quote?now:null,
          decision_quote_market:quote?String(quote.mapped_market):null,
          decision_quote_selection:quote?String(quote.mapped_selection):null,
          decision_quote_options_complete:quote?matchingQuotes.length<=30:false,
          decision_quote_options:quote?matchingQuotes.slice(0,30).map(option=>({
            id:String(option.id),odds:Number(option.odds),provider:String(option.provider),
            bookmaker:String(option.bookmaker),phase:String(option.phase),
            suspended:option.suspended===true||Number(option.suspended)===1,
            mapped_market:String(option.mapped_market),mapped_selection:String(option.mapped_selection),
            captured_at:String(option.captured_at),provider_polled_at:String(option.provider_polled_at),
            price_timestamp:String(option.price_timestamp),
            ...(option.source_quote_id?{source_quote_id:String(option.source_quote_id)}:{}),
            ...(option.record_kind?{record_kind:option.record_kind}:{}),
          })):[],
          decision_quote_odds:quote?Number(quote.odds):null,
          decision_quote_source:quote?String(quote.provider):null,
          decision_quote_bookmaker:quote?String(quote.bookmaker):null,
          decision_quote_id:quote?String(quote.id):null,
          decision_quote_captured_at:quote?String(quote.captured_at):null,
          decision_quote_provider_polled_at:quote?String(quote.provider_polled_at):null,
          decision_quote_price_timestamp:quote?String(quote.price_timestamp):null,
          decision_quote_phase:quote?String(quote.phase):null,
          decision_quote_suspended:quote?(quote.suspended===true||Number(quote.suspended)===1):null,
          decision_quote_source_url:quote&&String(quote.provider).toLowerCase()==="manual"
            ?(existingCoverage["odds_source_url"]??null):null,
          decision_quote_ev_percent:decisionQuoteMetrics.ev_percent,
          decision_quote_potential_return:verdict==="WYBRANY"?decisionQuoteMetrics.potential_return:null,
          decision_market_consensus_status:freshMarketConsensusSnapshot?"FRESH_COMPLETE":"UNAVAILABLE",
          decision_market_consensus_snapshot:freshMarketConsensusSnapshot
            ?{...freshMarketConsensusSnapshot,kickoff_at:match.kickoff_at}:null,
          xg_status:"UNAVAILABLE",shots_status:"UNAVAILABLE",lineups_status:"UNAVAILABLE",
          injuries_status:"UNAVAILABLE",stats_basis:"ZWERYFIKOWANE WYNIKI MECZÓW",
          market_consensus_snapshot:marketConsensusSnapshot?(frozen&&savedMarketConsensusSnapshot?{...marketConsensusSnapshot}:{...marketConsensusSnapshot,kickoff_at:match.kickoff_at}):null,
          market_consensus_usage:globalAnalysisOnly&&globalG3MarketBlend?.evidence.status==="APPLIED"&&pick.market!=="GOALS"?"USED_FOR_GLOBAL_G3_MODEL_BLEND_80":"SHADOW_ONLY_NOT_USED_FOR_DECISION",
          api_football_pro_forecast:existingCoverage["api_football_pro_forecast"]??apiFootballPredictionByFixture.get(String(match.external_id??""))??null,
          api_football_pro_forecast_usage:"SHADOW_ONLY_NOT_BLENDED",
        };
        const marketType=pick.market==="DOUBLE_CHANCE"?"DC":pick.market;
        const reusableUnpriced=shouldRefreshFrozenRejection||needsGlobalBlendUpgrade?frozen:
          findReusableUnpricedPrediction(previous,match.id,pick.market,pick.selection,scanModelVersion);
        const rationale=pick.probability==null?"Model nie wyliczył prognozy z powodu braku historii.":
          globalAnalysisOnly
            ?(globalG3MarketBlend?.evidence.status==="APPLIED"&&pick.market!=="GOALS"
              ?"GLOBAL G3 — 1X2/Double Chance: 20% Poisson + 80% świeży konsensus no-vig z "+globalG3MarketBlend.evidence.bookmaker_count+" bukmacherów; snapshot "+String(globalG3MarketBlend.evidence.captured_at??"")+" . "
              :"GLOBAL G3 — Poisson bez blendu rynku; brak kompletnego, świeżego i zsynchronizowanego konsensusu 1X2 od co najmniej dwóch tych samych bukmacherów. ")
              +"Historia chronologiczna tej samej drużyny i kraju. Wyniki zweryfikowane D1: gospodarze "+home.owner_verified_matches+", goście "+away.owner_verified_matches+"; wspólne archiwum GLOBAL: gospodarze "+home.archive_matches+", goście "+away.archive_matches+" (źródło modelowe, nie rozliczeniowe). Świeże kursy są niezależnie oceniane przez bramki kuponowe. Gospodarze: "+formLabel(home)+". Goście: "+formLabel(away)+"."
            :"Poisson z maksymalnie 80 wcześniejszych wyników na drużynę od 01.01.2025, z zachowaniem odcięcia chronologicznego. Historia łączy zweryfikowane wyniki D1 ze wspólnym archiwum sezonów europejskich. Gospodarze: "+formLabel(home)+". Goście: "+formLabel(away)+
              ((home.archive_matches+away.archive_matches)>0?". Dodatkowo wykorzystano wspólne archiwum sezonów europejskich: gospodarze "+home.archive_matches+", goście "+away.archive_matches+" meczów.":"")+
              ". Oczekiwane gole "+pick.expected_home_goals.toFixed(2)+":"+pick.expected_away_goals.toFixed(2)+
              ". xG, strzały, potwierdzone składy i kontuzje nie były dostępne w tym skanie.";
        const historicalPotentialReturn=!globalAnalysisOnly&&verdict==="WYBRANY"?historicalQuoteMetrics.potential_return:null;
        if(reusableUnpriced){
          // Refresh the existing pending rejection with this scan's latest
          // probability, history and decision. For a previously locked quote,
          // preserve the first price snapshot while recalculating the model decision.
          const reusableStore=reusableUnpriced.storage??"main";
          const reusableDb=reusableStore==="a"?env.PREDICTIONS_A:reusableStore==="b"?env.PREDICTIONS_B:db;
          if(reusableDb){
            lockStatements.push({
              store:reusableStore,
              statement:reusableDb.prepare(
                "UPDATE predictions SET model_version=?,probability=?,confidence=?,verdict=?,rationale=?,created_at=?,group_name='MODEL',odds=?,data_source=?,data_coverage=?,prediction_type=?,pick=?,selection_status=?,rejection_reason=?,scan_run_id=?,stake=?,potential_return=?,decision_status=?,source_class='MODEL' " +
                "WHERE id=? AND owner_id=? AND match_id=? AND model_version=? AND market=? AND selection=? " +
                "AND settlement_status='pending' AND verified=0 " +
                "AND UPPER(COALESCE(NULLIF(TRIM(verdict),''),'ODRZUCONY'))='ODRZUCONY' " +
                "AND COALESCE(rejection_reason,'')=? AND odds IS ?"
              ).bind(
                scanModelVersion,pick.probability,
                null,
                verdict,rationale,now,(frozen?Number(frozen.odds):quote?Number(quote.odds):null),globalAnalysisOnly?"D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA_G3_MARKET_80":"D1_VERIFIED_HISTORY_POISSON",JSON.stringify(coverageData),marketType,pick.selection,
                verdict,rejection,scanId,STAKE,historicalPotentialReturn,decisionStatus,
                reusableUnpriced.id,user.id,match.id,scanModelVersion,pick.market,pick.selection,String(reusableUnpriced.rejection_reason??""),reusableUnpriced.odds
              ),
            });
            if(globalAnalysisOnly)globalAnalysisForecastsUpdated++;
            else if(shouldRefreshFrozenRejection)refreshedLockedRejections++;
            else refreshedUnpricedPredictions++;
          }
        }else{
          statements.push(db.prepare(
            "INSERT INTO predictions (id,owner_id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,group_name,odds,settlement_status,verified,data_source,data_coverage,prediction_type,pick,selection_status,rejection_reason,result_status,scan_run_id,stake,potential_return,decision_status,source_class) " +
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,'MODEL',?,'pending',0,?,?,?,?,?,?,'pending',?,?,?,?,'MODEL')"
          ).bind(
            crypto.randomUUID(),user.id,match.id,scanModelVersion,pick.market,pick.selection,pick.probability,
            null,
            verdict,rationale,now,quote?Number(quote.odds):null,globalAnalysisOnly?"D1_VERIFIED_HISTORY_POISSON_GLOBAL_BETA_G3_MARKET_80":"D1_VERIFIED_HISTORY_POISSON",JSON.stringify(coverageData),marketType,pick.selection,
            verdict,rejection,scanId,STAKE,historicalPotentialReturn,decisionStatus
          ));
          if(globalAnalysisOnly)globalAnalysisForecastsCreated++;
        }
        if(!globalAnalysisOnly){
          if(verdict==="WYBRANY")approved++;else rejected++;
        }
      }
    }
    console.log("[d1-scan-model-cache]",{
      scan_id:scanId,scope:scanScope,fixtures:matches.length,model_input_computations:modelInputComputations,
      model_input_cache_hits:modelInputCacheHits,history_rows:history.length,
      predictions_prepared:statements.length,locked_predictions_prepared:lockStatements.length,
    });
    logScanStage("PERSIST_PREDICTIONS");
    for(const store of ["main","a","b"] as const){
      const batch=lockStatements.filter(item=>item.store===store).map(item=>item.statement);
      const target=store==="a"?env.PREDICTIONS_A:store==="b"?env.PREDICTIONS_B:db;
      if(batch.length&&target)await runD1StatementBatches(target,batch,{batchSize:40,pauseMs:75});
    }
    await runD1StatementBatches(db,statements,{batchSize:40,pauseMs:100});
    logScanStage("FINALIZE_SCAN_RUN");
    console.log("[d1-scan-predictions-ready]",{
      scan_id:scanId,scope:scanScope,fixtures_analyzed:fixturesAnalyzed,
      model_input_computations:modelInputComputations,model_input_cache_hits:modelInputCacheHits,
      history_rows:history.length,prediction_statements:statements.length,
      locked_prediction_statements:lockStatements.length,quotes:quoteCount,
    });
    const completed=new Date().toISOString();
    await db.prepare("UPDATE scan_runs SET completed_at=?,status='completed',matches_found=?,matches_count=?,notes=? WHERE id=? AND owner_id=?")
      .bind(completed,matches.length,matches.length,
         (globalAnalysisOnly
          ?"SCAN_MODE=GLOBAL_WITH_INDEPENDENT_COUPON_GATES; Mecze światowe: "+matches.length+"; mecze przedmeczowe: "+fixturesAnalyzed+"; rozpoczęte/zakończone/pominięte przedmeczowo: "+globalAnalysisFixturesNotPreMatch+"; prognozy modelu: "+modelMarketsEvaluated+"; wpisy utworzone: "+globalAnalysisForecastsCreated+"; wpisy zaktualizowane: "+globalAnalysisForecastsUpdated+"; mecze z historią: "+fixturesWithModelPicks+"; bez wystarczającej historii: "+fixturesWithoutHistory+"; świeże kursy: "+quoteCount+"; kursy stron: "+oddsPagesFetched+"/"+oddsPagesTotal+"; generator GLOBAL: zamknięty do zaliczenia G3/G4/G6; API-Football: "+apiStatus
          :"Mecze: "+matches.length+"; prognozy: "+statements.length+"; zatwierdzone: "+approved+"; odrzucone: "+rejected+"; świeże kursy: "+quoteCount+"; API-Football: "+apiStatus)+
        (apiDiagnostic?"; diagnoza: "+apiDiagnostic.code+" — "+apiDiagnostic.message:"")+
         (globalAnalysisOnly
           ?"; Open-Matchday: fixture z nazwanymi kursami="+openMatchdayOddsStats.fixtures_with_quotes
             +"; świeże kursy 1X2 zapisane="+openMatchdayOddsStats.quotes_saved
             +"; nieświeże/brak czasu="+openMatchdayOddsStats.stale_or_missing_quotes
             +"; odrzucone ceny="+openMatchdayOddsStats.rejected_quotes
             +(openMatchdayOddsStats.error?"; błąd importu="+openMatchdayOddsStats.error:"")
           :"")+
        (apiAccount?"; pakiet: "+String(apiAccount.plan??"nieznany")
          +"; subskrypcja aktywna: "+String(apiAccount.subscription_active)
          +"; zapytania dzienne pozostałe: "+String(apiAccount.requests_remaining??"n/d"):"")+
        +(oddsProviderStats?"; zapasowe kursy OddsPapi/wielu bukmacherów: "+oddsProviderStats.status
          +"; wydarzenia dostawcy: "+oddsProviderStats.provider_fixtures
          +"; dopasowane mecze: "+oddsProviderStats.matched_fixtures
          +"; sprawdzone mecze: "+oddsProviderStats.fixtures_queried
          +"; mecze z kursami: "+oddsProviderStats.fixtures_with_quotes
          +"; bukmacherzy w planie: "+oddsProviderStats.bookmakers_available
          +"; bukmacherzy z cenami: "+oddsProviderStats.bookmakers_with_quotes
          +"; nazwy: "+oddsProviderStats.bookmaker_names.join(", ")
          +"; pominięte limitem: "+oddsProviderStats.quota_skipped_fixtures
          +"; świeże kursy zapisane: "+oddsProviderStats.quotes_saved
          +"; ceny bez zmiany >6h przy aktywnym rynku: "+oddsProviderStats.older_price_change_timestamps
          +"; brak znaczników czasu: "+oddsProviderStats.missing_timestamps
          +"; zapytania dostawcy: "+oddsProviderStats.requests
          +(oddsProviderStats.error?"; błąd: "+oddsProviderStats.error:""):"")
        +(propLineProviderStats?"; PropLine Free: "+propLineProviderStats.status
          +"; ligi sprawdzone: "+propLineProviderStats.sports_checked
          +"; mecze dostawcy: "+propLineProviderStats.provider_fixtures
          +"; dopasowane mecze: "+propLineProviderStats.matched_fixtures
          +"; mecze z kursami: "+propLineProviderStats.fixtures_with_quotes
          +"; bukmacherzy: "+propLineProviderStats.bookmaker_names.join(", ")
          +"; zapisane kursy: "+propLineProviderStats.quotes_saved
          +"; zapytania: "+propLineProviderStats.requests
          +(propLineProviderStats.unsupported_scopes.length
            ?"; poza katalogiem PropLine: "+propLineProviderStats.unsupported_scopes.map(scope=>
              scope.country+" / "+scope.competition+" ("+
              (scope.reason==="competition_not_mapped"?"liga nieobsługiwana":"brak aktywnego klucza ligi")+
              ", mecze "+scope.fixture_count+")"
            ).join(", ")
            :"")
          +(propLineProviderStats.error?"; błąd: "+propLineProviderStats.error:""): "")
        +(apiFootballPredictionStats
          ?"; niezależne prognozy API-Football Pro: dostępne="+apiFootballPredictionStats.forecasts_available
            +"; bez danych="+apiFootballPredictionStats.no_data
            +"; zapytania="+apiFootballPredictionStats.requests_made
            +"; cache="+apiFootballPredictionStats.cache_hits
            +"; oczekujące="+apiFootballPredictionStats.fixtures_pending
          :"")
        +"; niezależne prognozy API-Football zapisane: "+providerForecastStatements.length
        +(globalAnalysisOnly
          ?"; rynki analizy modelowej: "+modelMarketsEvaluated+"; świeży kurs dla dokładnego rynku/selekcji: "+modelMarketsWithQuotes+"/"+modelMarketsEvaluated+"; bez świeżego kursu dla selekcji: "+modelMarketsWithoutFreshQuotes+"; raw EV >= +3%: "+modelMarketsRawEvAtLeast3Pct+"; raw EV < +3%: "+modelMarketsRawEvBelow3Pct+"; prognozy Beta utworzone: "+globalAnalysisForecastsCreated+"; prognozy Beta zaktualizowane: "+globalAnalysisForecastsUpdated+"; generator kuponów: zablokowany do przejścia G3/G4/G6"
          :"; prognozy odroczone do pełnych kursów: "+deferredUnpricedPredictions
            +"; prognozy ponownie użyte z zablokowanym kursem: "+lockedPredictionsReused
            +"; odrzucone prognozy bez zablokowanego kursu odświeżone: "+refreshedUnpricedPredictions
            +"; odrzucone prognozy z niezmiennym kursem ponownie ocenione: "+refreshedLockedRejections
            +"; rynki modelu z kursem: "+modelMarketsWithQuotes+"/"+modelMarketsEvaluated
            +"; wybrane kursy: Bwin="+bwinQuotesSelected
            +", pozostali belgijscy="+belgianAlternativeQuotesSelected
            +", pozostali bukmacherzy="+otherBookmakerFallbackQuotesSelected)
        +(historySync
          ?"; historia API-Football: drużyny zapytane="+historySync.teams_requested+"/"+historySync.teams_total+"; żądania API="+historySync.requests_made
            +"; budżet skanu="+historySync.request_budget
            +"; plan="+(historySync.account_plan??"nieznany")
            +"; limit dzienny="+(historySync.daily_quota_remaining==null?"brak":historySync.daily_quota_remaining)+"/"+(historySync.daily_quota_limit==null?"brak":historySync.daily_quota_limit)
            +"; limit minutowy pozostały="+(historySync.minute_quota_remaining==null?"nagłówek niedostępny":historySync.minute_quota_remaining)
            +"; tempo ms="+historySync.request_interval_ms
            +"; cache="+historySync.cached_teams
            +"; wyniki zapisane="+historySync.results_saved
            +"; teams_pending="+historySync.teams_pending
            +"; history_complete="+String(historySync.complete)
            +(historySync.skipped_reason?"; historia_powód="+historySync.skipped_reason:"")
          :"; uzupełnianie API-Football: niezamawiane")
        +(globalAnalysisOnly
          ?"; wspólne archiwum GLOBAL: kraje="+archivedHistory.countries_queried
            +"; wyszukane drużyny="+archivedHistory.search_terms
            +"; wiersze D1="+archivedHistory.fetched_rows
            +"; dodane="+mergedHistory.archive_rows_added
            +"; wykorzystane wyniki="+archiveHistoryMatchesUsed
            +"; mecze z historią="+fixturesWithModelPicks+"/"+fixturesAnalyzed
            +"; próg modelu="+GLOBAL_BETA_MIN_TEAM_HISTORY_MATCHES+" wyników/drużynę i "+GLOBAL_BETA_MIN_HISTORY_COVERAGE_PERCENT+"% pokrycia"
            +"; history_complete oznacza zakończone zapytania, nie pokrycie wszystkich meczów"
            +"; próbki braków="+withoutHistorySamples.slice(0,3).map(row=>row.country+"/"+row.competition+": "+row.home+" ("+row.home_history_matches+") / "+row.away+" ("+row.away_history_matches+")").join(" | ")
          :"")
        +(globalAnalysisOnly?"; kursy strony: POMINIĘTE":(browserMode||Boolean(env.API_FOOTBALL_KEY))?"; kursy strony: "+oddsPagesFetched+"/"+oddsPagesTotal+(oddsPaginationComplete?" (pełne)":" (częściowo)"):"")
        +(browserFixtureOddsProbes?"; sprawdzenia kursów po ID: próby="+browserFixtureOddsProbes.attempted
          +"; odpowiedzi="+browserFixtureOddsProbes.returned
          +"; puste="+browserFixtureOddsProbes.empty
          +"; z bukmacherami="+browserFixtureOddsProbes.bookmaker_rows
          +"; limit="+browserFixtureOddsProbes.skipped_quota
          +"; cooldown="+browserFixtureOddsProbes.skipped_cooldown
          +"; odłożone do końca paginacji="+browserFixtureOddsProbes.deferred_for_pagination
          +(browserFixtureOddsProbes.error?"; błąd="+browserFixtureOddsProbes.error.message:""):"")
        +(importDiagnostic?"; odpowiedź API: "+importDiagnostic.provider_fixtures
          +" pozycji; dopasowane mecze: "+importDiagnostic.matched_fixtures
          +"; dopasowane po ID: "+importDiagnostic.matched_by_fixture_id
          +"; dopasowane nazwy drużyn w tym samym kraju i lidze: "+importDiagnostic.team_names_matched
          +"; rozbieżność kraju/ligi: "+importDiagnostic.scope_mismatch_fixtures
          +"; różnica godzin: "+importDiagnostic.time_mismatch_fixtures
          +"; rozpoczęte/zakończone kursy: "+importDiagnostic.started_or_finished_fixtures
          +"; bukmacherzy z zaakceptowanymi kursami: "+importDiagnostic.bookmakers_with_quotes
          +"; mapowane kursy: "+importDiagnostic.mapped_quotes:"")+".",scanId,user.id).run();
    return jsonResponse({
      ok:true,scan_id:scanId,date:day,matches_found:matches.length,predictions_created:statements.length,
      approved,rejected,fresh_bookmaker_quotes:quoteCount,fresh_belgian_quotes:null,api_football_odds_imported:importDiagnostic?.imported??0,odds_provider_quotes_imported:oddsProviderStats?.quotes_saved??0,
      api_football_status:apiStatus,api_football_diagnostic:apiDiagnostic,api_football_transport:browserMode?"browser":"worker",
      scan_scope:tomorrowAnalysisOnly?"europe_tomorrow":scanScope,
      tomorrow_analysis_only:tomorrowAnalysisOnly,global_analysis_only:globalAnalysisOnly,
      api_football_prediction_stats:apiFootballPredictionStats,
      api_football_prediction_snapshots_saved:providerForecastStatements.length,
      api_football_fixture_source:globalAnalysisOnly?"API-Football Global Beta":hasCanonicalBrowserFixtures?(footyNomadFixtureError?"API-Football":"API-Football + FootyNomad"):"FootyNomad",
      footynomad_fixture_candidates:footyNomadFixtureCandidates,
      footynomad_fixtures_added:fixtureMerge.supplemental_added,
      footynomad_fixtures_duplicates:fixtureMerge.supplemental_duplicates,
      footynomad_fixture_error:footyNomadFixtureError?{message:footyNomadFixtureError}:null,
      daily_feed_fixture_candidates:feedCandidates.length,
      daily_feed_fixtures_added:feedMerge.supplemental_added,
      daily_feed_fixtures_duplicates:feedMerge.supplemental_duplicates,
      daily_feed_fixture_error:feedQuery.error?{message:feedQuery.error}:null,
      persisted_fixture_candidates:persistedCandidates.length,
      persisted_fixtures_added:persistedMerge.supplemental_added,
      persisted_fixtures_duplicates:persistedMerge.supplemental_duplicates,
      api_football_fixtures_total:Number(scanInput.api_football_fixtures_total??matches.length),
      api_football_fixtures_eligible:hasBrowserFixturePayload?Number(scanInput.api_football_fixtures_eligible??matches.length):matches.length,
      api_football_filter_diagnostics:hasBrowserFixturePayload&&scanInput.api_football_filter_diagnostics&&typeof scanInput.api_football_filter_diagnostics==="object"?scanInput.api_football_filter_diagnostics:null,
      api_football_odds_pages_fetched:oddsPagesFetched,api_football_odds_pages_total:oddsPagesTotal,
      api_football_odds_fixture_probes:browserFixtureOddsProbes,
      api_football_odds_complete:oddsPaginationComplete,
      ...(globalAnalysisOnly?{open_matchday_named_odds_import:openMatchdayOddsStats}:{}),
      api_football_account:apiAccount,
      ...(historySync?{history_sync:historySync}:{}),
      api_football_account_error:browserApiAccountError?{code:String(browserApiAccountError["code"]??"PROVIDER_ERROR"),message:String(browserApiAccountError["message"]??"Nie udało się odczytać statusu konta."),http_status:nullableApiNumber(browserApiAccountError["http_status"])}:null,
      api_football_bookmaker_queries:browserBookmakerQueries,
      api_football_odds_coverage:browserOddsCoverage,
      api_football_import_diagnostics:importDiagnostic,
      odds_provider:"OddsPapi",
      odds_provider_key_configured:oddsPapiKeyConfigured,
      odds_provider_status:oddsProviderStats?.status??(oddsPapiKeyConfigured?"not_configured":"no_key"),
      odds_provider_diagnostic:oddsProviderStats?.status==="provider_error"
        ?{code:"ODDSPAPI_PROVIDER_ERROR",message:String(oddsProviderStats.error??"Provider error")}
        :oddsProviderStats?.status==="imported"
          ?{code:"ODDSPAPI_MULTI_BOOKMAKER_QUOTES_IMPORTED",message:"OddsPapi returned "+oddsProviderStats.quotes_saved+" fresh prices from "+oddsProviderStats.bookmakers_with_quotes+" available bookmakers."}
          :oddsProviderStats?.status==="no_quotes"
            ?{code:"ODDSPAPI_NO_FRESH_MULTI_BOOKMAKER_QUOTES",message:"No fresh, supported pre-match odds were returned by the available OddsPapi bookmakers for the missing fixtures."}
            :!oddsPapiKeyConfigured
              ?{code:"ODDSPAPI_KEY_NOT_CONFIGURED",message:"Brak sekretu ODDSPAPI_API_KEY w Cloudflare. API-Football nadal pobiera kursy od innych dostępnych bukmacherów; OddsPapi uruchomi dodatkowy przegląd wielu bukmacherów po skonfigurowaniu sekretu."}
              :null,
      odds_provider_import_diagnostics:oddsProviderStats,
      locked_predictions_reused:lockedPredictionsReused,refreshed_unpriced_predictions:refreshedUnpricedPredictions,refreshed_locked_rejections:refreshedLockedRejections,deferred_unpriced_predictions:deferredUnpricedPredictions,
      model_markets_evaluated:modelMarketsEvaluated,model_markets_with_quotes:modelMarketsWithQuotes,
      global_analysis_markets:globalAnalysisOnly?modelMarketsEvaluated:undefined,
      global_analysis_markets_without_fresh_quotes:globalAnalysisOnly?modelMarketsWithoutFreshQuotes:undefined,
      global_analysis_markets_raw_ev_at_least_3pct:globalAnalysisOnly?modelMarketsRawEvAtLeast3Pct:undefined,
      global_analysis_markets_raw_ev_below_3pct:globalAnalysisOnly?modelMarketsRawEvBelow3Pct:undefined,
      global_analysis_forecasts_created:globalAnalysisOnly?globalAnalysisForecastsCreated:undefined,
      global_analysis_forecasts_updated:globalAnalysisOnly?globalAnalysisForecastsUpdated:undefined,
      global_analysis_fixtures_analyzed:globalAnalysisOnly?fixturesAnalyzed:undefined,
      global_analysis_fixtures_not_pre_match:globalAnalysisOnly?globalAnalysisFixturesNotPreMatch:undefined,
      global_analysis_fixtures_with_history:globalAnalysisOnly?fixturesWithModelPicks:undefined,
      global_analysis_fixtures_without_history:globalAnalysisOnly?fixturesWithoutHistory:undefined,
      global_analysis_country_history_coverage:globalAnalysisOnly?summarizeGlobalBetaCountryHistoryCoverage(globalBetaHistoryCoverageRows):undefined,
      odds_selection_policy:globalAnalysisOnly
        ?"GLOBAL_ALL_NAMED_BOOKMAKERS_HIGHEST_EV_NEUTRAL"
        :"BWIN_FIRST_BELGIAN_ALTERNATIVES_SECOND",
      selected_odds_by_bookmaker_tier:{bwin:bwinQuotesSelected,belgian_alternatives:belgianAlternativeQuotesSelected,other_fallback:otherBookmakerFallbackQuotesSelected},
      market_rejection_breakdown:marketRejectionBreakdown,
      fixture_coverage:{
        discovered:matches.length,analyzed:fixturesAnalyzed,not_pre_match:Math.max(0,matches.length-fixturesAnalyzed),
        with_model_picks:fixturesWithModelPicks,without_verified_history:fixturesWithoutHistory,
        with_fresh_quotes:fixturesWithQuotes,without_fresh_quotes:fixturesWithoutQuotes,
        without_history_samples:withoutHistorySamples,without_quote_samples:withoutQuoteSamples,
        european_coupon_history_gate:globalAnalysisOnly?undefined:{
          minimum_matches_per_team:MINIMUM_EUROPEAN_TEAM_HISTORY_MATCHES,
          minimum_coverage_percent:55,
          fixtures_ready:europeanFixturesWithCouponHistory,
          fixtures_blocked:europeanFixturesBelowCouponHistoryGate,
          blocked_samples:europeanHistoryGateSamples,
        },
        european_elo_shadow:globalAnalysisOnly?undefined:{
          model_id:"POISSON_730D_ELO_30_SHADOW",
          mode:"SHADOW_ONLY",
          blend_weight:EUROPEAN_ELO_SHADOW_BLEND_WEIGHT,
          fixtures_ready:europeanEloShadowFixturesReady,
          fixtures_unavailable:europeanEloShadowFixturesUnavailable,
          league_context_status:europeanEloLeagueHistoryReadStatus,
          league_ids_queried:europeanEloLeagueIdsQueried,
          league_history_rows_loaded:europeanEloLeagueHistoryRows.length,
          max_fixtures_per_league:EUROPEAN_ELO_SHADOW_MAX_FIXTURES_PER_LEAGUE,
          max_leagues_per_scan:EUROPEAN_ELO_SHADOW_MAX_LEAGUES_PER_SCAN,
          read_error:europeanEloLeagueHistoryReadError,
          unavailable_samples:europeanEloShadowUnavailableSamples,
        },
      },
       archive_history:{countries_queried:archivedHistory.countries_queried,search_terms:archivedHistory.search_terms,fixtures_read:archivedHistory.fetched_rows,fixtures_added:mergedHistory.archive_rows_added,duplicates_ignored:mergedHistory.duplicate_archive_rows_ignored,history_matches_used:archiveHistoryMatchesUsed,history_start_date:archivedHistory.history_start_date,max_matches_per_team:archivedHistory.max_matches_per_team,degraded_reason:archivedHistory.degraded_reason??null},
       stake_per_coupon:STAKE,history_source:globalAnalysisOnly?"D1 verified owner results + shared public GLOBAL results archive (OpenFootball + CC BY 4.0) · same team + same country; league and domestic cup history combined":"D1 verified match_results + shared European season archive",
      model:scanModelVersion,limitations:["xG","strzały","potwierdzone składy","kontuzje"],
    },201);
  }catch(error){
    const message=("D1_SCAN_ODDS_SHARD_OWNER_SYNC_2027-01-01_R1 | "+scanStage+" | "+
      (error instanceof Error?error.message:"UNKNOWN_SCAN_ERROR")).slice(0,350);
    await db.prepare("UPDATE scan_runs SET completed_at=?,status='failed',notes=? WHERE id=? AND owner_id=?")
      .bind(new Date().toISOString(),"Skan nieudany: "+message.slice(0,350),scanId,user.id).run().catch(()=>null);
    return jsonResponse({ok:false,error:"SCAN_FAILED",message},503);
  }
  } catch (error) {
    const diagnosticCode = classifyD1ApiFootballCooldownReadError(error);
    const diagnosticDetail = getSafeD1ApiFootballCooldownErrorDetail(error);
    const requestId = request.headers.get("cf-ray") ?? request.headers.get("x-request-id");
    console.error("[d1-scan] unhandled route failure", {
      diagnostic_code: diagnosticCode,
      diagnostic_detail: diagnosticDetail,
      request_id: requestId,
    });
    return jsonResponse({
      ok: false,
      error: "D1_SCAN_UNHANDLED",
      message: "Skan EUROPA został przerwany przez nieobsłużony błąd serwera. Żaden kupon nie został anulowany. Szczegóły diagnostyczne są dołączone do komunikatu.",
      diagnostic_stage: "handler_unhandled",
      diagnostic_code: diagnosticCode,
      diagnostic_hint: diagnosticDetail,
      request_id: requestId,
    }, 503);
  }
});