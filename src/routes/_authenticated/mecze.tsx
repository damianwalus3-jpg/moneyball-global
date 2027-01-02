import { createFileRoute, type ErrorComponentProps } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, RefreshCw, ScanLine, XCircle, AlertTriangle, Database, Activity } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { fmtOdds, fmtPct } from "@/lib/format";
import { getVerifiedD1MatchResult } from "@/lib/d1-match-result";
import { d1LatestScanRunQuery, liveD1MatchPageQuery, europeanArchiveStatusQuery } from "@/lib/queries";
import { runD1DailyScan, createD1AssistantShareLink, fetchD1ScanPreflight, fetchD1CouponPageData, fetchD1CouponGeneratorContext, fetchD1CouponBatchVerification, fetchD1CouponMarketCalibrationProfiles, fetchD1EuropeanOddsAudit, fetchD1EuropeanCouponBacktest, fetchD1GlobalModelValidation, runD1GlobalG3HistoricalOddsImport, runD1GlobalG3ApiFootballOddsHistoryImport, runD1GlobalG3OddsRelayHistoryImport, importD1GlobalG3ManualArchiveCsv, type D1GlobalG3HistoricalOddsImportResponse, type D1GlobalG3ApiFootballOddsHistoryResponse, type D1GlobalG3OddsRelayHistoryResponse, type D1G3ManualArchiveImportResponse, createD1CouponBatch, fetchD1GlobalGeneratorReadiness, startD1EuropeanArchive, runD1EuropeanArchiveBacktest, refreshD1EuropeanCouponEvidence, type D1EuropeanCouponEvidenceRefreshResult, type D1ScanResult, type D1ScanPreflightResult, type D1EuropeanArchiveBacktestResult, type D1CouponSelectionMetrics } from "@/lib/d1-api";
import { calibrateCouponLegProbability, getCouponCandidateDecisionProbability, COUPON_MARKET_CALIBRATION_POLICY, type CouponProbabilityDecision } from "@/lib/coupon-market-calibration";
import { calculateQuoteMetrics } from "@/lib/quote-metrics";
import { prepareVigarchiveG3Import, readVigarchiveCsvFile, type VigarchiveBookmaker, type VigarchiveImportSummary } from "@/lib/vigarchive-odds-import";
import { buildPredictionQuotePresentation } from "@/lib/prediction-quote-presentation";
import { assessCouponDecisionCandidateForScope } from "@/lib/coupon-decision-odds";
import { buildNoVigCouponMarketBenchmarks, couponMarketBenchmarkKey } from "@/lib/coupon-market-comparison";
import { calculateConservativeCouponRanking, compareConservativeCouponRankings } from "@/lib/coupon-candidate-ranking";
import { buildCouponOddsMovementAudit, type CouponOddsMovementAudit } from "@/lib/coupon-market-observation";
import { isActivePredictionVersion, isActiveCouponGenerationModelVersion, isCouponCandidateForFreshQuote, isGlobalCouponCandidateForFreshQuote, isCouponRejectionGroupSpecific, isEligibleEuropeanMatch, hasSufficientPredictionEvidence, isValidPick, buildSingleCouponBatchSeries, buildCouponBatchSeries, buildCouponBatch, buildJackpotCouponCandidatesForLiveQuotes, buildAutomaticCouponGenerationGroups, dailyCouponPackageRequestId, isCouponCandidateAvailable, couponCandidateMarketSelectionKey, europeanFixtureKey, europeanFixtureMarketSelectionKey, hasMinimumJackpotLegProbability } from "@/lib/domain";
import { buildEuropeanOutcomeCouponPlan } from "@/lib/european-outcome-coupon-plan";
import { EUROPEAN_HISTORY_ENRICHMENT_ENABLED_BY_DEFAULT, hasMinimumEuropeanTeamHistory } from "@/lib/european-history-policy";
import type { Prediction } from "@/lib/types";
import { brusselsDateKey, clearBrowserApiFootballKey, getBrowserApiFootballOddsContinuationState, readBrowserApiFootballKey, saveBrowserApiFootballKey, shouldRequestGlobalTeamHistory } from "@/lib/api-football-browser";
import { getRecentTeamMatches, getTeamFormMetrics } from "@/lib/match-form-display";
import { getCouponEffectiveBrusselsDay } from "@/lib/coupon-date-filter";
import { isFutureBrusselsKickoffWithinDays } from "@/lib/time";
import { GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS, canGenerateAutomaticCouponsAfterScan, isMoneyballMatchInScope, shouldKeepDailyScanClockActive, shouldRefreshEuropeanCouponEvidence, shouldRunGlobalDailyScan, shouldUseIndependentGlobalOdds } from "@/lib/daily-scan";
import { labelApiFootballFixtureFilterReason } from "@/lib/daily-fixture-diagnostics";

export const Route=createFileRoute("/_authenticated/mecze")({
 head:()=>({meta:[{title:"Mecze i prognozy — MONEYBALL GLOBAL 2.0"}]}),
 // All D1 requests are owned by the page's React Query hooks. The router must
 // never preload a network request just to navigate to this screen.
 component:Mecze,
 errorComponent:MeczeRouteError,
});

function MeczeRouteError({error,reset}:ErrorComponentProps){
 const message=error instanceof Error?error.message:String(error??"Nieznany błąd");
 return <div className="min-h-[60vh] flex items-center justify-center p-4">
  <div role="alert" className="surface-card w-full max-w-lg p-5 text-sm">
   <div className="font-semibold text-destructive">Nie udało się otworzyć zakładki Mecze.</div>
   <p className="mt-2 text-muted-foreground">Szczegóły błędu:</p>
   <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/40 p-3 text-xs">{message.slice(0,800)}</pre>
   <Button className="mt-3" size="sm" onClick={reset}>Spróbuj ponownie</Button>
  </div>
 </div>;
}
type R=Record<string,unknown>;
function val(v:unknown,fallback="—"){return v==null||v===""?fallback:String(v);}
function formatG3Metric(value:number|null|undefined,asPercent=false){
 if(value==null||!Number.isFinite(value))return "—";
 return asPercent?value.toFixed(1)+"%":value.toFixed(4);
}
function archiveErrorLabel(code:string|null|undefined){
 const labels:Record<string,string>={
  AUTHENTICATION_ERROR:"API-Football odrzuciło klucz serwera.",
  RATE_LIMIT:"API-Football zgłosiło limit lub blokadę ochronną.",
  PLAN_ACCESS:"Pakiet API-Football nie udostępnia tego endpointu.",
  INVALID_REQUEST:"Dostawca odrzucił parametry zapytania.",
  PROVIDER_UNAVAILABLE:"API-Football chwilowo nie odpowiada.",
  NETWORK_ERROR:"Worker nie połączył się z API-Football.",
  INVALID_RESPONSE:"API-Football zwróciło nieprawidłową odpowiedź.",
  PROVIDER_ERROR:"API-Football zwróciło nierozpoznany błąd.",
 };
 return code?labels[code]??("Błąd importu: "+code):"Brak kodu błędu.";
}
function num(v:unknown):number|null{const n=Number(v);return v==null||v===""||!Number.isFinite(n)?null:n;}
function when(v:unknown){if(!v)return"Godzina nieznana";const d=new Date(String(v));return Number.isNaN(d.getTime())?String(v):d.toLocaleString("pl-BE",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});}
function matchStatus(v:unknown){
 const key=String(v??"").toLowerCase();
 const labels:Record<string,string>={
  ns:"Zaplanowany",not_started:"Zaplanowany",scheduled:"Zaplanowany",
  live:"NA ŻYWO",inplay:"NA ŻYWO",in_progress:"NA ŻYWO",
  "1h":"1. połowa","2h":"2. połowa",ht:"Przerwa",et:"Dogrywka",p:"Rzuty karne",
  ft:"Zakończony",finished:"Zakończony",aet:"Po dogrywce",pen:"Po rzutach karnych",
  postponed:"Przełożony",cancelled:"Odwołany",abandoned:"Przerwany",
  suspended:"Wstrzymany",interrupted:"Przerwany",awarded:"Walkower",tbd:"Termin do ustalenia"
 };
 return labels[key]??val(v,"Status nieznany");
}
function matchStatusVariant(v:unknown):"success"|"warning"|"danger"|"secondary"|"outline"{
 const key=String(v??"").toLowerCase();
 if(["live","inplay","in_progress","1h","2h","ht","et","p"].includes(key))return "danger";
 if(["ft","finished","aet","pen"].includes(key))return "success";
 if(["postponed","cancelled","abandoned","suspended","interrupted"].includes(key))return "warning";
 if(["ns","not_started","scheduled","tbd"].includes(key))return "secondary";
 return "outline";
}
function pick(market:string,value:string){
 if(market==="1X2")return ({"1":"1 · gospodarze","X":"X · remis","2":"2 · goście"} as Record<string,string>)[value]??value;
 if(market==="DOUBLE_CHANCE")return ({"1X":"1X · gospodarze lub remis","X2":"X2 · remis lub goście","12":"12 · bez remisu"} as Record<string,string>)[value]??value;
 return ({BTTS_YES:"Obie strzelą · TAK",BTTS_NO:"Obie strzelą · NIE","OVER_1.5":"Powyżej 1,5 gola","UNDER_1.5":"Poniżej 1,5 gola","OVER_2.5":"Powyżej 2,5 gola","UNDER_2.5":"Poniżej 2,5 gola","OVER_3.5":"Powyżej 3,5 gola","UNDER_3.5":"Poniżej 3,5 gola"} as Record<string,string>)[value]??value;
}
function form(value:unknown){
 const x=value&&typeof value==="object"?value as R:{};
 return String(x["wins"]??0)+"W · "+String(x["draws"]??0)+"R · "+String(x["losses"]??0)+"P";
}
function averageLabel(value:unknown){
 const n=num(value);
 return n==null?"—":n.toFixed(2);
}
function recentResultLabel(result:string){
 return result==="W"?"Wygrana":result==="D"?"Remis":"Porażka";
}
type AutomaticCouponType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";
type CalibratedAutomaticCouponCandidate = Prediction & {
 fixture_key:string;
 raw_probability:number|null;
 calibration:CouponProbabilityDecision|null;
 selection_score?:number;
 market_fair_probability_percent?:number|null;
 market_edge_percentage_points?:number|null;
 conservative_probability_percent?:number;
 conservative_ev_percent?:number;
 raw_ev_percent?:number;
 market_bookmaker_snapshots?:number;
 disagreement_haircut_percentage_points?:number;
 ranking_bookmaker?:string;
};
type AutomaticCouponTypeDiagnostics = { evaluated:number; eligible:number; [reason:string]:number; };
type AutomaticCouponRankingAuditRow = {
 match_id:string;
 fixture_label:string;
 competition:string|null;
 kickoff_at:string|null;
 market:string;
 selection:string;
 model_probability_percent:number;
 calibrated_probability_percent?:number;
 market_fair_probability_percent:number|null;
 market_edge_percentage_points:number|null;
 market_bookmaker_snapshots:number;
 bookmaker:string|null;
 odds:number;
 raw_ev_percent:number;
 conservative_probability_percent:number;
 conservative_ev_percent:number;
 disagreement_haircut_percentage_points:number;
};
type AutomaticCouponPreviewLeg = {
 match_id:string;
 fixture_label:string;
 competition:string|null;
 market:string;
 selection:string;
 model_probability_percent:number;
 calibrated_probability_percent:number;
 bookmaker:string|null;
 odds:number;
 ev_percent:number;
};
type AutomaticCouponPreviewGroup = {
 coupon_type:AutomaticCouponType;
 legs:AutomaticCouponPreviewLeg[];
};
type AutomaticCouponDiagnostics = {
 gate_counts: Record<string, number>;
 selection_ranking:{
  method:"CONSERVATIVE_EV_V1";
  candidates_with_two_bookmakers:number;
  candidates_without_reliable_market:number;
  top_candidates:AutomaticCouponRankingAuditRow[];
 };
 preview_groups:AutomaticCouponPreviewGroup[];
 odds_movement:{status:"LOADED"|"UNAVAILABLE"|"NOT_LOADED";observation_count:number;movement_series_count:number;clv_qualified_count:number;top_movements:CouponOddsMovementAudit[];error_message?:string;};
 by_coupon_type: Record<AutomaticCouponType, AutomaticCouponTypeDiagnostics>;
 write_rejections: Record<string, number>;
 persisted_coupons: number;
 persisted_legs: number;
};
type AutomaticCouponReport = {
 created: string[];
 candidates: number;
 uniqueMatches: number;
 outcomes: string[];
 skippedAlreadyGenerated: boolean;
 diagnostics: AutomaticCouponDiagnostics;
};
type StoredAutomaticCouponReport = AutomaticCouponReport & {
 scope: "europe" | "global";
 date: string;
 generated_at: string;
 scan_run_id: string | null;
 preview_only?: boolean;
 evidence_refresh?: D1EuropeanCouponEvidenceRefreshResult;
 source_fingerprint?: string;
 error?: string;
};
type CouponPageSnapshot = Awaited<ReturnType<typeof fetchD1CouponPageData>>;

async function fetchAutomaticCouponContext(
 targetDate:string,
 scope:"europe"|"global",
):Promise<CouponPageSnapshot>{
 return scope==="europe"
  ?fetchD1CouponGeneratorContext(targetDate)
  :fetchD1CouponPageData();
}

