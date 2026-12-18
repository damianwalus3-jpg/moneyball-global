import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse, type D1DatabaseBinding } from "../../../utils/d1-auth";
import { approvedUnselectedMarketStatistics, approvedUnselectedStatistics, type ApprovedMarketAggregate } from "../../../utils/selection-analytics";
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
   db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN status='won' THEN 1 ELSE 0 END) AS won,SUM(CASE WHEN status='lost' THEN 1 ELSE 0 END) AS lost,SUM(CASE WHEN status='void' THEN 1 ELSE 0 END) AS void FROM coupons WHERE owner_id=?").bind(user.id).first<Record<string,number>>(),
   db.prepare("SELECT SUM(CASE WHEN transaction_type='stake' THEN ABS(amount) ELSE 0 END) AS total_staked,SUM(CASE WHEN transaction_type='return' THEN ABS(amount) ELSE 0 END) AS total_returned FROM bankroll_transactions WHERE owner_id=?").bind(user.id).first<Record<string,number>>(),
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
  const staked=Number(ledger?.["total_staked"]??0),returned=Number(ledger?.["total_returned"]??0),settled=all.won+all.lost;
  return jsonResponse({ok:true,predictions:{...all,win_rate:settled?Math.round(all.won/settled*1000)/10:null},selection_tracking:tracked,
   selection_groups:{selected:{...selected,win_rate:selected.won+selected.lost?Math.round(selected.won/(selected.won+selected.lost)*1000)/10:null},
    approved_unselected:approvedUnselected,
    rejected_unselected:{total:rejectedUnselected}},
   coupons:{total:Number(coupons?.["total"]??0),pending:Number(coupons?.["pending"]??0),won:Number(coupons?.["won"]??0),lost:Number(coupons?.["lost"]??0),void:Number(coupons?.["void"]??0)},
   finance:{total_staked:Math.round(staked*100)/100,total_returned:Math.round(returned*100)/100,net_profit:Math.round((returned-staked)*100)/100,bankroll:balance?.balance_after??null,currency:"EUR"},
   markets,fresh_quotes:Number(quotes?.count??0)});
 }catch(error){console.error("[d1-statistics] query failed",error instanceof Error?error.message:String(error));return jsonResponse({ok:false,error:"STATISTICS_QUERY_FAILED"},503);}
});
