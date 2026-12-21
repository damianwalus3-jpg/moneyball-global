import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, type D1DatabaseBinding } from "../../../utils/d1-auth";
import { getCouponLedgerFinancials } from "../../../../src/lib/coupon-analytics";
import { buildD1CouponReturnAggregateSql } from "../../../utils/d1-coupon-finance";
import { approvedUnselectedMarketStatistics, approvedUnselectedStatistics, type ApprovedMarketAggregate } from "../../../utils/selection-analytics";
import { buildChronologicalMarketConsensusReport, buildMarketSelectionCalibration, buildSettledMarketConsensusComparison, compareProviderForecasts, type ChronologicalMarketConsensusRow, type ProviderForecastInput, type SettledPredictionQualityRow } from "../../../utils/prediction-quality";
import { buildMegaPackageMarketBacktest, type SettledMegaCandidateRow } from "../../../utils/d1-mega-package-market-backtest";
import { buildCouponPackageQualityReport, type SettledCouponPackageRow } from "../../../utils/d1-coupon-package-quality";
import { COUPON_HISTORY_START_UTC } from "../../../../src/lib/coupon-history-policy";
import { buildMarketOddsShadowReport, type MarketConsensusPrediction, type MarketConsensusQuote } from "../../../utils/provider-market-consensus";
import { buildMainValueShadowBacktest, type MainValueHistoricalPick } from "../../../utils/d1-main-value-shadow-backtest";
type Aggregate={total:number;approved:number;rejected:number;pending:number;won:number;lost:number;approved_pending:number;approved_won:number;approved_lost:number;approved_void:number};
type SelectionAggregate=Aggregate & {selected:number;approved_unselected:number;rejected_unselected:number};
const empty=():Aggregate=>({total:0,approved:0,rejected:0,pending:0,won:0,lost:0,approved_pending:0,approved_won:0,approved_lost:0,approved_void:0});
function add(target:Aggregate,row:Partial<Aggregate>){for(const key of ["total","approved","rejected","pending","won","lost","approved_pending","approved_won","approved_lost","approved_void"] as const)target[key]+=Number(row[key]??0);}
function combine(rows:Array<Partial<Aggregate>>):Aggregate{const result=empty();for(const row of rows)add(result,row);return result;}
async function aggregate(db:D1DatabaseBinding,ownerId:string,ids?:string[]):Promise<Aggregate>{
 const base="SELECT COUNT(*) AS total,SUM(CASE WHEN verdict='WYBRANY' THEN 1 ELSE 0 END) AS approved,SUM(CASE WHEN verdict='ODRZUCONY' THEN 1 ELSE 0 END) AS rejected,SUM(CASE WHEN settlement_status='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN settlement_status='won' AND verified=1 THEN 1 ELSE 0 END) AS won,SUM(CASE WHEN settlement_status='lost' AND verified=1 THEN 1 ELSE 0 END) AS lost,SUM(CASE WHEN verdict='WYBRANY' AND settlement_status='pending' THEN 1 ELSE 0 END) AS approved_pending,SUM(CASE WHEN verdict='WYBRANY' AND settlement_status='won' AND verified=1 THEN 1 ELSE 0 END) AS approved_won,SUM(CASE WHEN verdict='WYBRANY' AND settlement_status='lost' AND verified=1 THEN 1 ELSE 0 END) AS approved_lost,SUM(CASE WHEN verdict='WYBRANY' AND settlement_status='void' THEN 1 ELSE 0 END) AS approved_void FROM predictions WHERE owner_id=?";
 if(!ids)return (await db.prepare(base).bind(ownerId).first<Aggregate>())??empty();
 const result=empty();
 for(let offset=0;offset<ids.length;offset+=80){const chunk=ids.slice(offset,offset+80);if(!chunk.length)continue;const row=await db.prepare(base+" AND id IN ("+chunk.map(()=>"?").join(",")+")").bind(ownerId,...chunk).first<Aggregate>();add(result,row??{});}
 return result;
}
function parseCoverage(value:unknown):Record<string,unknown>|null{
 if(value&&typeof value==="object"&&!Array.isArray(value))return value as Record<string,unknown>;
 if(typeof value!=="string"||!value)return null;
 try{const parsed:unknown=JSON.parse(value);return parsed&&typeof parsed==="object"&&!Array.isArray(parsed)?parsed as Record<string,unknown>:null;}catch{return null;}
}
function normalizeTeam(value:unknown):string{
 return String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
  .replace(/\b(fc|cf|sc|ac|club|football|sporting)\b/g,"").replace(/[^a-z0-9]+/g," ").trim();
}
async function loadMainValueShadowBacktest(
 stores:D1DatabaseBinding[],db:D1DatabaseBinding,ownerId:string,
):Promise<ReturnType<typeof buildMainValueShadowBacktest>>{
 const batches=await Promise.all(stores.map(async(store)=>{
  const result=await store.prepare(
   "SELECT id,match_id,model_version,market,selection,probability,odds,settlement_status,verified,data_coverage,source_class "+
   "FROM predictions WHERE owner_id=? AND verdict='WYBRANY' AND verified=1 AND COALESCE(source_class,'MODEL')<>'PAPER' "+
   "AND settlement_status IN ('won','lost') AND probability IS NOT NULL "+
   "AND CAST(probability AS REAL)>65 "+
   "AND (model_version='MONEYBALL GLOBAL 3.8' OR model_version LIKE 'MANUAL%' OR model_version LIKE 'MONEYBALL D1 POISSON%') "+
   "ORDER BY created_at DESC LIMIT 10000"
  ).bind(ownerId).all<Record<string,unknown>>();
  return result.results??[];
 }));
 const rows=batches.flat();
 const matchIds=[...new Set(rows.map(row=>String(row["match_id"]??"")).filter(Boolean))];
 const matchById=new Map<string,Record<string,unknown>>();
 for(let offset=0;offset<matchIds.length;offset+=80){
  const chunk=matchIds.slice(offset,offset+80);
  const result=await db.prepare(
   "SELECT id,kickoff_at,home_team,away_team FROM matches WHERE owner_id=? AND id IN ("+chunk.map(()=>"?").join(",")+")"
  ).bind(ownerId,...chunk).all<Record<string,unknown>>();
  for(const match of result.results??[])matchById.set(String(match["id"]),match);
 }
 const picks:MainValueHistoricalPick[]=[];
 for(const row of rows){
  const match=matchById.get(String(row["match_id"]??""));
  if(!match)continue;
  const coverage=parseCoverage(row["data_coverage"]);
  if(!coverage)continue;
  const decisionStatus=String(coverage["decision_quote_status"]??"");
  // A re-evaluated prediction can keep an immutable old lock while using a
  // different fresh quote to approve the latest decision. Shadow reports must
  // use the latter when present; never pair the refreshed probability with the
  // historic price by accident.
  if(decisionStatus==="NO_FRESH_QUOTE")continue;
  const useDecisionQuote=decisionStatus==="FRESH_CONFIRMED";
  const source=String(useDecisionQuote?coverage["decision_quote_source"]:coverage["odds_source"]??"").trim();
  const bookmaker=String(useDecisionQuote?coverage["decision_quote_bookmaker"]:coverage["odds_bookmaker"]??"").trim();
  const phase=String(useDecisionQuote?coverage["decision_quote_phase"]:coverage["odds_phase"]??"").toLowerCase();
  const status=useDecisionQuote?"CONFIRMED":String(coverage["odds_status"]??"").toUpperCase();
  const locked=useDecisionQuote||
    coverage["odds_locked"]===true||String(coverage["odds_locked"]??"").toLowerCase()==="true";
  const suspendedValue=useDecisionQuote?coverage["decision_quote_suspended"]:coverage["odds_suspended"];
  const suspended=suspendedValue===true||String(suspendedValue??"").toLowerCase()==="true"||Number(suspendedValue)===1;
  const selectedOdds=Number(useDecisionQuote?coverage["decision_quote_odds"]:row["odds"]);
  const capturedAt=String(useDecisionQuote?coverage["decision_quote_captured_at"]:coverage["odds_captured_at"]??"");
  const polledAt=String(useDecisionQuote?coverage["decision_quote_provider_polled_at"]:coverage["odds_provider_polled_at"]??"");
  const priceTimestamp=String(useDecisionQuote?coverage["decision_quote_price_timestamp"]:coverage["odds_price_timestamp"]??"");
  if(!source||/tipsaudit|fair.?market|fair.?odds|strikerapi/i.test(source)||
    !bookmaker||/^(unknown|n\/a|none|null)$/i.test(bookmaker)||phase!=="prematch"||status!=="CONFIRMED"||
    !locked||suspended||!Number.isFinite(selectedOdds)||selectedOdds<=1)continue;
  const kickoff=String(match["kickoff_at"]??"");
  const home=normalizeTeam(match["home_team"]),away=normalizeTeam(match["away_team"]);
  if(!kickoff||!home||!away)continue;
  const settlement=String(row["settlement_status"]??"");
  picks.push({
   fixture_key:home+"|"+away,
   kickoff_at:kickoff,
   probability_percent:Number(row["probability"]),
   odds:selectedOdds,
   hit:settlement==="won",
   odds_captured_at:capturedAt,
   odds_provider_polled_at:polledAt,
   odds_price_timestamp:priceTimestamp,
   odds_source:source,
  });
 }
 return buildMainValueShadowBacktest(picks);
}
async function aggregateApprovedByMarket(db:D1DatabaseBinding,ownerId:string,ids?:string[]):Promise<ApprovedMarketAggregate[]>{
 const base="SELECT market,COUNT(*) AS total,SUM(CASE WHEN settlement_status='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN settlement_status='won' AND verified=1 THEN 1 ELSE 0 END) AS won,SUM(CASE WHEN settlement_status='lost' AND verified=1 THEN 1 ELSE 0 END) AS lost,SUM(CASE WHEN settlement_status='void' THEN 1 ELSE 0 END) AS voided FROM predictions WHERE owner_id=? AND verdict='WYBRANY'";
 const merged=new Map<string,ApprovedMarketAggregate>();
 const collect=(rows:Array<Record<string,unknown>>|undefined)=>{
  for(const row of rows??[]){
   const market=String(row["market"]??"UNKNOWN");
   const value=merged.get(market)??{market,total:0,pending:0,won:0,lost:0,void:0};
   value.total+=Number(row["total"]??0);
   value.pending+=Number(row["pending"]??0);
   value.won+=Number(row["won"]??0);
   value.lost+=Number(row["lost"]??0);
   value.void+=Number(row["voided"]??0);
   merged.set(market,value);
  }
 };
 if(!ids){
  const result=await db.prepare(base+" GROUP BY market").bind(ownerId).all<Record<string,unknown>>();
  collect(result.results);
 }else{
  for(let offset=0;offset<ids.length;offset+=80){
   const chunk=ids.slice(offset,offset+80);
   if(!chunk.length)continue;
   const result=await db.prepare(base+" AND id IN ("+chunk.map(()=>"?").join(",")+") GROUP BY market").bind(ownerId,...chunk).all<Record<string,unknown>>();
   collect(result.results);
  }
 }
 return [...merged.values()];
}
function combineMarketRows(rows:ApprovedMarketAggregate[]):ApprovedMarketAggregate[]{
 const merged=new Map<string,ApprovedMarketAggregate>();
 for(const row of rows){
  const value=merged.get(row.market)??{market:row.market,total:0,pending:0,won:0,lost:0,void:0};
  value.total+=row.total;value.pending+=row.pending;value.won+=row.won;value.lost+=row.lost;value.void+=row.void;
  merged.set(row.market,value);
 }
 return [...merged.values()];
}
export default defineHandler(async(event)=>{
 const request=event.req as unknown as Request,env=getD1Environment(request);
 const db=env?.DB,a=env?.PREDICTIONS_A,b=env?.PREDICTIONS_B,odds=env?.ODDS;
 if(!db||!a||!b||!odds)return jsonResponse({ok:false,error:"D1_SHARD_BINDING_UNAVAILABLE"},503);
 const user=await getSessionUser(db,request);if(!user)return jsonResponse({ok:false,error:"UNAUTHENTICATED"},401);
 try{
  const [p0,p1,p2,m0,m1,m2,coupons,ledger,balance,quotes,legs]=await Promise.all([
   aggregate(db,user.id),aggregate(a,user.id),aggregate(b,user.id),
   db.prepare("SELECT market,COUNT(*) AS total,SUM(CASE WHEN verdict='WYBRANY' THEN 1 ELSE 0 END) AS approved,SUM(CASE WHEN verdict='ODRZUCONY' THEN 1 ELSE 0 END) AS rejected FROM predictions WHERE owner_id=? GROUP BY market").bind(user.id).all<Record<string,unknown>>(),
   a.prepare("SELECT market,COUNT(*) AS total,SUM(CASE WHEN verdict='WYBRANY' THEN 1 ELSE 0 END) AS approved,SUM(CASE WHEN verdict='ODRZUCONY' THEN 1 ELSE 0 END) AS rejected FROM predictions WHERE owner_id=? GROUP BY market").bind(user.id).all<Record<string,unknown>>(),
   b.prepare("SELECT market,COUNT(*) AS total,SUM(CASE WHEN verdict='WYBRANY' THEN 1 ELSE 0 END) AS approved,SUM(CASE WHEN verdict='ODRZUCONY' THEN 1 ELSE 0 END) AS rejected FROM predictions WHERE owner_id=? GROUP BY market").bind(user.id).all<Record<string,unknown>>(),
   db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN lower(trim(COALESCE(status,''))) IN ('pending','open','in_play') THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN lower(trim(COALESCE(status,'')))='won' THEN 1 ELSE 0 END) AS won,SUM(CASE WHEN lower(trim(COALESCE(status,'')))='lost' THEN 1 ELSE 0 END) AS lost,SUM(CASE WHEN lower(trim(COALESCE(status,''))) IN ('void','cancelled','canceled') THEN 1 ELSE 0 END) AS void FROM coupons WHERE owner_id=?").bind(user.id).first<Record<string,number>>(),
   db.prepare(
    "WITH coupon_ledger AS (" + buildD1CouponReturnAggregateSql() + ") " +
    "SELECT c.id, c.stake, c.status, c.source_class, " +
    "COALESCE(cl.recorded_return, 0) AS recorded_return, " +
    "COALESCE(cl.return_transaction_count, 0) AS return_transaction_count, " +
    "COALESCE(cl.recorded_stake, 0) AS recorded_stake, " +
    "COALESCE(cl.stake_transaction_count, 0) AS stake_transaction_count " +
    "FROM coupons c LEFT JOIN coupon_ledger cl ON cl.owner_id = c.owner_id AND cl.coupon_id = c.id " +
    "WHERE c.owner_id = ? AND lower(trim(COALESCE(c.status, ''))) IN ('won','lost','void','cancelled','canceled') " +
    "AND upper(trim(COALESCE(c.source_class, 'UNCLASSIFIED'))) <> 'PAPER'"
   ).bind(user.id,user.id).all<Record<string,unknown>>(),
   db.prepare("SELECT balance_after FROM bankroll_transactions WHERE owner_id=? AND balance_after IS NOT NULL ORDER BY occurred_at DESC,id DESC LIMIT 1").bind(user.id).first<{balance_after:number|null}>(),
   odds.prepare("SELECT COUNT(*) AS count FROM provider_odds WHERE owner_id=? AND captured_at>=? AND captured_at<=? AND COALESCE(provider_polled_at,captured_at)>=? AND COALESCE(provider_polled_at,captured_at)<=? AND COALESCE(price_timestamp,provider_polled_at,captured_at)>=? AND COALESCE(price_timestamp,provider_polled_at,captured_at)<=? AND phase='prematch' AND suspended=0 AND odds>1 AND mapped_market IN ('1X2','DOUBLE_CHANCE','GOALS') AND trim(COALESCE(mapped_selection,''))<>'' AND trim(COALESCE(bookmaker,''))<>'' AND lower(trim(bookmaker)) NOT IN ('unknown','n/a','none','null') AND lower(COALESCE(provider,'')) NOT LIKE '%tipsaudit%' AND lower(COALESCE(provider,'')) NOT LIKE '%fair%market%' AND lower(COALESCE(provider,'')) NOT LIKE '%strikerapi%'").bind(user.id,...Array.from({length:3},()=>new Date(Date.now()-6*60*60*1000).toISOString()),...Array.from({length:3},()=>new Date().toISOString())).first<{count:number}>(),
   db.prepare("SELECT DISTINCT prediction_id FROM coupon_legs WHERE owner_id=?").bind(user.id).all<{prediction_id:string}>()
  ]);
  const selectedIds=[...new Set((legs.results??[]).map(x=>x.prediction_id).filter(Boolean))];
  const [s0,s1,s2]=await Promise.all([aggregate(db,user.id,selectedIds),aggregate(a,user.id,selectedIds),aggregate(b,user.id,selectedIds)]);
  const all=combine([p0,p1,p2]),selected=combine([s0,s1,s2]);
  const approvedUnselected=approvedUnselectedStatistics(
   {approved:all.approved,approved_pending:all.approved_pending,approved_won:all.approved_won,approved_lost:all.approved_lost,approved_void:all.approved_void},
   {approved:selected.approved,approved_pending:selected.approved_pending,approved_won:selected.approved_won,approved_lost:selected.approved_lost,approved_void:selected.approved_void}
  );
  const rejectedUnselected=Math.max(0,all.rejected-selected.rejected);
  const tracked:SelectionAggregate={...all,selected:selected.total,approved_unselected:approvedUnselected.total,rejected_unselected:rejectedUnselected};
  const marketMap=new Map<string,{market:string;total:number;approved:number;rejected:number}>();
  for(const rows of [m0.results??[],m1.results??[],m2.results??[]])for(const row of rows){const key=String(row["market"]??"UNKNOWN"),v=marketMap.get(key)??{market:key,total:0,approved:0,rejected:0};v.total+=Number(row["total"]??0);v.approved+=Number(row["approved"]??0);v.rejected+=Number(row["rejected"]??0);marketMap.set(key,v);}
  const [approvedMarkets0,approvedMarkets1,approvedMarkets2,selectedMarkets0,selectedMarkets1,selectedMarkets2]=await Promise.all([
   aggregateApprovedByMarket(db,user.id),aggregateApprovedByMarket(a,user.id),aggregateApprovedByMarket(b,user.id),
   aggregateApprovedByMarket(db,user.id,selectedIds),aggregateApprovedByMarket(a,user.id,selectedIds),aggregateApprovedByMarket(b,user.id,selectedIds)
  ]);
  const approvedMarketRows=combineMarketRows([...approvedMarkets0,...approvedMarkets1,...approvedMarkets2]);
  const selectedMarketRows=combineMarketRows([...selectedMarkets0,...selectedMarkets1,...selectedMarkets2]);
  const unselectedMarketStats=approvedUnselectedMarketStatistics(approvedMarketRows,selectedMarketRows);
  const unselectedByMarket=new Map(unselectedMarketStats.map(row=>[row.market,row]));
  const markets=[...marketMap.values()].map(row=>({...row,approved_unselected:unselectedByMarket.get(row.market)??null}));
  // Calibration is limited to accepted, verified and settled forecasts from the active D1 Poisson version.
  // Read every shard because prediction rows are partitioned across main/A/B.
  const predictionStores=[db,a,b];
  const calibrationBatches=await Promise.all(predictionStores.map(async(store)=>{
   const result=await store.prepare(
    "SELECT id,match_id,market,selection,probability,odds,verdict,settlement_status,verified,created_at,data_coverage " +
    "FROM predictions WHERE owner_id=? AND model_version='MONEYBALL D1 POISSON 1.0' " +
    "AND verdict='WYBRANY' AND verified=1 AND settlement_status IN ('won','lost') " +
    "AND probability IS NOT NULL AND CAST(probability AS REAL)>65 " +
    "ORDER BY created_at DESC LIMIT 5000"
   ).bind(user.id).all<SettledMegaCandidateRow>();
   return result.results??[];
  }));
  const settledPredictionRows=calibrationBatches.flat();
  const marketCalibration=buildMarketSelectionCalibration(settledPredictionRows);
  const marketConsensusSettlement=buildSettledMarketConsensusComparison(settledPredictionRows);
  const calibrationMatchIds=[...new Set(settledPredictionRows.map(row=>String(row.match_id??"")).filter(Boolean))];
  const kickoffByCalibrationMatch=new Map<string,string>();
  for(let offset=0;offset<calibrationMatchIds.length;offset+=80){
   const chunk=calibrationMatchIds.slice(offset,offset+80);
   if(!chunk.length)continue;
   const result=await db.prepare(
    "SELECT id,kickoff_at FROM matches WHERE owner_id=? AND id IN ("+chunk.map(()=>"?").join(",")+")"
   ).bind(user.id,...chunk).all<Record<string,unknown>>();
   for(const row of result.results??[]){
    const matchId=String(row["id"]??""),kickoffAt=String(row["kickoff_at"]??"");
    if(matchId&&kickoffAt)kickoffByCalibrationMatch.set(matchId,kickoffAt);
   }
  }
  const chronologicalMarketRows:ChronologicalMarketConsensusRow[]=settledPredictionRows.flatMap(row=>{
   const kickoffAt=kickoffByCalibrationMatch.get(String(row.match_id??""));
   return kickoffAt?[{...row,kickoff_at:kickoffAt}]:[];
  });
  const marketConsensusChronological=buildChronologicalMarketConsensusReport(chronologicalMarketRows);
  const megaMarketBacktestRows:SettledMegaCandidateRow[]=settledPredictionRows.flatMap(row=>{
   const kickoffAt=kickoffByCalibrationMatch.get(String(row.match_id??""));
   return kickoffAt?[{...row,kickoff_at:kickoffAt}]:[];
  });
  const megaPackageMarketBacktest=buildMegaPackageMarketBacktest(megaMarketBacktestRows);
  // Read-only MAIN VALUE experiment must never make the existing Statistics endpoint unavailable.
  let mainValueShadow:ReturnType<typeof buildMainValueShadowBacktest>;
  try{
   mainValueShadow=await loadMainValueShadowBacktest(predictionStores,db,user.id);
  }catch(error){
   console.error("[d1-statistics] MAIN VALUE shadow skipped",error instanceof Error?error.message:String(error));
   mainValueShadow=buildMainValueShadowBacktest([]);
  }

  // Read only pre-kickoff API-Football Pro forecasts for fixtures with an independently verified result.
  const [providerFixtureResult,providerStatusResult]=await Promise.all([
   db.prepare(
    "SELECT f.match_id,f.captured_at,m.kickoff_at,r.home_score,r.away_score," +
    "f.home_percent,f.draw_percent,f.away_percent " +
    "FROM api_football_forecasts f " +
    "INNER JOIN matches m ON m.id=f.match_id AND m.owner_id=f.owner_id " +
    "INNER JOIN match_results r ON r.match_id=m.id AND r.owner_id=m.owner_id AND r.verified=1 " +
    "WHERE f.owner_id=? AND f.source='API_FOOTBALL_PRO' AND f.status='available' " +
    "AND f.captured_at<m.kickoff_at AND r.home_score IS NOT NULL AND r.away_score IS NOT NULL " +
    "ORDER BY f.captured_at DESC LIMIT 10000"
   ).bind(user.id).all<Record<string,unknown>>(),
   db.prepare(
    "SELECT status,COUNT(*) AS count FROM api_football_forecasts " +
    "WHERE owner_id=? AND source='API_FOOTBALL_PRO' GROUP BY status"
   ).bind(user.id).all<Record<string,unknown>>()
  ]);
  const providerFixtures=providerFixtureResult.results??[];
  const providerMatchIds=[...new Set(providerFixtures.map(row=>String(row["match_id"]??"")).filter(Boolean))];
  const providerStatusCounts=new Map((providerStatusResult.results??[]).map(row=>[
   String(row["status"]??""),Number(row["count"]??0)
  ]));
  const providerPredictionRows:Record<string,unknown>[]=[];
  for(const store of predictionStores){
   for(let offset=0;offset<providerMatchIds.length;offset+=80){
    const chunk=providerMatchIds.slice(offset,offset+80);
    if(!chunk.length)continue;
    const placeholders=chunk.map(()=>"?").join(",");
    const result=await store.prepare(
     "SELECT match_id,selection,probability,created_at,scan_run_id FROM predictions " +
     "WHERE owner_id=? AND model_version='MONEYBALL D1 POISSON 1.0' AND market='1X2' " +
     "AND selection IN ('1','X','2') AND verified=1 AND settlement_status IN ('won','lost') " +
     "AND probability IS NOT NULL AND match_id IN ("+placeholders+") " +
     "ORDER BY created_at DESC"
    ).bind(user.id,...chunk).all<Record<string,unknown>>();
    providerPredictionRows.push(...(result.results??[]));
   }
  }
  // A 1X2 vector is valid only when all three outcomes come from the same
  // scan run and all three snapshots were written before kickoff.
  const kickoffByMatch=new Map(providerFixtures.map(row=>[
   String(row["match_id"]??""),Date.parse(String(row["kickoff_at"]??""))
  ]));
  const vectorsByScan=new Map<string,{matchId:string;scanId:string;items:Record<string,{probability:number;createdAt:number}>}>();
  for(const row of providerPredictionRows){
   const matchId=String(row["match_id"]??""),scanId=String(row["scan_run_id"]??"");
   const selection=String(row["selection"]??""),probability=Number(row["probability"]);
   const createdAt=Date.parse(String(row["created_at"]??""));
   const kickoff=kickoffByMatch.get(matchId);
   if(!matchId||!scanId||!["1","X","2"].includes(selection)||
      !Number.isFinite(probability)||probability<0||probability>100||
      !Number.isFinite(createdAt)||kickoff==null||!Number.isFinite(kickoff)||createdAt>=kickoff)continue;
   const key=matchId+"|"+scanId;
   const group=vectorsByScan.get(key)??{matchId,scanId,items:{}};
   const current=group.items[selection];
   if(!current||createdAt>current.createdAt)group.items[selection]={probability,createdAt};
   vectorsByScan.set(key,group);
  }
  const latestCompleteVectorByMatch=new Map<string,{scanId:string;items:Record<string,{probability:number;createdAt:number}>;latestAt:number}>();
  for(const group of vectorsByScan.values()){
   const one=group.items["1"],draw=group.items["X"],two=group.items["2"];
   if(!one||!draw||!two)continue;
   const latestAt=Math.max(one.createdAt,draw.createdAt,two.createdAt);
   const current=latestCompleteVectorByMatch.get(group.matchId);
   if(!current||latestAt>current.latestAt){
    latestCompleteVectorByMatch.set(group.matchId,{scanId:group.scanId,items:group.items,latestAt});
   }
  }
  const providerComparisonInputs:ProviderForecastInput[]=providerFixtures.flatMap(row=>{
   const matchId=String(row["match_id"]??""),vector=latestCompleteVectorByMatch.get(matchId);
   if(!vector)return [];
   return [{
    match_id:matchId,
    kickoff_at:String(row["kickoff_at"]??""),
    captured_at:String(row["captured_at"]??""),
    moneyball_captured_at:new Date(vector.latestAt).toISOString(),
    home_score:row["home_score"] as number|string|null,
    away_score:row["away_score"] as number|string|null,
    moneyball_home:vector.items["1"]!.probability,
    moneyball_draw:vector.items["X"]!.probability,
    moneyball_away:vector.items["2"]!.probability,
    provider_home:row["home_percent"] as number|string|null,
    provider_draw:row["draw_percent"] as number|string|null,
    provider_away:row["away_percent"] as number|string|null
   }];
  });
  const providerComparison=compareProviderForecasts(providerComparisonInputs);

  // Read only fresh, named-bookmaker pre-match quotes from the existing D1 odds cache.
  // No API call is made here; the helper requires complete same-bookmaker markets
  // and at least two bookmakers before reporting a market consensus.
  const marketNowMs=Date.now();
  const marketFrom=new Date(marketNowMs-6*60*60*1000).toISOString();
  const marketTo=new Date(marketNowMs).toISOString();
  const [marketQuoteResult,marketPredictionBatches]=await Promise.all([
   odds.prepare(
    "SELECT match_id,provider,bookmaker,odds,suspended,phase,mapped_market,mapped_selection,"+
    "captured_at,provider_polled_at,price_timestamp FROM provider_odds "+
    "WHERE owner_id=? AND captured_at>=? AND captured_at<=? "+
    "ORDER BY captured_at DESC LIMIT 12000"
   ).bind(user.id,marketFrom,marketTo).all<MarketConsensusQuote>(),
   Promise.all(predictionStores.map(async(store)=>{
    const result=await store.prepare(
     "SELECT match_id,market,selection,probability,verdict,settlement_status,created_at "+
     "FROM predictions WHERE owner_id=? AND verdict='WYBRANY' AND settlement_status='pending' "+
     "AND probability IS NOT NULL AND CAST(probability AS REAL)>65 "+
     "AND market IN ('1X2','DOUBLE_CHANCE','GOALS') "+
     "AND (model_version='MONEYBALL GLOBAL 3.8' OR model_version LIKE 'MANUAL%' OR model_version LIKE 'MONEYBALL D1 POISSON%') "+
     "ORDER BY created_at DESC LIMIT 2000"
    ).bind(user.id).all<MarketConsensusPrediction>();
    return result.results??[];
   }))
  ]);
  const marketCandidateRows=marketPredictionBatches.flat();
  const marketCandidateMatchIds=[...new Set(marketCandidateRows.map(row=>String(row.match_id??"")).filter(Boolean))];
  const futureScheduledMatchIds=new Set<string>();
  for(let offset=0;offset<marketCandidateMatchIds.length;offset+=80){
   const chunk=marketCandidateMatchIds.slice(offset,offset+80);
   if(!chunk.length)continue;
   const result=await db.prepare(
    "SELECT id,kickoff_at,status FROM matches WHERE owner_id=? AND id IN ("+
    chunk.map(()=>"?").join(",")+")"
   ).bind(user.id,...chunk).all<Record<string,unknown>>();
   for(const row of result.results??[]){
    const matchId=String(row["id"]??"");
    const kickoff=Date.parse(String(row["kickoff_at"]??""));
    if(matchId&&String(row["status"]??"").toLowerCase()==="scheduled"&&
       Number.isFinite(kickoff)&&kickoff>marketNowMs)futureScheduledMatchIds.add(matchId);
   }
  }
  const marketOddsShadow=buildMarketOddsShadowReport(
   marketQuoteResult.results??[],
   marketCandidateRows.filter(row=>futureScheduledMatchIds.has(String(row.match_id??""))),
   marketNowMs
  );
  const providerForecastCounts={
   available:Number(providerStatusCounts.get("available")??0),
   no_data:Number(providerStatusCounts.get("no_data")??0)
  };
  // Coupon-level calibration uses actual saved full-coupon outcomes and the
  // combined probability stored atomically at coupon creation. This report is
  // diagnostic only; it never changes the live coupon generator.
  let couponPackageQuality:ReturnType<typeof buildCouponPackageQualityReport>;
  try{
   const couponPackageRows=await db.prepare(
    "WITH coupon_scope AS ("+
    " SELECT id,owner_id,coupon_type,status,target_legs,combined_probability,source_class,created_at "+
    " FROM coupons WHERE owner_id=? AND created_at>=? "+
    " AND upper(trim(COALESCE(coupon_type,''))) IN ('MAIN','MEGA','JACKPOT','TADZIA','TEST') "+
    " AND lower(trim(COALESCE(status,''))) IN ('won','lost','void','cancelled','canceled','pending','open','in_play') "+
    " ORDER BY created_at DESC LIMIT 5000"+
    "), leg_summary AS ("+
    " SELECT l.owner_id,l.coupon_id,COUNT(*) AS leg_count,"+
    " SUM(CASE WHEN lower(trim(COALESCE(l.status,'')))='won' THEN 1 ELSE 0 END) AS won_legs,"+
    " SUM(CASE WHEN lower(trim(COALESCE(l.status,'')))='lost' THEN 1 ELSE 0 END) AS lost_legs,"+
    " SUM(CASE WHEN lower(trim(COALESCE(l.status,'')))='void' THEN 1 ELSE 0 END) AS void_legs,"+
    " SUM(CASE WHEN lower(trim(COALESCE(l.status,''))) IN ('pending','open','in_play') THEN 1 ELSE 0 END) AS pending_legs"+
    " FROM coupon_legs l INNER JOIN coupon_scope c ON c.owner_id=l.owner_id AND c.id=l.coupon_id"+
    " GROUP BY l.owner_id,l.coupon_id"+
    ") "+
    "SELECT c.id,c.coupon_type,c.status,c.target_legs,c.combined_probability,c.source_class,c.created_at,"+
    " COALESCE(ls.leg_count,0) AS leg_count,"+
    " COALESCE(ls.won_legs,0) AS won_legs,"+
    " COALESCE(ls.lost_legs,0) AS lost_legs,"+
    " COALESCE(ls.void_legs,0) AS void_legs,"+
    " COALESCE(ls.pending_legs,0) AS pending_legs "+
    "FROM coupon_scope c LEFT JOIN leg_summary ls ON ls.owner_id=c.owner_id AND ls.coupon_id=c.id "+
    "ORDER BY c.created_at DESC"
   ).bind(user.id,COUPON_HISTORY_START_UTC).all<SettledCouponPackageRow>();
   couponPackageQuality=buildCouponPackageQualityReport(couponPackageRows.results??[]);
  }catch(error){
   console.error("[d1-statistics] coupon package calibration skipped",error instanceof Error?error.message:String(error));
   couponPackageQuality=buildCouponPackageQualityReport([]);
  }

  let staked = 0, returned = 0, ledgerIncomplete = 0;
  for (const row of ledger.results ?? []) {
   const financial = getCouponLedgerFinancials({
    status: String(row["status"] ?? ""),
    stake: row["stake"] == null ? null : Number(row["stake"]),
    recorded_return: row["recorded_return"] == null ? null : Number(row["recorded_return"]),
    return_transaction_count: Number(row["return_transaction_count"] ?? 0),
    recorded_stake: row["recorded_stake"] == null ? null : Number(row["recorded_stake"]),
    stake_transaction_count: Number(row["stake_transaction_count"] ?? 0),
    source_class: row["source_class"] == null ? null : String(row["source_class"]),
   });
   if (!financial.complete || financial.payout == null || row["stake"] == null) {
    ledgerIncomplete += 1;
    continue;
   }
   staked += Number(row["stake"]);
   returned += financial.payout;
  }
  const settled=all.won+all.lost;
  const financeComplete = ledgerIncomplete === 0;
  const totalStaked = financeComplete ? Math.round(staked*100)/100 : null;
  const totalReturned = financeComplete ? Math.round(returned*100)/100 : null;
  const netProfit = financeComplete ? Math.round((returned-staked)*100)/100 : null;
  return jsonResponse({ok:true,predictions:{...all,win_rate:settled?Math.round(all.won/settled*1000)/10:null},selection_tracking:tracked,
   selection_groups:{selected:{...selected,win_rate:selected.won+selected.lost?Math.round(selected.won/(selected.won+selected.lost)*1000)/10:null},
    approved_unselected:approvedUnselected,
    rejected_unselected:{total:rejectedUnselected}},
   coupons:{total:Number(coupons?.["total"]??0),pending:Number(coupons?.["pending"]??0),won:Number(coupons?.["won"]??0),lost:Number(coupons?.["lost"]??0),void:Number(coupons?.["void"]??0)},
   finance:{total_staked:totalStaked,total_returned:totalReturned,net_profit:netProfit,ledger_incomplete:ledgerIncomplete,bankroll:balance?.balance_after??null,currency:"EUR"},
   markets,fresh_quotes:Number(quotes?.count??0),market_calibration:marketCalibration,coupon_package_quality:couponPackageQuality,market_consensus_settlement:marketConsensusSettlement,market_consensus_chronological:marketConsensusChronological,mega_package_market_backtest:megaPackageMarketBacktest,main_value_shadow:mainValueShadow,market_odds_shadow:marketOddsShadow,provider_forecast_comparison:{...providerComparison,snapshots_available:providerForecastCounts.available,snapshots_no_data:providerForecastCounts.no_data}});
 }catch(error){console.error("[d1-statistics] query failed",error instanceof Error?error.message:String(error));return jsonResponse({ok:false,error:"STATISTICS_QUERY_FAILED"},503);}
});