const AUTOMATIC_COUPON_TARGETS = { MAIN: 3, MEGA: 2, JACKPOT: 1 } as const;
// Invalidate older same-day generator attempts after a coupon-policy code fix.
const EUROPE_COUPON_GENERATOR_REVISION = "EUROPA_AUTO_BOUNDED_GENERATOR_CONTEXT_V4_2027-01-02";
const AUTOMATIC_COUPON_REPORT_KEY = (scope:"europe"|"global",date:string)=>"moneyball.auto-coupon-report.v1:"+scope+":"+date;
const AUTOMATIC_COUPON_GATE_LABELS:Record<string,string>={
 predictions_in_scope:"Prognozy w zakresie",inactive_model:"Nieaktywny model",match_out_of_scope:"Poza zakresem / brak meczu",
 invalid_prediction_state:"Status lub decyzja prognozy",raw_probability:"P modelu ≤65% / brak P",
 insufficient_team_history:"Historia drużyny poniżej 10/10",insufficient_model_evidence:"Pokrycie modelu poniżej 55% / brak dowodów",
 kickoff_not_today:"Mecz nie jest zaplanowany dziś",invalid_market_selection:"Nieprawidłowy rynek lub selekcja",
 candidate_policy_recheck:"Dodatkowa kontrola kwalifikacji",calibrated_probability:"P po kalibracji ≤65%",
 already_used:"Duplikat lub typ użyty w kuponie",candidates_after_all_gates:"Kandydaci przed kontrolą kursu/EV",
};
const AUTOMATIC_COUPON_REASON_LABELS:Record<string,string>={
 evaluated:"Sprawdzone typy",eligible:"Kwalifikują się",ELIGIBLE:"Przeszły bramki kursu/EV",
 PROBABILITY_BELOW_THRESHOLD:"P po kalibracji ≤65%",JACKPOT_PROBABILITY_TOO_LOW:"JACKPOT: P poniżej 80%",
 NO_FRESH_DECISION_QUOTE:"Brak potwierdzonej obserwacji kursu sprzed meczu",MAIN_ODDS_BELOW_MINIMUM:"MAIN: kurs poniżej 1,40",
 EXPECTED_VALUE_TOO_LOW:"EV poniżej wymaganego progu",
};
function newAutomaticCouponDiagnostics():AutomaticCouponDiagnostics{
 const by_coupon_type={} as Record<AutomaticCouponType,AutomaticCouponTypeDiagnostics>;
 for(const type of ["MAIN","MEGA","JACKPOT","TADZIA"] as const)by_coupon_type[type]={evaluated:0,eligible:0};
 return {gate_counts:{},selection_ranking:{method:"CONSERVATIVE_EV_V1",candidates_with_two_bookmakers:0,candidates_without_reliable_market:0,top_candidates:[]},preview_groups:[],odds_movement:{status:"NOT_LOADED",observation_count:0,movement_series_count:0,clv_qualified_count:0,top_movements:[]},by_coupon_type,write_rejections:{},persisted_coupons:0,persisted_legs:0};
}
function automaticCouponDataFingerprint(page:CouponPageSnapshot,scope:"europe"|"global"){
 const isGlobal=(prediction:Prediction)=>{
  const coverage=prediction.data_coverage??{};
  return (coverage["global_analysis_only"]===true||String(coverage["global_analysis_only"]??"").toLowerCase()==="true")&&
   String(coverage["fixture_scope"]??"").toLowerCase()==="global"&&prediction.model_version.toUpperCase().includes("GLOBAL_BETA");
 };
 const predictions=page.predictions.filter(p=>isGlobal(p)===(scope==="global")).map(p=>[
  p.id,p.match_id,p.model_version,p.verdict,p.rejection_reason,p.probability,p.settlement_status,
  JSON.stringify(p.data_coverage??{}),p.decision_status,
 ]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const matches=page.matches.map(m=>[m.id,m.status,m.kickoff_at,m.country,m.competition,m.gender,m.source]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const scopeCoupons=page.coupons.filter(c=>{
  const isGlobalCoupon=String(c.name??"").startsWith("MONEYBALL AUTO GLOBAL ")||String(c.notes??"").includes("GLOBAL_COUPON_SCOPE_V1");
  return isGlobalCoupon===(scope==="global");
 });
 const scopeCouponIds=new Set(scopeCoupons.map(c=>c.id));
 const coupons=scopeCoupons.map(c=>[c.id,c.name,c.status,c.created_at,c.coupon_type]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const legs=page.legs.filter(l=>scopeCouponIds.has(l.coupon_id)).map(l=>[l.id,l.coupon_id,l.prediction_id,l.match_id,l.odds_quote_id]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 const generatorRevision=scope==="europe"?EUROPE_COUPON_GENERATOR_REVISION:"GLOBAL_UNCHANGED_V1";
 const serialized=JSON.stringify([scope,generatorRevision,predictions,matches,coupons,legs]);
 let hash=2166136261;
 for(let i=0;i<serialized.length;i++)hash=Math.imul(hash^serialized.charCodeAt(i),16777619)>>>0;
 return hash.toString(16).padStart(8,"0");
}

async function autoGenerateDailyCoupons(scanRunId:string|null,scope:"europe"|"global"="europe",bootstrapG6=false,pageOverride?:CouponPageSnapshot,targetDate=brusselsDateKey(new Date()),previewOnly=false):Promise<AutomaticCouponReport>{
 if(bootstrapG6&&scope!=="global")throw new Error("Kupon kontrolny G6 jest dostępny wyłącznie dla GLOBAL.");
 const page=pageOverride??await fetchAutomaticCouponContext(targetDate,scope);
 const diagnostics=newAutomaticCouponDiagnostics();
 if(scope==="europe"){
  try{
   const oddsAudit=await fetchD1EuropeanOddsAudit(targetDate);
   const movementAudit=buildCouponOddsMovementAudit(oddsAudit.observations);
   diagnostics.odds_movement={
    status:"LOADED",
    observation_count:oddsAudit.observation_count,
    movement_series_count:movementAudit.length,
    clv_qualified_count:movementAudit.filter(row=>row.clv_status==="QUALIFIED").length,
    top_movements:movementAudit.slice(0,5),
   };
  }catch(error){
   diagnostics.odds_movement={status:"UNAVAILABLE",observation_count:0,movement_series_count:0,clv_qualified_count:0,top_movements:[],error_message:error instanceof Error?error.message.slice(0,180):"UNKNOWN_AUDIT_READ_ERROR"};
  }
 }
 const todayKey=targetDate;
 const isGlobalPrediction=(prediction:Prediction)=>{
  const coverage=prediction.data_coverage??{};
  return (coverage["global_analysis_only"]===true||String(coverage["global_analysis_only"]??"").toLowerCase()==="true")&&
   String(coverage["fixture_scope"]??"").toLowerCase()==="global"&&
   prediction.model_version.toUpperCase().includes("GLOBAL_BETA");
 };
 const scopePredictions=page.predictions.filter(p=>isGlobalPrediction(p)===(scope==="global"));
 const marketBenchmarks=scope==="europe"
  ?buildNoVigCouponMarketBenchmarks(scopePredictions,Date.now())
  :new Map();
 const scopeCoupons=page.coupons.filter(c=>{
  const isGlobal=String(c.name??"").startsWith("MONEYBALL AUTO GLOBAL ")||String(c.notes??"").includes("GLOBAL_COUPON_SCOPE_V1");
  return isGlobal===(scope==="global");
 });
 const autoPrefix=scope==="global"?"MONEYBALL AUTO GLOBAL ":"MONEYBALL AUTO ";
 const hasAutomaticCouponName=(name:string,type:AutomaticCouponType)=>{
  if(name.startsWith(autoPrefix+type+" #"))return true;
  if(scope==="europe"&&type==="MEGA"&&name.startsWith("MONEYBALL AUTO MEGA MINI #"))return true;
  if(scope==="global"&&type==="MAIN"&&name.startsWith("MONEYBALL AUTO GLOBAL G6 BOOTSTRAP #"))return true;
  if(scope==="europe"&&name.startsWith("MONEYBALL AUTO EUROPA STATS "+type+" #"))return true;
  return type==="JACKPOT"&&name.startsWith(autoPrefix+"JACKPOT PRIME #");
 };
 const todaysAutoCoupons=scopeCoupons.filter(c=>
  (["MAIN","MEGA","JACKPOT","TADZIA"] as const).some(type=>hasAutomaticCouponName(String(c.name??""),type))&&
  getCouponEffectiveBrusselsDay(c)===todayKey
 );
 const existingCounts:Record<"MAIN"|"MEGA"|"JACKPOT",number>={MAIN:0,MEGA:0,JACKPOT:0};
 const existingTadziaCount=todaysAutoCoupons.filter(c=>hasAutomaticCouponName(String(c.name??""),"TADZIA")).length;
 for(const coupon of todaysAutoCoupons){
  const name=String(coupon.name??"");
  const type=(["MAIN","MEGA","JACKPOT"] as const).find(value=>hasAutomaticCouponName(name,value));
  if(type)existingCounts[type]+=1;
 }
 const overTarget=(Object.keys(AUTOMATIC_COUPON_TARGETS) as (keyof typeof AUTOMATIC_COUPON_TARGETS)[])
  .some(type=>existingCounts[type]>AUTOMATIC_COUPON_TARGETS[type]) || existingTadziaCount>1;
 if(overTarget)return {
  created:[],candidates:0,uniqueMatches:0,
  outcomes:["Wykryto więcej dziennych kuponów automatycznych niż zakłada pakiet. Nie dopisuję kolejnych stawek."],
  skippedAlreadyGenerated:true,diagnostics,
 };
 const missingCounts=bootstrapG6
  ?{main:1,mega:0,jackpot:0 as 0|1}
  :{
    main:AUTOMATIC_COUPON_TARGETS.MAIN-existingCounts.MAIN,
    mega:AUTOMATIC_COUPON_TARGETS.MEGA-existingCounts.MEGA,
    jackpot:(AUTOMATIC_COUPON_TARGETS.JACKPOT-existingCounts.JACKPOT) as 0|1,
   };
 if(!bootstrapG6&&missingCounts.main===0&&missingCounts.mega===0&&missingCounts.jackpot===0&&existingTadziaCount===1)return {
  created:[],candidates:0,uniqueMatches:0,
  outcomes:["Pełny pakiet 3 MAIN, 2 MEGA, 1 JACKPOT PRIME i 1 Kupony Tadzia został już zapisany dzisiaj."],
  skippedAlreadyGenerated:true,diagnostics,
 };

 // Ranking uses the same owner-scoped calibration profiles as the coupon writer.
 // If history cannot be loaded, the generation attempt fails closed instead of
 // silently reverting to raw overconfident probabilities.
 const calibrationProfiles=await fetchD1CouponMarketCalibrationProfiles(scope);

 const todaysAutoCouponIds=new Set(todaysAutoCoupons.map(c=>c.id));
 const scopeCouponIds=new Set(scopeCoupons.map(c=>c.id));
 const now=Date.now();
 const matchById=new Map(page.matches.map(m=>[m.id,m]));
 const fixtureKeyByMatchId=new Map(page.matches.map(match=>[match.id,(scope==="global"?"GLOBAL|":"EUROPE|")+europeanFixtureKey(match)]));
 const alreadyUsedTodayPickKeys=new Set(page.legs
  .filter(l=>todaysAutoCouponIds.has(l.coupon_id))
  .map(l=>{
   const fixtureKey=l.match_id?fixtureKeyByMatchId.get(l.match_id):null;
   return fixtureKey?europeanFixtureMarketSelectionKey(fixtureKey,l.prediction_type,l.pick):null;
  })
  .filter((key):key is string=>!!key));
 const activePickKeys=new Set(page.legs
  .filter(l=>scopeCouponIds.has(l.coupon_id)&&scopeCoupons.some(c=>c.id===l.coupon_id&&["pending","open","in_play"].includes(String(c.status??"").toLowerCase())))
  .map(l=>{
   const fixtureKey=l.match_id?fixtureKeyByMatchId.get(l.match_id):null;
   return fixtureKey?europeanFixtureMarketSelectionKey(fixtureKey,l.prediction_type,l.pick):null;
  })
  .filter((key):key is string=>!!key));
 const alreadyUsedTodayFixtureKeys=new Set(page.legs
  .filter(l=>todaysAutoCouponIds.has(l.coupon_id))
  .map(l=>l.match_id?fixtureKeyByMatchId.get(l.match_id):null)
  .filter((key):key is string=>!!key));
 const activeFixtureKeys=new Set(page.legs
  .filter(l=>scopeCouponIds.has(l.coupon_id)&&scopeCoupons.some(c=>c.id===l.coupon_id&&["pending","open","in_play"].includes(String(c.status??"").toLowerCase())))
  .map(l=>l.match_id?fixtureKeyByMatchId.get(l.match_id):null)
  .filter((key):key is string=>!!key));
 // Prediction.odds is the immutable first-confirmed quote retained for audit.
 // Do not require a second, fresh provider poll: the completed scan can already
 // carry the last confirmed prematch observation for this exact market/selection.
 // The scope-aware selector applies EUROPA's historical-prematch validity checks,
 // and the server writer re-reads the immutable observation before saving.
 let candidates:CalibratedAutomaticCouponCandidate[];
 if(scope==="europe"){
  diagnostics.gate_counts["predictions_in_scope"]=scopePredictions.length;
  let remaining=scopePredictions;
  const filterStage=(rows:Prediction[],predicate:(prediction:Prediction)=>boolean,gate:string)=>{
   const kept=rows.filter(predicate);
   diagnostics.gate_counts[gate]=(diagnostics.gate_counts[gate]??0)+(rows.length-kept.length);
   return kept;
  };
  remaining=filterStage(remaining,p=>isActiveCouponGenerationModelVersion(p.model_version,scope),"inactive_model");
  remaining=filterStage(remaining,p=>{
   const match=matchById.get(p.match_id);
   return Boolean(match&&isEligibleEuropeanMatch(match));
  },"match_out_of_scope");
  remaining=filterStage(remaining,p=>p.settlement_status==="pending"&&(p.verdict==="WYBRANY"||p.verdict==="ODRZUCONY"),"invalid_prediction_state");
  remaining=filterStage(remaining,p=>p.probability!=null&&Number.isFinite(Number(p.probability))&&Number(p.probability)>65&&Number(p.probability)<=100,"raw_probability");
  remaining=filterStage(remaining,p=>hasMinimumEuropeanTeamHistory(
   p.data_coverage?.["home_history_matches"],p.data_coverage?.["away_history_matches"],
  ),"insufficient_team_history");
  remaining=filterStage(remaining,p=>hasSufficientPredictionEvidence(p),"insufficient_model_evidence");
  remaining=filterStage(remaining,p=>{
   const match=matchById.get(p.match_id);
   return Boolean(match&&String(match.status??"").toLowerCase()==="scheduled"&&match.kickoff_at&&
    Number.isFinite(Date.parse(match.kickoff_at))&&Date.parse(match.kickoff_at)>now&&brusselsDateKey(new Date(match.kickoff_at))===todayKey);
  },"kickoff_not_today");
  remaining=filterStage(remaining,p=>p.selection!=="—"&&isValidPick(p.market,p.selection),"invalid_market_selection");
  remaining=filterStage(remaining,p=>isCouponCandidateForFreshQuote(p,matchById.get(p.match_id),now),"candidate_policy_recheck");
  const calibrated=remaining.map(p=>{
   const calibration=p.model_version.startsWith("MONEYBALL D1 POISSON 1.0")
    ?calibrateCouponLegProbability(Number(p.probability),p.market,p.selection,calibrationProfiles,matchById.get(p.match_id)?.competition)
    :null;
   const effectiveProbability=calibration?.effective_probability??Number(p.probability);
   return {...p,probability:effectiveProbability,raw_probability:p.probability,calibration,fixture_key:fixtureKeyByMatchId.get(p.match_id)??p.match_id};
  });
  const afterCalibration=calibrated.filter(p=>Number(p.probability)>65);
  diagnostics.gate_counts["calibrated_probability"]=calibrated.length-afterCalibration.length;
  const afterDuplicates=afterCalibration.filter(p=>
   !activePickKeys.has(couponCandidateMarketSelectionKey(p))&&!alreadyUsedTodayPickKeys.has(couponCandidateMarketSelectionKey(p))
  );
  diagnostics.gate_counts["already_used"]=afterCalibration.length-afterDuplicates.length;
  const afterFixtureReservations=afterDuplicates.filter(p=>
   !activeFixtureKeys.has(p.fixture_key??"")&&!alreadyUsedTodayFixtureKeys.has(p.fixture_key??"")
  );
  diagnostics.gate_counts["already_used_fixture"]=afterDuplicates.length-afterFixtureReservations.length;
  candidates=afterFixtureReservations as CalibratedAutomaticCouponCandidate[];
 }else{
  candidates=(scopePredictions
   .filter(p=>isActiveCouponGenerationModelVersion(p.model_version,scope))
   .filter(p=>isGlobalCouponCandidateForFreshQuote(p,matchById.get(p.match_id),now))
   .filter(p=>isFutureBrusselsKickoffWithinDays(matchById.get(p.match_id)?.kickoff_at,now))
   .map(p=>{
    const calibration=p.model_version.startsWith("MONEYBALL D1 POISSON 1.0")?calibrateCouponLegProbability(Number(p.probability),p.market,p.selection,calibrationProfiles,undefined,"LEGACY"):null;
    const effectiveProbability=calibration?.effective_probability??Number(p.probability);
    return {...p,probability:effectiveProbability,raw_probability:p.probability,calibration,fixture_key:fixtureKeyByMatchId.get(p.match_id)??p.match_id};
   })
   .filter(p=>Number(p.probability)>65)
   .filter(p=>!activePickKeys.has(couponCandidateMarketSelectionKey(p))&&!alreadyUsedTodayPickKeys.has(couponCandidateMarketSelectionKey(p)))
   ) as CalibratedAutomaticCouponCandidate[];
 }
 diagnostics.gate_counts["candidates_after_all_gates"]=candidates.length;
 const couponTypes:AutomaticCouponType[]=["MAIN","MEGA","JACKPOT","TADZIA"];
 for(const type of couponTypes){
  const summary=diagnostics.by_coupon_type[type];
  summary.evaluated=candidates.length;
  for(const candidate of candidates){
   const decisionProbability=getCouponCandidateDecisionProbability(candidate.probability,candidate.calibration);
   const candidateMatch=matchById.get(candidate.match_id);
   const assessment=assessCouponDecisionCandidateForScope({...candidate,kickoff_at:candidateMatch?.kickoff_at??null},decisionProbability,type,now,scope);
   const reason=assessment.reason;
   summary[reason]=(summary[reason]??0)+1;
   if(assessment.eligible)summary.eligible+=1;
  }
 }
 const uniqueMatches=new Set(candidates.map(p=>p.fixture_key)).size;
 // This is a quote-free supply check only. Never preflight against Prediction.odds:
 // those are immutable historical prices. The exact decision snapshot (fresh or
 // last confirmed prematch) is checked consistently by the scope-aware preflight
 // and revalidated against immutable D1 evidence by the coupon writer.
 // Do not block the entire daily package when the full target of 12 fixtures is unavailable.
 // Each complete coupon group is built and saved independently below.

 const created:string[]=[];
 const outcomes:string[]=[];
 const normalCreatedByType:Record<AutomaticCouponType,number>={MAIN:0,MEGA:0,JACKPOT:0,TADZIA:0};

 // Outcome-only statistical coupons now keep qualified EUROPA picks without waiting for odds.
 const rejectedMatchIds=new Set<string>();
 // Rejections caused by a coupon-type-only rule are isolated to that group.
 // A MAIN price below 1.40 may still qualify for MEGA; JACKPOT-only P/EV
 // failures may still qualify for the standard +3% MEGA gate.
 const rejectedPredictionIds=new Set<string>();
 const rejectedPredictionIdsByGroup=new Map<AutomaticCouponType,Set<string>>();
 // EUROPA reserves a whole fixture across the entire daily package.
 // GLOBAL retains the established exact market/selection reuse policy.
 const used=new Set<string>([...activePickKeys,...alreadyUsedTodayPickKeys,...(scope==="europe"?[...activeFixtureKeys,...alreadyUsedTodayFixtureKeys]:[])]);
 const rejectedFixtureKeys=new Set<string>();
 const rankingSeenKeys=new Set<string>();
 const available=(type:AutomaticCouponType)=>{
  const rejectedForGroup=rejectedPredictionIdsByGroup.get(type)??new Set<string>();
  return candidates.flatMap(p=>{
   // Candidate construction already applied the prior-only calibration once.
   // Reuse that exact decision for quote/EV checks instead of hair-cutting it again.
   const decisionProbability=getCouponCandidateDecisionProbability(
    p.probability,
    p.calibration,
   );
   const candidateMatch=matchById.get(p.match_id);
   const assessment=assessCouponDecisionCandidateForScope({...p,kickoff_at:scope==="europe"?(candidateMatch?.kickoff_at??null):null},decisionProbability,type,now,scope);
   if(!assessment.eligible||!assessment.quote)return [];
   // Rank both scopes by calibrated probability against the exact confirmed decision quote.
   // EUROPA can apply its historical no-vig market benchmark; GLOBAL uses no
   // synthetic consensus or disagreement haircut when no verified benchmark exists.
   const benchmark=scope==="europe"?marketBenchmarks.get(couponMarketBenchmarkKey(p.match_id,p.market,p.selection)):undefined;
   const ranking=calculateConservativeCouponRanking({
    modelProbabilityPercent:decisionProbability,
    odds:Number(assessment.quote.odds),
    marketBenchmark:benchmark,
   });
   const rankingKey=p.match_id+"|"+p.market+"|"+p.selection;
   if(scope==="europe"&&!rankingSeenKeys.has(rankingKey)){
    rankingSeenKeys.add(rankingKey);
    if(ranking.market_bookmaker_snapshots>=2)diagnostics.selection_ranking.candidates_with_two_bookmakers++;
    else diagnostics.selection_ranking.candidates_without_reliable_market++;
   }
   const row:AutomaticCouponRankingAuditRow={
    match_id:p.match_id,
    fixture_label:candidateMatch?String(candidateMatch.home_team)+" – "+String(candidateMatch.away_team):p.match_id,
    competition:candidateMatch?.competition??null,
    kickoff_at:candidateMatch?.kickoff_at??null,
    market:String(p.market),
    selection:String(p.selection),
    model_probability_percent:Number(p.raw_probability??p.probability??0),
    calibrated_probability_percent:decisionProbability,
    market_fair_probability_percent:ranking.market_fair_probability_percent,
    market_edge_percentage_points:ranking.market_edge_percentage_points,
    market_bookmaker_snapshots:ranking.market_bookmaker_snapshots,
    bookmaker:assessment.quote.bookmaker,
    odds:Number(assessment.quote.odds),
    raw_ev_percent:ranking.raw_ev_percent,
    conservative_probability_percent:ranking.conservative_probability_percent,
    conservative_ev_percent:ranking.conservative_ev_percent,
    disagreement_haircut_percentage_points:ranking.disagreement_haircut_percentage_points,
   };
   const audit=diagnostics.selection_ranking.top_candidates;
   const existing=audit.findIndex(item=>item.match_id===row.match_id&&item.market===row.market&&item.selection===row.selection);
   if(existing>=0)audit.splice(existing,1);
   audit.push(row);
   audit.sort((a,b)=>b.conservative_ev_percent-a.conservative_ev_percent||b.model_probability_percent-a.model_probability_percent);
   if(audit.length>5)audit.length=5;
   return [{
    ...p,
    selection_score:ranking.selection_score,
    market_fair_probability_percent:ranking.market_fair_probability_percent,
    market_edge_percentage_points:ranking.market_edge_percentage_points,
    conservative_probability_percent:ranking.conservative_probability_percent,
    conservative_ev_percent:ranking.conservative_ev_percent,
    raw_ev_percent:ranking.raw_ev_percent,
    market_bookmaker_snapshots:ranking.market_bookmaker_snapshots,
    disagreement_haircut_percentage_points:ranking.disagreement_haircut_percentage_points,
    ...(type==="JACKPOT"?{probability:decisionProbability}:{}),
    odds:assessment.quote.odds,
    coupon_ev_percent:assessment.ev_percent,
    coupon_decision_quote_id:assessment.quote.id,
    ranking_bookmaker:assessment.quote.bookmaker,
   }];
  }).filter(p=>
   !rejectedFixtureKeys.has(p.fixture_key)&&
   !rejectedForGroup.has(p.id)&&
   isCouponCandidateAvailable(p,used,rejectedPredictionIds,rejectedMatchIds)
  ).sort(compareConservativeCouponRankings);
 };
 const selectGroup=(type:AutomaticCouponType,pool:CalibratedAutomaticCouponCandidate[],count:number,jackpotMinimumLegs=3):CalibratedAutomaticCouponCandidate[][]=>{
  if(count===0)return [];
  if(type==="MAIN")return buildSingleCouponBatchSeries(pool,count);
  if(type==="MEGA")return buildCouponBatchSeries(pool,count);
  if(type==="TADZIA"){
   const seenFixtureKeys=new Set<string>();
   const uniqueFixtures=pool.filter(candidate=>{
    const key="fixture_key" in candidate&&typeof candidate.fixture_key==="string"?candidate.fixture_key:candidate.match_id;
    if(seenFixtureKeys.has(key))return false;
    seenFixtureKeys.add(key);
    return true;
   });
   return buildCouponBatch(uniqueFixtures,1);
  }
  const jackpot=buildJackpotCouponCandidatesForLiveQuotes(pool,jackpotMinimumLegs);
  return jackpot.length?[jackpot]:[];
 };
 // Allocate the stricter, higher-confidence JACKPOT before MEGA uses
 // the remaining fixtures. If JACKPOT fails, no fixture is reserved and
 // MEGA can still use the remaining qualifying candidates.
 const groups=bootstrapG6
  ?[{type:"MAIN" as const,count:1}]
  :buildAutomaticCouponGenerationGroups({
    main:missingCounts.main,
    jackpot:missingCounts.jackpot,
    mega:missingCounts.mega,
    tadzia:existingTadziaCount===0?1:0,
   });
 let fatalError=false;
 for(const group of groups){
  if(group.count===0)continue;
  let targetCount=group.count;
  let jackpotMinimumLegs=3;
  const qualifiedPool=available(group.type);
  const qualifiedUniqueFixtures=new Set(qualifiedPool.map(p=>p.fixture_key)).size;

  let batches=selectGroup(group.type,qualifiedPool,targetCount,jackpotMinimumLegs);
  let partialMegaFallback=false;
  if(batches.length===0&&group.type==="MEGA"&&qualifiedPool.length>0){
   // If no complete three-leg MEGA can be formed, preserve the user's
   // partial-fill requirement with up to two independently validated singles.
   // Each still passes calibrated P>65%, exact same-scan fresh quote and EV>=+3%.
   const bestByFixture=new Map<string,typeof qualifiedPool[number]>();
   for(const candidate of qualifiedPool){
    const current=bestByFixture.get(candidate.fixture_key);
    if(!current||
      Number(candidate.selection_score??candidate.coupon_ev_percent)>Number(current.selection_score??current.coupon_ev_percent)||
      (Number(candidate.selection_score??candidate.coupon_ev_percent)===Number(current.selection_score??current.coupon_ev_percent)&&Number(candidate.probability)>Number(current.probability))){
     bestByFixture.set(candidate.fixture_key,candidate);
    }
   }
   const partialCandidates=[...bestByFixture.values()]
    .sort((a,b)=>Number(b.selection_score??b.coupon_ev_percent)-Number(a.selection_score??a.coupon_ev_percent)||Number(b.probability)-Number(a.probability))
    .slice(0,Math.min(2,targetCount));
   if(partialCandidates.length){
    batches=partialCandidates.map(candidate=>[candidate]);
    targetCount=batches.length;
    partialMegaFallback=true;
    outcomes.push("MEGA MINI: brak kompletnych zestawów po 3 różne mecze; zapisuję "+batches.length+" oddzielnych kuponów jednokrotnych. Każdy zachowuje P>65%, EV>=+3% i ostatni potwierdzony kurs przedmeczowy.");
   }
  }
  if(batches.length===0){
   const reason=group.type==="JACKPOT"
    ?"brak 3 różnych zdarzeń z P po kalibracji >=80%, potwierdzoną obserwacją prematch i EV>=+5%"
    :group.type==="TADZIA"
     ?"brak 3 dodatkowych, unikalnych zdarzeń z potwierdzoną obserwacją prematch i EV>=+5%"
     :group.type==="MEGA"
      ?"brak żadnego pojedynczego typu spełniającego P>65%, potwierdzony kurs prematch i EV>=+3%"
      :"brak pojedynczych typów z potwierdzoną obserwacją prematch, EV>=+3% i kursem>=1,40";
   outcomes.push(group.type+": pominięto — "+reason+"; spełniające progi: "+qualifiedPool.length+" typów / "+qualifiedUniqueFixtures+" unikalnych meczów. Pozostałe typy nadal będą sprawdzane.");
   continue;
  }
  if(batches.length<targetCount){
   outcomes.push(group.type+": dostępne tylko "+batches.length+" z "+targetCount+" brakujących kuponów; zapisuję wszystkie kompletne.");
   targetCount=batches.length;
  }
  const sequenceStart=group.type==="TADZIA"?existingTadziaCount:existingCounts[group.type];
  if(previewOnly){
   // Use the exact same calibrated candidate pool, fresh-quote checks,
   // type-specific selection builders and cross-group reservations as the
   // real writer. This branch never calls the D1 coupon API.
   for(const batch of batches){
    diagnostics.preview_groups.push({
     coupon_type:group.type,
     legs:batch.map(prediction=>{
      const match=matchById.get(prediction.match_id);
      return {
       match_id:prediction.match_id,
       fixture_label:match?String(match.home_team)+" – "+String(match.away_team):prediction.match_id,
       competition:match?.competition??null,
       market:String(prediction.market),
       selection:String(prediction.selection),
       model_probability_percent:Number(prediction.raw_probability??prediction.probability??0),
       calibrated_probability_percent:Number(prediction.conservative_probability_percent??prediction.probability??0),
       bookmaker:prediction.ranking_bookmaker??null,
       odds:Number(prediction.odds??0),
       ev_percent:Number(prediction.conservative_ev_percent??prediction.selection_score??0),
      };
     }),
    });
    for(const prediction of batch){
     used.add(couponCandidateMarketSelectionKey(prediction));
     if(scope==="europe")used.add(prediction.fixture_key??prediction.match_id);
    }
   }
   outcomes.push(group.type+": podgląd "+batches.length+" kupon(ów), "+batches.reduce((total,batch)=>total+batch.length,0)+" typów; żaden kupon ani wpis portfela nie został zapisany.");
   continue;
  }
  let saved=false;
  let lastRetryReason="";
  for(let attempt=0;attempt<20&&batches.length===targetCount;attempt++){
   try{
    const groupNotes=partialMegaFallback
     ?"MEGA_PARTIAL_SINGLE_V1 · częściowy kupon jednokrotny · P>65%, EV>=+3%, ostatnia potwierdzona obserwacja prematch"
     :group.type==="JACKPOT"
      ?"JACKPOT_PRIME_V1 · dokładnie 3 różne mecze · P po kalibracji >=80%, EV każdej nogi >=+5%, AKO 2,80–3,00"
      :group.type==="TADZIA"
       ?"Autorski wybór · dokładnie 3 mecze · EV minimum +5% na każdej nodze"
       :group.type==="MAIN"
        ?"MAIN_SINGLE_1_40_V1 · "+targetCount+" pojedyncze kupony · kurs każdej nogi minimum 1,40"
        :group.type;
    const response=await createD1CouponBatch(batches,{
     requestId:bootstrapG6
      ?dailyCouponPackageRequestId(todayKey,"MAIN",99,"global")
      :dailyCouponPackageRequestId(todayKey,group.type,sequenceStart,scope),
     namePrefix:bootstrapG6
      ?"MONEYBALL AUTO GLOBAL G6 BOOTSTRAP"
      :scope==="global"?"MONEYBALL AUTO GLOBAL "+(group.type==="JACKPOT"?"JACKPOT PRIME":group.type):"MONEYBALL AUTO "+(partialMegaFallback?"MEGA MINI":group.type==="JACKPOT"?"JACKPOT PRIME":group.type),
     nameStartNumber:sequenceStart+1,
     couponType:group.type,
     scanRunId,
     stake:5,
     targetLegs:partialMegaFallback||group.type==="MAIN"?1:3,
     scanScope:scope,
     targetDate:targetDate,
     bootstrapG6,
     notes:bootstrapG6
      ?"GLOBAL_G6_BOOTSTRAP_V1 · jeden kupon MAIN o jednej nodze za 5 €; utworzony wyłącznie po G3 PASS i G4 PASS; zwykły generator czeka na G6 PASS."
      :partialMegaFallback
      ?"MEGA_MINI_V1 · "+targetCount+" osobne kupony jednokrotne. P>65%, EV>=+3% po kalibracji, ostatni potwierdzony kurs przedmeczowy. Nie jest to pełny kupon MEGA 3-leg."
      :group.type==="TADZIA"
       ?"Kupony Tadzia · 3 różne mecze · P>65%, EV>=+5% dla każdej nogi · ostatnie potwierdzone kursy przedmeczowe."
       :group.type==="JACKPOT"
       ?"Automatyczny pakiet dzienny · "+groupNotes+" · potwierdzona obserwacja prematch; bukmacher mógł od tego czasu zmienić lub wycofać cenę."
       :"Automatyczny pakiet dzienny · "+groupNotes+" · P>65%, EV>=+3%, potwierdzona obserwacja prematch.",
    });
    if(response.couponIds.length!==batches.length||response.couponIds.some(id=>!id)){
     throw new Error("D1_WRITE_RECEIPT_MISMATCH: serwer nie zwrócił identyfikatora dla każdego zapisywanego kuponu.");
    }
    const persistedPage=await fetchD1CouponBatchVerification(response.couponIds);
    const persisted= response.couponIds.every((couponId,index)=>{
     const coupon=persistedPage.coupons.find(row=>row.id===couponId);
     const expectedBatch=batches[index];
     if(!coupon||!expectedBatch)return false;
     const actualLegs=persistedPage.legs.filter(leg=>leg.coupon_id===couponId);
     const expectedIds=expectedBatch.map(prediction=>prediction.id).sort();
     const actualIds=actualLegs.map(leg=>leg.prediction_id).sort();
     return actualLegs.length===expectedIds.length&&expectedIds.every((id,legIndex)=>id===actualIds[legIndex]);
    });
    if(!persisted){
     throw new Error("D1_PERSISTENCE_NOT_CONFIRMED: kupon lub jego nogi nie są jeszcze widoczne w odczycie bazy D1.");
    }
    diagnostics.persisted_coupons+=response.couponIds.length;
    diagnostics.persisted_legs+=batches.reduce((total,batch)=>total+batch.length,0);
    created.push(group.type+"="+response.created);
    for(const prediction of batches.flat()){
     used.add(couponCandidateMarketSelectionKey(prediction));
     if(scope==="europe")used.add(prediction.fixture_key??prediction.match_id);
     // EUROPA reserves the entire fixture across MAIN/MEGA/JACKPOT/TADZIA;
     // GLOBAL keeps its existing exact-market/selection reservation policy.
    }
    normalCreatedByType[group.type]+=response.created;
    outcomes.push((bootstrapG6?"G6 BOOTSTRAP · ":"")+group.type+": zapisano "+response.created+" kupon(ów), stawka 5 € za kupon.");
    saved=true;
    break;
   }catch(error){
    const message=error instanceof Error?error.message:String(error);
    const code=["MATCH_NOT_ELIGIBLE","DUPLICATE_EUROPEAN_MATCH","DUPLICATE_MARKET_PICK","MATCH_REPEATED_IN_COUPON_BATCH","PREDICTION_NOT_ELIGIBLE","EXPECTED_VALUE_TOO_LOW","ODDS_NOT_FRESH_OR_NOT_CONFIRMED","ODDS_NOT_CURRENT","JACKPOT_ODDS_TOO_LOW","JACKPOT_ODDS_TOO_HIGH","MAIN_ODDS_BELOW_MINIMUM","JACKPOT_PROBABILITY_TOO_LOW","CALIBRATION_ADJUSTED_PROBABILITY_TOO_LOW"].find(value=>message.includes(value));
    if(!code){
     const writeCode=message.match(/^([A-Z0-9_]+)/)?.[1]??"UNCLASSIFIED_WRITE_ERROR";
     diagnostics.write_rejections[writeCode]=(diagnostics.write_rejections[writeCode]??0)+1;
     diagnostics.write_rejections["RETRY_REQUIRED"]=1;
     outcomes.push(group.type+": błąd zapisu: "+message);
     fatalError=true;
     break;
    }
    diagnostics.write_rejections[code]=(diagnostics.write_rejections[code]??0)+1;
    if(code==="JACKPOT_ODDS_TOO_LOW"&&group.type==="JACKPOT"){
     // JACKPOT PRIME is exactly three legs. Do not dilute the selection by
     // adding fixtures solely to force AKO into the target band.
     outcomes.push("JACKPOT PRIME: trzy najlepsze typy nie osiągają AKO 2,80 na potwierdzonych obserwacjach prematch. Kupon pominięty bez dokładania czwartego meczu.");
     batches=[];
     targetCount=0;
     break;
    }
    const rejectedMatch=message.match(/match_id=([a-f0-9-]+)/i)?.[1];
    const rejectedPrediction=message.match(/prediction_id=([a-f0-9-]+)/i)?.[1];
    const affected=code==="MATCH_NOT_ELIGIBLE"
     ?candidates.find(p=>rejectedMatch&&p.match_id===rejectedMatch)
     :rejectedPrediction
      ?candidates.find(p=>p.id===rejectedPrediction)
      :candidates.find(p=>rejectedMatch&&p.match_id===rejectedMatch);
    if(!affected){
     outcomes.push(group.type+": serwer odrzucił typ bez rozpoznawalnego identyfikatora: "+message);
     fatalError=true;
     break;
    }
    // Quote/EV/prediction failures apply to one market selection, not every
    // alternative forecast for the same fixture. Match-scope rejection is kept
    // for kickoff, competition or fixture-status failures.
    if(code==="MATCH_NOT_ELIGIBLE"||code==="DUPLICATE_EUROPEAN_MATCH"||!rejectedPrediction){
     rejectedMatchIds.add(affected.match_id);
     const rejectedFixtureKey=fixtureKeyByMatchId.get(affected.match_id);
     if(rejectedFixtureKey){
      rejectedMatchIds.add(rejectedFixtureKey);
      rejectedFixtureKeys.add(rejectedFixtureKey);
     }
    }else if(isCouponRejectionGroupSpecific(group.type,code)){
     const rejectedForGroup=rejectedPredictionIdsByGroup.get(group.type)??new Set<string>();
     rejectedForGroup.add(affected.id);
     rejectedPredictionIdsByGroup.set(group.type,rejectedForGroup);
    }else{
     rejectedPredictionIds.add(affected.id);
    }
    const reason=message.match(/match_reason=([A-Z_]+)/i)?.[1];
    lastRetryReason=code+(reason?" / "+reason:"")+" / "+affected.match_id;
    batches=selectGroup(group.type,available(group.type),targetCount,jackpotMinimumLegs);
    if(batches.length<targetCount){
     if(batches.length===0){
      targetCount=0;
      break;
     }
     outcomes.push(group.type+": po odrzuceniu nieprawidłowego typu pozostało "+batches.length+" kompletnych kuponów z "+targetCount+" — zapisuję dostępne.");
     targetCount=batches.length;
    }
   }
  }
  if(!saved&&!fatalError){
   outcomes.push(group.type+": pominięto po wyczerpaniu bezpiecznych zamienników"+(lastRetryReason?" (ostatnie odrzucenie: "+lastRetryReason+")":"")+". Sprawdzam następny rodzaj kuponu.");
  }
  if(fatalError)break;
 }

 // Fill the same four native EUROPA coupon types from the calibrated candidate pool
 // when a genuine fresh price is unavailable. These PAPER records are visible in
 // MAIN / JACKPOT PRIME / MEGA / TADZIA, but never claim odds, EV or a cash stake.
 if(scope==="europe"&&targetDate===todayKey&&!previewOnly&&!fatalError){
  const targets={
   main:Math.max(0,AUTOMATIC_COUPON_TARGETS.MAIN-existingCounts.MAIN-normalCreatedByType.MAIN),
   jackpot:Math.max(0,AUTOMATIC_COUPON_TARGETS.JACKPOT-existingCounts.JACKPOT-normalCreatedByType.JACKPOT),
   mega:Math.max(0,AUTOMATIC_COUPON_TARGETS.MEGA-existingCounts.MEGA-normalCreatedByType.MEGA),
   tadzia:Math.max(0,1-existingTadziaCount-normalCreatedByType.TADZIA),
  };
  const eligibleForFallback=candidates
   .filter(p=>!used.has(p.fixture_key??p.match_id))
   .map(p=>({
    ...p,
    probability:getCouponCandidateDecisionProbability(p.probability,p.calibration),
   }));
  const outcomePlan=buildEuropeanOutcomeCouponPlan({
   candidates:eligibleForFallback,
   targets,
   reservedFixtureKeys:used,
  });
  const resultTypeName=(type:AutomaticCouponType)=>
   type==="JACKPOT"?"JACKPOT PRIME":type;
  for(const group of outcomePlan){
   try{
    const previousCount=group.type==="TADZIA"
     ?existingTadziaCount+normalCreatedByType.TADZIA
     :existingCounts[group.type]+normalCreatedByType[group.type];
    const response=await createD1CouponBatch(group.batches,{
     requestId:dailyCouponPackageRequestId(targetDate,group.type,97,"europe"),
     namePrefix:"MONEYBALL AUTO "+resultTypeName(group.type),
     nameStartNumber:previousCount+1,
     couponType:group.type,
     scanRunId,
     stake:0,
     targetLegs:group.targetLegs,
     scanScope:"europe",
     targetDate,
     outcomeOnly:true,
     notes:"EUROPA_NATIVE_TYPE_NO_PRICE_V1 · "+resultTypeName(group.type)+" · brak potwierdzonego kursu; bez EV, stawki i wypłaty. Typ śledzony wyłącznie według zweryfikowanego wyniku meczu.",
    });
    if(response.couponIds.length!==group.batches.length||response.couponIds.some(id=>!id)){
     throw new Error("OUTCOME_ONLY_WRITE_RECEIPT_MISMATCH");
    }
    const persistedPage=await fetchD1CouponBatchVerification(response.couponIds);
    const persisted=response.couponIds.every((couponId,index)=>{
     const coupon=persistedPage.coupons.find(row=>row.id===couponId);
     const expected=group.batches[index];
     if(!coupon||!expected||String(coupon.source_class??"").toUpperCase()!=="PAPER"||
        coupon.stake!=null||coupon.combined_odds!=null||coupon.potential_return!=null)return false;
     const actual=persistedPage.legs.filter(leg=>leg.coupon_id===couponId);
     const expectedIds=expected.map(p=>p.id).sort();
     const actualIds=actual.map(leg=>leg.prediction_id).sort();
     return actual.length===expectedIds.length&&
      expectedIds.every((id,legIndex)=>id===actualIds[legIndex])&&
      actual.every(leg=>leg.odds==null);
    });
    if(!persisted)throw new Error("OUTCOME_ONLY_PERSISTENCE_NOT_CONFIRMED");
    diagnostics.persisted_coupons+=response.couponIds.length;
    diagnostics.persisted_legs+=group.batches.reduce((n,batch)=>n+batch.length,0);
    created.push(group.type+"_NO_PRICE="+response.created);
    for(const prediction of group.batches.flat()){
     used.add(couponCandidateMarketSelectionKey(prediction));
     used.add(prediction.fixture_key??prediction.match_id);
    }
    outcomes.push(resultTypeName(group.type)+": zapisano "+response.created+
     " kupon(ów) w standardowej sekcji "+resultTypeName(group.type)+
     "; bez potwierdzonego kursu i bez stawki, rozliczenie po rzeczywistym wyniku.");
   }catch(error){
    const message=error instanceof Error?error.message:String(error);
    const code=message.match(/^([A-Z0-9_]+)/)?.[1]??"OUTCOME_ONLY_WRITE_FAILED";
    diagnostics.write_rejections[code]=(diagnostics.write_rejections[code]??0)+1;
    // Keep every coupon family independent: one failed group must not prevent
    // attempts for the other native app types.
    outcomes.push(resultTypeName(group.type)+": nie udało się potwierdzić zapisu ("+message+"). Pozostałe rodzaje kuponów są nadal przetwarzane.");
   }
  }
  if(outcomePlan.length===0&&Object.values(targets).some(count=>count>0)){
   const jackpotNeedsThree=targets.jackpot>0&&eligibleForFallback.filter(p=>hasMinimumJackpotLegProbability(p.probability)).length<3;
   outcomes.push("Brak pełnych, unikalnych zestawów dla pozostałych kuponów. "+
    (jackpotNeedsThree?"JACKPOT wymaga trzech typów z P po kalibracji ≥80%. ":"")+
    "Nie obniżono wymagań historii ani modelu i nie utworzono fikcyjnych kursów.");
  }
 }
 return {created,candidates:candidates.length,uniqueMatches,outcomes,skippedAlreadyGenerated:false,diagnostics};
}

function nextBrusselsDayKey(day:string):string{
 const year=Number(day.slice(0,4));
 const month=Number(day.slice(5,7));
 const date=Number(day.slice(8,10));
 return new Date(Date.UTC(year,month-1,date+1)).toISOString().slice(0,10);
}

function Mecze(){
 const [scanScope,setScanScope]=useState<"europe"|"global">("europe");
 const [analysisDayMode,setAnalysisDayMode]=useState<"today"|"tomorrow">("today");
 const [quotaClock,setQuotaClock]=useState(()=>Date.now());
 const today=brusselsDateKey(new Date(quotaClock));
 const tomorrow=nextBrusselsDayKey(today);
 const selectedScanDate=analysisDayMode==="tomorrow"?tomorrow:today;
 const providerOddsScope=scanScope==="global"?"global":analysisDayMode==="tomorrow"?"europe_tomorrow":"europe";
 const query=useQuery({...liveD1MatchPageQuery(selectedScanDate,scanScope==="global"?"global":providerOddsScope),staleTime:60_000,refetchOnWindowFocus:false,refetchOnReconnect:false,refetchInterval:15*60_000}),client=useQueryClient();
 const marketCalibrationQuery=useQuery({
  queryKey:["d1-coupon-market-calibration",scanScope],
  queryFn:()=>fetchD1CouponMarketCalibrationProfiles(scanScope),
  enabled:Boolean(query.data?.predictions?.length),
  // EUROPA calibration changes only when verified matches settle. The
  // coupon writer reloads its authoritative profile before every generation.
  // Leave the GLOBAL refresh cadence unchanged.
  staleTime:scanScope==="europe"?15*60_000:5*60_000,
  refetchOnWindowFocus:true,
 });
 const latestScanQuery=useQuery({...d1LatestScanRunQuery(selectedScanDate,providerOddsScope),staleTime:30_000,refetchOnMount:true,refetchOnWindowFocus:false,refetchOnReconnect:false,refetchInterval:5*60_000});
 const archiveQuery=useQuery(europeanArchiveStatusQuery());
 const archiveStart=useMutation({
  mutationFn:(retryFailed:boolean)=>startD1EuropeanArchive(retryFailed),
  onSuccess:async(result)=>{
   toast.success("Archiwum sezonów dodane do kolejki: "+result.range_start+"–"+result.range_end+".");
   await client.invalidateQueries({queryKey:["european-archive-status"]});
  },
  onError:(error:Error)=>toast.error("Nie udało się uruchomić archiwum: "+error.message),
 });
 const archiveCatalog=Array.isArray(archiveQuery.data?.catalog)?archiveQuery.data.catalog:[];
 const archiveErrors=Array.isArray(archiveQuery.data?.errors)?archiveQuery.data.errors:[];
 const hasArchiveErrors=archiveCatalog.some(item=>item.status==="error")||
  archiveErrors.some(item=>item.archive_source==="API-Football");
 const archiveBacktest=useMutation({
  mutationFn:runD1EuropeanArchiveBacktest,
  onSuccess:(result:D1EuropeanArchiveBacktestResult)=>{
   const fallbackLabel=result.history_read_fallback_batches
    ? " · użyto bezpiecznego odczytu per mecz ("+result.history_read_fallback_batches+" partii)"
    : "";
   toast.success(result.status==="completed"
    ?"Backtest zakończony: "+result.target_fixtures+" meczów · wspólna próba "+result.paired.fixtures+"."+fallbackLabel
    :"Backtest uruchomiony, ale archiwum nie dostarczyło jeszcze wystarczającej próby."+fallbackLabel);
  },
  onError:(error:Error)=>toast.error("Nie udało się wykonać backtestu: "+error.message),
 });
 const oddsContinuation=getBrowserApiFootballOddsContinuationState(selectedScanDate,quotaClock,providerOddsScope);
 useEffect(()=>{
  // Today's EUROPA page needs a live clock to resume a stale "started" scan
  // after its existing ten-minute lease and to honor the 30-minute refresh.
  // GLOBAL retains its active-page clock; tomorrow only ticks for pending odds.
  if(!shouldKeepDailyScanClockActive({
   scope:scanScope,
   dayMode:analysisDayMode,
   oddsContinuationPending:oddsContinuation.pending,
  }))return;
  const interval=window.setInterval(()=>setQuotaClock(Date.now()),
    oddsContinuation.blockedReason==="MINUTE_LIMIT"?5_000:60_000);
  return()=>window.clearInterval(interval);
 },[oddsContinuation.pending,oddsContinuation.blockedReason,scanScope,analysisDayMode]);
 const autoGlobalScanAttemptedSlot=useRef<string|null>(null);
 const autoCouponAttemptedData=useRef<Map<string,string>>(new Map());
 const autoCouponFailedEvidenceRetrySkipped=useRef<Set<string>>(new Set());
 const autoCouponEvidenceRefreshAttemptedAt=useRef<number>(0);
 const autoCouponInFlight=useRef(false);
 const [couponGenerationReport,setCouponGenerationReport]=useState<StoredAutomaticCouponReport|null>(null);
 const [europeChronologicalBacktest,setEuropeChronologicalBacktest]=useState<Awaited<ReturnType<typeof fetchD1EuropeanCouponBacktest>>|null>(null);
 const [europeChronologicalBacktestBusy,setEuropeChronologicalBacktestBusy]=useState(false);
 async function runEuropeanChronologicalBacktest(){
  if(europeChronologicalBacktestBusy)return;
  setEuropeChronologicalBacktestBusy(true);
  try{
   const result=await fetchD1EuropeanCouponBacktest();
   setEuropeChronologicalBacktest(result);
   if(result.result.status==="COMPLETE"){
    toast.success("Test chronologiczny zakończony. Walidacja i holdout są rozdzielone czasowo.");
   }else{
    toast.info("Za mało niezależnych dni z danymi EUROPA, aby zbudować poprawny holdout. Niczego nie szacuję.");
   }
  }catch(error){
   toast.error("Nie udało się wykonać testu chronologicznego: "+(error instanceof Error?error.message:"błąd serwera"));
  }finally{
   setEuropeChronologicalBacktestBusy(false);
  }
 }
 const autoGlobalG3ApiFootballAttemptedSlot=useRef<string|null>(null);
 const autoGlobalG3OddsRelayAttemptedSlot=useRef<string|null>(null);
 const [apiKeyInput,setApiKeyInput]=useState("");
 const [apiKeySaved,setApiKeySaved]=useState(false);
 const [globalHistoryEnabled,setGlobalHistoryEnabled]=useState(true);
 const [europeHistoryEnabled,setEuropeHistoryEnabled]=useState(EUROPEAN_HISTORY_ENRICHMENT_ENABLED_BY_DEFAULT);
 const [globalValidationRequested,setGlobalValidationRequested]=useState(false);
 const [globalG3HistoryImportProgress,setGlobalG3HistoryImportProgress]=useState<D1GlobalG3HistoricalOddsImportResponse|null>(null);
 const [globalG3HistoryImportBusy,setGlobalG3HistoryImportBusy]=useState(false);
 const [globalG3ApiFootballImportProgress,setGlobalG3ApiFootballImportProgress]=useState<D1GlobalG3ApiFootballOddsHistoryResponse|null>(null);
 const [globalG3ApiFootballImportBusy,setGlobalG3ApiFootballImportBusy]=useState(false);
 const [globalG3OddsRelayImportProgress,setGlobalG3OddsRelayImportProgress]=useState<D1GlobalG3OddsRelayHistoryResponse|null>(null);
 const [globalG3OddsRelayImportBusy,setGlobalG3OddsRelayImportBusy]=useState(false);
 const [g3CsvFiles,setG3CsvFiles]=useState<File[]>([]);
 const [g3CsvProvider,setG3CsvProvider]=useState("");
 const [g3CsvBookmaker,setG3CsvBookmaker]=useState("");
 const [g3CsvSourceUrl,setG3CsvSourceUrl]=useState("");
 const [g3CsvSourceCountry,setG3CsvSourceCountry]=useState("");
 const [g3CsvSourceCompetition,setG3CsvSourceCompetition]=useState("");
 const [g3CsvTimeKind,setG3CsvTimeKind]=useState<"timestamped"|"closing_before_kickoff">("closing_before_kickoff");
 const [g3CsvClosingConfirmed,setG3CsvClosingConfirmed]=useState(false);
 const [g3CsvImportBusy,setG3CsvImportBusy]=useState(false);
 const [g3CsvImportProgress,setG3CsvImportProgress]=useState("");
 const [g3CsvImportResult,setG3CsvImportResult]=useState<D1G3ManualArchiveImportResponse|null>(null);
 const [vigarchiveMatchesFile,setVigarchiveMatchesFile]=useState<File|null>(null);
 const [vigarchiveOddsFiles,setVigarchiveOddsFiles]=useState<File[]>([]);
 const [vigarchiveBookmaker,setVigarchiveBookmaker]=useState<VigarchiveBookmaker>("Pinnacle");
 const [vigarchiveImportBusy,setVigarchiveImportBusy]=useState(false);
 const [vigarchiveImportProgress,setVigarchiveImportProgress]=useState("");
 const [vigarchiveImportSummary,setVigarchiveImportSummary]=useState<VigarchiveImportSummary|null>(null);
 const [vigarchiveImportResult,setVigarchiveImportResult]=useState<D1G3ManualArchiveImportResponse|null>(null);
 const globalValidationQuery=useQuery({
  queryKey:["d1-global-model-validation"],
  queryFn:fetchD1GlobalModelValidation,
  enabled:scanScope==="global"&&globalValidationRequested,
  staleTime:5*60_000,
  gcTime:10*60_000,
  // This owner-scoped report reads bounded archive and odds batches.
  // Do not run it just by entering GLOBAL or on focus/reconnect; the user
  // explicitly requests it with the G3 button. Active reports still refresh
  // after a completed scan through the existing query invalidation.
  refetchOnWindowFocus:false,
  refetchOnReconnect:false, });
 const [globalGeneratorReadiness,setGlobalGeneratorReadiness]=useState<Awaited<ReturnType<typeof fetchD1GlobalGeneratorReadiness>>|null>(null);
 const globalG3=globalValidationQuery.data?.report??null;
 const globalG3GateLabel=globalG3?.gate==="PASS"
  ?"ZALICZONA"
  :globalG3?.gate==="BLOCKED_INSUFFICIENT_OWNER_HISTORY"
   ?"ZA MAŁO HISTORII / PRÓBEK"
   :globalG3?.gate==="BLOCKED_MARKET_COMPARISON_UNAVAILABLE"
    ?"BRAK PRÓBY HISTORYCZNYCH KURSÓW"
    :globalG3
     ?"MODEL / METRYKI WYMAGAJĄ POPRAWY"
     :"BRAK RAPORTU";

 async function runGlobalG3HistoricalOddsImport(){
  if(globalG3HistoryImportBusy)return;
  setGlobalG3HistoryImportBusy(true);
  try{
   let progress=await runD1GlobalG3HistoricalOddsImport("status");
   setGlobalG3HistoryImportProgress(progress);
   if(!progress.key_configured){
    toast.error("Brakuje sekretu ODDSPAPI_API_KEY w Cloudflare Worker. Dodaj go w Workers → moneyball-global → Settings → Variables and Secrets → Add Secret.");
    return;
   }
   if(progress.phase==="not_started"||progress.status==="invalid_state"||progress.status==="failed"){
    progress=await runD1GlobalG3HistoricalOddsImport("initialize");
    setGlobalG3HistoryImportProgress(progress);
   }
   // One bounded import step per tap. A single step can use up to 18
   // historical calls; the Worker cron safely resumes the saved cursor.
   if(progress.phase!=="complete"){
    progress=await runD1GlobalG3HistoricalOddsImport("step");
    setGlobalG3HistoryImportProgress(progress);
   }
   if(progress.phase==="complete"){
    await globalValidationQuery.refetch();
    if(progress.quotes_saved>0){
     toast.success("Import archiwalny zakończony: "+progress.quotes_saved+" historycznych cen 1/X/2 zapisanych do ODDS. Raport G3 odświeżony.");
    }else{
     toast.info("Importer zakończył przeszukiwanie, ale nie znalazł kompletnych tripletów 1/X/2 dla celów walidacji/holdoutu. G3 pozostaje zablokowane.");
    }
   }else{
    toast.info("Import jest zapisany i można go wznowić. Postęp: "+progress.historical_fixtures_queried+"/"+progress.historical_fixtures_total+" meczów.");
   }
  }catch(error){
   toast.error("Import historycznych kursów nie powiódł się: "+(error instanceof Error?error.message:"błąd serwera")+". Postęp został zachowany; uruchom wznowienie.");
  }finally{
   setGlobalG3HistoryImportBusy(false);
  }
 }

 async function runGlobalG3ApiFootballRecentHistoryImport(){
  if(globalG3ApiFootballImportBusy)return;
  setGlobalG3ApiFootballImportBusy(true);
  try{
   let progress=await runD1GlobalG3ApiFootballOddsHistoryImport("status");
   setGlobalG3ApiFootballImportProgress(progress);
   if(!progress.key_configured){
    toast.error("Zapisz klucz API-Football na tym urządzeniu albo skonfiguruj sekret w Cloudflare Workerze.");
    return;
   }
   if(progress.status==="complete"||(progress.targets_total>0&&progress.targets_pending===0))return;
   progress=await runD1GlobalG3ApiFootballOddsHistoryImport("step");
   setGlobalG3ApiFootballImportProgress(progress);
   await globalValidationQuery.refetch();
   if((progress.quotes_saved_this_step??0)>0){
    toast.success("API-Football Pro: zapisano "+progress.quotes_saved_this_step+" historycznych cen 1/X/2 z rzeczywistym timestampem update"+(progress.browser_transport==="device_direct"?" przez bezpośrednie łącze telefonu":"")+". Raport G3 odświeżony.");
   }else if(progress.browser_error){
    toast.info("Bezpośredni importer API-Football: "+progress.browser_error+". Zachowałem zapisany postęp i nie ponawiam żądania w tej samej partii.");
   }else if(progress.status==="complete"){
    toast.info("API-Football sprawdziło ostatnie 7 dni; nie znalazło dodatkowych kwalifikujących się kursów dla tej próby G3.");
   }else{
    toast.info("Import API-Football zapisany. Przetworzono "+progress.targets_processed+"/"+progress.targets_total+" meczów; następny krok wykona harmonogram.");
   }
  }catch(error){
   toast.error("Import API-Football nie powiódł się: "+(error instanceof Error?error.message:"błąd serwera")+". Postęp został zachowany i importer wznowi pracę automatycznie.");
  }finally{
   setGlobalG3ApiFootballImportBusy(false);
  }
 }

 async function runGlobalG3OddsRelayHistoryImport(){
  if(globalG3OddsRelayImportBusy)return;
  setGlobalG3OddsRelayImportBusy(true);
  try{
   let progress=await runD1GlobalG3OddsRelayHistoryImport("status");
   setGlobalG3OddsRelayImportProgress(progress);
   if(!progress.key_configured){
    toast.error("Worker nie widzi sekretu ODDSRELAY_API_KEY w środowisku Production.");
    return;
   }
   if(progress.phase!=="complete"){
    progress=await runD1GlobalG3OddsRelayHistoryImport("advance");
    setGlobalG3OddsRelayImportProgress(progress);
   }
   await globalValidationQuery.refetch();
   if(progress.phase==="complete"&&progress.jobs_total===0){
    toast.info("Bezpłatne wykrywanie OddsRelay nie znalazło dokładnych par meczów i sport_key dla tej próby. Nie pobrano kolejnych płatnych stron. Rozpoznano "+(progress.discovery_events_seen??0)+" wydarzeń; powiązano "+(progress.discovery_target_links??0)+" celów. G3 pozostaje zablokowane.");
   }else if(progress.phase==="complete"){
    toast.success("OddsRelay zakończył archiwum: "+(progress.quotes_saved_total??0)+" kursów · "+(progress.complete_bookmaker_triplets??0)+" kompletnych tripletów 1/X/2. Odświeżam bramki GLOBAL.");
    if((progress.quotes_saved_total??0)>0)void runGlobalGeneratorFlow(null);
   }else if(progress.status==="busy"||progress.last_step_reason==="IMPORT_ALREADY_RUNNING"){
    toast.info("Import OddsRelay jest już wykonywany przez harmonogram lub inną kartę. Nie wysłałem równoległego zapytania.");
   }else if(progress.last_step_reason==="TOKEN_RESERVE_PROTECTED"){
    toast.info("OddsRelay zatrzymał pobieranie przy bezpiecznej rezerwie tokenów. Dotychczasowy import został zapisany.");
   }else if(progress.targets_total===0){
    toast.info("W archiwum OddsRelay nie znaleziono meczów z próby walidacyjnej/holdout po 16.11.2026. G3 pozostaje zablokowane; nie zmieniamy podziału ani progów.");
   }else{
    toast.info("OddsRelay: "+(progress.jobs_completed??0)+"/"+(progress.jobs_total??0)+" zadań · "+(progress.discovery_target_links??0)+" meczów potwierdzonych bezpłatnie · "+(progress.quotes_saved_total??0)+" kursów · "+(progress.tokens_spent??0)+" tokenów. Można wznowić następny krok.");
   }
  }catch(error){
   toast.error("Import OddsRelay nie powiódł się: "+(error instanceof Error?error.message:"błąd serwera")+". Zapisany kursor pozostaje do wznowienia.");
  }finally{
   setGlobalG3OddsRelayImportBusy(false);
  }
 }

 function configureFootiqoArchive(sourceUrl:string){
  setG3CsvProvider("Footiqo CSV export");
  setG3CsvBookmaker("1xBet");
  setG3CsvSourceUrl(sourceUrl);
  setG3CsvSourceCountry("");
  setG3CsvSourceCompetition("");
  setG3CsvTimeKind("closing_before_kickoff");
  setG3CsvClosingConfirmed(true);
  setG3CsvFiles([]);
  setG3CsvImportResult(null);
  toast.success("Źródło Footiqo ustawione. Pobierz CSV z tej ligi i wróć, aby zaimportować plik.");
 }

 function configureBetDoneArchive(sourceUrl:string){
  setG3CsvProvider("Bet-Done CSV");
  setG3CsvBookmaker("Bet-Done closing line");
  setG3CsvSourceUrl(sourceUrl);
  setG3CsvSourceCountry("");
  setG3CsvSourceCompetition("");
  setG3CsvTimeKind("closing_before_kickoff");
  setG3CsvClosingConfirmed(true);
  setG3CsvFiles([]);
  setG3CsvImportResult(null);
  toast.success("Źródło Bet-Done ustawione. Pobierz CSV dla wybranego roku i wróć, aby zaimportować plik.");
}

function configureOlivierArchive(
  bookmaker:string,
  sourceUrl?:string,
){
  const nextSourceUrl=sourceUrl??(
    g3CsvProvider==="Olivier Sports Data"&&g3CsvSourceUrl
      ?g3CsvSourceUrl
      :"https://sportsdataolivier.gumroad.com/l/gxvqou"
  );
  setG3CsvProvider("Olivier Sports Data");
  setG3CsvBookmaker(bookmaker);
  setG3CsvSourceUrl(nextSourceUrl);
  setG3CsvSourceCountry("");
  setG3CsvSourceCompetition("");
  setG3CsvTimeKind("timestamped");
  setG3CsvClosingConfirmed(false);
  setG3CsvFiles([]);
  setG3CsvImportResult(null);
  toast.success("Olivier ustawiony: "+bookmaker+". Pobierz ręcznie właściwy CSV i wskaż go w formularzu.");
}

async function importVigarchiveG3(){
  if(vigarchiveImportBusy)return;
  if(!vigarchiveMatchesFile){toast.error("Wybierz matches.csv.gz albo matches.csv.");return;}
  if(!vigarchiveOddsFiles.length){toast.error("Wybierz pliki odds_1x2 CSV.");return;}
  if(vigarchiveOddsFiles.length>50){toast.error("Wybierz maksymalnie 50 części odds_1x2.");return;}
  const oversized=vigarchiveOddsFiles.filter(file=>file.size>4*1024*1024);
  if(oversized.length){toast.error("Każda część odds_1x2 musi mieć maksymalnie 4 MB: "+oversized.slice(0,3).map(file=>file.name).join(", "));return;}
  if(vigarchiveMatchesFile.size>10*1024*1024){toast.error("Plik matches.csv.gz / matches.csv przekracza limit 10 MB.");return;}
  setVigarchiveImportBusy(true);
  setVigarchiveImportResult(null);
  setVigarchiveImportSummary(null);
  const count=(value:number|undefined)=>Number.isFinite(Number(value))?Number(value):0;
  let completedBatches=0;
  let aggregate:D1G3ManualArchiveImportResponse={
   ok:true,
   diagnostic_only:true,
   provider_requests_made:0,
   owner_targets_checked:0,
   csv_rows_parsed:0,
   csv_rows_matched:0,
   unique_matches_linked:0,
   unmatched_rows:0,
   ambiguous_rows:0,
   invalid_timestamp_rows:0,
   parser_rejected_rows:0,
   parser_rejected_samples:[],
   quotes_inserted:0,
   quotes_not_inserted_as_already_present:0,
   provider:"Vigarchive Africa",
   bookmaker:vigarchiveBookmaker,
   source_url:"https://vigarchive.com/datasets/football-odds-africa/",
   time_kind:"timestamped",
  };
  try{
   setVigarchiveImportProgress("Odczytuję matches.csv.gz…");
   const matchesCsv=await readVigarchiveCsvFile(vigarchiveMatchesFile);
   const oddsChunks:Array<{fileName:string;csv:string}>=[];
   for(let index=0;index<vigarchiveOddsFiles.length;index+=1){
    const file=vigarchiveOddsFiles[index]!;
    setVigarchiveImportProgress("Odczyt odds_1x2 "+(index+1)+"/"+vigarchiveOddsFiles.length+": "+file.name);
    oddsChunks.push({fileName:file.name,csv:await readVigarchiveCsvFile(file)});
   }
   setVigarchiveImportProgress("Wybieram ostatni kurs przed kickoffem dla "+vigarchiveBookmaker+"…");
   const prepared=prepareVigarchiveG3Import(matchesCsv,oddsChunks,vigarchiveBookmaker);
   setVigarchiveImportSummary(prepared.summary);
   if(!prepared.batches.length){
    throw new Error("VIGARCHIVE_NO_VALID_LAST_PREMATCH_QUOTES: sprawdź pliki, bukmachera i zakres lig/lat.");
   }
   for(let index=0;index<prepared.batches.length;index+=1){
    const batch=prepared.batches[index]!;
    setVigarchiveImportProgress("Import paczki "+(index+1)+"/"+prepared.batches.length+" · "+batch.rows+" meczów · "+batch.file_name);
    const result=await importD1GlobalG3ManualArchiveCsv({
     csv:batch.csv,
     file_name:batch.file_name,
     provider:"Vigarchive Africa",
     bookmaker:vigarchiveBookmaker,
     source_url:"https://vigarchive.com/datasets/football-odds-africa/",
     time_kind:"timestamped",
     confirmed_closing_semantics:false,
    });
    if(!result.ok)throw new Error(batch.file_name+": "+(result.error??"GLOBAL_G3_CSV_ARCHIVE_IMPORT_FAILED"));
    aggregate={
     ...aggregate,
     owner_targets_checked:Math.max(count(aggregate.owner_targets_checked),count(result.owner_targets_checked)),
     csv_rows_parsed:count(aggregate.csv_rows_parsed)+count(result.csv_rows_parsed),
     csv_rows_matched:count(aggregate.csv_rows_matched)+count(result.csv_rows_matched),
     unique_matches_linked:count(aggregate.unique_matches_linked)+count(result.unique_matches_linked),
     unmatched_rows:count(aggregate.unmatched_rows)+count(result.unmatched_rows),
     ambiguous_rows:count(aggregate.ambiguous_rows)+count(result.ambiguous_rows),
     invalid_timestamp_rows:count(aggregate.invalid_timestamp_rows)+count(result.invalid_timestamp_rows),
     parser_rejected_rows:count(aggregate.parser_rejected_rows)+count(result.parser_rejected_rows),
     parser_rejected_samples:[...(aggregate.parser_rejected_samples??[]),...(result.parser_rejected_samples??[])].slice(0,12),
     quotes_inserted:count(aggregate.quotes_inserted)+count(result.quotes_inserted),
     quotes_not_inserted_as_already_present:count(aggregate.quotes_not_inserted_as_already_present)+count(result.quotes_not_inserted_as_already_present),
    };
    completedBatches=index+1;
    setVigarchiveImportResult({...aggregate});
   }
   await globalValidationQuery.refetch();
   toast.success("Vigarchive "+vigarchiveBookmaker+": "+aggregate.quotes_inserted+" kursów 1/X/2 zapisanych; mecze dopasowane: "+aggregate.unique_matches_linked+". Raport G3 odświeżony.");
  }catch(error){
   setVigarchiveImportResult({...aggregate,error:error instanceof Error?error.message:"VIGARCHIVE_IMPORT_FAILED"});
   await globalValidationQuery.refetch();
   toast.error("Import Vigarchive przerwany po "+completedBatches+" paczkach. Wcześniejsze zapisy są zachowane. "+(error instanceof Error?error.message:"błąd serwera"));
  }finally{
   setVigarchiveImportBusy(false);
   setVigarchiveImportProgress("");
  }
 }

async function importGlobalG3ManualCsv(){
  if(g3CsvImportBusy)return;
  if(!g3CsvFiles.length){toast.error("Wybierz ręcznie jeden lub więcej plików CSV.");return;}
  const tooLarge=g3CsvFiles.filter(file=>file.size>4*1024*1024);
  if(tooLarge.length){
   toast.error("Każdy CSV musi mieć maksymalnie 4 MB. Za duże: "+tooLarge.map(file=>file.name).slice(0,3).join(", "));
   return;
  }
  if(!g3CsvProvider.trim()||!g3CsvBookmaker.trim()||!g3CsvSourceUrl.trim()){
   toast.error("Podaj źródło danych, bukmachera i adres strony źródłowej.");return;
  }
  if(g3CsvTimeKind==="closing_before_kickoff"&&!g3CsvClosingConfirmed){
   toast.error("Potwierdź, że źródło definiuje te kursy jako zamknięcie przed rozpoczęciem meczu.");return;
  }
  setG3CsvImportBusy(true);
  setG3CsvImportProgress("Przygotowanie "+g3CsvFiles.length+" plików…");
  const count=(value:number|undefined)=>Number.isFinite(Number(value))?Number(value):0;
  let aggregate:D1G3ManualArchiveImportResponse={
   ok:true,
   diagnostic_only:true,
   provider_requests_made:0,
   owner_targets_checked:0,
   csv_rows_parsed:0,
   csv_rows_matched:0,
   unique_matches_linked:0,
   unmatched_rows:0,
   ambiguous_rows:0,
   invalid_timestamp_rows:0,
   parser_rejected_rows:0,
   parser_rejected_samples:[],
   quotes_inserted:0,
   quotes_not_inserted_as_already_present:0,
   provider:g3CsvProvider.trim(),
   bookmaker:g3CsvBookmaker.trim(),
   source_url:g3CsvSourceUrl.trim(),
   time_kind:g3CsvTimeKind,
  };
  let completedFiles=0;
  try{
   for(let index=0;index<g3CsvFiles.length;index+=1){
    const file=g3CsvFiles[index]!;
    setG3CsvImportProgress("Import pliku "+(index+1)+"/"+g3CsvFiles.length+": "+file.name);
    const csv=await file.text();
    const result=await importD1GlobalG3ManualArchiveCsv({
     csv,
     file_name:file.name,
     provider:g3CsvProvider.trim(),
     bookmaker:g3CsvBookmaker.trim(),
     source_url:g3CsvSourceUrl.trim(),
     time_kind:g3CsvTimeKind,
     ...(g3CsvSourceCountry.trim()
      ?{source_country:g3CsvSourceCountry.trim()}
      :{}),
     ...(g3CsvSourceCompetition.trim()
      ?{source_competition:g3CsvSourceCompetition.trim()}
      :{}),
     confirmed_closing_semantics:g3CsvClosingConfirmed,
    });
    if(!result.ok){
     throw new Error(file.name+": "+(result.error??"CSV_IMPORT_FAILED"));
    }
    aggregate={
     ...aggregate,
     owner_targets_checked:Math.max(count(aggregate.owner_targets_checked),count(result.owner_targets_checked)),
     csv_rows_parsed:count(aggregate.csv_rows_parsed)+count(result.csv_rows_parsed),
     csv_rows_matched:count(aggregate.csv_rows_matched)+count(result.csv_rows_matched),
     unique_matches_linked:count(aggregate.unique_matches_linked)+count(result.unique_matches_linked),
     unmatched_rows:count(aggregate.unmatched_rows)+count(result.unmatched_rows),
     ambiguous_rows:count(aggregate.ambiguous_rows)+count(result.ambiguous_rows),
     invalid_timestamp_rows:count(aggregate.invalid_timestamp_rows)+count(result.invalid_timestamp_rows),
     parser_rejected_rows:count(aggregate.parser_rejected_rows)+count(result.parser_rejected_rows),
     parser_rejected_samples:[...(aggregate.parser_rejected_samples??[]),...(result.parser_rejected_samples??[])].slice(0,12),
     quotes_inserted:count(aggregate.quotes_inserted)+count(result.quotes_inserted),
     quotes_not_inserted_as_already_present:count(aggregate.quotes_not_inserted_as_already_present)+count(result.quotes_not_inserted_as_already_present),
    };
    completedFiles=index+1;
    setG3CsvImportResult({...aggregate});
   }
   await globalValidationQuery.refetch();
   toast.success("Import zakończony: "+completedFiles+" plików · "+count(aggregate.quotes_inserted)+" kursów 1/X/2 zapisanych · dopasowania w plikach: "+count(aggregate.unique_matches_linked)+". Raport G3 odświeżony.");
  }catch(error){
   setG3CsvImportResult({...aggregate,error:error instanceof Error?error.message:"CSV_IMPORT_FAILED"});
   await globalValidationQuery.refetch();
   toast.error("Import przerwany po "+completedFiles+"/"+g3CsvFiles.length+" plikach. Zapis poprzednich plików został zachowany. "+(error instanceof Error?error.message:"błąd serwera"));
  }finally{
   setG3CsvImportBusy(false);
   setG3CsvImportProgress("");
  }
 }

 useEffect(()=>{const saved=readBrowserApiFootballKey();setApiKeyInput(saved);setApiKeySaved(Boolean(saved));},[]);
 useEffect(()=>{
  if(typeof window==="undefined")return;
  try{
   const raw=window.localStorage.getItem(AUTOMATIC_COUPON_REPORT_KEY(scanScope,selectedScanDate));
   if(!raw){setCouponGenerationReport(null);return;}
   const parsed=JSON.parse(raw) as StoredAutomaticCouponReport;
   const isCurrentReport=parsed.scope===scanScope&&parsed.date===selectedScanDate;
   // Reports persist across deployments. Normalize older stored schemas before
   // rendering so a missing nested diagnostics field cannot crash this route.
   if(!isCurrentReport){setCouponGenerationReport(null);return;}
   const defaults=newAutomaticCouponDiagnostics();
   const saved=parsed.diagnostics??defaults;
   const normalized:StoredAutomaticCouponReport={
    ...parsed,
    diagnostics:{
     ...defaults,
     ...saved,
     gate_counts:saved.gate_counts??{},
     selection_ranking:{
      ...defaults.selection_ranking,
      ...saved.selection_ranking,
      top_candidates:Array.isArray(saved.selection_ranking?.top_candidates)?saved.selection_ranking.top_candidates:[],
     },
     preview_groups:Array.isArray(saved.preview_groups)?saved.preview_groups:[],
     odds_movement:{
      ...defaults.odds_movement,
      ...saved.odds_movement,
      top_movements:Array.isArray(saved.odds_movement?.top_movements)?saved.odds_movement.top_movements:[],
     },
     by_coupon_type:{
      ...defaults.by_coupon_type,
      ...saved.by_coupon_type,
      MAIN:{...defaults.by_coupon_type.MAIN,...saved.by_coupon_type?.MAIN},
      MEGA:{...defaults.by_coupon_type.MEGA,...saved.by_coupon_type?.MEGA},
      JACKPOT:{...defaults.by_coupon_type.JACKPOT,...saved.by_coupon_type?.JACKPOT},
      TADZIA:{...defaults.by_coupon_type.TADZIA,...saved.by_coupon_type?.TADZIA},
     },
     write_rejections:saved.write_rejections??{},
    },
   };
   setCouponGenerationReport(normalized);
   // Persisted successful reports retain the exact D1 input fingerprint, so a
   // page reload does not repeat the expensive evidence rebuild for unchanged data.
   if(isCurrentReport&&parsed.source_fingerprint){
    const attemptKey=parsed.scope+":"+parsed.date+":"+(parsed.scan_run_id??"latest")+(parsed.preview_only?":preview":"");
    autoCouponAttemptedData.current.set(attemptKey,parsed.source_fingerprint);
   }
  }catch{setCouponGenerationReport(null);}
 },[scanScope,selectedScanDate]);
 const runAutomaticCouponGeneration=useCallback(async(scanRunId:string|null,scope:"europe"|"global"="europe",bootstrapG6=false,targetDate=today,refreshEvidence=false,previewOnly=false,forceRetry=false)=>{
  if(autoCouponInFlight.current)return;
  const attemptKey=scope+":"+targetDate+":"+(scanRunId??"latest")+(bootstrapG6?":g6-bootstrap":"")+(previewOnly?":preview":"");
  autoCouponInFlight.current=true;
  try{
   // The completed daily scan has already rebuilt today's predictions from the
   // same verified D1 history, archive and frozen quote inputs. Read its committed
   // output first so the immediate post-scan generator does not repeat that heavy
   // evidence-refresh workload. Later data changes still opt into the refresh below.
   let sourcePage=await fetchAutomaticCouponContext(targetDate,scope);
   let sourceFingerprint=automaticCouponDataFingerprint(sourcePage,scope);
   // Re-run only after D1 coupon evidence materially changes. Check before the
   // optional refresh so a 15-minute query refetch cannot repeat identical work.
   if(!forceRetry&&autoCouponAttemptedData.current.get(attemptKey)===sourceFingerprint)return;
   let evidenceRefresh:D1EuropeanCouponEvidenceRefreshResult|undefined;
   let evidenceRefreshEnabled=refreshEvidence&&!previewOnly&&scope==="europe";
   // A previous page session may have stored the generic refresh failure. On
   // the first retry for that same scan, use its already committed scan output
   // and do not immediately repeat the same heavy endpoint. Once a report is
   // saved successfully, later changed evidence may refresh normally.
   if(evidenceRefreshEnabled&&scope==="europe"&&scanRunId&&targetDate===today&&
      !autoCouponFailedEvidenceRetrySkipped.current.has(scanRunId)){
    try{
     const raw=window.localStorage.getItem(AUTOMATIC_COUPON_REPORT_KEY(scope,targetDate));
     const previous=raw?JSON.parse(raw) as StoredAutomaticCouponReport:null;
     if(previous?.scan_run_id===scanRunId&&previous.error?.includes("EUROPA_EVIDENCE_REFRESH_FAILED")){
      autoCouponFailedEvidenceRetrySkipped.current.add(scanRunId);
      evidenceRefreshEnabled=false;
     }
    }catch{/* A malformed local report must not affect evidence eligibility. */}
   }
   if(scanRunId&&shouldRefreshEuropeanCouponEvidence({refreshEnabled:evidenceRefreshEnabled,scope,scanRunId,bootstrapG6,targetDate,today})){
    evidenceRefresh=await refreshD1EuropeanCouponEvidence(scanRunId);
    if(evidenceRefresh.predictions_refreshed>0||evidenceRefresh.predictions_created>0){
     await client.invalidateQueries({queryKey:["live-d1-match-page"]});
    }
    sourcePage=await fetchAutomaticCouponContext(targetDate,scope);
    sourceFingerprint=automaticCouponDataFingerprint(sourcePage,scope);
    if(!forceRetry&&autoCouponAttemptedData.current.get(attemptKey)===sourceFingerprint)return;
   }
   const generated=await autoGenerateDailyCoupons(scanRunId,scope,bootstrapG6,sourcePage,targetDate,previewOnly);
   let finalFingerprint=sourceFingerprint;
   try{
    if(!previewOnly){
     const confirmedPage=await fetchAutomaticCouponContext(targetDate,scope);
     finalFingerprint=automaticCouponDataFingerprint(confirmedPage,scope);
    }
   }catch{
    // The coupon writer already verified each saved coupon and leg directly in D1.
    // Keep the source fingerprint so a later successful refresh can safely retry.
   }
   if(generated.diagnostics.write_rejections["RETRY_REQUIRED"]!==1)autoCouponAttemptedData.current.set(attemptKey,finalFingerprint);
   else autoCouponAttemptedData.current.delete(attemptKey);
   const stored:StoredAutomaticCouponReport={...generated,scope,date:targetDate,generated_at:new Date().toISOString(),scan_run_id:scanRunId,source_fingerprint:finalFingerprint,preview_only:previewOnly,...(evidenceRefresh?{evidence_refresh:evidenceRefresh}:{})};
   setCouponGenerationReport(stored);
   try{window.localStorage.setItem(AUTOMATIC_COUPON_REPORT_KEY(scope,targetDate),JSON.stringify(stored));}catch{/* Report remains visible for this page session. */}
   if(previewOnly){
    toast.info("GLOBAL: gotowy podgląd selekcji z bieżących kursów. Nic nie zapisano w kuponach ani portfelu.");
   }else if(generated.created.length){
    // Refresh coupon views only after every returned coupon ID and all its legs
    // have been read back and confirmed from the D1 coupon-page endpoint.
    await Promise.all([
     client.invalidateQueries({queryKey:["d1-bankroll"]}),
     client.invalidateQueries({queryKey:["d1-coupon-page-data"]}),
     client.invalidateQueries({queryKey:["d1-dashboard"]}),
     client.invalidateQueries({queryKey:["d1-dashboard-coupons"]}),
     client.invalidateQueries({queryKey:["live-d1-match-page"]}),
     client.invalidateQueries({queryKey:["live-d1-statistics"]}),
     client.invalidateQueries({queryKey:["dashboard-summary"]}),
     client.invalidateQueries({queryKey:["dashboard-selected-picks"]}),
     client.invalidateQueries({queryKey:["coupon-finance-summary"]}),
     client.invalidateQueries({queryKey:["tracker-category-summary"]}),
     client.invalidateQueries({queryKey:["d1-coupons"]}),
    ]);
    toast.success(bootstrapG6
      ?"Zapis kuponu kontrolnego potwierdzony w D1. Czekam na rzeczywiste, niezależne rozliczenie."
      :"Zapis w D1 potwierdzony: "+generated.created.join(", ")+". Stawka 5 € za kupon.");
    const partialDetails=generated.outcomes.filter(outcome=>!outcome.includes(": zapisano "));
    if(partialDetails.length)toast.info("Pozostałe grupy: "+partialDetails.join(" | "));
   }else if(generated.skippedAlreadyGenerated){
    toast.info(generated.outcomes[0]??"Dzienny pakiet został już zapisany.");
   }else{
    toast.info("Generator EUROPA: "+generated.outcomes.join(" | ")+" Typy po bramkach: "+generated.candidates+" / meczów: "+generated.uniqueMatches+". Szczegóły są zapisane w raporcie generatora.");
   }
  }catch(error){
   const message=error instanceof Error?error.message:"błąd serwera";
   const failed:StoredAutomaticCouponReport={
    created:[],candidates:0,uniqueMatches:0,outcomes:[],skippedAlreadyGenerated:false,
    diagnostics:newAutomaticCouponDiagnostics(),scope,date:targetDate,generated_at:new Date().toISOString(),scan_run_id:scanRunId,preview_only:previewOnly,error:message,
   };
   setCouponGenerationReport(failed);
   try{window.localStorage.setItem(AUTOMATIC_COUPON_REPORT_KEY(scope,targetDate),JSON.stringify(failed));}catch{/* Ignore local report storage errors. */}
   // Do not remember this fingerprint: a later active-page data refresh may retry.
   toast.error("Generator nie zakończył próby: "+message);
  }finally{
   autoCouponInFlight.current=false;
  }
 },[client,today]);
 const runGlobalGeneratorFlow=useCallback(async(scanRunId:string|null)=>{
  try{
   const readiness=await fetchD1GlobalGeneratorReadiness();
   setGlobalGeneratorReadiness(readiness);
   if(readiness.generator_ready){
    toast.success("GLOBAL: G3 PASS, G4 PASS i G6 PASS. Uruchamiam zwykły pakiet kuponów.");
    void runAutomaticCouponGeneration(scanRunId,"global",false);
   }else if(readiness.bootstrap_ready){
    toast.info("GLOBAL: G3 i G4 zaliczone. Zapisuję jeden kontrolny kupon MAIN 5 €, aby G6 mogło sprawdzić rzeczywiste rozliczenie.");
    void runAutomaticCouponGeneration(scanRunId,"global",true);
   }else{
    const g3=readiness.g3.gate;
    const g4=readiness.g4.gate;
    const g6=readiness.g6.gate;
    toast.info("GLOBAL — zapis kuponów zablokowany: G3 "+g3+", G4 "+g4+", G6 "+g6+". Przygotowuję podgląd selekcji bez zapisu. "+readiness.reasons.join("; "));
    // Real coupon writes remain behind the three independent server gates.
    void runAutomaticCouponGeneration(scanRunId,"global",false,today,false,true);
   }
  }catch(error){
   toast.error("Nie udało się potwierdzić gotowości GLOBAL. Generator pozostaje zamknięty: "+(error instanceof Error?error.message:"błąd odczytu bramek"));
    // A readiness-read outage must not hide the read-only candidate analysis.
    void runAutomaticCouponGeneration(scanRunId,"global",false,today,false,true);
  }
 },[runAutomaticCouponGeneration,today]);
 const saveKey=()=>{try{saveBrowserApiFootballKey(apiKeyInput);setApiKeyInput(apiKeyInput.trim());setApiKeySaved(true);toast.success("Klucz zapisany tylko w tej przeglądarce.");}catch(e){toast.error(e instanceof Error?e.message:"Nie udało się zapisać klucza.");}};
 const removeKey=()=>{clearBrowserApiFootballKey();setApiKeyInput("");setApiKeySaved(false);toast.success("Lokalny klucz został usunięty.");};
 const scanPreflight=useMutation({
   mutationFn:fetchD1ScanPreflight,
   onSuccess:(result:D1ScanPreflightResult)=>{
    if(result.ready){
     toast.success("Diagnostyka D1: sesja i wszystkie cztery bazy są gotowe. API-Football nie było wywoływane.");
     return;
    }
    const failed=Object.entries(result.databases).filter(([,item])=>!item.binding_present||!item.query_ok)
     .map(([name,item])=>name+": "+(item.error_code??"brak odpowiedzi")+(item.detail?" ("+item.detail+")":""));
    toast.error(
     "Diagnostyka D1: sesja "+result.session_status+
     (result.session_error_code?" · "+result.session_error_code:"")+
     (failed.length?" · "+failed.join("; "):"")+
     ". Nie uruchomiono skanu i nie wywołano API-Football.",
    );
   },
   onError:(error:Error)=>toast.error("Nie udało się wykonać bezpiecznej diagnostyki D1: "+error.message),
  });
  const scan=useMutation({
  mutationFn:(args:{scope:"europe"|"global";includeTeamHistory:boolean;forceIndependentGlobal?:boolean;targetDate?:string})=>runD1DailyScan(args.scope,args.includeTeamHistory,args.forceIndependentGlobal??false,args.targetDate),
  onSuccess:(result:D1ScanResult)=>{
   if(result.staged_payload_reused){
    toast.success("Wznowiono zapisany skan z pamięci telefonu. Nie pobierano ponownie stron API-Football.");
   }
   if(result.archive_history?.degraded_reason==="D1_RESOURCE_LIMIT"){
    toast.info("Archiwum wspólne D1 było przeciążone. Skan działa na zapisanej historii zweryfikowanej; nie obniżono wymagań 10 meczów na drużynę, pokrycia 55% ani progów kuponów. Cień Elo pominięto.");
   }
   // Incomplete history is reported to the user; it is not retried in the background.
   const oddsByBookmaker=result.selected_odds_by_bookmaker;
   const oddsSummary=oddsByBookmaker&&Object.keys(oddsByBookmaker).length
    ?" · wybrane kursy według bukmachera: "+Object.entries(oddsByBookmaker).sort(([a],[b])=>a.localeCompare(b)).map(([bookmaker,count])=>bookmaker+" "+count).join(", ")
    :"";
   const reasons=result.global_analysis_only?null:result.market_rejection_breakdown;
   const rejectionSummary=reasons?[
    ["brak historii",reasons.INSUFFICIENT_HISTORY],
    ["model bez prognozy",reasons.MODEL_NOT_CALCULATED],
    ["P≤65%",reasons.PROBABILITY_BELOW_THRESHOLD],
    ["brak świeżego kursu",reasons.NO_FRESH_QUOTE],
    ["EV<+3%",reasons.EV_BELOW_THRESHOLD],
   ].filter(([,count])=>Number(count)>0).map(([label,count])=>label+" "+count).join(", "):"";
   const coverage=result.fixture_coverage;
   const fixtureCoverageSummary=coverage
    ?" · przedmeczowo: "+coverage.analyzed+"/"+(coverage.discovered??result.matches_found)+
     (coverage.european_coupon_history_gate
      ?" · historia EUROPA 10/10 + 55%: "+coverage.european_coupon_history_gate.fixtures_ready+" gotowych / "+coverage.european_coupon_history_gate.fixtures_blocked+" zablokowanych"+
       (coverage.european_coupon_history_gate.blocked_samples?.length
        ?" · przykładowe braki: "+coverage.european_coupon_history_gate.blocked_samples.slice(0,3).map(item=>
          item.home+" "+item.home_history_matches+"/10, "+item.away+" "+item.away_history_matches+"/10"
         ).join("; ")
        :"")
      :"")+
     (coverage.european_elo_shadow
      ?" · Elo shadow 30%: "+coverage.european_elo_shadow.fixtures_ready+" gotowych / "+coverage.european_elo_shadow.fixtures_unavailable+" bez pełnej ligi"
      :"")
    :"";
   const apiFixtureSummary=result.api_football_fixtures_total!=null
    ?" · API-Football: "+(result.api_football_fixtures_eligible??result.api_football_fixtures_total)+"/"+result.api_football_fixtures_total+(result.global_analysis_only?" po filtrze GLOBAL":" po filtrze europejskim")
    :"";
   const fixtureFilterSummary=result.api_football_filter_diagnostics
    ?Object.entries(result.api_football_filter_diagnostics.reasons)
      .filter(([reason,count])=>reason!=="eligible"&&Number(count)>0)
      .map(([reason,count])=>labelApiFootballFixtureFilterReason(reason)+" "+count).join(", ")
    :"";
   const extraFixtureSummary=[
    ["FootyNomad",result.footynomad_fixtures_added],
    ["cache D1",result.daily_feed_fixtures_added],
    ["zapisane",result.persisted_fixtures_added],
   ].filter(([,count])=>Number(count)>0).map(([label,count])=>label+" +"+count).join(", ");
   if(result.global_analysis_only){
    toast.success("GLOBAL · "+result.matches_found+" meczów światowych · przedmeczowe: "+(result.global_analysis_fixtures_analyzed??coverage?.analyzed??0)+" · live/zakończone: "+(result.global_analysis_fixtures_not_pre_match??coverage?.not_pre_match??0)+" · rynki modelu: "+(result.global_analysis_markets??0)+" · świeży kurs dla dokładnego rynku/selekcji: "+(result.model_markets_with_quotes??0)+"/"+(result.global_analysis_markets??0)+" · bez świeżego kursu dla selekcji: "+(result.global_analysis_markets_without_fresh_quotes??0)+" · raw EV >= +3%: "+(result.global_analysis_markets_raw_ev_at_least_3pct??0)+" · raw EV < +3%: "+(result.global_analysis_markets_raw_ev_below_3pct??0)+" · prognozy: "+(result.global_analysis_forecasts_created??0)+" utworzone / "+(result.global_analysis_forecasts_updated??0)+" zaktualizowane · historia: "+(result.global_analysis_fixtures_with_history??0)+" gotowych / "+(result.global_analysis_fixtures_without_history??0)+" bez historii · wszystkie świeże kursy w bazie: "+(result.fresh_bookmaker_quotes??0)+".");
    if(result.history_sync){
     const shortHistorySamples=Array.isArray(result.history_sync.short_history_samples)?result.history_sync.short_history_samples:[];
     const shortHistoryLabel=shortHistorySamples.slice(0,3).map(item=>
      String(item.team??"Drużyna")+" "+String(item.matches??0)+"/10"
     ).join("; ");
     toast.info(
      "Historia API-Football · zapisano "+result.history_sync.results_saved+" wyników · drużyny "+result.history_sync.teams_requested+"/"+result.history_sync.teams_total+
      " · żądania API "+(result.history_sync.requests_made??result.history_sync.teams_requested)+
      " · cache "+result.history_sync.cached_teams+
      " · próbki ≥10: "+(result.history_sync.teams_with_minimum_history??0)+
      " · próbki <10 po sprawdzeniu: "+(result.history_sync.teams_with_short_history??0)+
      " · nierozstrzygnięte: "+result.history_sync.teams_pending+
      (shortHistoryLabel?" · <10: "+shortHistoryLabel:"")+
      (result.history_sync.complete?" · pobieranie zakończone":" · pobieranie częściowe")+
      (result.history_sync.history_ready?" · API-history-ready":"")+
      (result.history_sync.skipped_reason?" · "+result.history_sync.skipped_reason:"")+"."
     );
    }
   }else{
    toast.success((result.tomorrow_analysis_only?"Analiza JUTRO zakończona: ":"Analiza zakończona: ")+result.matches_found+" meczów · "+result.approved+" zatwierdzonych typów · "+result.rejected+" odrzuconych rynków."+fixtureCoverageSummary+apiFixtureSummary+
     (fixtureFilterSummary?" · odfiltrowane przez API: "+fixtureFilterSummary:"")+
     (extraFixtureSummary?" · dodatkowe źródła: "+extraFixtureSummary:"")+oddsSummary+
     (rejectionSummary?" · przyczyny nowych odrzuceń: "+rejectionSummary:"")+
     (result.api_football_prediction_snapshots_saved?" · niezależne prognozy Pro: "+result.api_football_prediction_snapshots_saved:""));
   }
   if(result.history_sync&&(result.history_sync.fixtures_skipped??0)>0){
    toast.info(
     "Historia częściowa: zapisano "+result.history_sync.results_saved+" wyników; pominięto "+result.history_sync.fixtures_skipped+
     " rekordów z naruszeniem integralności D1. Prawidłowe rekordy zostały zachowane, analiza może działać na zapisanej historii, a kupony pozostają zablokowane do pełnego uzupełnienia danych."
    );
   }
   if(!result.global_analysis_only&&coverage&&coverage.analyzed>0&&coverage.with_fresh_quotes===0){
    toast.info("Analiza modelowa została wykonana dla "+coverage.analyzed+" meczów"+(coverage.with_model_picks>0?"; model wyliczył prognozy dla "+coverage.with_model_picks:"")+"; nie znaleziono świeżych potwierdzonych kursów. Brak zatwierdzonych typów wynika z braku ceny do sprawdzenia EV, a nie z pominięcia analizy.");
   }
   // The scan request has completed. Refreshes and coupon generation are
   // post-scan work and must not keep the primary scan button in its pending state.
   void Promise.all([
    client.invalidateQueries({queryKey:["live-d1-match-page"]}),
    client.invalidateQueries({queryKey:["d1-latest-scan-run"]}),
    client.invalidateQueries({queryKey:["d1-global-model-validation"]}),
    client.invalidateQueries({queryKey:["d1-dashboard"]}),
    client.invalidateQueries({queryKey:["d1-coupon-page-data"]}),
    client.invalidateQueries({queryKey:["live-d1-statistics"]}),
   ]);
   if(result.tomorrow_analysis_only){
    if(result.api_football_odds_complete===true&&canGenerateAutomaticCouponsAfterScan({
     oddsComplete:result.api_football_odds_complete,
     historyComplete:undefined,
     historyRequired:false,
     freshBookmakerQuotes:result.fresh_bookmaker_quotes??0,
    })){
     toast.info("Jutrzejszy skan jest kompletny. Uruchamiam osobny generator kuponów na "+result.date+".");
     void runAutomaticCouponGeneration(result.scan_id??null,"europe",false,result.date);
    }else{
     toast.info("Kupony na "+result.date+" zostały odroczone: pobieranie kursów nie jest kompletne lub nie ma jeszcze wystarczających danych. Nie obniżam progów jakości.");
    }
   }else if(result.global_analysis_only||result.scan_scope==="global"){
    // The server readiness endpoint is authoritative and can reuse current
    // stored G4 quotes even when the most recent API-Football page batch is partial.
    // It still requires a complete production G3 report and a live G4 PASS.
    void runGlobalGeneratorFlow(result.scan_id??null);
   }else if(canGenerateAutomaticCouponsAfterScan({
    oddsComplete:result.api_football_odds_complete,
    // The browser history batch supplements the persistent verified D1 + shared
    // Europe archive. Each coupon candidate still has to pass 10 matches/team,
    // 55% model coverage, calibrated P and fresh quote/EV checks independently.
    historyComplete:result.history_sync?.complete,
    historyRequired:false,
    freshBookmakerQuotes:result.fresh_bookmaker_quotes??0,
   })){
    void runAutomaticCouponGeneration(result.scan_id??null,"europe",false,today,false);
   }else{
    const pendingReasons=[
     result.api_football_odds_complete!==true?"kursy bukmacherskie — "+(result.api_football_odds_pages_fetched??0)+"/"+(result.api_football_odds_pages_total??"?")+" stron; brak potwierdzenia pełnej paginacji":""
     ,result.history_sync?.complete===false
      ?"historia drużyn — pominięto "+(result.history_sync.fixtures_skipped??0)+" rekordów; pozostało "+result.history_sync.teams_pending+" zespołów":""
    ].filter(Boolean);
    if(pendingReasons.length)toast.info("Kupony odroczone do zakończenia pobierania danych: "+pendingReasons.join("; ")+". Dokończ pobieranie, a generator uruchomi się po pełnym skanie.");
   }
  },
  onError:(e:Error)=>{
   const message=e.message;
   if(message.includes("endpoint=/api/d1/scan/run")&&/\b503\b/.test(message)){
    toast.error(message+" Przygotowane dane skanu pozostają zapisane na tym telefonie. Nie klikaj ponownie wielokrotnie — kolejna ręczna próba użyje tej kopii bez ponownego pobierania API-Football.");
   }else toast.error(message);
  },
 });
 useEffect(()=>{
  if(scanScope!=="europe")return;
  // Keep the 30-minute EUROPA odds/fixture refresh clock alive only while the
  // authenticated Matches page is open. API-Football request budgets and
  // continuation/quota guards remain authoritative inside each scan.
  const interval=window.setInterval(()=>setQuotaClock(Date.now()),60_000);
  return()=>window.clearInterval(interval);
 },[scanScope]);
 // EUROPA history continuation is manual-only. Opening /mecze never calls API-Football.
 // The next explicit button press reuses the saved browser cache and cursor.


 const assistantShare=useMutation({
  mutationFn:()=>createD1AssistantShareLink(today),
  onSuccess:async(result)=>{
   if(!result.url){toast.error("Serwer nie zwrócił bezpiecznego linku diagnostycznego.");return;}
   try{
    if(navigator.clipboard?.writeText){
     await navigator.clipboard.writeText(result.url);
     toast.success("Link diagnostyczny skopiowany. Jest ważny przez 15 minut; wklej go w rozmowie z ChatGPT.");
    }else{
     window.prompt("Skopiuj jednorazowy link diagnostyczny EUROPA:",result.url);
    }
   }catch{
    window.prompt("Skopiuj jednorazowy link diagnostyczny EUROPA:",result.url);
   }
  },
  onError:(error:Error)=>toast.error("Nie udało się utworzyć linku diagnostycznego: "+error.message),
 });
 const startScan=()=>{
  // EUROPA keeps the existing API-Football quota stop. GLOBAL can switch to
  // the server-side free PropLine feed without sending another API-Football call.
  if(scanScope==="europe"&&oddsContinuation.blockedReason==="DAILY_LIMIT"){
   toast.error("Dzienny limit API-Football został wyczerpany. Zachowałem stronę "+oddsContinuation.nextPage+"/"+oddsContinuation.pagesTotal+" dla EUROPA; kursy wznowią się po odnowieniu limitu.");
   return;
  }
  if(scanScope==="europe"&&oddsContinuation.blockedReason==="MINUTE_LIMIT"){
   toast.info("Limit minutowy API-Football. Zachowałem stronę "+oddsContinuation.nextPage+"/"+oddsContinuation.pagesTotal+" dla EUROPA; odczekaj chwilę przed wznowieniem.");
   return;
  }
  try{
   const current=readBrowserApiFootballKey();
   if(apiKeyInput.trim()&&apiKeyInput.trim()!==current){
    saveBrowserApiFootballKey(apiKeyInput);
    setApiKeySaved(true);
   }
   const hasLocalApiKey=Boolean(readBrowserApiFootballKey());
   if(!hasLocalApiKey&&scanScope==="europe"){
    toast.error("Najpierw wklej i zapisz klucz API-Football.");
    return;
   }
   const independentGlobal=scanScope==="global"&&shouldUseIndependentGlobalOdds({
    localApiKeySaved:hasLocalApiKey,
    apiFootballQuotaBlocked:Boolean(oddsContinuation.blockedReason),
   });
   if(independentGlobal&&oddsContinuation.blockedReason){
    toast.info("Limit API-Football jest zablokowany. GLOBAL użyje darmowego niezależnego źródła kursów PropLine; limit europejski pozostaje bez zmian.");
   }
   scan.mutate({
    scope:scanScope,
    targetDate:selectedScanDate,
    includeTeamHistory:!independentGlobal&&(scanScope==="europe"
     ?analysisDayMode==="today"&&europeHistoryEnabled&&hasLocalApiKey
     :shouldRequestGlobalTeamHistory(scanScope,hasLocalApiKey,globalHistoryEnabled)),
    forceIndependentGlobal:independentGlobal,
   });
  }catch(e){
   toast.error(e instanceof Error?e.message:"Nie udało się uruchomić skanu.");
  }
 };
 useEffect(()=>{
  if(analysisDayMode!=="today"||!latestScanQuery.isSuccess||latestScanQuery.isFetching||scan.isPending)return;
  // Global Beta can be newer than today's European scan. Coupon recovery must
  // still use the independently retained completed Europe scan ID and readiness.
  const europeScan=latestScanQuery.data?.europe_scan_today;
  // The completed scan remains the source run, but later D1 history/quote updates
  // can make new picks eligible without repeating the paid fixture scan. The
  // generator and D1 coupon writer re-check every candidate before any write.
  if(query.data?.core_fallback!==true&&europeScan?.status==="completed"&&europeScan.automatic_coupon_generation_ready===true){
   const queryUpdate=query.dataUpdatedAt;
   if(queryUpdate>0&&autoCouponEvidenceRefreshAttemptedAt.current!==queryUpdate){
    autoCouponEvidenceRefreshAttemptedAt.current=queryUpdate;
    // Scan/run.post has already rebuilt today's EUROPA predictions and stored
    // prices. This query is only a page-data refresh: never launch the heavy
    // evidence rebuild again from a background React Query update.
    void runAutomaticCouponGeneration(europeScan.id,"europe",false,today,false);
   }
  }
 },[analysisDayMode,latestScanQuery.data,latestScanQuery.isSuccess,latestScanQuery.isFetching,scan.isPending,today,query.dataUpdatedAt,runAutomaticCouponGeneration]);
 // No automatic EUROPA scan on page entry, refresh or timer ticks.
 // Provider quota is spent only after the user explicitly presses the scan button.

 useEffect(()=>{
  if(scanScope!=="global"||!latestScanQuery.isSuccess||latestScanQuery.isFetching||scan.isPending)return;
  const independentGlobal=shouldUseIndependentGlobalOdds({
   localApiKeySaved:apiKeySaved,
   apiFootballQuotaBlocked:Boolean(oddsContinuation.blockedReason),
  });
  // When the API-Football cursor is blocked, do one GLOBAL fallback scan now
  // using FootyNomad fixtures + the configured free PropLine odds feed. This
  // never retries the exhausted API-Football quota and never affects EUROPA.
  const resumePendingOdds=!independentGlobal&&oddsContinuation.pending;
  const blockedQuotaFallback=independentGlobal&&Boolean(oddsContinuation.blockedReason);
  if(!resumePendingOdds&&!blockedQuotaFallback&&!shouldRunGlobalDailyScan(latestScanQuery.data,quotaClock))return;
  const refreshSlot=Math.floor(quotaClock/GLOBAL_DAILY_SCAN_REFRESH_INTERVAL_MS);
  const continuationSlot=independentGlobal
    ?"independent-fallback"
    :resumePendingOdds
      ?"page-"+String(oddsContinuation.nextPage??"unknown")+"-retry-"+Math.floor(quotaClock/65_000)
      :"fresh";
  const attemptKey=today+":"+refreshSlot+":"+continuationSlot;
  if(autoGlobalScanAttemptedSlot.current===attemptKey)return;
  autoGlobalScanAttemptedSlot.current=attemptKey;
  toast.info(blockedQuotaFallback
    ?"Limit API-Football aktywny — automatycznie uruchamiam niezależne kursy GLOBAL z PropLine."
    :independentGlobal
      ?"Uruchamiam GLOBAL na niezależnym darmowym źródle kursów PropLine."
      :resumePendingOdds
        ?"Automatycznie wznawiam pobieranie kursów GLOBAL."
        :"Automatycznie uruchamiam / odświeżam skan GLOBAL (co 3 godziny).");
  scan.mutate({
   scope:"global",
   includeTeamHistory:!independentGlobal&&shouldRequestGlobalTeamHistory("global",apiKeySaved,globalHistoryEnabled),
   forceIndependentGlobal:independentGlobal,
  });
 },[
  scanScope,apiKeySaved,latestScanQuery.data,latestScanQuery.isSuccess,latestScanQuery.isFetching,
  scan.isPending,oddsContinuation.pending,oddsContinuation.blockedReason,
  globalHistoryEnabled,quotaClock,today,
 ]);
 useEffect(()=>{
  const progress=globalG3ApiFootballImportProgress;
  if(scanScope!=="global"||!progress||
     !(progress.status==="complete"||(progress.targets_total>0&&progress.targets_pending===0)))return;
  // Once the archive batch is complete, immediately re-evaluate G3/G4/G6
  // and start the guarded virtual coupon flow if all production gates are open.
  void runGlobalGeneratorFlow(null);
 },[
  scanScope,globalG3ApiFootballImportProgress?.status,
  globalG3ApiFootballImportProgress?.targets_pending,runGlobalGeneratorFlow,
 ]);
 useEffect(()=>{
  // In an authenticated GLOBAL session, request the owner-scoped G3 report as
  // soon as the current match feed is ready. This primes the guarded OddsRelay
  // discovery/import effect below without requiring a second manual button tap.
  if(scanScope!=="global"||!latestScanQuery.isSuccess||latestScanQuery.isFetching||scan.isPending)return;
  if(!globalValidationRequested)setGlobalValidationRequested(true);
 },[
  scanScope,latestScanQuery.isSuccess,latestScanQuery.isFetching,scan.isPending,
  globalValidationRequested,
 ]);
 useEffect(()=>{
  if(scanScope!=="global"||!globalValidationRequested||!globalValidationQuery.isSuccess||globalValidationQuery.isFetching||
     !latestScanQuery.isSuccess||latestScanQuery.isFetching||
     scan.isPending||globalG3OddsRelayImportBusy||globalG3OddsRelayImportProgress?.status==="complete")return;
  const slot=Math.floor(quotaClock/(15*60_000));
  const attemptKey=today+":"+slot;
  if(autoGlobalG3OddsRelayAttemptedSlot.current===attemptKey)return;
  autoGlobalG3OddsRelayAttemptedSlot.current=attemptKey;
  void runGlobalG3OddsRelayHistoryImport();
 },[
  scanScope,globalValidationRequested,globalValidationQuery.isSuccess,globalValidationQuery.isFetching,
  latestScanQuery.isSuccess,latestScanQuery.isFetching,scan.isPending,
  globalG3OddsRelayImportBusy,globalG3OddsRelayImportProgress?.status,quotaClock,today,
 ]);
 useEffect(()=>{
  if(scanScope!=="global"||!apiKeySaved||!latestScanQuery.isSuccess||latestScanQuery.isFetching||
     scan.isPending||globalG3ApiFootballImportBusy)return;
  // When the phone has a saved API-Football key, use its independent network
  // once per 15-minute slot to advance recent G3 odds without Cloudflare egress.
  const slot=Math.floor(quotaClock/(15*60_000));
  const attemptKey=today+":"+slot;
  if(autoGlobalG3ApiFootballAttemptedSlot.current===attemptKey)return;
  autoGlobalG3ApiFootballAttemptedSlot.current=attemptKey;
  void runGlobalG3ApiFootballRecentHistoryImport();
 },[
  scanScope,apiKeySaved,latestScanQuery.isSuccess,latestScanQuery.isFetching,
  scan.isPending,globalG3ApiFootballImportBusy,quotaClock,today,
 ]);
 if(query.isPending)return <PageLoader/>;
 if(query.isError||!query.data)return <div role="alert" className="surface-card p-5 text-sm text-destructive">
  <div className="font-semibold">Nie udało się pobrać meczów z D1.</div>
  <p className="mt-2 text-xs break-words">{query.error instanceof Error?query.error.message:"Serwer nie zwrócił szczegółów błędu. Odśwież stronę i spróbuj ponownie."}</p>
  <Button className="mt-3" variant="outline" size="sm" onClick={()=>void query.refetch()}>Spróbuj ponownie</Button>
 </div>;
 const data=query.data,predictions=data.predictions as R[],allMatches=data.matches as R[];
 const providerForecastRows=(Array.isArray(data.api_football_forecasts)?data.api_football_forecasts:[]) as R[];
 const providerForecastByMatch=new Map(providerForecastRows.map(row=>[String(row["match_id"]??""),row]));
 const byMatch=new Map<string,R[]>();
 for(const p of predictions){const id=String(p["match_id"]??"");const rows=byMatch.get(id)??[];rows.push(p);byMatch.set(id,rows);}
 const predictionIsGlobal=(row:R)=>{
  const coverage=row["data_coverage"]&&typeof row["data_coverage"]==="object"?row["data_coverage"] as R:{};
  return coverage["global_analysis_only"]===true||String(coverage["global_analysis_only"]??"").toLowerCase()==="true"||String(row["model_version"]??"").toUpperCase().includes("GLOBAL_BETA");
 };
 const matches=allMatches.filter(match=>{
  const rows=byMatch.get(String(match["id"]))??[];
  return isMoneyballMatchInScope({
   country:match["country"],
   competition:match["competition"],
   scanSource:match["scan_source"],
   hasGlobalAnalysisPrediction:rows.some(predictionIsGlobal),
  },scanScope);
 });
 const bettingPredictions=predictions.filter(row=>{
  const coverage=row["data_coverage"]&&typeof row["data_coverage"]==="object"?row["data_coverage"] as R:{};
  return coverage["global_analysis_only"]!==true&&String(coverage["global_analysis_only"]??"").toLowerCase()!=="true";
 });
 const approved=bettingPredictions.filter(x=>x["verdict"]==="WYBRANY").length,rejected=bettingPredictions.length-approved;
 const globalAnalysisPredictionCount=predictions.filter(row=>{
  const coverage=row["data_coverage"]&&typeof row["data_coverage"]==="object"?row["data_coverage"] as R:{};
  return coverage["global_analysis_only"]===true||String(coverage["global_analysis_only"]??"").toLowerCase()==="true";
 }).length;
 const finishedMatches=matches.filter(match=>getVerifiedD1MatchResult(match)!==null).length;
 const liveMatches=matches.filter(match=>["live","inplay","1h","2h","ht","et","p"].includes(String(match["status"]??"").toLowerCase())).length;
 const latest=data.latest_scan as R|null;
 const rawScanResult=scan.data as D1ScanResult|undefined;
 const result=rawScanResult&&rawScanResult.date===selectedScanDate&&(
  scanScope==="global"
   ?rawScanResult.global_analysis_only===true
   :analysisDayMode==="tomorrow"
    ?rawScanResult.tomorrow_analysis_only===true
    :rawScanResult.global_analysis_only!==true&&rawScanResult.tomorrow_analysis_only!==true
 )?rawScanResult:undefined;
 return <div>
  {data.core_fallback===true&&<div role="status" aria-live="polite" className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-100">
   <div className="font-semibold">Terminarz odzyskany w trybie awaryjnym.</div>
   <p className="mt-1 text-xs leading-5 text-amber-100/80">Lista meczów EUROPA jest dostępna. Serwer pominął chwilowo prognozy, snapshoty kursów i wyniki, ponieważ pełny odczyt przekroczył limit zasobów. Żadne typy ani kursy nie zostały dopisane lub wymyślone.</p>
  </div>}
  <PageHeader eyebrow={scanScope==="global"?"GLOBAL · terminarz poza Europą · kursy i kupony":analysisDayMode==="tomorrow"?"EUROPA JUTRO · prognozy przedmeczowe":"EUROPA · terminarz · kursy · model Poisson · Europe/Brussels"} title="Mecze i prognozy"
   description={scanScope==="global"?"GLOBAL: ligi krajowe poziomu 1–2 oraz wybrane puchary i rozgrywki klubowe seniorów mężczyzn poza zakresem EUROPA (Europa geograficzna i kraje UEFA). Europę obsługuje wyłącznie osobny tryb EUROPA. Prognozy, kursy i rozliczenia GLOBAL są odrębne. Przy każdym rynku pokazujemy świeży kurs dla dokładnej selekcji i EV. Generator kuponów zostaje zamknięty do zaliczenia G3, G4 i G6.":analysisDayMode==="tomorrow"?"Osobna analiza europejskich lig na "+selectedScanDate+". Terminarz, prognozy i świeże kursy zapisujemy pod datą jutrzejszą; nie mieszamy ich z dzisiejszym skanem ani kuponami.":"Codziennie pokazujemy dostępne europejskie rozgrywki seniorów mężczyzn: ligi, puchary krajowe i UEFA. Samo wejście do zakładki nie uruchamia analizy ani zapytań API-Football — skan i uzupełnianie historii startują wyłącznie po ręcznym naciśnięciu przycisku. Brak historii lub brak potwierdzonego kursu przedmeczowego blokuje zatwierdzenie, nie widoczność. Kupon używa ostatniej potwierdzonej obserwacji sprzed rozpoczęcia meczu; jej data i źródło pozostają zapisane."}
   actions={<div className="flex flex-col items-end gap-1">
    <div className="flex gap-1">
     <Button size="sm" variant={scanScope==="europe"?"default":"outline"} onClick={()=>{setScanScope("europe");setAnalysisDayMode("today");setGlobalHistoryEnabled(false);}} disabled={scan.isPending}>Europa</Button>
     <Button size="sm" variant={scanScope==="global"?"default":"outline"} onClick={()=>{setScanScope("global");setAnalysisDayMode("today");setGlobalHistoryEnabled(true);}} disabled={scan.isPending}>Global · poza Europą</Button>
    </div>
    {scanScope==="europe"&&analysisDayMode==="today"&&<Button size="sm" variant="outline" onClick={()=>assistantShare.mutate()} disabled={assistantShare.isPending||scan.isPending}>
     {assistantShare.isPending?"Tworzę link…":"Udostępnij raport ChatGPT"}
    </Button>}
    {scanScope==="europe"&&analysisDayMode==="today"&&<label className="flex w-full items-start gap-2 rounded-lg border border-border p-2 text-left text-xs leading-5">
     <input type="checkbox" className="mt-1 accent-primary" checked={europeHistoryEnabled} onChange={event=>setEuropeHistoryEnabled(event.target.checked)} disabled={scan.isPending}/>
     <span><strong>Automatycznie uzupełniaj brakującą historię drużyn z API-Football</strong><br/>Włączone domyślnie dla EUROPA. Skan najpierw używa zweryfikowanej historii D1 i lokalnego cache; zapytania API wykonuje tylko dla drużyn bez kompletnej próbki. Pobiera do 99 ostatnich spotkań, a jeśli po filtrach seniorów i europejskich rozgrywek nadal jest mniej niż 10, sprawdza poprzednie sezony od 2024 r. Wyłącznie dla przyszłych meczów (NS/TBD), z potwierdzonym limitem API i rezerwą na pobranie kursów. Wyniki są zapisywane idempotentnie jako zweryfikowane dane. Możesz odznaczyć tę opcję, aby pominąć dodatkowe pobieranie; bez 10/10 i pokrycia 55% typ pozostaje zablokowany.</span>
    </label>}
    {scanScope==="europe"&&analysisDayMode==="tomorrow"&&<div className="w-full rounded-lg border border-primary/25 bg-primary/5 p-2 text-left text-xs leading-5 text-muted-foreground">
     Jutrzejszy skan korzysta z zapisanej historii D1 i archiwum europejskiego. Dodatkowe pobieranie historii drużyn jest wyłączone w tym przebiegu, aby nie zużywać budżetu API przed pobraniem kursów.
    </div>}
    {scanScope==="global"&&<label className="flex w-full items-start gap-2 rounded-lg border border-border p-2 text-left text-xs leading-5">
     <input type="checkbox" className="mt-1 accent-primary" checked={globalHistoryEnabled} onChange={event=>setGlobalHistoryEnabled(event.target.checked)} disabled={scan.isPending}/>
     <span><strong>Uzupełnij brakującą historię z API-Football</strong><br/>Wspólne archiwum GLOBAL łączy wyniki tej samej drużyny w obrębie tego samego kraju, również z jej ligi i pucharów krajowych. Dla każdej drużyny pobiera do 99 ostatnich spotkań w jednym zapytaniu. Model GLOBAL wymaga co najmniej 10 wcześniejszych, zweryfikowanych wyników na każdą drużynę i pokrycia modelu co najmniej 55%; z dostępnej historii wykorzystuje maksymalnie 17 najnowszych. Rozgrywki kontynentalne pozostają ograniczone do dokładnego turnieju. Do 100 zapytań na skan, z rzeczywistym budżetem ograniczonym potwierdzonym dziennym i minutowym limitem API-Football. Tempo Pro/Ultra/Mega: maksymalnie 2 zapytania na sekundę. Cache: 12 godzin przy próbie co najmniej 10 wyników, 6 godzin przy krótszej próbce. Nie pobiera kursów ani nie tworzy kuponów.</span>
    </label>}
    {scanScope==="europe"&&<Button className="w-full" variant="outline" onClick={()=>scanPreflight.mutate()} disabled={scanPreflight.isPending||scan.isPending}>
      <Database className={scanPreflight.isPending?"animate-pulse":""}/>
      {scanPreflight.isPending?"Sprawdzam D1…":"Sprawdź D1 · bez skanu"}
     </Button>}
     <Button onClick={startScan} disabled={scan.isPending||(scanScope==="europe"&&oddsContinuation.blockedReason!==null)}><ScanLine className={scan.isPending?"animate-pulse":""}/>{scan.isPending?"Analizuję…":scanScope==="global"?(oddsContinuation.blockedReason?"Uruchom GLOBAL z PropLine":oddsContinuation.pending?"Kontynuuj kursy GLOBAL":globalHistoryEnabled&&apiKeySaved?"Uruchom GLOBAL + historię":"Uruchom GLOBAL"):analysisDayMode==="tomorrow"?(oddsContinuation.blockedReason==="DAILY_LIMIT"?"Limit dzienny — kursy wstrzymane":oddsContinuation.blockedReason==="MINUTE_LIMIT"?"Limit minutowy — odczekaj":oddsContinuation.pending?"Kontynuuj kursy na jutro":"Analizuj mecze na jutro"):oddsContinuation.blockedReason==="DAILY_LIMIT"?"Limit dzienny — kursy wstrzymane":oddsContinuation.blockedReason==="MINUTE_LIMIT"?"Limit minutowy — odczekaj":oddsContinuation.pending?"Kontynuuj pobieranie kursów":europeHistoryEnabled?"Uruchom skan + historię":"Uruchom skan"}</Button>
    {scanPreflight.data&&scanScope==="europe"&&<div className="w-full rounded-lg border border-border p-2 text-left text-xs leading-5" aria-live="polite">
      <div className="font-semibold">{scanPreflight.data.ready?"D1 gotowe":"Diagnostyka D1 · "+scanPreflight.data.diagnostic_stage}</div>
      <div>Sesja: {scanPreflight.data.session_status}</div>
      <div className="grid grid-cols-2 gap-x-3">
       {([
        ["main","Główna baza"],
        ["predictions_a","Prognozy A"],
        ["predictions_b","Prognozy B"],
        ["odds","Kursy"],
       ] as const).map(([key,label])=>{
        const item=scanPreflight.data!.databases[key];
        return <div key={key} className={item.binding_present&&item.query_ok?"text-emerald-500":"text-destructive"}>
         {label}: {item.binding_present&&item.query_ok?"OK":item.error_code??"brak odpowiedzi"}
        </div>;
       })}
      </div>
      <div className="text-muted-foreground">API-Football: nie wywołano · zapisów: 0 · {scanPreflight.data.checked_at}</div>
     </div>}
     {scanPreflight.error&&scanScope==="europe"&&<div className="w-full rounded-lg border border-destructive/40 p-2 text-left text-xs text-destructive" role="alert">
      Diagnostyka D1: {scanPreflight.error.message}
     </div>}
     {oddsContinuation.pending&&!(scanScope==="global"&&oddsContinuation.blockedReason)&&<span className="text-[11px] text-muted-foreground">{(scanScope==="global"?"GLOBAL · ":analysisDayMode==="tomorrow"?"EUROPA JUTRO · ":"EUROPA · ")+(oddsContinuation.blockedReason==="DAILY_LIMIT"?"zapisano stronę "+oddsContinuation.nextPage+"/"+oddsContinuation.pagesTotal+" · limit dzienny wyczerpany":oddsContinuation.blockedReason==="MINUTE_LIMIT"?"zapisano stronę "+oddsContinuation.nextPage+"/"+oddsContinuation.pagesTotal+" · krótka przerwa API":"następna strona kursów "+oddsContinuation.nextPage+"/"+oddsContinuation.pagesTotal)}</span>}
   </div>}/>
  {scanScope==="europe"&&<section className="surface-card mb-4 flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4" aria-label="Wybór dnia analizy">
   <div className="min-w-0">
    <div className="eyebrow text-primary">Terminarz EUROPA</div>
    <h2 className="mt-1 font-display text-lg font-bold">{analysisDayMode==="tomorrow"?"Jutrzejsze mecze":"Dzisiejsze mecze"}</h2>
    <p className="mt-1 text-xs text-muted-foreground">{selectedScanDate} · Europe/Brussels{analysisDayMode==="tomorrow"?" · oddzielny skan analityczny, bez zapisu kuponów": " · dzienny skan i generator kuponów"}</p>
   </div>
   <div className="flex w-full gap-2 sm:w-auto">
    <Button size="sm" className="flex-1 sm:flex-none" variant={analysisDayMode==="today"?"default":"outline"} onClick={()=>setAnalysisDayMode("today")} disabled={scan.isPending}>Dzisiaj</Button>
    <Button size="sm" className="flex-1 sm:flex-none" variant={analysisDayMode==="tomorrow"?"default":"outline"} onClick={()=>setAnalysisDayMode("tomorrow")} disabled={scan.isPending}>Jutro</Button>
   </div>
  </section>}
  {scanScope==="global"&&<section className="surface-card mb-4 p-3 sm:p-4" aria-live="polite">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0">
     <div className="eyebrow text-primary">Kontrola dopuszczenia · tryb GLOBAL</div>
     <h2 className="mt-1 font-bold">Bramki jakości kuponów GLOBAL</h2>
     <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">Po wejściu w GLOBAL raport G3 i ograniczony importer archiwum OddsRelay uruchamiają się automatycznie w zalogowanej sesji. Pobieranie zatrzymuje się przed rezerwą tokenów; kupon powstanie dopiero po przejściu wymaganych bramek G3, G4 i G6.</p>
    </div>
    <div className="flex flex-wrap items-center gap-2">
     <Badge variant={globalGeneratorReadiness?.generator_ready?"success":"warning"}>{!globalGeneratorReadiness?"BRAMKI NIEZWERYFIKOWANE":globalGeneratorReadiness.generator_ready?"GENERATOR GLOBAL AKTYWNY":globalGeneratorReadiness.bootstrap_ready?"GOTOWY DO KUPONU KONTROLNEGO":globalGeneratorReadiness.status==="BOOTSTRAP_IN_PROGRESS"?"KUPON KONTROLNY W TOKU":"ZAPIS GLOBAL ZABLOKOWANY"}</Badge>
     <Button size="sm" variant="outline" onClick={()=>{if(!globalValidationRequested){setGlobalValidationRequested(true);return;}void globalValidationQuery.refetch();}} disabled={globalValidationQuery.isFetching}>
      <RefreshCw className={globalValidationQuery.isFetching?"animate-spin":""}/>
      {globalValidationQuery.isFetching?"Sprawdzam…":globalValidationRequested?"Odśwież G3":"Sprawdź G3"}
     </Button>
    </div>
   </div>
   {globalValidationRequested&&globalValidationQuery.isPending&&!globalValidationQuery.data&&<p className="mt-3 text-xs text-muted-foreground">Pobieram właścicielski raport G3…</p>}
   {globalValidationRequested&&globalValidationQuery.isError&&<div className="mt-3 rounded-lg border border-warning/40 p-3 text-xs text-warning">Nie udało się odczytać raportu G3: {globalValidationQuery.error instanceof Error?globalValidationQuery.error.message:"nieznany błąd"}. Odśwież raport po chwili; ponowne logowanie jest potrzebne tylko przy błędzie UNAUTHENTICATED.</div>}
   {globalG3&&globalValidationQuery.data&&<div className="mt-3 rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <div className="font-semibold text-sm">G3 · chronologiczna walidacja modelu</div>
     <Badge variant={globalG3.gate==="PASS"?"success":"warning"}>{globalG3GateLabel}</Badge>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
     <Button size="sm" variant="outline" onClick={()=>void runGlobalG3HistoricalOddsImport()} disabled={globalG3HistoryImportBusy}>
      <Database className={globalG3HistoryImportBusy?"animate-pulse":""}/>
      {globalG3HistoryImportBusy?"Pobieram archiwum…":"Uzupełnij historyczne 1/X/2"}
     </Button>
     <Button size="sm" variant="outline" onClick={()=>void runGlobalG3ApiFootballRecentHistoryImport()} disabled={globalG3ApiFootballImportBusy}>
      <Database className={globalG3ApiFootballImportBusy?"animate-pulse":""}/>
      {globalG3ApiFootballImportBusy?"Pobieram 7-dniową historię…":"API-Football Pro · 7 dni historii"}
     </Button>
     {scanScope==="global"&&<Button size="sm" variant="outline" onClick={()=>void runGlobalG3OddsRelayHistoryImport()} disabled={globalG3OddsRelayImportBusy}>
      <Database className={globalG3OddsRelayImportBusy?"animate-pulse":""}/>
      {globalG3OddsRelayImportBusy?"Pobieram archiwum OddsRelay…":"OddsRelay · historyczne 1/X/2"}
     </Button>}
     {globalG3ApiFootballImportProgress&&<span className="text-[11px] text-muted-foreground">
      API-Football: {globalG3ApiFootballImportProgress.targets_processed}/{globalG3ApiFootballImportProgress.targets_total} meczów · {globalG3ApiFootballImportProgress.quotes_saved_total} zapisanych kursów · oczekuje {globalG3ApiFootballImportProgress.targets_pending}
     </span>}
     {scanScope==="global"&&globalG3OddsRelayImportProgress&&<span className="text-[11px] text-muted-foreground">
      OddsRelay: {globalG3OddsRelayImportProgress.jobs_completed??0}/{globalG3OddsRelayImportProgress.jobs_total??0} zadań · {globalG3OddsRelayImportProgress.quotes_saved_total??0} kursów · G3 walidacja {globalG3OddsRelayImportProgress.validation_targets_in_archive??0} / holdout {globalG3OddsRelayImportProgress.holdout_targets_in_archive??0} · tokeny {globalG3OddsRelayImportProgress.tokens_spent??0}
     </span>}
     {globalG3HistoryImportProgress&&<span className="text-[11px] text-muted-foreground">
      {globalG3HistoryImportProgress.phase==="discover"
       ?"Okna dat "+(globalG3HistoryImportProgress.discovery_windows_queried??globalG3HistoryImportProgress.tournaments_queried)+"/"+(globalG3HistoryImportProgress.discovery_windows_total??globalG3HistoryImportProgress.tournaments_total)+" · następne okno w slocie co 30 min"+(globalG3HistoryImportProgress.next_discovery_at?" · "+globalG3HistoryImportProgress.next_discovery_at:"")
       :globalG3HistoryImportProgress.phase==="import"
        ?"Mecze "+globalG3HistoryImportProgress.historical_fixtures_queried+"/"+globalG3HistoryImportProgress.historical_fixtures_total+" · zapytania historii "+(globalG3HistoryImportProgress.historical_odds_requests??0)+" · bukmacherzy "+(globalG3HistoryImportProgress.historical_bookmaker_batch_cursor??0)+"/"+(globalG3HistoryImportProgress.historical_bookmaker_batches_total??0)+" · kursy "+globalG3HistoryImportProgress.quotes_saved
        :globalG3HistoryImportProgress.phase==="complete"
         ?"Gotowe · "+globalG3HistoryImportProgress.quotes_saved+" kursów · zapytania historii "+(globalG3HistoryImportProgress.historical_odds_requests??0)
         :globalG3HistoryImportProgress.note}
     </span>}
    </div>
    {globalG3HistoryImportProgress&&!globalG3HistoryImportProgress.key_configured&&<p className="text-[11px] leading-5 text-warning">
     Wymagany jest sekret ODDSPAPI_API_KEY w ustawieniach produkcyjnego Cloudflare Worker. Nie wpisuj klucza do aplikacji ani do czatu.
    </p>}
    {globalG3HistoryImportProgress?.provider_plan==="FREE"&&<p className="text-[11px] leading-5 text-success">
     Darmowy plan potwierdzony · limit katalogu {globalG3HistoryImportProgress.provider_request_limit} zapytań · wykorzystano przy starcie {globalG3HistoryImportProgress.provider_request_count_at_init} · bukmacherzy: {globalG3HistoryImportProgress.provider_bookmakers.join(", ")}. Historia kursów nie zużywa limitu.
    </p>}
    {globalG3HistoryImportProgress&&globalG3HistoryImportProgress.key_configured&&<p className="text-[11px] leading-5 text-muted-foreground">
     {globalG3HistoryImportProgress.note} · triplet-y kompletne: {globalG3HistoryImportProgress.fixtures_with_triplets} · niekompletne: {globalG3HistoryImportProgress.fixtures_without_triplets}.
    </p>}
    <div className="mt-3 rounded-lg border border-border p-3">
     <p className="text-[11px] leading-5 text-muted-foreground">API-Football Pro uzupełnia wyłącznie ostatnie 7 dni historii kursów. Nie zastępuje pełnego archiwum dla starszych sezonów.</p>
     <div className="mt-2 rounded-lg bg-muted/30 p-3">
      <div className="text-sm font-semibold">Archiwum Odds-API.io — wyłączone w GLOBAL</div>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Publiczny zbiór obejmuje wyłącznie England Premier League, czyli ligę z Europy. GLOBAL analizuje rozgrywki poza Europą, dlatego ten zbiór nie może dostarczyć prawidłowych meczów do G3. Automatyczny import i harmonogram zostały wyłączone; żadne nowe rekordy nie będą przypisywane do GLOBAL z tego źródła.</p>
     </div>
    </div>
    <div className="mt-3 rounded-lg border border-border p-3">
     <div className="font-semibold text-sm">Import ręcznie pobranego archiwum CSV · dowolne źródło</div>
     <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Importuj ręcznie pobrane archiwum tylko dla lig dopuszczonych do GLOBAL poza Europą. Egipt i wszystkie jego rozgrywki są wykluczone i zostaną odrzucone przez walidację zakresu. Format H/D/A (1X2) jest obsługiwany; wymagane są prawdziwe kursy, wiarygodne źródło i jednoznaczne dopasowanie meczu.</p>
     <p className="mt-1 text-[11px] leading-5 text-warning">Eksport musi wykonać użytkownik ręcznie przez normalny przycisk strony. Regulamin Footiqo zabrania automatycznego scrapowania i automatycznych pobrań CSV. Ta aplikacja nie pobiera plików z Footiqo.</p>
     <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Importer obsługuje kolumny id, matchDate, Country, League, homeTeam, awayTeam, H, D, A. Sprawdza kolejność gospodarzy/gości, kraj, ligę, datę i jednoznaczność meczu. Nie tworzy timestampów, nie nadpisuje zapisanych kursów i nie wykonuje zapytań do zewnętrznych providerów.</p>
     <div className="mt-3 rounded-lg bg-muted/30 p-3">
      <div className="text-xs font-semibold">Darmowe archiwa Footiqo · ligi spoza Europy</div>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Te publiczne strony pokazują archiwalne wyniki i kursy zamknięcia 1X2 z 1xBet. Eksportuj CSV ręcznie tylko wtedy, gdy data, liga i dokładna para drużyn występują w celach G3. Te ligi nie zastępują brakujących meczów Bahrajnu, Libii, Etiopii, Maroka, Tajlandii, Iranu ani Mauretanii, jeśli nie ma dokładnego dopasowania. Egipt jest wykluczony.</p>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
       <a className="text-primary underline underline-offset-2" href="https://footiqo.com/database/leagues/brazil-serie-b/" target="_blank" rel="noreferrer" onClick={()=>configureFootiqoArchive("https://footiqo.com/database/leagues/brazil-serie-b/")}>Brazil · Serie B</a>
       <a className="text-primary underline underline-offset-2" href="https://footiqo.com/database/leagues/chile-liga-de-primera/" target="_blank" rel="noreferrer" onClick={()=>configureFootiqoArchive("https://footiqo.com/database/leagues/chile-liga-de-primera/")}>Chile · Liga de Primera</a>
       <a className="text-primary underline underline-offset-2" href="https://footiqo.com/database/leagues/ecuador-liga-pro/" target="_blank" rel="noreferrer" onClick={()=>configureFootiqoArchive("https://footiqo.com/database/leagues/ecuador-liga-pro/")}>Ecuador · Liga Pro</a>
       <a className="text-primary underline underline-offset-2" href="https://footiqo.com/database/leagues/peru-liga-1/" target="_blank" rel="noreferrer" onClick={()=>configureFootiqoArchive("https://footiqo.com/database/leagues/peru-liga-1/")}>Peru · Liga 1</a>
       <a className="text-primary underline underline-offset-2" href="https://footiqo.com/database/leagues/china-super-league/" target="_blank" rel="noreferrer" onClick={()=>configureFootiqoArchive("https://footiqo.com/database/leagues/china-super-league/")}>China · Super League</a>
       <a className="text-primary underline underline-offset-2" href="https://footiqo.com/database/leagues/japan-j1-league/" target="_blank" rel="noreferrer" onClick={()=>configureFootiqoArchive("https://footiqo.com/database/leagues/japan-j1-league/")}>Japan · J1 League</a>
       <a className="text-primary underline underline-offset-2" href="https://footiqo.com/database/leagues/mexico-liga-mx/" target="_blank" rel="noreferrer" onClick={()=>configureFootiqoArchive("https://footiqo.com/database/leagues/mexico-liga-mx/")}>Mexico · Liga MX</a>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-warning">Eksport wykonuj ręcznie na stronie Bet-Done. Dane katalogu kończą się obecnie na sezonie 2025; importer dopasuje tylko mecze z identycznym krajem, rozgrywkami, datą i kolejnością gospodarzy/gości. Egipt nie jest dodany.</p>
     </div>
     <div className="mt-3 rounded-lg bg-muted/30 p-3">
      <div className="text-xs font-semibold">Bet-Done · darmowe archiwalne kursy zamknięcia 1/X/2</div>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Kliknięcie ligi ustawia dostawcę i bukmachera w formularzu poniżej. Na stronie wybierz rok, użyj zwykłego przycisku CSV, a następnie wróć i wskaż pobrany plik.</p>
      <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/ethiopia-ethiopian-premier-league" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/ethiopia-ethiopian-premier-league")}>Ethiopia · Premier League</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/morocco-botola-pro" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/morocco-botola-pro")}>Morocco · Botola Pro</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/morocco-botola-pro-2" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/morocco-botola-pro-2")}>Morocco · Botola 2</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/iran-persian-gulf-pro-league" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/iran-persian-gulf-pro-league")}>Iran · Persian Gulf Pro League</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/iran-azadegan-league" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/iran-azadegan-league")}>Iran · Azadegan League</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/bahrain-bahraini-premier-league" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/bahrain-bahraini-premier-league")}>Bahrain · Premier League</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/ghana-ghana-premier-league" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/ghana-ghana-premier-league")}>Ghana · Premier League</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/jamaica-jamaica-premier-league" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/jamaica-jamaica-premier-league")}>Jamaica · Premier League</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/mauritania-mauritania-super-d1" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/mauritania-mauritania-super-d1")}>Mauritania · Super D1</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/thailand-thai-league-1" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/thailand-thai-league-1")}>Thailand · League 1</a>
       <a className="text-primary underline underline-offset-2" href="https://bet-done.com/en/knowledge/databases/football/thailand-thai-league-2" target="_blank" rel="noreferrer" onClick={()=>configureBetDoneArchive("https://bet-done.com/en/knowledge/databases/football/thailand-thai-league-2")}>Thailand · League 2</a>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-warning">Źródła obejmują archiwa do 2025 r. i nie zawierają wszystkich lig GLOBAL. Nie podmieniamy nazw rozgrywek ani nie dopasowujemy podobnych par drużyn na siłę.</p>
     </div>
     <div className="mt-3 rounded-lg border border-border bg-muted/20 p-3">
      <div className="text-xs font-semibold">Vigarchive Africa · pełna historia 1X2 z timestampami · $139</div>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Archiwum obejmuje Botola Pro 1 i Algerian Ligue Professionnelle 1. Tabela odds_1x2 zawiera osobny wiersz dla każdej zmiany kursu Pinnacle, Bet365, SBOBET lub Singbet z czasem UTC. Adapter łączy match_id z matches.csv, wybiera ostatni kompletny kurs przed kickoffem i nigdy nie łączy bukmacherów. Darmowa próbka Kaggle dotyczy ligi egipskiej, więc sprawdza format, nie nasze mecze.</p>
      <div className="mt-2 flex flex-wrap gap-2">
       <a className="text-xs text-primary underline underline-offset-2" href="https://vigarchive.com/datasets/football-odds-africa/" target="_blank" rel="noreferrer">Oferta i licencja $139</a>
       <a className="text-xs text-primary underline underline-offset-2" href="https://www.kaggle.com/datasets/archangel0x01/football-odds-africa-sample" target="_blank" rel="noreferrer">Darmowa próbka / schemat CSV</a>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-warning">Pełne archiwum jest płatne i nie zostało kupione. Nie udostępniaj surowych plików dalej: licencja dostawcy ogranicza je do jednego użytkownika i użycia wewnętrznego. Wybierz lokalnie matches.csv.gz (lub matches.csv) i pliki odds_1x2 CSV wypakowane z legalnie posiadanego archiwum. Import dotyczy tylko Morocco Botola Pro i Algeria Ligue 1, lat 2024–2026 do 30.11.2026. Żadna lista meczów właściciela nie jest wysyłana do dostawcy.</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
       <label className="text-xs">Bukmacher — importuj każdy osobno
        <select className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={vigarchiveBookmaker} onChange={event=>setVigarchiveBookmaker(event.target.value as VigarchiveBookmaker)}>
         <option value="Pinnacle">Pinnacle</option>
         <option value="Bet365">Bet365</option>
         <option value="SBOBET">SBOBET</option>
         <option value="Singbet">Singbet</option>
        </select>
       </label>
       <label className="text-xs">Plik metadanych matches.csv.gz / matches.csv
        <input className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm" type="file" accept=".csv,.gz,.csv.gz,text/csv,application/gzip" onChange={event=>{const file=event.target.files?.[0]??null;if(file&&file.size>10*1024*1024){toast.error("Plik matches przekracza 10 MB.");setVigarchiveMatchesFile(null);return;}setVigarchiveMatchesFile(file);setVigarchiveImportResult(null);setVigarchiveImportSummary(null);}}/>
       </label>
       <label className="text-xs sm:col-span-2">Pliki odds_1x2 CSV — wybierz wszystkie części (maks. 50)
        <input className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm" type="file" multiple accept=".csv,.gz,.csv.gz,text/csv,application/gzip" onChange={event=>{const files=Array.from(event.target.files??[]);if(files.length>50){toast.error("Wybierz maksymalnie 50 plików odds_1x2.");setVigarchiveOddsFiles([]);return;}const oversized=files.filter(file=>file.size>4*1024*1024);if(oversized.length){toast.error("Każdy plik odds_1x2 musi mieć maksymalnie 4 MB.");setVigarchiveOddsFiles([]);return;}setVigarchiveOddsFiles(files);setVigarchiveImportResult(null);setVigarchiveImportSummary(null);}}/>
       </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
       <Button size="sm" onClick={()=>void importVigarchiveG3()} disabled={vigarchiveImportBusy||!vigarchiveMatchesFile||!vigarchiveOddsFiles.length}>
        <Database className={vigarchiveImportBusy?"animate-pulse":""}/>
        {vigarchiveImportBusy?"Importuję "+vigarchiveBookmaker+"…":"Przygotuj i importuj "+vigarchiveBookmaker}
       </Button>
       <span className="text-[11px] text-muted-foreground">{vigarchiveMatchesFile?vigarchiveMatchesFile.name:"Brak matches.csv"} · {vigarchiveOddsFiles.length} plików odds_1x2</span>
       {vigarchiveImportProgress&&<span className="basis-full text-[11px] text-muted-foreground">{vigarchiveImportProgress}</span>}
      </div>
      {vigarchiveImportSummary&&<div className="mt-2 text-[11px] leading-5 text-muted-foreground">
       Mecze źródłowe w dwóch ligach: {vigarchiveImportSummary.target_competition_matches} · zmiany kursu sprawdzone: {vigarchiveImportSummary.odds_rows_scanned} · wybrany bukmacher: {vigarchiveImportSummary.selected_bookmaker_rows} · ceny przed kickoffem: {vigarchiveImportSummary.pre_kickoff_updates} · po kickoffie odrzucone: {vigarchiveImportSummary.post_kickoff_updates_skipped} · ostatnie kursy: {vigarchiveImportSummary.unique_last_pre_kickoff_quotes} · Botola Pro: {vigarchiveImportSummary.unique_quotes_by_competition["Botola Pro"]} · Algeria Ligue 1: {vigarchiveImportSummary.unique_quotes_by_competition["Ligue 1"]}
      </div>}
      {vigarchiveImportResult&&<p className="mt-2 text-[11px] leading-5 text-muted-foreground">
       Zapisane kursy 1/X/2: {vigarchiveImportResult.quotes_inserted??0} · mecze dopasowane dokładnie: {vigarchiveImportResult.unique_matches_linked??0} · bez meczu: {vigarchiveImportResult.unmatched_rows??0} · niejednoznaczne: {vigarchiveImportResult.ambiguous_rows??0} · nieprawidłowy timestamp: {vigarchiveImportResult.invalid_timestamp_rows??0}
       {vigarchiveImportResult.error&&<span className="block text-destructive">{vigarchiveImportResult.error}</span>}
      </p>}
     </div>
     <div className="mt-3 rounded-lg border border-border bg-muted/20 p-3">
      <div className="text-xs font-semibold">Olivier Sports Data · archiwum open/closing 7 lig · $199</div>
      <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Aktualna oferta obejmuje 17 689 meczów do 30.11.2026 i 832 079 cen otwarcia/zamknięcia od pięciu nazwanych bukmacherów. Każda cena ma własny czas UTC. To nie jest pełna historia każdego ruchu kursu — tick-by-tick jest dostępne na zapytanie. Wybierz bukmachera; parser czyta tylko jego kolumny Close 1/X/2 i czas UTC.</p>
      <div className="mt-2 flex flex-wrap gap-2">
       <Button size="sm" variant="outline" onClick={()=>configureOlivierArchive("Pinnacle")}>Pinnacle</Button>
       <Button size="sm" variant="outline" onClick={()=>configureOlivierArchive("Bet365")}>Bet365</Button>
       <Button size="sm" variant="outline" onClick={()=>configureOlivierArchive("Unibet")}>Unibet</Button>
       <Button size="sm" variant="outline" onClick={()=>configureOlivierArchive("Betfair Sportsbook")}>Betfair</Button>
       <Button size="sm" variant="outline" onClick={()=>configureOlivierArchive("Betsson")}>Betsson</Button>
       <a className="self-center text-xs text-primary underline underline-offset-2" href="https://sportsdataolivier.gumroad.com/l/gxvqou" target="_blank" rel="noreferrer" onClick={()=>configureOlivierArchive("Pinnacle")}>Oferta $199</a>
       <a className="self-center text-xs text-primary underline underline-offset-2" href="https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats" target="_blank" rel="noreferrer" onClick={()=>configureOlivierArchive("Pinnacle","https://huggingface.co/datasets/oliviersportsdata/Asia-Africa-Football-Timestamped-Odds-Pinnacle-Match-Stats")}>Darmowa próbka 20 meczów</a>
      </div>
      <p className="mt-2 text-[10px] leading-4 text-warning">To archiwum otwarcia/zamknięcia za $199, nie pełna historia każdego ruchu kursu. Dane kończą się 30.11.2026; datowo pasuje najwyżej 142 celów development (104 Botola Pro +38 Algeria), ale rzeczywiste kursy zależą od bukmachera i braków w archiwum. Botola 2 nie jest w pakiecie. Bezpłatna próbka ma 20 meczów i nie zalicza progu 30. Pełne ruchy pre-match są dostępne na osobne zapytanie. Dziel CSV na części do 4 MB / 5 000 wierszy; możesz wybrać do 50 części, importowanych kolejno. Każdy bukmacher osobno. Niczego nie kupujemy ani nie pobieramy automatycznie.</p>
     </div>
     <div className="mt-3 grid gap-2 sm:grid-cols-2">
      <label className="text-xs">Dostawca / archiwum
       <input className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={g3CsvProvider} onChange={event=>setG3CsvProvider(event.target.value)} placeholder="np. historical odds CSV"/>
      </label>
      <label className="text-xs">Bukmacher
       <input className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={g3CsvBookmaker} onChange={event=>setG3CsvBookmaker(event.target.value)} placeholder="np. Pinnacle / Bet365"/>
      </label>
      <label className="text-xs sm:col-span-2">Adres strony źródłowej (https)
       <input className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={g3CsvSourceUrl} onChange={event=>setG3CsvSourceUrl(event.target.value)} placeholder="https://..."/>
      </label>
      <label className="text-xs">Kraj (jeśli nie ma go w CSV)
       <input className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={g3CsvSourceCountry} onChange={event=>setG3CsvSourceCountry(event.target.value)} placeholder="np. Brazil"/>
      </label>
      <label className="text-xs">Rozgrywki (jeśli nie ma ich w CSV)
       <input className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={g3CsvSourceCompetition} onChange={event=>setG3CsvSourceCompetition(event.target.value)} placeholder="np. Premier League"/>
      </label>
      <label className="text-xs sm:col-span-2">Pliki CSV — możesz wybrać kilka części naraz
       <input className="mt-1 block w-full rounded-md border border-border bg-background px-3 py-2 text-sm" type="file" multiple accept=".csv,text/csv" onChange={event=>{
        const files=Array.from(event.target.files??[]);
        if(files.length>50){toast.error("Wybierz maksymalnie 50 plików w jednej partii.");setG3CsvFiles([]);return;}
        const tooLarge=files.filter(file=>file.size>4*1024*1024);
        if(tooLarge.length){toast.error("Każdy plik musi mieć maksymalnie 4 MB. Podziel: "+tooLarge.map(file=>file.name).slice(0,3).join(", "));setG3CsvFiles([]);return;}
        setG3CsvFiles(files);setG3CsvImportResult(null);
       }}/>
      </label>
      <label className="text-xs sm:col-span-2">Rodzaj czasu kursu
       <select className="mt-1 w-full rounded-md border border-border bg-background px-3 py-2 text-sm" value={g3CsvTimeKind} onChange={event=>{setG3CsvTimeKind(event.target.value as "timestamped"|"closing_before_kickoff");setG3CsvClosingConfirmed(false);}}>
        <option value="closing_before_kickoff">Kurs zamknięcia · ostatni przed rozpoczęciem</option>
        <option value="timestamped">Każdy kurs ma własny timestamp</option>
       </select>
      </label>
      {g3CsvTimeKind==="closing_before_kickoff"&&<label className="flex items-start gap-2 text-xs leading-5 sm:col-span-2">
       <input className="mt-1" type="checkbox" checked={g3CsvClosingConfirmed} onChange={event=>setG3CsvClosingConfirmed(event.target.checked)}/>
       <span>Potwierdzam, że dokumentacja wskazanego źródła definiuje te wartości jako kursy zamknięcia, czyli ostatnie ceny przed rozpoczęciem meczu. Nie wpisujemy fikcyjnego timestampu.</span>
      </label>}
     </div>
     <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button size="sm" onClick={()=>void importGlobalG3ManualCsv()} disabled={g3CsvImportBusy||!g3CsvFiles.length}>
       <Database className={g3CsvImportBusy?"animate-pulse":""}/>
       {g3CsvImportBusy?"Importuję "+g3CsvFiles.length+" plików…":"Importuj archiwum do G3"}
      </Button>
      <span className="text-[11px] text-muted-foreground">{g3CsvFiles.length?g3CsvFiles.length+" plików · "+Math.ceil(g3CsvFiles.reduce((sum,file)=>sum+file.size,0)/1024)+" KB łącznie":"Nie wybrano plików"}</span>
      {g3CsvImportProgress&&<span className="basis-full text-[11px] text-muted-foreground">{g3CsvImportProgress}</span>}
     </div>
     {g3CsvImportResult&&<p className="mt-2 text-[11px] leading-5 text-muted-foreground">
      Dopasowania w plikach: {g3CsvImportResult.unique_matches_linked??0} · wiersze bez meczu: {g3CsvImportResult.unmatched_rows??0} · niejednoznaczne: {g3CsvImportResult.ambiguous_rows??0} · błędne timestampy: {g3CsvImportResult.invalid_timestamp_rows??0} · zapisane kursy: {g3CsvImportResult.quotes_inserted??0} · pominięte jako już zapisane: {g3CsvImportResult.quotes_not_inserted_as_already_present??0}.
     </p>}
     <p className="mt-1 text-[11px] leading-5 text-muted-foreground">Wymagane: 1/X/2 tego samego meczu i bukmachera, poprawne daty oraz jednoznaczne dopasowanie do historii GLOBAL. Kursy zapisujemy bez nadpisywania wcześniej zapisanych cen.</p>
    </div>
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
     <div className="rounded-lg bg-muted/40 p-2"><div className="eyebrow">Historia właściciela</div><div className="num mt-1 text-lg font-bold">{globalG3.owner_verified_history_fixtures} / 60</div></div>
     <div className="rounded-lg bg-muted/40 p-2"><div className="eyebrow">Walidacja modelu</div><div className="num mt-1 text-lg font-bold">{globalG3.validation.evaluated} / {globalG3.policy.validation_min}</div></div>
     <div className="rounded-lg bg-muted/40 p-2"><div className="eyebrow">Nietykany holdout</div><div className="num mt-1 text-lg font-bold">{globalG3.untouched_holdout.evaluated} / {globalG3.policy.holdout_min}</div></div>
     <div className="rounded-lg bg-muted/40 p-2"><div className="eyebrow">Kursy · walidacja</div><div className="num mt-1 text-lg font-bold">{globalG3.market_implied_comparison.validation_sample} / {globalG3.policy.validation_min}</div></div>
     <div className="rounded-lg bg-muted/40 p-2"><div className="eyebrow">Kursy · holdout</div><div className="num mt-1 text-lg font-bold">{globalG3.market_implied_comparison.holdout_sample} / {globalG3.policy.holdout_min}</div></div>
    </div>
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
     <span>Kompletne triplet-y 1X2: {globalG3.market_implied_comparison.complete_bookmaker_triplets}</span>
     <span>Wiersze kursów właściciela odczytane: {globalValidationQuery.data.owner_market_quote_rows_read}</span>
     <span>Właściciel ma archiwalne kursy w ODDS: {globalValidationQuery.data.owner_has_any_saved_market_quotes?"tak":"nie"}</span>
     <span>Kompletne mecze archiwum ODDS odczytane: {globalValidationQuery.data.owner_market_odds_archive_match_rows_read}</span>
     <span>Dokładne pary gospodarzy/gości znalezione w całym archiwum: {globalValidationQuery.data.owner_market_odds_match_team_pair_candidates}</span>
     <span>Pary z tym samym krajem i rozgrywkami: {globalValidationQuery.data.owner_market_odds_match_scope_match_candidates}</span>
     <span>Niezgodność kraju/rozgrywek: {globalValidationQuery.data.owner_market_odds_match_scope_mismatch_candidates}</span>
     <span>Odrzucone: kraj {globalValidationQuery.data.owner_market_odds_match_rejected_country_candidates}</span>
     <span>Odrzucone: rozgrywki {globalValidationQuery.data.owner_market_odds_match_rejected_competition_candidates}</span>
     {globalValidationQuery.data.owner_market_odds_match_scope_mismatch_samples.length>0&&<div className="basis-full text-[11px] leading-5">
      <strong>Ten sam duet, ale inny kraj/rozgrywki:</strong> {globalValidationQuery.data.owner_market_odds_match_scope_mismatch_samples.slice(0,5).map((sample)=>sample.target_country+" / "+sample.target_competition+" → "+sample.odds_country+" / "+sample.odds_competition+" ("+sample.count+")").join("; ")}
     </div>}
     <span>Przykłady różnic nazw drużyn: {globalValidationQuery.data.owner_market_odds_match_team_name_mismatch_samples.length}</span>
     {globalValidationQuery.data.owner_market_odds_match_team_name_mismatch_samples.length>0&&<div className="basis-full text-[11px] leading-5">
      <strong>Gospodarz / gość — historia → ODDS:</strong> {globalValidationQuery.data.owner_market_odds_match_team_name_mismatch_samples.slice(0,5).map((sample)=>sample.target_home_team+" / "+sample.target_away_team+" → "+sample.odds_home_team+" / "+sample.odds_away_team+" [H:"+sample.home_team_match+", A:"+sample.away_team_match+", wspólne:"+[...sample.home_shared_tokens,...sample.away_shared_tokens].join(",")+"] ("+sample.count+")").join("; ")}
     </div>}
     <span>Te same drużyny i kraj/rozgrywki, ale inny kickoff: {globalValidationQuery.data.owner_market_odds_match_rejected_kickoff_candidates}</span>
     {globalValidationQuery.data.owner_market_odds_match_kickoff_mismatch_samples.length>0&&<div className="basis-full text-[11px] leading-5">
      <strong>Różnice kickoff:</strong> {globalValidationQuery.data.owner_market_odds_match_kickoff_mismatch_samples.slice(0,5).map((sample)=>sample.target_home_team+" / "+sample.target_away_team+" → "+sample.odds_home_team+" / "+sample.odds_away_team+" ("+sample.kickoff_delta_hours+" h; ODDS "+sample.odds_kickoff_at+")").join("; ")}
     </div>}
     <span>Jednoznacznie połączone cele G3: {globalValidationQuery.data.owner_market_odds_match_targets_linked}</span>
     <span>Niejednoznaczne dopasowania pominięte: {globalValidationQuery.data.owner_market_odds_match_targets_ambiguous}</span>
     <span>Odczyt archiwum ucięty: {globalValidationQuery.data.owner_market_odds_match_candidates_truncated?"TAK":"nie"}</span>
     <span>Kursy po match_id meczu ODDS: {globalValidationQuery.data.owner_market_quote_rows_linked_by_odds_match_metadata}</span>
     <span>Bezpośrednio po ID fixture dostawcy: {globalValidationQuery.data.owner_market_quote_rows_linked_by_provider_fixture_id}</span>
     <span>Wiersze 1/X/2 zaakceptowane po kontroli źródła i czasu: {globalValidationQuery.data.owner_market_valid_quote_rows}</span>
     <span>Kompletne 1/X/2 według dostawcy: {Object.entries(globalValidationQuery.data.owner_market_complete_triplets_by_provider).map(([source,count])=>source+"="+count).join(" · ")||"brak"}</span>
     <span>Kompletne 1/X/2 według bukmachera: {Object.entries(globalValidationQuery.data.owner_market_complete_triplets_by_bookmaker).map(([bookmaker,count])=>bookmaker+"="+count).join(" · ")||"brak"}</span>
     <span>Akceptowane wiersze według dostawcy: {Object.entries(globalValidationQuery.data.owner_market_valid_quote_rows_by_provider).map(([source,count])=>source+"="+count).join(" · ")||"brak"}</span>
     <span>Grupy bez kursu 1 / X / 2: {globalValidationQuery.data.owner_market_incomplete_groups_missing_1} / {globalValidationQuery.data.owner_market_incomplete_groups_missing_x} / {globalValidationQuery.data.owner_market_incomplete_groups_missing_2}</span>
     <span>Kompletne triplet-y odrzucone przez kontrolę czasu: {globalValidationQuery.data.owner_market_triplets_rejected_timestamp_spread}</span>
     <span>Zaakceptowane kursy closing bez sztucznego timestampu: {globalValidationQuery.data.owner_market_triplets_accepted_as_verified_closing}</span>
     <span>Odrzucone wiersze przy kontroli czasu i formatu: {globalValidationQuery.data.owner_market_rejected_quote_rows}</span>
     <span>Baza ODDS: {globalValidationQuery.data.market_quote_database_available?"dostępna":"niedostępna"}</span>
     <span>Wiersze właściciela pobrane: {globalValidationQuery.data.source_rows_fetched}/{globalValidationQuery.data.source_rows_limit}</span>
     <span>Archiwum użyte wyłącznie jako historia modelu: {globalG3.shared_archive_history_rows_read}</span>
     <span>Próba ucięta: {globalG3.source_rows_truncated?"TAK":"nie"}</span>
    </div>
    {globalG3.market_implied_comparison.sample===0&&<p className="mt-2 rounded-lg border border-warning/30 bg-warning/5 p-2 text-[11px] leading-5 text-warning">
     {!globalValidationQuery.data.market_quote_database_available
      ?"Baza ODDS jest niedostępna. Raport G3 nie mógł zweryfikować zapisanych kursów."
      :globalValidationQuery.data.owner_market_odds_match_candidates_truncated
       ?"Pełne archiwum ODDS przekroczyło limit bezpiecznego odczytu. G3 nie przypisał częściowych wyników."
       :!globalValidationQuery.data.owner_has_any_saved_market_quotes
        ?"W bazie ODDS nie ma zapisanych kursów dla tego właściciela."
        :globalValidationQuery.data.owner_market_odds_match_team_pair_candidates===0
         ?"W całym archiwum ODDS nie znaleziono nawet tej samej uporządkowanej pary drużyn. To wskazuje na brak pokrycia archiwum albo różne nazwy zespołów."
         :globalValidationQuery.data.owner_market_odds_match_targets_linked===0
          ?"Znaleziono pary drużyn w archiwum, ale nie potwierdzono jednocześnie kraju, dokładnych rozgrywek i kickoff. Niedopasowane spotkania są pominięte."
          :globalValidationQuery.data.owner_market_quote_rows_read===0
           ?"Spotkania połączono z ODDS, ale ich zapisane kursy nie spełniają warunków historycznego 1X2."
           :"Są odczytane kursy, ale nie ma wymaganych kompletnych tripletów 1/X/2 z jednego bukmachera i dostawcy."}
    </p>}
    <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold text-sm">Jakość prognoz · model kontra baseline i rynek</div>
      <p className="mt-1 text-[11px] text-muted-foreground">Brier, log loss i ECE są lepsze, gdy są niższe. Trafność jest lepsza, gdy jest wyższa. Brak danych rynkowych pozostaje oznaczony jako „—”, a nie jest uzupełniany estymacją.</p>
      <div className="mt-3 grid grid-cols-4 gap-2 border-b border-border pb-2 text-[10px] font-semibold text-muted-foreground">
       <span>Walidacja</span><span>Model</span><span>Baseline</span><span>Rynek</span>
      </div>
      {([
       ["Trafność",formatG3Metric(globalG3.validation.model.accuracy_percent,true),formatG3Metric(globalG3.validation.baseline.accuracy_percent,true),formatG3Metric(globalG3.market_implied_comparison.validation.accuracy_percent,true)],
       ["Brier",formatG3Metric(globalG3.validation.model.brier_score),formatG3Metric(globalG3.validation.baseline.brier_score),formatG3Metric(globalG3.market_implied_comparison.validation.brier_score)],
       ["Log loss",formatG3Metric(globalG3.validation.model.log_loss),formatG3Metric(globalG3.validation.baseline.log_loss),formatG3Metric(globalG3.market_implied_comparison.validation.log_loss)],
       ["ECE",formatG3Metric(globalG3.validation.model.top_label_ece),formatG3Metric(globalG3.validation.baseline.top_label_ece),formatG3Metric(globalG3.market_implied_comparison.validation.top_label_ece)],
      ] as const).map(row=><div key={"validation-"+row[0]} className="grid grid-cols-4 gap-2 border-b border-border/60 py-1.5 text-xs last:border-0"><span className="text-muted-foreground">{row[0]}</span><strong className="num">{row[1]}</strong><span className="num">{row[2]}</span><span className="num">{row[3]}</span></div>)}
      <div className="mt-3 grid grid-cols-4 gap-2 border-b border-border pb-2 text-[10px] font-semibold text-muted-foreground">
       <span>Nietykany holdout</span><span>Model</span><span>Baseline</span><span>Rynek</span>
      </div>
      {([
       ["Trafność",formatG3Metric(globalG3.untouched_holdout.model.accuracy_percent,true),formatG3Metric(globalG3.untouched_holdout.baseline.accuracy_percent,true),formatG3Metric(globalG3.market_implied_comparison.untouched_holdout.accuracy_percent,true)],
       ["Brier",formatG3Metric(globalG3.untouched_holdout.model.brier_score),formatG3Metric(globalG3.untouched_holdout.baseline.brier_score),formatG3Metric(globalG3.market_implied_comparison.untouched_holdout.brier_score)],
       ["Log loss",formatG3Metric(globalG3.untouched_holdout.model.log_loss),formatG3Metric(globalG3.untouched_holdout.baseline.log_loss),formatG3Metric(globalG3.market_implied_comparison.untouched_holdout.log_loss)],
       ["ECE",formatG3Metric(globalG3.untouched_holdout.model.top_label_ece),formatG3Metric(globalG3.untouched_holdout.baseline.top_label_ece),formatG3Metric(globalG3.market_implied_comparison.untouched_holdout.top_label_ece)],
      ] as const).map(row=><div key={"holdout-"+row[0]} className="grid grid-cols-4 gap-2 border-b border-border/60 py-1.5 text-xs last:border-0"><span className="text-muted-foreground">{row[0]}</span><strong className="num">{row[1]}</strong><span className="num">{row[2]}</span><span className="num">{row[3]}</span></div>)}
      <div className="mt-2 text-[10px] text-muted-foreground">Próba rynkowa: walidacja {globalG3.market_implied_comparison.validation.sample} · holdout {globalG3.market_implied_comparison.untouched_holdout.sample} · źródło: zapisany wcześniej konsensus kompletnych kursów 1X2 tego właściciela.</div>
     </div>
     <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold text-xs">Kalibracja próbna · parametr dobrany wyłącznie na development</div>
      {globalG3.temperature_calibration_shadow.status==="COMPLETE"&&globalG3.temperature_calibration_shadow.selected_temperature!=null
       ?<div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span>Temperatura: <strong className="num text-foreground">{globalG3.temperature_calibration_shadow.selected_temperature.toFixed(2)}</strong></span>
        <span>Log loss development: {formatG3Metric(globalG3.temperature_calibration_shadow.development_selection_metrics?.log_loss)}</span>
        <span>ECE validation: {formatG3Metric(globalG3.temperature_calibration_shadow.validation.top_label_ece)}</span>
        <span>ECE holdout: {formatG3Metric(globalG3.temperature_calibration_shadow.untouched_holdout.top_label_ece)}</span>
       </div>
       :<p className="mt-1 text-[11px] text-muted-foreground">Za mało prognoz development, aby dobrać temperaturę.</p>}
      <p className="mt-1 text-[10px] text-muted-foreground">Shadow only: walidacja i holdout nie wybierają parametru; wynik nie jest włączony do skanera live ani głównej bramki G3.</p>
     </div>
     <div className="mt-2 rounded-lg border border-border p-3">
      <div className="font-semibold text-xs">Drugi wariant · minimalne ECE na development</div>
      {globalG3.temperature_ece_shadow.status==="COMPLETE"&&globalG3.temperature_ece_shadow.selected_temperature!=null
       ?<div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <span>Temperatura: <strong className="num text-foreground">{globalG3.temperature_ece_shadow.selected_temperature.toFixed(2)}</strong></span>
        <span>ECE development: {formatG3Metric(globalG3.temperature_ece_shadow.development_selection_metrics?.top_label_ece)}</span>
        <span>Brier validation: {formatG3Metric(globalG3.temperature_ece_shadow.validation.brier_score)}</span>
        <span>ECE validation: {formatG3Metric(globalG3.temperature_ece_shadow.validation.top_label_ece)}</span>
        <span>Brier holdout: {formatG3Metric(globalG3.temperature_ece_shadow.untouched_holdout.brier_score)}</span>
        <span>ECE holdout: {formatG3Metric(globalG3.temperature_ece_shadow.untouched_holdout.top_label_ece)}</span>
       </div>
       :<p className="mt-1 text-[11px] text-muted-foreground">Za mało prognoz development, aby dobrać parametr ECE.</p>}
      <p className="mt-1 text-[10px] text-muted-foreground">Parametr wybiera wyłącznie development; to nadal eksperyment shadow, nie produkcyjna zmiana modelu.</p>
     </div>
    <p className="mt-2 text-[11px] leading-5 text-muted-foreground">G3 benchmark kalibracyjny: minimum 4 wcześniejsze mecze każdej drużyny w tej samej próbce testowej; jest to osobny próg diagnostyki G3, a nie próg aktualnej prognozy Global Beta. Bieżąca prognoza GLOBAL wymaga 10/10 i co najmniej 55% pokrycia. Publiczne archiwum nie zwiększa liczby właścicielskich celów ani nie zastępuje wyników do rozliczenia.</p>
    <p className="mt-1 text-[11px] text-muted-foreground">Raport odświeżony: {when(globalValidationQuery.data.generated_at)} · źródła kursów historycznych: tylko zapisane wcześniej kursy właściciela.</p>
   </div>}
   <div className="mt-3 grid gap-2 sm:grid-cols-2">
    <div className="rounded-lg border border-border p-3">
     <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">G4 · kursy przedmeczowe</strong><Badge variant="warning">ODRĘBNY AUDYT</Badge></div>
     <p className="mt-1 text-xs text-muted-foreground">Wymaga osobnego sprawdzenia aktualnych, świeżych kursów dla właściwego meczu, rynku, selekcji i bukmachera. Raport G3 nie oznacza zaliczenia G4.</p>
    </div>
    <div className="rounded-lg border border-border p-3">
     <div className="flex flex-wrap items-center justify-between gap-2"><strong className="text-sm">G6 · wyniki i rozliczenia</strong><Badge variant="warning">TEST E2E WYMAGANY</Badge></div>
     <p className="mt-1 text-xs text-muted-foreground">Wymaga rzeczywistego potwierdzenia wyniku z dwóch niezależnych źródeł, rozliczenia nogi GLOBAL oraz dokładnie jednego poprawnego wpisu finansowego.</p>
    </div>
   </div>
   <p className="mt-2 text-[11px] text-muted-foreground">Dopóki G3, G4 i G6 nie przejdą niezależnie, Moneyball pozostawia zapis kuponów GLOBAL wyłączony. Nie obniżamy progów i nie zastępujemy brakujących danych szacunkami.</p>
  </section>}
  <details className="settings-disclosure mb-4" open={!apiKeySaved}>
   <summary>
    <span className="min-w-0">
     <span className="block text-sm">API-Football · klucz zapisany lokalnie</span>
     <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{apiKeySaved?"Klucz jest zapisany na tym urządzeniu":scanScope==="global"?"Opcjonalny dla terminarza awaryjnego; potrzebny do kursów API-Football i uzupełniania historii":"Wymagany do pobrania terminarza i kursów"}</span>
    </span>
    <Badge variant={apiKeySaved?"success":"warning"}>{apiKeySaved?"ZAPISANY":"WYMAGANY"}</Badge>
   </summary>
   <div className="space-y-3 border-t border-border p-3 sm:p-4">
    <p className="text-xs leading-5 text-muted-foreground">{scanScope==="global"?"Global Beta może pobrać terminarz awaryjnie z FootyNomad, gdy API-Football jest niedostępne, ma cooldown lub nie ma lokalnego klucza. Przy zapisanym kluczu główny skan GLOBAL pobiera również dostępne kursy wszystkich bukmacherów z API-Football, z osobnym kursorem paginacji GLOBAL i kontrolą limitów. Zaznaczenie tej opcji uzupełnia historię od 2024 r.; każda drużyna musi mieć co najmniej 10 wcześniejszych, zweryfikowanych wyników i co najmniej 55% pokrycia. Model wykorzystuje maksymalnie 17 najnowszych meczów na drużynę. Import pobiera do 99 ostatnich spotkań na drużynę, maksymalnie 100 zapytań historii na skan i wyłącznie w ramach potwierdzonych limitów API. Uzupełnianie historii nie pobiera prognoz Pro ani samo nie tworzy kuponów.":"Klucz służy do pobrania terminarza i dostępnych kursów z API-Football."} Jest przechowywany lokalnie w tej przeglądarce; nie trafia do bazy MONEYBALL ani do kopii danych.</p>
    <input type="password" value={apiKeyInput} onChange={event=>{setApiKeyInput(event.target.value);setApiKeySaved(false);}} placeholder="Wklej klucz API-Football Pro" autoComplete="off" autoCapitalize="none" spellCheck={false} className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"/>
    <div className="flex flex-wrap items-center gap-2">
     <Button size="sm" onClick={saveKey} disabled={!apiKeyInput.trim()}>Zapisz na tym urządzeniu</Button>
     <Button size="sm" variant="outline" onClick={removeKey} disabled={!apiKeySaved&&!apiKeyInput}>Usuń klucz</Button>
     <span className="text-xs text-muted-foreground">{apiKeySaved?"Klucz zapisany lokalnie":"Klucz nie jest jeszcze zapisany"}</span>
    </div>
   </div>
  </details>
  {scanScope==="europe"&&<section className="surface-card mb-4 p-3 sm:p-4" aria-live="polite">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><div className="eyebrow text-primary">Audyt modelu · EUROPA</div><h2 className="mt-1 font-bold">Test chronologiczny selekcji 60/20/20</h2><p className="mt-1 text-xs text-muted-foreground">Rozdziela development, walidację i nietknięty holdout według dat meczów. Nie tworzy kuponów ani nie zmienia produkcyjnego modelu.</p></div>
    <Button size="sm" variant="outline" onClick={runEuropeanChronologicalBacktest} disabled={europeChronologicalBacktestBusy}>{europeChronologicalBacktestBusy?"Testowanie…":"Uruchom test"}</Button>
   </div>
   {europeChronologicalBacktest&&<div className="mt-3 rounded-lg bg-muted/30 p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2"><strong>Ostatni wynik · {when(europeChronologicalBacktest.generated_at)}</strong><Badge variant={europeChronologicalBacktest.result.status==="COMPLETE"?"outline":"warning"}>{europeChronologicalBacktest.result.status==="COMPLETE"?"TEST ZAKOŃCZONY":"ZA MAŁO DANYCH"}</Badge></div>
    <p className="mt-1 text-muted-foreground">Prognozy: {europeChronologicalBacktest.result.source_rows} · kwalifikowane: {europeChronologicalBacktest.result.eligible_rows} · dni meczowe: {europeChronologicalBacktest.result.unique_match_days} · kursy: {europeChronologicalBacktest.quote_qualified_rows}</p>
    {europeChronologicalBacktest.result.status==="COMPLETE"&&<div className="mt-2 grid gap-2 sm:grid-cols-3">
     {(["development","validation","untouched_holdout"] as const).map(partition=>{
      const item=europeChronologicalBacktest.result.partitions[partition];
      if(!item)return null;
      return <div key={partition} className="rounded-md border border-border p-2">
       <strong>{partition==="development"?"Development":partition==="validation"?"Walidacja":"Holdout"}</strong>
       <p className="mt-1 text-muted-foreground">{item.date_from}–{item.date_to} · {item.days} dni</p>
       <p className="mt-1">Model P: {item.model_probability.selected_picks} typów · skuteczność {item.model_probability.hit_rate_percent==null?"—":item.model_probability.hit_rate_percent.toFixed(1)+"%"} · ROI {item.model_probability.realized_roi_percent==null?"—":item.model_probability.realized_roi_percent.toFixed(1)+"%"}</p>
       <p>Konserw. EV: {item.conservative_ev.selected_picks} typów · skuteczność {item.conservative_ev.hit_rate_percent==null?"—":item.conservative_ev.hit_rate_percent.toFixed(1)+"%"} · ROI {item.conservative_ev.realized_roi_percent==null?"—":item.conservative_ev.realized_roi_percent.toFixed(1)+"%"}</p>
      </div>;
     })}
    </div>}
    <p className="mt-2 text-[10px] text-muted-foreground">Holdout outcomes used for calibration: no. Wyniki bez poprawnego czasu rozliczenia przed kickoffiem są wykluczane z kalibracji.</p>
   </div>}
  </section>}
  {analysisDayMode==="today"&&couponGenerationReport&&couponGenerationReport.scope===scanScope&&couponGenerationReport.date===today&&<section className="surface-card mb-4 p-3 sm:p-4" aria-live="polite">
   <div className="flex flex-wrap items-start justify-between gap-2">
    <div><div className="eyebrow text-primary">Raport generatora · {scanScope==="europe"?"EUROPA":"GLOBAL"}</div><h2 className="mt-1 font-bold">{couponGenerationReport.preview_only?"Podgląd selekcji GLOBAL — bez zapisu":"Kontrola tworzenia i zapisu kuponów"}</h2><p className="mt-1 text-xs text-muted-foreground">Ostatnia próba: {when(couponGenerationReport.generated_at)} · skan: {couponGenerationReport.scan_run_id??"brak ID"}</p></div>
    <div className="flex flex-wrap items-center gap-2">
     {scanScope==="europe"&&<Button size="sm" variant="outline" onClick={()=>void runAutomaticCouponGeneration(latestScanQuery.data?.europe_scan_today?.id??null,"europe",false,today,false,false,true)}><RefreshCw className="mr-1 size-3.5"/>Ponów ocenę z D1</Button>}
     <Badge variant={couponGenerationReport.error?"warning":couponGenerationReport.preview_only?"outline":couponGenerationReport.diagnostics.persisted_coupons>0?"success":"warning"}>{couponGenerationReport.error?"BŁĄD PRÓBY":couponGenerationReport.preview_only?"PODGLĄD — BEZ ZAPISU":couponGenerationReport.diagnostics.persisted_coupons>0?"ZAPIS POTWIERDZONY W D1":"BRAK NOWEGO ZAPISU"}</Badge>
    </div>
   </div>
   {couponGenerationReport.error&&<p className="mt-2 text-xs text-destructive">{couponGenerationReport.error}</p>}
   <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
    <div className="rounded-lg border border-border p-2"><div className="text-[11px] text-muted-foreground">Kandydaci po bramkach</div><div className="num text-lg font-bold">{couponGenerationReport.candidates}</div></div>
    <div className="rounded-lg border border-border p-2"><div className="text-[11px] text-muted-foreground">Różne mecze</div><div className="num text-lg font-bold">{couponGenerationReport.uniqueMatches}</div></div>
    <div className="rounded-lg border border-border p-2"><div className="text-[11px] text-muted-foreground">{couponGenerationReport.preview_only?"Zestawy w podglądzie":"Kupony potwierdzone"}</div><div className="num text-lg font-bold">{couponGenerationReport.preview_only?couponGenerationReport.diagnostics.preview_groups.length:couponGenerationReport.diagnostics.persisted_coupons}</div></div>
    <div className="rounded-lg border border-border p-2"><div className="text-[11px] text-muted-foreground">{couponGenerationReport.preview_only?"Typy w podglądzie":"Nogi potwierdzone"}</div><div className="num text-lg font-bold">{couponGenerationReport.preview_only?couponGenerationReport.diagnostics.preview_groups.reduce((total,group)=>total+group.legs.length,0):couponGenerationReport.diagnostics.persisted_legs}</div></div>
   </div>
   {couponGenerationReport.evidence_refresh&&<p className="mt-3 rounded-lg border border-border p-2 text-xs leading-5 text-muted-foreground">Odświeżenie dowodów D1 bez ponownego skanu: {couponGenerationReport.evidence_refresh.matches_checked} meczów · {couponGenerationReport.evidence_refresh.predictions_refreshed} prognoz odświeżonych · {couponGenerationReport.evidence_refresh.predictions_created} nowych prognoz · {couponGenerationReport.evidence_refresh.retry_quotes_available} prognoz z nowym świeżym kursem · historia gotowa: {couponGenerationReport.evidence_refresh.history_ready_matches}, zablokowana: {couponGenerationReport.evidence_refresh.history_blocked_matches} · pominięto prognozy połączone z kuponami: {couponGenerationReport.evidence_refresh.predictions_linked_to_coupons_skipped}.</p>}
   {scanScope==="europe"&&<div className="mt-3 rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <strong className="text-xs">Ranking konserwatywnego EV · EUROPA</strong>
     <Badge variant="outline">{couponGenerationReport.diagnostics.selection_ranking.candidates_with_two_bookmakers} z porównaniem rynku</Badge>
    </div>
    <p className="mt-1 text-[11px] text-muted-foreground">P rynku bez marży liczymy tylko z kompletnych kursów tego samego bukmachera i zgodnych czasowo snapshotów. Przy braku dwóch bukmacherów nie stosujemy kary rynkowej.</p>
    {couponGenerationReport.diagnostics.selection_ranking.top_candidates.length===0
     ?<p className="mt-2 text-xs text-muted-foreground">Brak kandydatów z potwierdzonymi kursami do rankingu.</p>
     :<div className="mt-2 grid gap-2">{couponGenerationReport.diagnostics.selection_ranking.top_candidates.map((row,index)=><div key={row.match_id+"|"+row.market+"|"+row.selection} className="rounded-md bg-muted/40 p-2 text-xs">
       <div className="flex items-start justify-between gap-2"><strong>{index+1}. {row.fixture_label}</strong><span className="num font-semibold">EV konserw. {row.conservative_ev_percent.toFixed(2)}%</span></div>
       <div className="mt-1 text-muted-foreground">{row.competition??"Liga nieznana"} · {row.market} {row.selection} · P modelu {row.model_probability_percent.toFixed(1)}% · P rynku {row.market_fair_probability_percent==null?"brak":row.market_fair_probability_percent.toFixed(1)+"%"} · przewaga {row.market_edge_percentage_points==null?"—":row.market_edge_percentage_points.toFixed(1)+" pp"}</div>
       <div className="mt-1 text-muted-foreground">{row.bookmaker??"brak bukmachera"} · kurs {fmtOdds(row.odds)} · EV modelu {row.raw_ev_percent.toFixed(2)}% · bukmacherzy {row.market_bookmaker_snapshots} · korekta {row.disagreement_haircut_percentage_points.toFixed(2)} pp</div>
      </div>)}</div>}
   </div>}
   {scanScope==="global"&&couponGenerationReport.preview_only&&<div className="mt-3 rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <strong className="text-xs">Wybrane zestawy · podgląd przed zapisem</strong>
     <Badge variant="outline">BEZ ZAPISU</Badge>
    </div>
    <p className="mt-1 text-[11px] text-muted-foreground">To symulacja na tych samych filtrach selekcji i kursach bieżącego skanu. Nie utworzono kuponu, nogi, transakcji ani wpisu portfela. Ostateczny zapis pozostaje zablokowany przez bramki G3/G4/G6.</p>
    {couponGenerationReport.diagnostics.preview_groups.length===0
     ?<p className="mt-2 text-xs text-muted-foreground">Brak kompletnego zestawu. Szczegóły odrzuceń znajdują się poniżej.</p>
     :<div className="mt-2 grid gap-2">{couponGenerationReport.diagnostics.preview_groups.map((group,index)=><div key={group.coupon_type+"-"+index} className="rounded-md bg-muted/40 p-2 text-xs">
      <strong>{group.coupon_type} · zestaw {index+1}</strong>
      {group.legs.map((leg,legIndex)=><div key={leg.match_id+"|"+leg.market+"|"+leg.selection} className="mt-2 border-t border-border/60 pt-2">
       <div className="flex items-start justify-between gap-2"><span className="font-semibold">{legIndex+1}. {leg.fixture_label}</span><span className="num font-semibold">EV {leg.ev_percent.toFixed(2)}%</span></div>
       <div className="mt-1 text-muted-foreground">{leg.competition??"Liga nieznana"} · {leg.market} {leg.selection} · P modelu {leg.model_probability_percent.toFixed(1)}% · P po kalibracji {leg.calibrated_probability_percent.toFixed(1)}%</div>
       <div className="mt-1 text-muted-foreground">{leg.bookmaker??"brak bukmachera"} · świeży kurs {fmtOdds(leg.odds)}</div>
      </div>)}
     </div>)}</div>}
   </div>}
   {scanScope==="global"&&<div className="mt-3 rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <strong className="text-xs">Ranking świeżego EV · GLOBAL</strong>
     <Badge variant="outline">{couponGenerationReport.diagnostics.selection_ranking.top_candidates.length} najlepszych typów</Badge>
    </div>
    <p className="mt-1 text-[11px] text-muted-foreground">Kolejność opiera się na skalibrowanym P i dokładnym, świeżym kursie bukmachera dla tej samej selekcji. Wyżej trafia typ z większym EV, a przy remisie z wyższym P. Nie dopisujemy brakującego konsensusu rynku ani nie obniżamy progów; zapis nadal wymaga przejścia G3/G4/G6 i serwerowej kontroli kursu.</p>
    {couponGenerationReport.diagnostics.selection_ranking.top_candidates.length===0
     ?<p className="mt-2 text-xs text-muted-foreground">Brak kandydatów z potwierdzonym świeżym kursem i EV do rankingu.</p>
     :<div className="mt-2 grid gap-2">{couponGenerationReport.diagnostics.selection_ranking.top_candidates.map((row,index)=><div key={row.match_id+"|"+row.market+"|"+row.selection} className="rounded-md bg-muted/40 p-2 text-xs">
       <div className="flex items-start justify-between gap-2"><strong>{index+1}. {row.fixture_label}</strong><span className="num font-semibold">EV {row.conservative_ev_percent.toFixed(2)}%</span></div>
       <div className="mt-1 text-muted-foreground">{row.competition??"Liga nieznana"} · {row.market} {row.selection} · P modelu {row.model_probability_percent.toFixed(1)}% · P po kalibracji {Number(row.calibrated_probability_percent??row.model_probability_percent).toFixed(1)}%</div>
       <div className="mt-1 text-muted-foreground">{row.bookmaker??"brak bukmachera"} · świeży kurs {fmtOdds(row.odds)} · EV z kursu {row.raw_ev_percent.toFixed(2)}%</div>
      </div>)}</div>}
   </div>}
   {scanScope==="europe"&&<div className="mt-3 rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
     <strong className="text-xs">Historia ruchu kursów · EUROPA</strong>
     <Badge variant={couponGenerationReport.diagnostics.odds_movement.status==="LOADED"?"outline":"warning"}>
      {couponGenerationReport.diagnostics.odds_movement.status==="LOADED"
       ?couponGenerationReport.diagnostics.odds_movement.observation_count+" obserwacji"
       :couponGenerationReport.diagnostics.odds_movement.status==="UNAVAILABLE"?"BŁĄD ODCZYTU":"AUDYT NIEURUCHOMIONY"}
     </Badge>
    </div>
    <p className="mt-1 text-[11px] text-muted-foreground">Historia zmian cen jest zapisywana od wdrożenia dziennika. Stan cache sprzed wdrożenia nie jest liczony jako historyczny ruch. CLV pokazujemy tylko z co najmniej dwóch snapshotów przedmeczowych, z ostatnim w ciągu 6 godzin przed kickoffem.</p>
    {couponGenerationReport.diagnostics.odds_movement.error_message&&<p className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-[11px] text-destructive">Szczegóły odczytu audytu: {couponGenerationReport.diagnostics.odds_movement.error_message}</p>}

    {couponGenerationReport.diagnostics.odds_movement.top_movements.length===0
     ?<p className="mt-2 text-xs text-muted-foreground">Brak jeszcze pełnych serii dwóch obserwacji dla tego dnia.</p>
     :<div className="mt-2 grid gap-2">{couponGenerationReport.diagnostics.odds_movement.top_movements.map((row,index)=><div key={row.match_id+"|"+row.bookmaker+"|"+row.market+"|"+row.selection} className="rounded-md bg-muted/40 p-2 text-xs">
       <div className="flex items-start justify-between gap-2"><strong>{index+1}. {row.fixture_label}</strong><span className="num font-semibold">{row.movement_percent>0?"+":""}{row.movement_percent.toFixed(2)}%</span></div>
       <div className="mt-1 text-muted-foreground">{row.competition??"Liga nieznana"} · {row.market} {row.selection} · {row.bookmaker} · {row.opening_odds.toFixed(2)} → {row.latest_odds.toFixed(2)} · {row.observations} snapshotów</div>
       <div className="mt-1 text-muted-foreground">CLV: {row.clv_status==="QUALIFIED"&&row.clv_percent!=null?((row.clv_percent>0?"+":"")+row.clv_percent.toFixed(2)+"%"):"brak kwalifikującego się kursu zamknięcia"}</div>
      </div>)}</div>}
   </div>}
   <div className="mt-3"><strong className="text-xs">Odrzucenia na kolejnych bramkach</strong><div className="mt-2 grid gap-1 sm:grid-cols-2">{Object.entries(couponGenerationReport.diagnostics.gate_counts).map(([key,count])=><div key={key} className="flex justify-between gap-3 rounded-md bg-muted/40 px-2 py-1 text-xs"><span>{AUTOMATIC_COUPON_GATE_LABELS[key]??key}</span><strong className="num">{count}</strong></div>)}</div></div>
   <div className="mt-3"><strong className="text-xs">Kurs i EV według rodzaju kuponu</strong><div className="mt-2 grid gap-2 sm:grid-cols-2">{(["MAIN","MEGA","JACKPOT","TADZIA"] as const).map(type=><div key={type} className="rounded-lg border border-border p-2"><div className="mb-1 text-xs font-semibold">{type}</div>{Object.entries(couponGenerationReport.diagnostics.by_coupon_type[type]).map(([key,count])=><div key={key} className="flex justify-between gap-2 text-[11px] text-muted-foreground"><span>{AUTOMATIC_COUPON_REASON_LABELS[key]??key}</span><strong className="num text-foreground">{count}</strong></div>)}</div>)}</div></div>
   {Object.keys(couponGenerationReport.diagnostics.write_rejections).length>0&&<div className="mt-3"><strong className="text-xs">Odrzucenia na zapisie D1</strong>{Object.entries(couponGenerationReport.diagnostics.write_rejections).map(([key,count])=><div key={key} className="flex justify-between gap-2 text-xs"><span>{key}</span><strong className="num">{count}</strong></div>)}</div>}
   {couponGenerationReport.outcomes.length>0&&<div className="mt-3 space-y-1">{couponGenerationReport.outcomes.map((outcome,index)=><p key={index} className="text-xs leading-5 text-muted-foreground">{outcome}</p>)}</div>}
  </section>}
  <section className="surface-card mb-4 p-3 sm:p-4">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div className="flex min-w-0 items-start gap-3">
     <div className="rounded-xl border border-primary/20 bg-primary/10 p-2 text-primary"><Database className="size-5"/></div>
     <div className="min-w-0">
      <div className="eyebrow text-primary">Pamięć długoterminowa · wspólna baza D1</div>
      <h2 className="mt-1 font-bold">{scanScope==="global"?"Archiwum EUROPA · wyłączone w GLOBAL":"Archiwum sezonów lig europejskich"}</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">{scanScope==="global"?"To archiwum zawiera europejskie ligi krajowe i jest używane wyłącznie w trybie EUROPA. GLOBAL poza Europą korzysta z osobnego archiwum światowego oraz historii D1 tej samej drużyny i kraju.":"Sezony od 2024 roku · europejskie ligi krajowe seniorów mężczyzn. API-Football dostarcza katalog, wyniki i dostępne tabele; OpenFootball uzupełnia wybrane sezony bez klucza API. Każde źródło ma osobny status i identyfikację danych."}</p>
     </div>
    </div>
    <div className="flex flex-wrap items-center gap-2">
     {hasArchiveErrors&&<Button size="sm" variant="outline" onClick={()=>archiveStart.mutate(true)} disabled={archiveStart.isPending}>
      <RefreshCw className={archiveStart.isPending?"animate-spin":""}/>
      {archiveStart.isPending?"Ponawianie…":"Ponów błędne importy API-Football"}
     </Button>}
     <Button size="sm" onClick={()=>archiveStart.mutate(false)} disabled={archiveStart.isPending}>
      <Database className={archiveStart.isPending?"animate-pulse":""}/>
      {archiveStart.isPending?"Dodawanie do kolejki…":"Utwórz archiwum"}
     </Button>
    </div>
   </div>
   {archiveQuery.isPending?<p className="mt-3 text-xs text-muted-foreground">Odczytuję stan archiwum…</p>:archiveQuery.isError?<div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-destructive"><span>Nie udało się odczytać archiwum.</span><Button variant="outline" size="sm" onClick={()=>void archiveQuery.refetch()}>Spróbuj ponownie</Button></div>:archiveQuery.data&&(
    <>
     <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Sezony lig</div><div className="num mt-1 text-xl font-bold">{archiveQuery.data.totals.league_seasons}</div></div>
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Kompletne</div><div className="num mt-1 text-xl font-bold">{archiveQuery.data.totals.complete}</div></div>
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Tabele gotowe</div><div className="num mt-1 text-xl font-bold">{archiveQuery.data.totals.standings_complete}</div></div>
       <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Pozycje w tabelach</div><div className="num mt-1 text-xl font-bold">{archiveQuery.data.totals.standings_count.toLocaleString("pl-BE")}</div></div>
       <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Mecze zapisane</div><div className="num mt-1 text-xl font-bold">{archiveQuery.data.totals.fixtures_count.toLocaleString("pl-BE")}</div></div>
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Wyniki z golami</div><div className="num mt-1 text-xl font-bold">{archiveQuery.data.totals.results_count.toLocaleString("pl-BE")}</div></div>
     </div>
      <div className="mt-3 rounded-lg border border-border p-3">
       <div className="flex flex-wrap items-center justify-between gap-2"><div><div className="eyebrow text-primary">Dodatkowe dane · archiwum xG</div><div className="font-semibold">Expected Goals z API-Football</div></div><div className="num text-xl font-bold">{archiveQuery.data.totals.xg_coverage_percent==null?"—":archiveQuery.data.totals.xg_coverage_percent.toFixed(1)+"%"}</div></div>
       <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div><div className="eyebrow">Pełne xG</div><div className="num text-lg font-semibold">{archiveQuery.data.totals.xg_available.toLocaleString("pl-BE")}</div></div>
        <div><div className="eyebrow">Częściowe</div><div className="num text-lg font-semibold">{archiveQuery.data.totals.xg_partial.toLocaleString("pl-BE")}</div></div>
        <div><div className="eyebrow">Bez xG</div><div className="num text-lg font-semibold">{archiveQuery.data.totals.xg_no_data.toLocaleString("pl-BE")}</div></div>
        <div><div className="eyebrow">Pozostało</div><div className="num text-lg font-semibold">{archiveQuery.data.totals.xg_remaining.toLocaleString("pl-BE")}</div></div>
       </div>
       <p className="mt-2 text-[11px] leading-5 text-muted-foreground">Po zakończeniu importu katalogu, wyników meczów i tabel pozostałe sloty batcha mogą pobrać statystyki xG dla maksymalnie 5 zakończonych meczów na przebieg co 15 minut. xG korzysta z tego samego limitu archiwum: maksymalnie 5 zapytań na przebieg i 480 na dobę, bez osobnego budżetu. Brak xG lub brak pokrycia ligi jest zapisywany jako brak danych, nigdy jako zero. xG pozostaje poza produkcyjnym Poissonem do czasu testu chronologicznego.</p>
       {archiveQuery.data.totals.xg_errors>0&&<p className="mt-1 text-xs text-warning">Błędy pobierania xG: {archiveQuery.data.totals.xg_errors}. Ostatnia próba: {archiveQuery.data.totals.xg_last_checked_at?when(archiveQuery.data.totals.xg_last_checked_at):"brak danych"}.</p>}
      </div>
     <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      <span>API-Football: {archiveQuery.data.seasons.filter(item=>item.archive_source==="API-Football").reduce((sum,item)=>sum+item.league_seasons,0)} lig/sezonów · {archiveQuery.data.seasons.filter(item=>item.archive_source==="API-Football").reduce((sum,item)=>sum+item.fixtures_count,0).toLocaleString("pl-BE")} meczów</span>
      <span>OpenFootball: {archiveQuery.data.seasons.filter(item=>item.archive_source==="OpenFootball").reduce((sum,item)=>sum+item.league_seasons,0)} lig/sezonów · {archiveQuery.data.seasons.filter(item=>item.archive_source==="OpenFootball").reduce((sum,item)=>sum+item.fixtures_count,0).toLocaleString("pl-BE")} meczów</span>
     </div>
     <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>W kolejce: {archiveQuery.data.totals.pending}</span>
      <span>Bez pokrycia API: {archiveQuery.data.totals.unsupported}</span>
      <span>Błędy do sprawdzenia: {archiveQuery.data.totals.errors}</span>
      <span>Ostatni zapis: {archiveQuery.data.totals.last_saved_at?when(archiveQuery.data.totals.last_saved_at):"jeszcze brak"}</span>
     </div>
     <div className="mt-3 grid gap-2 sm:grid-cols-3">
      {archiveQuery.data.catalog.map(item=><div key={item.season} className="rounded-lg bg-muted/40 px-3 py-2 text-xs">
       <div className="flex items-center justify-between gap-2"><strong>Sezon {item.season}</strong><Badge variant={item.status==="complete"?"success":item.status==="error"?"destructive":item.status==="running"?"default":"secondary"}>{item.status==="complete"?"Katalog gotowy":item.status==="error"?"Błąd katalogu":item.status==="running"?"Pobieranie katalogu":"Oczekuje w kolejce"}</Badge></div>
       <div className="mt-1 text-muted-foreground">Strony: {item.pages_total?Math.min(item.next_page,item.pages_total)+"/"+item.pages_total:item.status==="queued"?"oczekuje na start":"—"} · ligi zarejestrowane: {item.leagues_imported}</div>
       {item.last_error_code&&<p className="mt-2 text-[11px] leading-5 text-destructive">Przyczyna: {archiveErrorLabel(item.last_error_code)}{item.last_error_detail?" · Szczegóły: "+item.last_error_detail:""} {item.next_attempt_at? "· kolejna próba: "+when(item.next_attempt_at):""}</p>}
      </div>)}
     </div>
     {archiveQuery.data.errors.length>0&&<div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
      <div className="text-xs font-semibold text-destructive">Błędy importu lig — szczegóły</div>
      <div className="mt-2 space-y-2">
       {archiveQuery.data.errors.map((item,index)=><div key={item.season+"-"+item.league_id+"-"+index} className="text-xs">
        <div className="font-medium">{item.season} · {item.country} · {item.league_name}</div>
        {item.status==="error"&&<p className="text-muted-foreground">Mecze: {archiveErrorLabel(item.last_error_code)}{item.last_error_detail?" · "+item.last_error_detail:""} {item.next_attempt_at?"· ponowienie: "+when(item.next_attempt_at):""}</p>}
        {item.standings_status==="error"&&<p className="text-muted-foreground">Tabela: {archiveErrorLabel(item.standings_last_error_code)}{item.standings_last_error_detail?" · "+item.standings_last_error_detail:""} {item.standings_next_attempt_at?"· ponowienie: "+when(item.standings_next_attempt_at):""}</p>}
       </div>)}
      </div>
     </div>}
     <p className="mt-2 text-[11px] leading-5 text-muted-foreground">Importer API-Football działa co 15 minut i wykonuje maksymalnie 5 sekwencyjnych zapytań na przebieg (do 480 na dobę), z odstępem co najmniej 500 ms. Są to wspólne sloty archiwum: limit dostawcy i aktywny cooldown mogą zatrzymać przebieg wcześniej. Niezależny importer OpenFootball pobiera maksymalnie 3 pliki na przebieg, cztery razy na godzinę (do 12 plików na godzinę), bez klucza API, proxy i domowego internetu. Źródła zapisują się oddzielnie we wspólnej bazie D1. OpenFootball ma ograniczone pokrycie i nie dostarcza xG ani kursów; brakujących danych nie uzupełniamy fikcyjnie.</p>
    </>
   )}
  </section>

  <section className="surface-card mb-4 p-3 sm:p-4">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div className="flex min-w-0 items-start gap-3">
     <div className="rounded-xl border border-primary/20 bg-primary/10 p-2 text-primary"><Activity className="size-5"/></div>
     <div className="min-w-0">
      <div className="eyebrow text-primary">Kontrola jakości · test chronologiczny</div>
      <h2 className="mt-1 font-bold">Czy archiwum poprawia prognozy?</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">Chronologiczny test na zakończonych meczach od 01.01.2025 (maksymalnie 8 spotkań na ligę i sezon, do 200 łącznie). Zweryfikowana historia konta jest używana jako baza tylko wtedy, gdy pozwala wygenerować co najmniej 30 prognoz (lub wszystkie mecze w mniejszej próbie). W przeciwnym razie używamy jawnego wariantu kontrolnego z maksymalnie 4 wcześniejszych publicznych wyników na drużynę i porównujemy go z rozszerzoną historią do 80 wyników. Dodatkowo testujemy historię 10 vs 80. Każdy mecz korzysta wyłącznie z danych sprzed rozpoczęcia. Test jest tylko do odczytu — nie tworzy prognoz, kuponów ani zapytań API-Football.</p>
     </div>
    </div>
    <Button size="sm" onClick={()=>archiveBacktest.mutate()} disabled={archiveBacktest.isPending}>
     <Activity className={archiveBacktest.isPending?"animate-pulse":""}/>
     {archiveBacktest.isPending?"Liczymy chronologicznie…":"Uruchom backtest"}
    </Button>
   </div>
   {archiveBacktest.data&&(()=>{
    const result=archiveBacktest.data;
    const percent=(value:number|null)=>value==null?"—":value.toFixed(1)+"%";
    const metric=(value:number|null)=>value==null?"—":value.toFixed(4);
    const signed=(value:number|null,suffix="")=>value==null?"—":(value>0?"+":"")+value.toFixed(2)+suffix;
    const quality=result.reliability==="large_sample"?"duża próba":result.reliability==="moderate_sample"?"średnia próba":"mała próba";
    const paired=result.paired;
    const syntheticBaseline=result.baseline_mode==="synthetic_limited_archive";
    const baselineLabel=syntheticBaseline?"Baza · 4 mecze":"Historia konta";
    const archiveLabel=syntheticBaseline?"Archiwum · do 80":"Historia + archiwum";
    return <div className="mt-4 space-y-3">
     <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <Badge variant={result.status==="completed"?"success":"secondary"}>{result.status==="completed"?"BACKTEST WYKONANY":"ZA MAŁO DANYCH"}</Badge>
      <span className="text-muted-foreground">Wygenerowano: {when(result.generated_at)} · {quality}</span>
     </div>
     <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Mecze testowe</div><div className="num mt-1 text-xl font-bold">{result.target_fixtures}</div></div>
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Wspólna próba</div><div className="num mt-1 text-xl font-bold">{paired.fixtures}</div></div>
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Mecze z historią archiwum</div><div className="num mt-1 text-xl font-bold">{result.targets_with_archive_history}</div></div>
      <div className="rounded-lg border border-border p-2.5"><div className="eyebrow">Archiwalne mecze użyte przez model</div><div className="num mt-1 text-xl font-bold">{result.archive_history_matches_used}</div></div>
     </div>
     <div className="overflow-hidden rounded-lg border border-border">
      <div className="grid grid-cols-[1.05fr_1fr_1fr] gap-2 bg-muted/50 px-3 py-2 text-xs font-semibold">
       <div>Wskaźnik</div><div>{baselineLabel}</div><div>{archiveLabel}</div>
      </div>
      {([
       ["Pokrycie prognoz",percent(result.baseline.coverage_percent),percent(result.with_archive.coverage_percent)],
       ["Dokładność 1X2",percent(result.baseline.accuracy_percent),percent(result.with_archive.accuracy_percent)],
       ["Brier score",metric(result.baseline.brier_score),metric(result.with_archive.brier_score)],
       ["Log loss",metric(result.baseline.log_loss),metric(result.with_archive.log_loss)],
       ["Błąd kalibracji ECE",metric(result.baseline.calibration_error),metric(result.with_archive.calibration_error)],
      ] as Array<[string,string,string]>).map(([label,base,augmented])=><div key={label} className="grid grid-cols-[1.05fr_1fr_1fr] gap-2 border-t border-border px-3 py-2 text-xs">
       <div className="text-muted-foreground">{label}</div><div className="num">{base}</div><div className="num font-semibold">{augmented}</div>
      </div>)}
     </div>
     <div className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
      Historia konta: {result.owner_history_predictions_available}/{result.target_fixtures} meczów spełniało warunki wygenerowania prognozy. Wymagane minimum dla bazy właściciela: {result.owner_history_minimum_predictions_required}. {syntheticBaseline?"Ponieważ historia konta była zbyt krótka lub niekompletna, raport używa jawnej bazy kontrolnej z 4 wcześniejszych wyników na drużynę.":"Historia konta spełniła warunek minimalnej próby."}
     </div>
     <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
      <div className="font-semibold text-sm">Porównanie tych samych meczów ({paired.fixtures})</div>
      <p className="mt-1 text-xs text-muted-foreground">{syntheticBaseline?"Wariant bazowy to kontrolowana symulacja z maksymalnie 4 wcześniejszych publicznych wyników na drużynę; wariant rozszerzony korzysta z historii archiwum do 80 meczów. Nie jest to historia konta.":"Obie wersje używają tej samej zweryfikowanej historii konta; druga dodatkowo wykorzystuje wcześniejsze wyniki wspólnego archiwum."} Porównanie obejmuje wyłącznie mecze, na których obie wersje mogły wygenerować prognozę.</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
       <div><div className="text-muted-foreground">Zmiana dokładności</div><div className="num mt-1 font-semibold">{signed(paired.accuracy_change_percentage_points," pp")}</div></div>
       <div><div className="text-muted-foreground">Poprawa Brier</div><div className="num mt-1 font-semibold">{signed(paired.brier_improvement)}</div></div>
       <div><div className="text-muted-foreground">Poprawa log loss</div><div className="num mt-1 font-semibold">{signed(paired.log_loss_improvement)}</div></div>
       <div><div className="text-muted-foreground">Poprawa ECE</div><div className="num mt-1 font-semibold">{signed(paired.calibration_error_improvement)}</div></div>
      </div>
     </div>
     {result.history_depth_comparison&&(()=>{
      const depth=result.history_depth_comparison;
      return <div className="rounded-lg border border-border p-3">
       <div className="font-semibold text-sm">Wpływ rozszerzenia historii: 10 vs 80 meczów</div>
       <p className="mt-1 text-xs text-muted-foreground">Ta sama chronologiczna próba · {depth.paired_fixtures} parowanych spotkań · dane od 2025-01-01. Historia zawsze kończy się przed rozpoczęciem badanego meczu.</p>
       <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
        <div className="font-semibold">Wskaźnik</div><div className="font-semibold">10 meczów</div><div className="font-semibold">80 meczów</div>
        {([
         ["Dokładność 1X2",percent(depth.history_10.accuracy_percent),percent(depth.history_80.accuracy_percent)],
         ["Brier",metric(depth.history_10.brier_score),metric(depth.history_80.brier_score)],
         ["Log loss",metric(depth.history_10.log_loss),metric(depth.history_80.log_loss)],
         ["ECE",metric(depth.history_10.calibration_error),metric(depth.history_80.calibration_error)],
        ] as Array<[string,string,string]>).map(([label,ten,eighty])=><><div key={label+"-label"} className="text-muted-foreground">{label}</div><div key={label+"-10"} className="num">{ten}</div><div key={label+"-80"} className="num font-semibold">{eighty}</div></>)}
       </div>
       <div className="mt-2 text-xs text-muted-foreground">Zmiana dokładności: {signed(depth.accuracy_change_percentage_points," pp")} · poprawa Brier: {signed(depth.brier_improvement)} · poprawa log loss: {signed(depth.log_loss_improvement)} · poprawa ECE: {signed(depth.calibration_error_improvement)}.</div>
       <p className="mt-1 text-[11px] text-muted-foreground">{depth.methodology}</p>
       {depth.recency_weighting_comparison&&<div className="mt-3 rounded-lg border border-border p-3">
        <div className="font-semibold text-sm">Test wagi świeżości wyników (warianty eksperymentalne)</div>
        <p className="mt-1 text-xs text-muted-foreground">To samo 80-meczowe okno i te same mecze. Wyniki starsze stopniowo tracą wagę; statystyki dom/wyjazd są stabilizowane średnią całej drużyny (siła prioru: {depth.recency_weighting_comparison.venue_shrinkage_matches}).</p>
        <div className="mt-2 grid grid-cols-[1.05fr_1fr_1fr_1fr] gap-2 text-xs">
         <div className="font-semibold">Wariant</div><div className="font-semibold">Trafność</div><div className="font-semibold">Brier</div><div className="font-semibold">Log loss</div>
         <div className="text-muted-foreground">Równa waga · 80</div><div className="num">{percent(depth.recency_weighting_comparison.baseline_equal_weighted_80.accuracy_percent)}</div><div className="num">{metric(depth.recency_weighting_comparison.baseline_equal_weighted_80.brier_score)}</div><div className="num">{metric(depth.recency_weighting_comparison.baseline_equal_weighted_80.log_loss)}</div>
         {depth.recency_weighting_comparison.candidates.map(candidate=><div key={candidate.half_life_days} className="col-span-4 grid grid-cols-[1.05fr_1fr_1fr_1fr] gap-2">
          <div>{candidate.half_life_days} dni</div><div className="num">{percent(candidate.metrics.accuracy_percent)}</div><div className="num">{metric(candidate.metrics.brier_score)}</div><div className="num">{metric(candidate.metrics.log_loss)}</div>
         </div>)}
        </div>
        <div className="mt-2 text-xs text-muted-foreground">Próba porównawcza: {depth.recency_weighting_comparison.paired_fixtures} meczów. Warianty nie zmieniają jeszcze prognoz na żywo; najpierw muszą wygrać chronologiczny test jakości.</div>
        <p className="mt-1 text-[11px] text-muted-foreground">{depth.recency_weighting_comparison.methodology}</p>
       </div>}
       {depth.coupon_selection_comparison&&(()=> {
        const comparison=depth.coupon_selection_comparison;
        const sections=[
         {key:"overall" as const,label:"Wszystkie rynki · maks. 1 typ na mecz"},
         {key:"1X2" as const,label:"Rynek 1X2"},
         {key:"DOUBLE_CHANCE" as const,label:"Double Chance"},
         {key:"GOALS" as const,label:"Rynki goli"},
        ];
        const getMetrics=(value:D1CouponSelectionMetrics,key:typeof sections[number]["key"])=>
         key==="overall"?value.overall:value.markets[key];
        const rows=[
         {label:"Równa waga · 80",metrics:comparison.baseline},
         ...comparison.candidates.map(candidate=>({
          label:"Świeżość · "+candidate.half_life_days+" dni",
          metrics:candidate.metrics,
         })),
        ];
        return <div className="mt-3 rounded-lg border border-primary/20 p-3">
         <div className="font-semibold text-sm">Test typów kwalifikujących się do kuponu</div>
         <p className="mt-1 text-xs text-muted-foreground">Ścisły próg P &gt; {comparison.threshold_probability_percent}%. Ten sam zestaw {comparison.paired_fixtures} meczów dla modelu bazowego i każdego wariantu. W głównym wyniku bierzemy najwyższy kwalifikujący się typ z danego meczu; niżej są też osobne rynki.</p>
         {sections.map(section=><div key={section.key} className="mt-3">
          <div className="mb-1 text-xs font-semibold">{section.label}</div>
          <div className="overflow-x-auto">
           <div className="min-w-[590px]">
            <div className="grid grid-cols-[1.35fr_.55fr_.55fr_.8fr_.75fr_.65fr_.7fr] gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground">
             <div>Model</div><div>Typy</div><div>Wygrane</div><div>Trafność</div><div>Pokrycie</div><div>Śr. P</div><div>Brier</div>
            </div>
            {rows.map(row=>{
             const value=getMetrics(row.metrics,section.key);
             return <div key={row.label} className="grid grid-cols-[1.35fr_.55fr_.55fr_.8fr_.75fr_.65fr_.7fr] gap-2 border-b border-border/60 py-1.5 text-[11px]">
              <div>{row.label}</div><div className="num">{value.eligible_picks}</div><div className="num">{value.wins}</div>
              <div className="num font-semibold">{percent(value.hit_rate_percent)}</div><div className="num">{percent(value.coverage_percent)}</div>
              <div className="num">{percent(value.mean_probability_percent)}</div><div className="num">{metric(value.brier_score)}</div>
             </div>;
            })}
           </div>
          </div>
         </div>)}
         <p className="mt-2 text-[11px] text-muted-foreground">{comparison.methodology}</p>
         <p className="mt-1 text-[11px] text-muted-foreground">Ograniczenie: archiwum nie zawiera historycznych kursów bukmacherskich, więc test nie odtwarza EV ≥ +3%, świeżości kursów, finalnych zestawów kuponów ani ROI. Mierzy skuteczność prawdopodobieństw w puli typów, nie gwarantuje wygranej.</p>
        </div>;
       })()}
       {depth.coupon_package_comparison&&(()=> {
        const comparison=depth.coupon_package_comparison;
        const rows=[
         {label:"Development · 60%",value:comparison.development},
         {label:"Walidacja · 20%",value:comparison.validation},
         {label:"Holdout · 20%",value:comparison.holdout},
        ];
        return <div className="mt-3 rounded-lg border border-border p-3">
         <div className="font-semibold text-sm">Test rzeczywistej trafności kuponów MEGA · 3 zdarzenia</div>
         <p className="mt-1 text-xs text-muted-foreground">Porównanie obecnego wyboru sześciu typów według najwyższego P z wariantem, który w miarę możliwości rozkłada trzy zdarzenia każdego MEGA między różne ligi. Dwa kupony na dzień, maksymalnie sześć unikalnych meczów.</p>
         <div className="mt-2 overflow-x-auto">
          <div className="min-w-[700px]">
           <div className="grid grid-cols-[1.25fr_.55fr_.75fr_.85fr_.7fr_.85fr_.85fr] gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground">
            <div>Okres</div><div>Kupony</div><div>Baseline</div><div>Różne ligi</div><div>Zmiana</div><div>Brier bazowy</div><div>Brier różne ligi</div>
           </div>
           {rows.map(row=><div key={row.label} className="grid grid-cols-[1.25fr_.55fr_.75fr_.85fr_.7fr_.85fr_.85fr] gap-2 border-b border-border/60 py-1.5 text-[11px]">
            <div>{row.label}</div><div className="num">{row.value.paired_packages}</div>
            <div className="num">{percent(row.value.baseline.hit_rate_percent)}</div>
            <div className="num">{percent(row.value.league_diversified.hit_rate_percent)}</div>
            <div className="num">{row.value.hit_rate_change_percentage_points==null?"—":signed(row.value.hit_rate_change_percentage_points," pp")}</div>
            <div className="num">{metric(row.value.baseline.brier_score)}</div>
            <div className="num">{metric(row.value.league_diversified.brier_score)}</div>
           </div>)}
          </div>
         </div>
         <p className="mt-2 text-xs font-semibold">{comparison.league_diversified_promotion_gate_passed?"Wariant spełnił wstępny próg testu.":"Nie ma potwierdzenia do zmiany generatora."} {comparison.promotion_gate_reason}</p>
         <p className="mt-1 text-[11px] text-muted-foreground">Dni z co najmniej dziewięcioma kwalifikującymi się prognozami (3 MAIN + 6 MEGA): {comparison.days_with_nine_eligible_picks} / {comparison.eligible_days} analizowanych dni.</p>
         <p className="mt-1 text-[11px] text-muted-foreground">{comparison.methodology}</p>
         <p className="mt-1 text-[11px] text-muted-foreground">Ograniczenie: brak wiarygodnych historycznych kursów — test nie odtwarza EV ≥ +3%, świeżości kursów, dostępności ofert ani ROI. Nawet zaliczony test nie wystarcza samodzielnie do wdrożenia bez dodatkowego testu na świeżych kursach.</p>
        </div>;
       })()}
       {depth.coupon_package_comparison?.soft_diversification_sweep&&(()=> {
        const sweep=depth.coupon_package_comparison.soft_diversification_sweep;
        const packageCell=(value:{packages:number;wins:number;hit_rate_percent:number|null;brier_score:number|null})=>
         value.packages===0?"—":value.wins+"/"+value.packages+" · "+percent(value.hit_rate_percent)+" · Brier "+metric(value.brier_score);
        const comparisonLine=(label:string,value:typeof sweep.validation)=>
         value?<div className="grid grid-cols-[.8fr_1fr_1fr_.7fr] gap-2 border-b border-border/60 py-1.5 text-[11px]">
          <div>{label} · N={value.paired_packages}</div>
          <div className="num">{packageCell(value.baseline)}</div>
          <div className="num">{packageCell(value.candidate)}</div>
          <div className="num">{value.hit_rate_change_percentage_points==null?"—":signed(value.hit_rate_change_percentage_points," pp")}</div>
         </div>:null;
        return <div className="mt-3 rounded-lg border border-primary/20 p-3">
         <div className="font-semibold text-sm">MEGA — miękka dywersyfikacja bez dużej utraty P</div>
         <p className="mt-1 text-xs text-muted-foreground">Trzy najlepsze spotkania są najpierw rezerwowane dla MAIN. Dla MEGA alternatywna liga jest preferowana tylko wtedy, gdy jej P mieści się w limicie spadku względem najlepszego dostępnego typu. Pozostałe miejsca uzupełniamy najwyższym P. Margines wybieramy na development, a następnie sprawdzamy bez zmian na walidacji i nietkniętym holdoucie.</p>
         <div className="mt-2 overflow-x-auto">
          <div className="min-w-[700px]">
           <div className="grid grid-cols-[.8fr_1fr_1fr_.7fr] gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground">
            <div>Spadek P</div><div>Development baseline</div><div>Development kandydat</div><div>Zmiana</div>
           </div>
           {sweep.candidates.map(row=><div key={row.max_probability_drop_percentage_points} className="grid grid-cols-[.8fr_1fr_1fr_.7fr] gap-2 border-b border-border/60 py-1.5 text-[11px]">
            <div className="num font-semibold">{row.max_probability_drop_percentage_points} pp</div>
            <div className="num">{packageCell(row.development.baseline)}</div>
            <div className="num">{packageCell(row.development.candidate)}</div>
            <div className="num">{row.development.hit_rate_change_percentage_points==null?"—":signed(row.development.hit_rate_change_percentage_points," pp")}</div>
           </div>)}
          </div>
         </div>
         <div className="mt-3 text-xs font-semibold">Niezależna kontrola wybranego marginesu</div>
         <div className="mt-2 overflow-x-auto">
          <div className="min-w-[700px]">
           <div className="grid grid-cols-[.8fr_1fr_1fr_.7fr] gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground">
            <div>Okres</div><div>Baseline</div><div>Kandydat</div><div>Zmiana</div>
           </div>
           {comparisonLine("Walidacja",sweep.validation)}
           {comparisonLine("Holdout",sweep.holdout)}
          </div>
         </div>
         <p className="mt-2 text-xs font-semibold">Wybrany na development: {sweep.selected_max_probability_drop_percentage_points==null?"brak — za mała próba":sweep.selected_max_probability_drop_percentage_points+" pp"}. {sweep.promotion_gate_passed?"Wariant spełnił wstępny próg testu.":"Nie ma potwierdzenia do zmiany generatora."} {sweep.promotion_gate_reason}</p>
         <p className="mt-1 text-[11px] text-muted-foreground">Ten eksperyment nie zmienia live. Publiczne archiwum nie zawiera historycznych kursów — przed wdrożeniem wymagany jest osobny shadow test na świeżych kursach i EV ≥ +3%.</p>
        </div>;
       })()}
       {depth.coupon_package_threshold_sweep&&depth.coupon_package_threshold_sweep.length>0&&(()=> {
        const rows=depth.coupon_package_threshold_sweep;
        const packageCell=(value:{packages:number;wins:number;hit_rate_percent:number|null})=>
         value.packages===0?"—":value.wins+"/"+value.packages+" · "+percent(value.hit_rate_percent);
        return <div className="mt-3 rounded-lg border border-border p-3">
         <div className="font-semibold text-sm">Próg skuteczności MEGA — porównanie selekcji</div>
         <p className="mt-1 text-xs text-muted-foreground">Sprawdzamy, czy ostrzejszy próg P zwiększa trafność kompletnych kuponów 3-zdarzeniowych i ile dni nadal ma podaż 3 MAIN + 6 MEGA. To test historyczny; live pozostaje przy P&gt;65% do czasu potwierdzenia wyniku z kursami.</p>
         <div className="mt-2 overflow-x-auto">
          <div className="min-w-[760px]">
           <div className="grid grid-cols-[.65fr_.8fr_1.25fr_1.25fr_1.25fr] gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground">
            <div>Próg P</div><div>Dni z 9 meczami</div><div>Development · trafione/N</div><div>Walidacja · trafione/N</div><div>Holdout · trafione/N</div>
           </div>
           {rows.map(row=><div key={row.threshold_probability_percent} className="grid grid-cols-[.65fr_.8fr_1.25fr_1.25fr_1.25fr] gap-2 border-b border-border/60 py-1.5 text-[11px]">
            <div className="num font-semibold">&gt;{row.threshold_probability_percent}%</div>
            <div className="num">{row.days_with_nine_eligible_picks}/{row.eligible_days}</div>
            <div className="num">{packageCell(row.development)}</div>
            <div className="num">{packageCell(row.validation)}</div>
            <div className="num">{packageCell(row.holdout)}</div>
           </div>)}
          </div>
         </div>
         <p className="mt-2 text-[11px] text-muted-foreground">Liczba kuponów jest równie ważna jak procent trafień: przy wyższym progu część dni nie dostarcza dziewięciu różnych typów, więc nie da się utworzyć dwóch MEGA bez obniżenia wymagań.</p>
        </div>;
       })()}
       {depth.coupon_model_enhancement_comparison&&(()=> {
        const comparison=depth.coupon_model_enhancement_comparison;
        const rows=[
         {
          model_id:comparison.baseline_model_id,
          label:comparison.baseline_label,
          paired_fixtures:comparison.paired_fixtures,
          metrics:comparison.baseline,
          hit_change:null as number|null,
          brier_improvement:null as number|null,
          validation_paired:0,
          validation_hit_change:null as number|null,
          validation_brier:null as number|null,
          holdout_paired:0,
          holdout_hit_change:null as number|null,
          holdout_brier:null as number|null,
         },
         ...comparison.candidates.map(candidate=>({
          model_id:candidate.model_id,
          label:candidate.label,
          paired_fixtures:candidate.paired_fixtures,
          metrics:candidate.metrics,
          hit_change:candidate.overall_hit_rate_change_percentage_points,
          brier_improvement:candidate.overall_brier_improvement,
          validation_paired:candidate.validation_paired_fixtures,
          validation_hit_change:candidate.validation_hit_rate_change_percentage_points,
          validation_brier:candidate.validation_brier_improvement,
          holdout_paired:candidate.holdout_paired_fixtures,
          holdout_hit_change:candidate.holdout_hit_rate_change_percentage_points,
          holdout_brier:candidate.holdout_brier_improvement,
         })),
        ];
        return <div className="mt-3 rounded-lg border border-border p-3">
         <div className="font-semibold text-sm">Test ulepszeń aktualnego modelu kuponowego (730 dni)</div>
         <p className="mt-1 text-xs text-muted-foreground">Punktem odniesienia jest obecny model produkcyjny z wagą świeżości 730 dni. Każdy wariant jest porównywany na tych samych meczach co baseline; żaden z eksperymentów nie zmienia jeszcze prognoz live.</p>
          <p className="mt-1 text-[11px] text-muted-foreground">Pełne xG dla obu drużyn w co najmniej 4 wcześniejszych meczach: {comparison.xg_eligible_targets} targetów. Warianty xG są liczone tylko na tej pokrytej podpróbie; development, walidacja i holdout pozostają rozdzielone chronologicznie.</p>
         <div className="mt-2 overflow-x-auto">
          <div className="min-w-[760px]">
           <div className="grid grid-cols-[2.4fr_.65fr_.65fr_.65fr_.8fr_.8fr_.8fr] gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground">
            <div>Model</div><div>Parowane</div><div>Typy</div><div>Wygrane</div><div>Trafność</div><div>Zmiana</div><div>Brier</div>
           </div>
           {rows.map(row=>{
            const value=row.metrics.overall;
            return <div key={row.model_id} className="grid grid-cols-[2.4fr_.65fr_.65fr_.65fr_.8fr_.8fr_.8fr] gap-2 border-b border-border/60 py-1.5 text-[11px]">
             <div>{row.label}</div><div className="num">{row.paired_fixtures}</div><div className="num">{value.eligible_picks}</div>
             <div className="num">{value.wins}</div><div className="num font-semibold">{percent(value.hit_rate_percent)}</div>
             <div className="num">{row.hit_change==null?"—":signed(row.hit_change," pp")}</div><div className="num">{metric(value.brier_score)}</div>
            </div>;
           })}
          </div>
         </div>
         <div className="mt-3 text-xs font-semibold">Niezależna kontrola chronologiczna</div>
         <div className="mt-2 overflow-x-auto">
          <div className="min-w-[640px]">
           <div className="grid grid-cols-[2.2fr_.65fr_.8fr_.8fr_.65fr_.8fr_.8fr] gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground">
            <div>Model</div><div>Wal. N</div><div>Wal. Δ traf.</div><div>Wal. Δ Brier</div><div>Hold. N</div><div>Hold. Δ traf.</div><div>Hold. Δ Brier</div>
           </div>
           {rows.map(row=><div key={row.model_id} className="grid grid-cols-[2.2fr_.65fr_.8fr_.8fr_.65fr_.8fr_.8fr] gap-2 border-b border-border/60 py-1.5 text-[10px]">
            <div>{row.label}</div><div className="num">{row.validation_paired}</div>
            <div className="num">{row.validation_hit_change==null?"—":signed(row.validation_hit_change," pp")}</div>
            <div className="num">{row.validation_brier==null?"—":signed(row.validation_brier)}</div>
            <div className="num">{row.holdout_paired}</div>
            <div className="num">{row.holdout_hit_change==null?"—":signed(row.holdout_hit_change," pp")}</div>
            <div className="num">{row.holdout_brier==null?"—":signed(row.holdout_brier)}</div>
           </div>)}
          </div>
         </div>
         <p className="mt-2 text-[11px] text-muted-foreground">{comparison.methodology}</p>
         <p className="mt-1 text-[11px] text-muted-foreground">Tylko development służy do wyboru wariantu. Nie wdrażaj kandydata, jeśli walidacja lub końcowy holdout nie potwierdzą poprawy trafności bez pogorszenia Brier.</p>
        </div>;
       })()}
       {depth.dixon_coles_comparison&&<div className="mt-3 rounded-lg border border-border p-3">
        <div className="font-semibold text-sm">Test korekty niskich wyników Dixon–Coles</div>
        <p className="mt-1 text-xs text-muted-foreground">Te same mecze i ta sama historia 80 spotkań. Zmieniany jest tylko parametr zależności niskich wyników 0:0, 1:0, 0:1 i 1:1. To eksperyment, nie aktywny model live.</p>
        <div className="mt-2 grid grid-cols-[0.8fr_1fr_1fr_1fr] gap-2 text-xs">
         <div className="font-semibold">Wariant rho</div><div className="font-semibold">Trafność</div><div className="font-semibold">Brier</div><div className="font-semibold">Log loss</div>
         <div className="text-muted-foreground">Niezależny · 80</div><div className="num">{percent(depth.dixon_coles_comparison.baseline_independent_poisson_80.accuracy_percent)}</div><div className="num">{metric(depth.dixon_coles_comparison.baseline_independent_poisson_80.brier_score)}</div><div className="num">{metric(depth.dixon_coles_comparison.baseline_independent_poisson_80.log_loss)}</div>
         {depth.dixon_coles_comparison.candidates.map(candidate=><div key={candidate.rho} className="col-span-4 grid grid-cols-[0.8fr_1fr_1fr_1fr] gap-2">
          <div>{candidate.rho.toFixed(2)}</div><div className="num">{percent(candidate.metrics.accuracy_percent)}</div><div className="num">{metric(candidate.metrics.brier_score)}</div><div className="num">{metric(candidate.metrics.log_loss)}</div>
         </div>)}
        </div>
        <div className="mt-2 text-xs text-muted-foreground">Próba porównawcza: {depth.dixon_coles_comparison.paired_fixtures} meczów. Poprawa Brier i log loss oznacza spadek błędu; wyższa trafność sama w sobie nie wystarczy do wdrożenia modelu.</div>
        <p className="mt-1 text-[11px] text-muted-foreground">{depth.dixon_coles_comparison.methodology}</p>
       </div>}
      </div>;
     })()}

     <div className="space-y-1 text-[11px] leading-5 text-muted-foreground">
      <div>Archiwum: {result.archive_fixtures_available.toLocaleString("pl-BE")} meczów · {result.archive_results_available.toLocaleString("pl-BE")} kompletnych wyników · {result.archive_history_links} dopasowań historii · zakres testowy od {result.window_start_date} · historia od {result.history_start_date}.</div>
      {result.history_read_strategy&&<div>Odczyt historii: {result.history_read_strategy==="per_fixture_batched_fallback"?"zapasowy, osobno dla każdego meczu":"indeksowane zapytanie zbiorcze"}{result.history_read_fallback_batches? " · partii awaryjnych: "+result.history_read_fallback_batches:""}.</div>}
      {result.notes.map((note,index)=><p key={index}>• {note}</p>)}
      <p>Dokładność i metryki jakości odnoszą się do prawdopodobieństw 1X2. Bez historycznych kursów nie wyliczamy zysku, ROI ani skuteczności EV.</p>
     </div>
    </div>;
   })()}
  </section>
  <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
   <StatCard label="Mecze dzisiaj" value={matches.length} icon={CalendarDays}/>
   <StatCard label="Na żywo" value={liveMatches} tone={liveMatches>0?"warning":"default"}/>
   <StatCard label="Wyniki potwierdzone" value={finishedMatches} tone="primary" icon={CheckCircle2}/>
   {scanScope==="global"
    ?<StatCard label="Prognozy modelu · Global Beta" value={globalAnalysisPredictionCount} tone="primary"/>
    :<><StatCard label="Zatwierdzone typy" value={approved} tone="primary"/>
      <StatCard label="Odrzucone typy" value={rejected} tone="warning" icon={XCircle}/></>}
  </div>
  <div className="surface-card mb-4 flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
   <div><div className="font-semibold">Ostatni skan · {val(latest?.["status"],"brak")}</div><div className="text-muted-foreground">{when(latest?.["started_at"])} · {val(latest?.["notes"],"Jeszcze nie wykonano")}</div></div>
   <Button variant="outline" size="sm" onClick={()=>void query.refetch()} disabled={query.isFetching}><RefreshCw className={query.isFetching?"animate-spin":""}/> Odśwież</Button>
  </div>
  {!apiKeySaved&&<div className="mb-4 flex items-start gap-2 rounded-lg border border-warning/40 p-3 text-sm"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning"/><div><strong>Zapisz klucz API-Football na tym urządzeniu.</strong><p className="text-muted-foreground">Klucz jest potrzebny do pobrania terminarza. Bez niego skan nie pobierze terminarza API-Football.</p></div></div>}
  {result && (
   <div className="surface-card mb-4 p-3 text-sm">
    <strong>Raport bieżącego skanu</strong>
    <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
     <div>{result.global_analysis_only?"Mecze GLOBAL poza zakresem EUROPA/UEFA":"Mecze europejskie"}: {result.matches_found}</div>
     {result.global_analysis_only
      ?<div>Rynki modelu wyliczone: {result.global_analysis_markets??0}</div>
      :<div>Nowe prognozy zapisane: {result.predictions_created}</div>}
     {result.global_analysis_only
      ?<div>Prognozy: +{result.global_analysis_forecasts_created??0} nowe / {result.global_analysis_forecasts_updated??0} zaktualizowane</div>
      :<div>Kursy potwierdzone (wszyscy bukmacherzy): {result.fresh_bookmaker_quotes??0}</div>}
     <div>API-Football: {result.api_football_status}{result.api_football_transport==="browser"?" · telefon":""}</div>
     {result.api_football_diagnostic&&<div className="col-span-2 text-xs text-warning">
      Diagnostyka API-Football: {result.api_football_diagnostic.code}{result.api_football_diagnostic.http_status!=null?" · HTTP "+result.api_football_diagnostic.http_status:""} — {result.api_football_diagnostic.message}
     </div>}
    </div>
    <div className="mt-2 text-xs text-muted-foreground">
     API-Football: {result.api_football_fixtures_total??result.matches_found} spotkań w odpowiedzi · {result.api_football_fixtures_eligible??result.matches_found} {result.global_analysis_only?"po filtrze poza zakresem EUROPA/UEFA":"po filtrze lig europejskich"} · {Math.max(0,Number(result.api_football_fixtures_total??result.matches_found)-Number(result.api_football_fixtures_eligible??result.matches_found))} wykluczonych · źródło: {result.api_football_fixture_source??"—"} · FootyNomad: {result.footynomad_fixture_candidates??0} kandydatów / {result.footynomad_fixtures_added??0} dodanych / {result.footynomad_fixtures_duplicates??0} duplikatów · cache dzienny MONEYBALL: {result.daily_feed_fixture_candidates??0} kandydatów / {result.daily_feed_fixtures_added??0} dodanych / {result.daily_feed_fixtures_duplicates??0} duplikatów · zapisane źródła: {result.persisted_fixture_candidates??0} kandydatów / {result.persisted_fixtures_added??0} dołączonych / {result.persisted_fixtures_duplicates??0} duplikatów{ " · kursy "+(result.global_analysis_only?"GLOBAL":"EUROPA")+": "+(result.api_football_odds_pages_fetched??0)+"/"+(result.api_football_odds_pages_total??0)+" stron "+(result.api_football_odds_complete===false?"(częściowo)":"") }
    </div>
     {result.footynomad_fixture_error&&<div className="mt-1 text-xs text-warning">Uzupełniający terminarz FootyNomad niedostępny: {result.footynomad_fixture_error.message}</div>}
     {result.daily_feed_fixture_error&&<div className="mt-1 text-xs text-warning">Cache dzienny źródeł MONEYBALL niedostępny: {result.daily_feed_fixture_error.message}</div>}
    {result.api_football_filter_diagnostics&&(
     <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold">{result.global_analysis_only?"Katalog lig poza zakresem EUROPA/UEFA i przyczyny wykluczenia":"Katalog lig i przyczyny odrzucenia"}</div>
      <div className="mt-1 text-xs text-muted-foreground">Sezony katalogu: {result.api_football_filter_diagnostics.catalog_seasons.join(", ")||"brak"} · strony katalogu pobrane: {result.api_football_filter_diagnostics.catalog_pages_fetched}/{result.api_football_filter_diagnostics.catalog_pages_total} · trafienia pamięci lokalnej: {result.api_football_filter_diagnostics.catalog_cache_hits} · katalog użyty awaryjnie: {result.api_football_filter_diagnostics.stale_catalog_seasons.join(", ")||"nie"}</div>
      <div className="mt-1 grid grid-cols-2 gap-1 text-xs text-muted-foreground sm:grid-cols-3">
       {Object.entries(result.api_football_filter_diagnostics.reasons).map(([reason,count])=><div key={reason}>{labelApiFootballFixtureFilterReason(reason)}: {count}</div>)}
      </div>
      {result.api_football_filter_diagnostics.samples.length>0&&<div className="mt-2 space-y-1 text-xs text-muted-foreground">
       {result.api_football_filter_diagnostics.samples.slice(0,8).map((sample,index)=><div key={index}>{sample.country} · {sample.competition} · typ katalogu: {sample.type||"brak"} · ID ligi: {sample.league_id||"brak"} · {sample.home} – {sample.away} → {labelApiFootballFixtureFilterReason(sample.reason)}</div>)}
      </div>}
     </div>
    )}
    {result.history_sync&&<div className="mt-2 text-xs text-muted-foreground">Historia drużyn z API-Football: {result.history_sync.results_saved} zweryfikowanych wyników zapisanych · drużyny {result.history_sync.teams_requested}/{result.history_sync.teams_total} · żądania API {result.history_sync.requests_made??result.history_sync.teams_requested} · {result.history_sync.cached_teams} z pamięci · pozostało {result.history_sync.teams_pending} · {result.history_sync.complete?"pełna historia drużyn":"historia częściowa — ponów skan, aby dociągnąć brakujące zespoły"} · {result.history_sync.skipped_reason??"bez błędów"}.{result.history_sync.error?" "+result.history_sync.error.message:""}</div>}
    {result.archive_history&&<div className="mt-2 rounded-lg border border-border p-2 text-xs text-muted-foreground">
     <strong className="text-foreground">Wspólne archiwum sezonów w modelu:</strong> kraje {result.archive_history.countries_queried} · frazy drużyn {result.archive_history.search_terms} · rekordy odczytane {result.archive_history.fixtures_read} · dodane do historii modelu {result.archive_history.fixtures_added} · duplikaty pominięte {result.archive_history.duplicates_ignored} · wpisy użyte przez prognozy {result.archive_history.history_matches_used} · od {result.archive_history.history_start_date} · limit {result.archive_history.max_matches_per_team} meczów na drużynę.
     <div className="mt-1">{result.archive_history.history_matches_used>0?"Główny model Poissona rzeczywiście wykorzystał również historię z archiwum.":"W tym skanie archiwum nie dostarczyło historii użytej przez prognozy; model zachował dotychczasową historię zweryfikowaną."}</div>
    </div>}
    <div className="mt-1 rounded-lg border border-border p-2 text-xs text-muted-foreground">
     **Wyjaśnienie zapisu prognoz:** nowe prognozy: {result.predictions_created} · prognozy z niezmiennym kursem użyte ponownie: {result.locked_predictions_reused??0} · odrzucone prognozy bez zablokowanego kursu odświeżone: {result.refreshed_unpriced_predictions??0} · odrzucone rynki z zachowanym kursem ponownie ocenione: {result.refreshed_locked_rejections??0}.
     <div className="mt-1">Rynki modelu z potwierdzonym kursem: {result.model_markets_with_quotes??0}/{result.model_markets_evaluated??0}. Ponowne użycie istniejącego typu chroni jego pierwszy potwierdzony kurs i nie tworzy drugiego rekordu.</div>
     {result.market_rejection_breakdown&&<div className="mt-2 rounded border border-border p-2 text-xs">
      <strong>Powody odrzuceń w nowych ocenionych rynkach (pierwsza niespełniona bramka)</strong>
      <div className="mt-1 grid grid-cols-2 gap-1">
       <div>Brak historii / pokrycia: {result.market_rejection_breakdown.INSUFFICIENT_HISTORY}</div>
       <div>Model nie wyliczył prognozy: {result.market_rejection_breakdown.MODEL_NOT_CALCULATED}</div>
       <div>Prawdopodobieństwo ≤65%: {result.market_rejection_breakdown.PROBABILITY_BELOW_THRESHOLD}</div>
       <div>Kandydaci oczekujący na kurs (po historii i P): {result.market_rejection_breakdown.NO_FRESH_QUOTE}</div>
       <div>EV poniżej +3%: {result.market_rejection_breakdown.EV_BELOW_THRESHOLD}</div>
      </div>
      <p className="mt-1 text-muted-foreground">Brak kursu nie oznacza błędu modelu. Żaden próg zatwierdzania nie został obniżony.</p>
     </div>}
     {result.fixture_coverage&&<div className="mt-2 space-y-2">{result.global_analysis_only?<><div className="grid grid-cols-2 gap-1"><div>Mecze GLOBAL poza zakresem EUROPA/UEFA: {result.fixture_coverage.discovered??result.matches_found}</div><div>Przedmeczowe do analizy: {result.global_analysis_fixtures_analyzed??result.fixture_coverage.analyzed}</div><div>Live / zakończone / pominięte przedmeczowo: {result.global_analysis_fixtures_not_pre_match??result.fixture_coverage.not_pre_match??0}</div><div>Z wystarczającą historią: {result.global_analysis_fixtures_with_history??result.fixture_coverage.with_model_picks}</div><div>Bez wystarczającej historii: {result.global_analysis_fixtures_without_history??result.fixture_coverage.without_verified_history}</div></div><p className="text-xs text-muted-foreground">Global Beta używa wyłącznie zweryfikowanych wyników seniorów z tego samego kraju. Mecze bez historii pozostają widoczne, ale nie otrzymują prognozy modelowej.</p>{(result.global_analysis_country_history_coverage?.length??0)>0&&<div className="rounded border border-border p-2"><strong>Pokrycie historii według kraju</strong>{result.global_analysis_country_history_coverage?.slice(0,20).map((country,index)=><div key={country.country+"-"+index}>{country.country}: {country.fixtures} meczów · historia {country.fixtures_with_history} · brak historii {country.fixtures_without_history}</div>)}</div>}</>:<><div className="grid grid-cols-2 gap-1"><div>Wszystkie wykryte w skanie: {result.fixture_coverage.discovered??result.matches_found}</div><div>Przeanalizowane przedmeczowo: {result.fixture_coverage.analyzed}</div><div>Nieprzedmeczowe (live/zakończone): {result.fixture_coverage.not_pre_match??0}</div><div>Mecze z prognozą modelu: {result.fixture_coverage.with_model_picks}</div><div>Bez historii: {result.fixture_coverage.without_verified_history}</div><div>Ze świeżym kursem: {result.fixture_coverage.with_fresh_quotes}</div><div>Bez świeżego kursu: {result.fixture_coverage.without_fresh_quotes}</div></div>{(result.fixture_coverage.without_history_samples?.length??0)>0&&<div className="rounded border border-warning/30 p-2"><strong>Brak historii — konkretne mecze</strong>{result.fixture_coverage.without_history_samples?.map((sample,index)=><div key={index}>{sample.home} – {sample.away}: historia {sample.home_history_matches}/{sample.away_history_matches}, pokrycie {sample.coverage}%</div>)}</div>}{(result.fixture_coverage.without_quote_samples?.length??0)>0&&<div className="rounded border border-warning/30 p-2"><strong>Brak świeżego kursu — konkretne mecze</strong>{result.fixture_coverage.without_quote_samples?.map((sample,index)=><div key={index}>{sample.competition}: {sample.home} – {sample.away}</div>)}</div>}</>}</div>}
    </div>
    {result.api_football_prediction_stats&&<div className="mt-3 rounded-lg border border-border p-3">
     <div className="font-semibold text-sm">Niezależna prognoza API-Football Pro · tryb porównawczy</div>
     <p className="mt-1 text-xs text-muted-foreground">Dostępne prognozy: {result.api_football_prediction_stats.forecasts_available} · nadchodzące mecze do sprawdzenia: {result.api_football_prediction_stats.upcoming_fixtures_considered} · bez prognozy dostawcy: {result.api_football_prediction_stats.no_data} · nowe zapytania: {result.api_football_prediction_stats.requests_made} · z pamięci: {result.api_football_prediction_stats.cache_hits} · oczekujące: {result.api_football_prediction_stats.fixtures_pending}.</p>
     <p className="mt-1 text-[11px] text-muted-foreground">Prognoza dostawcy jest zapisywana oddzielnie. Nie miesza się z prawdopodobieństwem Moneyball ani nie zmienia zatwierdzania kuponów. Służy do późniejszego porównania po zakończeniu meczów.</p>
     {result.api_football_prediction_stats.error&&<p className="mt-1 text-xs text-warning">{result.api_football_prediction_stats.error.code} · {result.api_football_prediction_stats.error.message}</p>}
    </div>}
    {result.odds_provider && (
     <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold">Dodatkowe źródło kursów: OddsPapi · wielu bukmacherów</div>
      <div className="mt-1 text-xs text-muted-foreground">Status: {({imported:"zaimportowano",no_quotes:"brak świeżych kursów dla brakujących rynków",no_key:"brak klucza API OddsPapi",provider_error:"błąd dostawcy",not_configured:"nie skonfigurowano"} as Record<string,string>)[String(result.odds_provider_status??"not_configured")]??"nieznany"} · sekret: {result.odds_provider_key_configured===true?"skonfigurowany":result.odds_provider_key_configured===false?"brak":"nieznany"} · zapisane świeże kursy: {result.odds_provider_quotes_imported??0}</div>
      {result.odds_provider_key_configured===false&&(
       <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
        <p className="text-warning">Aby włączyć dodatkowe źródło wielu bukmacherów, dodaj sekret ODDSPAPI_API_KEY w ustawieniach sekretów Cloudflare Worker.</p>
        <a className="text-primary underline underline-offset-2" href="https://oddspapi.io/en/pricing" target="_blank" rel="noreferrer">Załóż darmowe konto OddsPapi (250 żądań/mies.)</a>
        <a className="text-primary underline underline-offset-2" href="https://github.com/damianwalus3-jpg/moneyball-global/blob/main/docs/ODDSPAPI_BWIN_BE_CLOUDFLARE_2026-12-17.md" target="_blank" rel="noreferrer">Instrukcja dodania klucza do Cloudflare</a>
       </div>
      )}
      {result.odds_provider_diagnostic&&<p className="mt-1 text-xs text-muted-foreground">{result.odds_provider_diagnostic.code} · {result.odds_provider_diagnostic.message}</p>}
      {result.odds_provider_import_diagnostics&&(
       <div className="mt-1 text-xs text-muted-foreground">
        Ligi: {result.odds_provider_import_diagnostics.tournaments_checked} · wydarzenia: {result.odds_provider_import_diagnostics.provider_fixtures} · dopasowane mecze: {result.odds_provider_import_diagnostics.matched_fixtures} · odpytane mecze: {result.odds_provider_import_diagnostics.fixtures_queried} · mecze z cenami: {result.odds_provider_import_diagnostics.fixtures_with_quotes} · bukmacherzy w planie: {result.odds_provider_import_diagnostics.bookmakers_available} · bukmacherzy z cenami: {result.odds_provider_import_diagnostics.bookmakers_with_quotes} · {result.odds_provider_import_diagnostics.bookmaker_names.join(", ")} · zapisane kursy: {result.odds_provider_import_diagnostics.quotes_saved} · bez zmiany ceny ponad 6h przy aktywnym rynku: {result.odds_provider_import_diagnostics.older_price_change_timestamps} · bez czasu: {result.odds_provider_import_diagnostics.missing_timestamps} · pominięte limitem: {result.odds_provider_import_diagnostics.quota_skipped_fixtures} · zapytania: {result.odds_provider_import_diagnostics.requests}
       </div>
      )}
     </div>
    )}
    {result.api_football_odds_complete===false&&<div className="mt-2 text-xs text-warning">Pobieranie kursów jest częściowe. Postęp strony został zapisany na tym urządzeniu; naciśnij „Kontynuuj pobieranie kursów” po odblokowaniu limitu API, aby pobrać kolejne strony bez powtarzania poprzednich.</div>}
    {result.api_football_diagnostic && (
     <div className="mt-3 rounded-lg border border-border p-3">
      <div className="font-semibold">{result.api_football_diagnostic.code}</div>
      <p className="mt-1 text-muted-foreground">{result.api_football_diagnostic.message}</p>
      <a className="mt-2 inline-block text-xs text-primary underline underline-offset-2" href="https://github.com/damianwalus3-jpg/moneyball-global/blob/main/services/api-football-egress/README.md" target="_blank" rel="noreferrer">Instrukcja bezpłatnego dedykowanego wyjścia API-Football (OCI Always Free)</a>
      {result.api_football_account && (
       <div className="mt-2 text-xs text-muted-foreground">
        Pakiet: {result.api_football_account.plan??"nieznany"} · Subskrypcja aktywna: {result.api_football_account.subscription_active==null?"brak danych":result.api_football_account.subscription_active?"tak":"nie"} · Dziennie: {result.api_football_account.requests_current??"n/d"}/{result.api_football_account.requests_limit_day??"n/d"} · Pozostało: {result.api_football_account.requests_remaining??"n/d"} · Limit/min pozostało: {result.api_football_account.requests_per_minute_remaining??"n/d"}
       </div>
      )}
      {result.api_football_account_error && (
       <div className="mt-1 text-xs text-warning">
        Status planu API-Football: {result.api_football_account_error.code} · {result.api_football_account_error.message}
       </div>
      )}
      {result.api_football_bookmaker_queries && (
       <div className="mt-1 text-xs text-muted-foreground">
        Pobieranie kursów: {result.api_football_bookmaker_queries.map(query=>query.name+" (ID "+(query.id??"brak")+") — "+({returned:"zwrócono",empty:"0 wydarzeń",error:"błąd",not_in_catalog:"brak w katalogu",skipped_quota:"pominięto z powodu limitu"} as Record<string,string>)[query.status]+", "+query.fixtures+" wydarzeń, strony "+query.pages_fetched+"/"+query.pages_total).join(" · ")}
       </div>
      )}
      {result.api_football_odds_coverage && (
       <>
        <div className="mt-1 text-xs text-muted-foreground">
         Metadane dostępności odds w katalogu lig API-Football (nie oznaczają obecności kursów dla dzisiejszych meczów): {result.api_football_odds_coverage.covered} z kursami · {result.api_football_odds_coverage.not_covered} bez kursów · {result.api_football_odds_coverage.unknown} brak danych
        </div>
        <div className="mt-1 text-xs text-muted-foreground">
         Deklaracja katalogu API: {result.api_football_odds_coverage.leagues.map(league=>league.country+" · "+league.name+" — "+(league.odds_available===true?"odds: tak":league.odds_available===false?"odds: nie":"odds: brak danych")).join(" · ")}
        </div>
       </>
      )}
      <div className="mt-1 text-xs text-warning">
       Moneyball akceptuje kursy od dowolnego bukmachera zwróconego przez API-Football. Nazwa bukmachera i czas aktualizacji są zapisywane przy każdym kursie.
      </div>
      {result.api_football_import_diagnostics && (
       <>
        <div className="mt-1 text-xs text-muted-foreground">
        <div className="mt-1 text-xs text-muted-foreground">
         Rzeczywiste pokrycie kursami w tym skanie: {result.api_football_import_diagnostics.matched_fixtures}/{result.matches_found} meczów · rynki modelu z kursem: {result.model_markets_with_quotes??0}/{result.model_markets_evaluated??0}
        </div>
         Odpowiedź kursowa API: {result.api_football_import_diagnostics.provider_fixtures} wydarzeń · Dopasowane: {result.api_football_import_diagnostics.matched_fixtures} · Po ID: {result.api_football_import_diagnostics.matched_by_fixture_id} · Rozbieżność kraju/ligi: {result.api_football_import_diagnostics.scope_mismatch_fixtures} · Różnica godziny: {result.api_football_import_diagnostics.time_mismatch_fixtures} · Rozpoczęte/zakończone: {result.api_football_import_diagnostics.started_or_finished_fixtures} · Bukmacherzy z zaakceptowanymi kursami: {result.api_football_import_diagnostics.bookmakers_with_quotes} · Kursy wczytane: {result.api_football_import_diagnostics.mapped_quotes}
         </div>
         <div className="mt-1 text-xs text-muted-foreground">
          Wiersze z grupami bukmacherskimi: {result.api_football_import_diagnostics.odds_rows_with_bookmakers} · bez grup: {result.api_football_import_diagnostics.odds_rows_without_bookmakers} · aktualizacje starsze niż 6 h: {result.api_football_import_diagnostics.stale_odds_updates} · brak czasu aktualizacji: {result.api_football_import_diagnostics.missing_odds_updates} · czas z przyszłości: {result.api_football_import_diagnostics.future_odds_updates}
         </div>
        {result.api_football_odds_fixture_probes&&(
         <div className="mt-1 text-xs text-muted-foreground">
          Dodatkowe wyszukiwanie po ID meczu: kandydaci {result.api_football_odds_fixture_probes.candidates} · próby {result.api_football_odds_fixture_probes.attempted} · odpowiedzi z meczem {result.api_football_odds_fixture_probes.returned} · odpowiedzi z bukmacherami {result.api_football_odds_fixture_probes.bookmaker_rows} · puste {result.api_football_odds_fixture_probes.empty} · pominięte limitem {result.api_football_odds_fixture_probes.skipped_quota} · w 3-godzinnym cooldownie {result.api_football_odds_fixture_probes.skipped_cooldown} · odłożone do końca paginacji {result.api_football_odds_fixture_probes.deferred_for_pagination}
          {result.api_football_odds_fixture_probes.error&&<p className="mt-1 text-warning">{result.api_football_odds_fixture_probes.error.code}: {result.api_football_odds_fixture_probes.error.message}</p>}
         </div>
        )}
         <div className="mt-1 text-xs text-muted-foreground">
          Katalog bukmacherów: {result.api_football_import_diagnostics.bookmaker_catalog_status} · bukmacherzy w katalogu: {result.api_football_import_diagnostics.available_bookmakers.map(book=>book.name+" (ID "+book.id+")").join(", ")||"brak"} · wszystkich operatorów: {result.api_football_import_diagnostics.bookmaker_catalog_total}
         </div>
         <div className="mt-1 text-xs text-muted-foreground">
          Nazwy z katalogu API (próbka): {result.api_football_import_diagnostics.bookmaker_catalog_names.join(", ")||"brak"}
         </div>
         <div className="mt-1 text-xs text-muted-foreground">
          Bukmacherzy z odpowiedzi: {result.api_football_import_diagnostics.observed_bookmakers.join(", ")||"brak"} · z zaimportowanymi rynkami: {result.api_football_import_diagnostics.accepted_bookmakers.join(", ")||"brak"}
         </div>
         {result.api_football_import_diagnostics.bookmaker_catalog_error && (
          <div className="mt-1 text-xs text-warning">
           Błąd katalogu bukmacherów: {result.api_football_import_diagnostics.bookmaker_catalog_error.message}
          </div>
         )}
        {result.api_football_import_diagnostics.unmatched_samples.length > 0 && (
         <div className="mt-1 text-xs text-muted-foreground">
          Przykładowe nazwy z API: {result.api_football_import_diagnostics.unmatched_samples.join(" · ")}
         </div>
        )}
       </>
      )}
     </div>
    )}
   </div>
  )}
   {matches.length===0 ? (
    <EmptyState
     icon={CalendarDays}
     title="Brak meczów do analizy"
     description={scanScope === "global"
      ? "GLOBAL pobiera dzisiejsze seniorskie ligi i zatwierdzone puchary poza zakresem EUROPA (Europa geograficzna i kraje UEFA). Europę obsługuje osobny tryb EUROPA."
      : "Skan pobiera mecze zaplanowane na dzisiaj w europejskich ligach seniorów."}
     action={<Button onClick={startScan} disabled={scan.isPending}>Uruchom skan</Button>}
    />
   ) : <div className="grid gap-3">
   {matches.map(match=>{
    const allRowsForMatch=byMatch.get(String(match["id"]))??[];
    const rows=allRowsForMatch.filter(row=>{
     const isInScope=scanScope==="global"?predictionIsGlobal(row):!predictionIsGlobal(row);
     if(!isInScope)return false;
     if(scanScope!=="global")return true;
     // Keep old analysis-only rows in storage for audit, but do not display them
     // as current Global Beta forecasts after the stricter 10/10 history gate.
     const coverage=row["data_coverage"]&&typeof row["data_coverage"]==="object"
      ?row["data_coverage"] as R:{};
     const homeMatches=Number(coverage["home_history_matches"]);
     const awayMatches=Number(coverage["away_history_matches"]);
     const modelCoverage=Number(coverage["model_coverage"]);
     return Number.isSafeInteger(homeMatches)&&homeMatches>=10&&
      Number.isSafeInteger(awayMatches)&&awayMatches>=10&&
      Number.isFinite(modelCoverage)&&modelCoverage>=55;
    });
    const matchIsGlobalBeta=scanScope==="global";
    const verifiedResult=getVerifiedD1MatchResult(match);
    const providerForecast=providerForecastByMatch.get(String(match["id"]))??rows.map(row=>{
     const coverage=row["data_coverage"]&&typeof row["data_coverage"]==="object"?row["data_coverage"] as R:{};
     return coverage["api_football_pro_forecast"]&&typeof coverage["api_football_pro_forecast"]==="object"
      ?coverage["api_football_pro_forecast"] as R:null;
    }).find(Boolean) as R|undefined;
    const matchCoverage=rows[0]?.["data_coverage"]&&typeof rows[0]["data_coverage"]==="object"
     ?rows[0]["data_coverage"] as R:{};
    const homeFormSnapshot=matchCoverage["home_form"]&&typeof matchCoverage["home_form"]==="object"?matchCoverage["home_form"] as R:{};
    const awayFormSnapshot=matchCoverage["away_form"]&&typeof matchCoverage["away_form"]==="object"?matchCoverage["away_form"] as R:{};
    return <article key={String(match["id"])} data-status={String(match["status"] ?? "").toLowerCase()} className="surface-card match-card p-4">
     <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><div className="eyebrow">{val(match["country"])} · {val(match["competition"])}</div><h2 className="mt-1 text-lg font-bold">{val(match["home_team"])} — {val(match["away_team"])}</h2><div className="mt-2 flex flex-wrap items-center gap-2"><span className="num text-xs text-muted-foreground">{when(match["kickoff_at"])}</span><Badge variant={matchStatusVariant(match["status"])}>{matchStatus(match["status"])}</Badge>{String(match["scan_source"]??"").includes("Global Beta")&&<Badge variant="outline">GLOBAL BETA · ANALIZA</Badge>}</div></div><Badge variant="outline">{rows.length} {matchIsGlobalBeta?"prognoz modelu":"prognoz"}</Badge></div>
     {verifiedResult&&<div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-success/30 bg-muted/40 p-3"><Badge variant="success">WYNIK POTWIERDZONY</Badge><strong className="num text-2xl tabular-nums">{verifiedResult.homeScore}:{verifiedResult.awayScore}</strong><span className="text-xs text-muted-foreground">{verifiedResult.source?"Źródło: "+verifiedResult.source:"Źródło: potwierdzone"}{verifiedResult.finishedAt?" · "+when(verifiedResult.finishedAt):""}</span></div>}
     {providerForecast&&<div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
      <div className="text-xs font-semibold">API-Football Pro · niezależna prognoza (nie wpływa na typ Moneyball)</div>
      {providerForecast["status"]==="no_data"
       ?<p className="mt-1 text-xs text-muted-foreground">Dostawca odpowiedział, ale nie udostępnił prognozy dla tego meczu.</p>
       :<>
      <div className="mt-1 grid grid-cols-3 gap-2 text-sm">
       <div><span className="text-muted-foreground">1</span><div className="num font-semibold">{providerForecast["home_percent"]==null?"—":String(providerForecast["home_percent"])+"%"}</div></div>
       <div><span className="text-muted-foreground">X</span><div className="num font-semibold">{providerForecast["draw_percent"]==null?"—":String(providerForecast["draw_percent"])+"%"}</div></div>
       <div><span className="text-muted-foreground">2</span><div className="num font-semibold">{providerForecast["away_percent"]==null?"—":String(providerForecast["away_percent"])+"%"}</div></div>
      </div>
      {Boolean(providerForecast["winner_name"]||providerForecast["advice"])&&<p className="mt-1 text-xs text-muted-foreground">{val(providerForecast["winner_name"],"Brak wskazanego zwycięzcy")}{providerForecast["advice"]?" · "+String(providerForecast["advice"]):""}</p>}
      </>
      }
      <p className="mt-1 text-[10px] text-muted-foreground">Pobrano: {when(providerForecast["captured_at"])}</p>
     </div>}
     {rows.length>0&&<div className="mt-3 rounded-lg border border-border bg-muted/20 p-3 text-xs">
      <div className="font-semibold">Podsumowanie modelu dla całego meczu</div>
      <div className="mt-1 text-muted-foreground">Oczekiwane gole: {averageLabel(matchCoverage["expected_home_goals"])} : {averageLabel(matchCoverage["expected_away_goals"])} · oczekiwana suma: {averageLabel(matchCoverage["expected_total_goals"])}</div>
      <div className="text-muted-foreground">Pokrycie historii modelu: {val(matchCoverage["model_coverage"])}% · metoda: {val(matchCoverage["model_method"],"brak prognozy")}</div>
      <div className="text-muted-foreground">Dane historyczne kończą się przed rozpoczęciem analizowanego meczu. Brakujące xG, składy lub kontuzje nie są uzupełniane szacunkami.</div>
     </div>}
     {rows.length>0&&<div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
      {([
       {label:val(match["home_team"]),snapshot:homeFormSnapshot,teamMatches:getRecentTeamMatches(homeFormSnapshot),metrics:getTeamFormMetrics(homeFormSnapshot)},
       {label:val(match["away_team"]),snapshot:awayFormSnapshot,teamMatches:getRecentTeamMatches(awayFormSnapshot),metrics:getTeamFormMetrics(awayFormSnapshot)},
      ] as const).map(team=>{
       return <div key={team.label} className="rounded-lg border border-border bg-muted/30 p-3 text-xs">
        <strong>{team.label}</strong>
        <div className="mt-1 text-muted-foreground">Forma z maks. 10 meczów: {form(team.snapshot)}</div>
        <div className="mt-1 text-muted-foreground">Historia: {team.metrics.matches} meczów · dom {team.metrics.homeMatches} / wyjazd {team.metrics.awayMatches}</div>
        <div className="text-muted-foreground">Źródła: archiwum {team.metrics.archiveMatches} · zweryfikowane D1 {team.metrics.ownerVerifiedMatches}</div>
        <div className="mt-1 text-muted-foreground">Średnie gole: ogółem {averageLabel(team.metrics.avgGoalsFor)} strzelone / {averageLabel(team.metrics.avgGoalsAgainst)} stracone</div>
        <div className="text-muted-foreground">U siebie: {averageLabel(team.metrics.avgHomeGoalsFor)} strzelone / {averageLabel(team.metrics.avgHomeGoalsAgainst)} stracone · na wyjeździe: {averageLabel(team.metrics.avgAwayGoalsFor)} / {averageLabel(team.metrics.avgAwayGoalsAgainst)}</div>
        <div className="mt-1 text-muted-foreground">{team.metrics.xgMatches>0
         ? "xG z "+team.metrics.xgMatches+" kompletnych meczów: "+averageLabel(team.metrics.avgXgFor)+" za / "+averageLabel(team.metrics.avgXgAgainst)+" przeciw"
         : "xG: brak wystarczających kompletnych danych historycznych"}</div>
        <details className="mt-2 rounded border border-border/70 p-2">
         <summary className="cursor-pointer font-medium">Ostatnie 5 spotkań ({team.teamMatches.length})</summary>
         {team.teamMatches.length===0
          ?<p className="mt-2 text-muted-foreground">Brak poprawnych, zapisanych szczegółów ostatnich meczów.</p>
          :<div className="mt-2 space-y-2">
           {team.teamMatches.map((game,index)=><div key={game.date+"-"+game.opponent+"-"+index} className="border-t border-border/60 pt-2 first:border-0 first:pt-0">
            <div className="flex flex-wrap items-center justify-between gap-1">
             <span className="text-muted-foreground">{when(game.date)} · {game.venue==="HOME"?"Dom":game.venue==="AWAY"?"Wyjazd":"Miejsce n/d"}</span>
             <span className="font-semibold">{game.goalsFor}:{game.goalsAgainst} · {recentResultLabel(game.result)}</span>
            </div>
            <div>{game.opponent}</div>
            <div className="text-muted-foreground">xG: {game.expectedGoalsFor==null?"n/d":game.expectedGoalsFor.toFixed(2)} : {game.expectedGoalsAgainst==null?"n/d":game.expectedGoalsAgainst.toFixed(2)}</div>
           </div>)}
          </div>}
        </details>
       </div>;
      })}
     </div>}
     {rows.length===0?<p className="mt-3 text-sm text-muted-foreground">{["live","inplay","1h","2h","ht","finished","ft","aet","pen","postponed","cancelled","abandoned"].includes(String(match["status"]??"").toLowerCase())?"Mecz rozpoczęty, zakończony lub niedostępny — Moneyball nie tworzy nowych typów przedmeczowych.":matchIsGlobalBeta?"Brak prognozy Global Beta: wymagane jest co najmniej 10 zweryfikowanych wcześniejszych meczów każdej drużyny i pokrycie historii 55%. Kursy pobierane są niezależnie i dopasowywane do dokładnego rynku/selekcji; bez pełnej historii model nie tworzy prognozy.":"Brak prognozy spełniającej warunki modelu lub brak zatwierdzonego kursu bukmacherskiego."}</p>:<div className="mt-3 grid gap-2">
      {rows.map(p=>{
       const cov=(p["data_coverage"]&&typeof p["data_coverage"]==="object"?p["data_coverage"]:{}) as R;
       const odds=num(p["odds"]),prob=num(p["probability"]);
        const isGlobalAnalysis=cov["global_analysis_only"]===true||String(cov["global_analysis_only"]??"").toLowerCase()==="true";
        const modelCalibration=String(p["model_version"]??"")==="MONEYBALL D1 POISSON 1.0"&&marketCalibrationQuery.data
         ?calibrateCouponLegProbability(Number(prob??0),String(p["market"]??""),String(p["selection"]??""),marketCalibrationQuery.data,String(match?.["competition"]??""))
         :null;
        const quotePresentation=buildPredictionQuotePresentation({
         globalAnalysis:isGlobalAnalysis,
         probability:prob,
         couponProbability:modelCalibration?.effective_probability??null,
         odds,
         market:p["market"],
         selection:p["selection"],
         dataCoverage:cov,
         verdict:p["verdict"],
         kickoffAt:match?.["kickoff_at"]??null,
        });
        const decisionOdds=quotePresentation.decisionOdds;
        const ev=quotePresentation.evPercent;
        const quoteOddsLabel=quotePresentation.quoteLabel;
        const evLabel=quotePresentation.evLabel;
        const returnLabel=quotePresentation.returnLabel;
        const gross=quotePresentation.potentialReturn;
       const calibratedDecisionEv=modelCalibration&&decisionOdds!=null
        ?calculateQuoteMetrics(modelCalibration.effective_probability,decisionOdds,5).ev_percent
        :null;
       const europeanEloShadow=cov["european_elo_shadow"]&&typeof cov["european_elo_shadow"]==="object"&&!Array.isArray(cov["european_elo_shadow"])
        ?cov["european_elo_shadow"] as R:null;
       const europeanEloShadowStatus=String(europeanEloShadow?.["status"]??"");
       const europeanEloShadowStatusLabel=({
        READY:"gotowy — wyłącznie porównanie cieniowe",
        BASELINE_HISTORY_GATE_BLOCKED:"pominięty: historia poniżej bramki 10/10 + 55%",
        NO_EXACT_LEAGUE_HISTORY:"brak dokładnego dopasowania ligi",
        D1_READ_FAILED:"nie udało się odczytać pełnej historii ligi",
        LEAGUE_CONTEXT_LIMIT_REACHED:"pominięty przez limit liczby lig w skanie",
        INSUFFICIENT_COMPLETE_LEAGUE_HISTORY:"za mało pełnych wyników ligi",
        MODEL_NOT_CALCULATED:"model cieniowy nie wyliczył prognozy",
      } as Record<string,string>)[europeanEloShadowStatus]??europeanEloShadowStatus;
       const europeanEloShadowMarkets=Array.isArray(europeanEloShadow?.["markets"])
        ?europeanEloShadow["markets"] as R[]:[];

       return <div key={String(p["id"])} className="match-prediction-card">
        <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-semibold">{val(p["market"])} · {pick(String(p["market"]),String(p["selection"]))}</div><Badge variant={quotePresentation.badgeVariant}>{quotePresentation.badgeLabel}</Badge></div>
        {cov["odds_locked"]===true&&<div className="mt-1 text-xs text-muted-foreground">Pierwszy kurs zachowany do audytu: {val(cov["odds_bookmaker"])} · {fmtOdds(odds)} · {when(cov["odds_captured_at"])}</div>}
        <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
         <div><span className="text-muted-foreground">Model Poissona · surowe P</span><div className="num font-semibold">{fmtPct(prob)}</div></div>
         <div><span className="text-muted-foreground">{quoteOddsLabel}</span><div className="num font-semibold">{fmtOdds(decisionOdds)}</div></div>
         <div><span className="text-muted-foreground">{evLabel}</span><div className="num font-semibold">{ev==null?"—":(ev>0?"+":"")+ev.toFixed(2)+"%"}</div></div>
         <div><span className="text-muted-foreground">{returnLabel}</span><div className="num font-semibold">{gross==null?"—":gross.toFixed(2)+" €"}</div></div>
        </div>
        {quotePresentation.quoteDetail&&<div className="mt-1 text-xs text-muted-foreground">{isGlobalAnalysis?"Kurs do analizy: ":"Kurs do bieżącej decyzji: "}{val(cov["decision_quote_bookmaker"])} · źródło: {val(cov["decision_quote_source"])} · {when(cov["decision_quote_captured_at"])}</div>}
        {quotePresentation.warning&&<div className="mt-1 text-xs text-warning">{quotePresentation.warning}</div>}
        {!isGlobalAnalysis&&(Number(cov["home_history_matches"]??0)<10||Number(cov["away_history_matches"]??0)<10||Number(cov["model_coverage"]??0)<55)&&<div className="mt-1 rounded-md border border-warning/30 bg-warning/5 p-2 text-xs text-muted-foreground">Historia do kwalifikacji: gospodarze {Number(cov["home_history_matches"]??0)}/10 · goście {Number(cov["away_history_matches"]??0)}/10 · pokrycie {fmtPct(Number(cov["model_coverage"]??0))}. Wymagane jest co najmniej 10 wcześniejszych zweryfikowanych wyników każdej drużyny i 55% pokrycia. Obniżony próg nie jest stosowany.</div>}
        {!isGlobalAnalysis&&europeanEloShadow&&<div className="mt-2 rounded-md border border-border/70 bg-muted/30 p-2 text-xs">
         <div className="font-semibold">Elo 30% · test cieniowy (nie wpływa na typ, kurs ani kupon)</div>
         <div className="mt-0.5 text-muted-foreground">Status: {europeanEloShadowStatusLabel} · liga: {val(europeanEloShadow["league_id"])} · mecze Elo: gospodarze {val(europeanEloShadow["home_league_matches"],"0")} / goście {val(europeanEloShadow["away_league_matches"],"0")}.</div>
         {europeanEloShadowMarkets.length>0&&<div className="mt-1 space-y-0.5">{europeanEloShadowMarkets.map((shadowMarket,index)=>{
          const item=shadowMarket as R;
          return <div key={index}>{val(item["market"])} · {val(item["selection"])}: surowe P Elo {fmtPct(Number(item["probability"]??0))} · bazowe Poisson {item["baseline_probability"]==null?"—":fmtPct(Number(item["baseline_probability"]))}</div>;
         })}</div>}
        </div>}
        {quotePresentation.researchNote&&<div className="mt-1 text-xs text-muted-foreground">{quotePresentation.researchNote}</div>}
        {modelCalibration&&<div className="mt-2 rounded-md border border-border/70 bg-muted/30 p-2 text-xs">
         <div className="font-semibold">P do doboru kuponu po korekcie wiarygodności rynku: {modelCalibration.effective_probability.toFixed(1)}%</div>
         {quotePresentation.freshConfirmed&&<div className="mt-1 font-semibold">EV po korekcie P do doboru kuponu: {calibratedDecisionEv==null?"—":(calibratedDecisionEv>0?"+":"")+calibratedDecisionEv.toFixed(2)+"%"}</div>}
         <div className="mt-0.5 text-muted-foreground">{modelCalibration.calibration_sample>=COUPON_MARKET_CALIBRATION_POLICY.minimum_sample_size
          ?"Korekta na podstawie "+modelCalibration.calibration_sample+" wcześniejszych, zweryfikowanych rozliczeń · obniżenie "+modelCalibration.haircut_percentage_points.toFixed(1)+" pp."
          :"Brak pełnej próby kalibracyjnej: "+modelCalibration.calibration_sample+"/"+COUPON_MARKET_CALIBRATION_POLICY.minimum_sample_size+" wymaganych rozliczeń · P pozostaje bez korekty."}</div>
        </div>}
        {String(p["model_version"]??"")==="MONEYBALL D1 POISSON 1.0"&&marketCalibrationQuery.isLoading&&<p className="mt-1 text-[11px] text-muted-foreground">Pobieram kalibrację rynku…</p>}
        {String(p["model_version"]??"")==="MONEYBALL D1 POISSON 1.0"&&marketCalibrationQuery.isError&&<p className="mt-1 text-[11px] text-warning">Nie udało się odczytać profilu kalibracji. P surowe nie jest tu przedstawiane jako prawdopodobieństwo po korekcie.</p>}
        {!isGlobalAnalysis&&<p className="mt-1 text-[11px] text-muted-foreground">EV przy świeżym kursie pokazuje wynik surowego P modelu. EV po korekcie pokazuje P używane przy doborze kuponu. Pierwszy kurs i jego historyczne EV pozostają niezmienne. Zapis kuponu ponownie weryfikuje aktualną cenę.</p>}

        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{val(p["rejection_reason"]??p["rationale"])}</p>
       </div>;
      })}
     </div>}
    </article>;
   })}
  </div>}
  <p className="mt-4 text-xs text-muted-foreground">Zwrot to szacunek brutto (stawka × kurs), a nie gwarantowana wygrana. xG, strzały, składy i kontuzje oznaczamy jako niedostępne, jeśli źródło ich nie dostarczy.</p>
  <p className="mt-2 text-[11px] text-muted-foreground">
   Dodatkowe wyniki i weryfikacja spotkań: <a href="https://sportscore.com/" target="_blank" rel="dofollow noopener noreferrer" title="Sports data by SportScore" className="font-medium underline underline-offset-2">Powered by SportScore</a>.
  </p>
 </div>;
}
