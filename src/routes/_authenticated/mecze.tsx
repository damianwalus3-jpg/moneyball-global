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
import { runD1DailyScan, fetchD1ScanPreflight, fetchD1CouponPageData, fetchD1CouponMarketCalibrationProfiles, fetchD1EuropeanOddsAudit, fetchD1EuropeanCouponBacktest, fetchD1GlobalModelValidation, runD1GlobalG3HistoricalOddsImport, runD1GlobalG3ApiFootballOddsHistoryImport, runD1GlobalG3OddsRelayHistoryImport, importD1GlobalG3ManualArchiveCsv, type D1GlobalG3HistoricalOddsImportResponse, type D1GlobalG3ApiFootballOddsHistoryResponse, type D1GlobalG3OddsRelayHistoryResponse, type D1G3ManualArchiveImportResponse, createD1CouponBatch, fetchD1GlobalGeneratorReadiness, startD1EuropeanArchive, runD1EuropeanArchiveBacktest, refreshD1EuropeanCouponEvidence, type D1EuropeanCouponEvidenceRefreshResult, type D1ScanResult, type D1ScanPreflightResult, type D1EuropeanArchiveBacktestResult, type D1CouponSelectionMetrics } from "@/lib/d1-api";
import { calibrateCouponLegProbability, getCouponCandidateDecisionProbability, COUPON_MARKET_CALIBRATION_POLICY, type CouponProbabilityDecision } from "@/lib/coupon-market-calibration";
import { calculateQuoteMetrics } from "@/lib/quote-metrics";
import { prepareVigarchiveG3Import, readVigarchiveCsvFile, type VigarchiveBookmaker, type VigarchiveImportSummary } from "@/lib/vigarchive-odds-import";
import { buildPredictionQuotePresentation } from "@/lib/prediction-quote-presentation";
import { assessFreshCouponDecisionCandidate } from "@/lib/coupon-decision-odds";
import { buildNoVigCouponMarketBenchmarks, couponMarketBenchmarkKey } from "@/lib/coupon-market-comparison";
import { calculateConservativeCouponRanking, compareConservativeCouponRankings } from "@/lib/coupon-candidate-ranking";
import { buildCouponOddsMovementAudit, type CouponOddsMovementAudit } from "@/lib/coupon-market-observation";
import { isActivePredictionVersion, isActiveCouponGenerationModelVersion, isCouponCandidateForFreshQuote, isGlobalCouponCandidateForFreshQuote, isCouponRejectionGroupSpecific, isEligibleEuropeanMatch, hasSufficientPredictionEvidence, isValidPick, buildSingleCouponBatchSeries, buildCouponBatchSeries, buildCouponBatch, buildJackpotCouponCandidatesForLiveQuotes, buildAutomaticCouponGenerationGroups, dailyCouponPackageRequestId, isCouponCandidateAvailable, couponCandidateMarketSelectionKey, europeanFixtureKey, europeanFixtureMarketSelectionKey } from "@/lib/domain";
import { hasMinimumEuropeanTeamHistory } from "@/lib/european-history-policy";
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
  method:"CONSERVATIVE_EV_V1"|"EUROPA_CALIBRATED_PROBABILITY_V1";
  candidates_with_two_bookmakers:number;
  candidates_without_reliable_market:number;
  top_candidates:AutomaticCouponRankingAuditRow[];
 };
 preview_groups:AutomaticCouponPreviewGroup[];
 odds_movement:{status:"LOADED"|"UNAVAILABLE"|"NOT_LOADED";observation_count:number;movement_series_count:number;clv_qualified_count:number;top_movements:CouponOddsMovementAudit[];};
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

const AUTOMATIC_COUPON_TARGETS = { MAIN: 3, MEGA: 2, JACKPOT: 1 } as const;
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
 evaluated:"Sprawdzone typy",eligible:"Kwalifikują się",ELIGIBLE:"Przeszły bramki kursu/EV",OUTCOME_ONLY:"Kwalifikują się do kuponu statystycznego",
 PROBABILITY_BELOW_THRESHOLD:"P po kalibracji ≤65%",JACKPOT_PROBABILITY_TOO_LOW:"JACKPOT: P poniżej 80%",
 NO_FRESH_DECISION_QUOTE:"Brak świeżego potwierdzonego kursu",MAIN_ODDS_BELOW_MINIMUM:"MAIN: kurs poniżej 1,40",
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
 const serialized=JSON.stringify([scope,predictions,matches,coupons,legs]);
 let hash=2166136261;
 for(let i=0;i<serialized.length;i++)hash=Math.imul(hash^serialized.charCodeAt(i),16777619)>>>0;
 return hash.toString(16).padStart(8,"0");
}

async function autoGenerateDailyCoupons(scanRunId:string|null,scope:"europe"|"global"="europe",bootstrapG6=false,pageOverride?:CouponPageSnapshot,targetDate=brusselsDateKey(new Date()),previewOnly=false):Promise<AutomaticCouponReport>{
 if(bootstrapG6&&scope!=="global")throw new Error("Kupon kontrolny G6 jest dostępny wyłącznie dla GLOBAL.");
 const page=pageOverride??await fetchD1CouponPageData();
 const diagnostics=newAutomaticCouponDiagnostics();
 if(scope==="europe")diagnostics.selection_ranking.method="EUROPA_CALIBRATED_PROBABILITY_V1";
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
  }catch{
   diagnostics.odds_movement={status:"UNAVAILABLE",observation_count:0,movement_series_count:0,clv_qualified_count:0,top_movements:[]};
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
 // Do not reject on that historical price here: the coupon API fetches fresh
 // provider quotes for the exact match/market/selection and enforces EV >= +3%.
 // A fresh Belgian price can therefore rescue a pick whose old Bwin quote no longer
 // clears value, without weakening any server-side eligibility gate.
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
  if(scope==="europe"){
   summary.eligible=candidates.filter(candidate=>{
    const probability=getCouponCandidateDecisionProbability(candidate.probability,candidate.calibration);
    return probability>65&&(type!=="JACKPOT"||probability>=80);
   }).length;
   summary.OUTCOME_ONLY=summary.eligible;
   continue;
  }
  for(const candidate of candidates){
   const decisionProbability=getCouponCandidateDecisionProbability(candidate.probability,candidate.calibration);
   const assessment=assessFreshCouponDecisionCandidate({...candidate,kickoff_at:null},decisionProbability,type,now);
   const reason=assessment.reason;
   summary[reason]=(summary[reason]??0)+1;
   if(assessment.eligible)summary.eligible+=1;
  }
 }
 const uniqueMatches=new Set(candidates.map(p=>p.fixture_key)).size;
 // This is a quote-free supply check only. Never preflight against Prediction.odds:
 // those are immutable historical prices; the API independently loads fresh
 // provider prices and enforces the real EV and JACKPOT total-odds constraints.
 // Do not block the entire daily package when the full target of 12 fixtures is unavailable.
 // Each complete coupon group is built and saved independently below.

 const created:string[]=[];
 const outcomes:string[]=[];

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
  if(scope==="europe"){
   // Outcome-first selection ranks only by prior-only calibrated probability.
   return candidates.map(p=>{
    const probability=getCouponCandidateDecisionProbability(p.probability,p.calibration);
    return {...p,selection_score:probability,conservative_probability_percent:probability};
   }).filter(p=>
    p.selection_score!=null&&p.selection_score>65&&
    (type!=="JACKPOT"||p.selection_score>=80)&&
    !rejectedFixtureKeys.has(p.fixture_key)&&
    !rejectedForGroup.has(p.id)&&
    isCouponCandidateAvailable(p,used,rejectedPredictionIds,rejectedMatchIds)
   ).sort((left,right)=>Number(right.selection_score??right.probability)-Number(left.selection_score??left.probability));
  }
  return candidates.flatMap(p=>{
   // Candidate construction already applied the prior-only calibration once.
   // Reuse that exact decision for quote/EV checks instead of hair-cutting it again.
   const decisionProbability=getCouponCandidateDecisionProbability(
    p.probability,
    p.calibration,
   );
   const candidateMatch=matchById.get(p.match_id);
   const assessment=assessFreshCouponDecisionCandidate({...p,kickoff_at:scope==="europe"?(candidateMatch?.kickoff_at??null):null},decisionProbability,type,now);
   if(!assessment.eligible||!assessment.quote)return [];
   // Rank both scopes by calibrated probability against the exact, fresh bookmaker quote.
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
  if(scope==="europe"){
   const qualified=pool.filter(candidate=>Number(candidate.selection_score??candidate.probability)>=80).slice(0,jackpotMinimumLegs);
   return qualified.length>=jackpotMinimumLegs?[qualified]:[];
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
    outcomes.push("MEGA MINI: brak kompletnych zestawów po 3 różne mecze; zapisuję "+batches.length+" oddzielnych kuponów jednokrotnych. Każdy zachowuje P>65%, EV>=+3% i świeży potwierdzony kurs.");
   }
  }
  if(batches.length===0){
   const reason=group.type==="JACKPOT"
    ?"brak 3 różnych zdarzeń z P po kalibracji >=80%, świeżym kursem i EV>=+5%"
    :group.type==="TADZIA"
     ?"brak 3 dodatkowych, unikalnych zdarzeń ze świeżym kursem i EV>=+5%"
     :group.type==="MEGA"
      ?"brak żadnego pojedynczego typu spełniającego P>65%, świeży kurs i EV>=+3%"
      :"brak pojedynczych typów ze świeżym kursem, EV>=+3% i kursem>=1,40";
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
    const groupNotes=scope==="europe"
      ?"EUROPA_OUTCOME_ONLY_V1 · wybór po kalibracji, historii obu drużyn 10/10 i dowodach modelu; brak kursu nie blokuje zapisu."
      :partialMegaFallback
       ?"MEGA_PARTIAL_SINGLE_V1 · częściowy kupon jednokrotny · P>65%, EV>=+3%, świeży potwierdzony kurs"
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
     stake:scope==="europe"?0:5,
     outcomeOnly:scope==="europe",
     targetLegs:partialMegaFallback||group.type==="MAIN"?1:3,
     scanScope:scope,
     targetDate:targetDate,
     bootstrapG6,
     notes:scope==="europe"
      ?partialMegaFallback
       ?"MEGA_PARTIAL_SINGLE_V1 · EUROPA_OUTCOME_ONLY_V1 · kupon statystyczny bez kursu i stawki; rozliczenie po zweryfikowanym wyniku."
       :"EUROPA_OUTCOME_ONLY_V1 · kupon statystyczny bez kursu i stawki; rozliczenie po zweryfikowanych wynikach."
      :bootstrapG6
       ?"GLOBAL_G6_BOOTSTRAP_V1 · jeden kupon MAIN o jednej nodze za 5 €; utworzony wyłącznie po G3 PASS i G4 PASS; zwykły generator czeka na G6 PASS."
       :partialMegaFallback
        ?"MEGA_MINI_V1 · "+targetCount+" osobne kupony jednokrotne. P>65%, EV>=+3% po kalibracji, świeży potwierdzony kurs prematch. Nie jest to pełny kupon MEGA 3-leg."
        :group.type==="TADZIA"
         ?"Kupony Tadzia · 3 różne mecze · P>65%, EV>=+5% dla każdej nogi · świeże potwierdzone kursy prematch z ostatnich 6 godzin."
         :group.type==="JACKPOT"
          ?"Automatyczny pakiet dzienny · "+groupNotes+" · świeże potwierdzone kursy prematch z ostatnich 6 godzin."
          :"Automatyczny pakiet dzienny · "+groupNotes+" · P>65%, EV>=+3%, świeży potwierdzony kurs.",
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
