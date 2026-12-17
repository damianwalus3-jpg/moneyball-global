import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
type Aggregate={total:number;approved:number;rejected:number;pending:number;won:number;lost:number};
function combine(rows:Aggregate[]):Aggregate{return rows.reduce((s,r)=>({
 total:s.total+Number(r.total??0),approved:s.approved+Number(r.approved??0),rejected:s.rejected+Number(r.rejected??0),
 pending:s.pending+Number(r.pending??0),won:s.won+Number(r.won??0),lost:s.lost+Number(r.lost??0)
}),{total:0,approved:0,rejected:0,pending:0,won:0,lost:0});}
export default defineHandler(async(event)=>{
 const request=event.req as unknown as Request,env=getD1Environment(request);
 const db=env?.DB,a=env?.PREDICTIONS_A,b=env?.PREDICTIONS_B,odds=env?.ODDS;
 if(!db||!a||!b||!odds)return jsonResponse({ok:false,error:"D1_SHARD_BINDING_UNAVAILABLE"},503);
 const user=await getSessionUser(db,request);if(!user)return jsonResponse({ok:false,error:"UNAUTHENTICATED"},401);
 try{
  const base="SELECT COUNT(*) AS total,SUM(CASE WHEN verdict='WYBRANY' THEN 1 ELSE 0 END) AS approved,"+
   "SUM(CASE WHEN verdict='ODRZUCONY' THEN 1 ELSE 0 END) AS rejected,SUM(CASE WHEN settlement_status='pending' THEN 1 ELSE 0 END) AS pending,"+
   "SUM(CASE WHEN settlement_status='won' THEN 1 ELSE 0 END) AS won,SUM(CASE WHEN settlement_status='lost' THEN 1 ELSE 0 END) AS lost FROM predictions WHERE owner_id=?";
  const markets="SELECT market,COUNT(*) AS total,SUM(CASE WHEN verdict='WYBRANY' THEN 1 ELSE 0 END) AS approved,"+
   "SUM(CASE WHEN verdict='ODRZUCONY' THEN 1 ELSE 0 END) AS rejected FROM predictions WHERE owner_id=? GROUP BY market";
  const quoteNow=new Date().toISOString(),quoteSince=new Date(Date.now()-6*60*60*1000).toISOString();
  const [p0,p1,p2,m0,m1,m2,coupons,ledger,balance,quotes]=await Promise.all([
   db.prepare(base).bind(user.id).first<Aggregate>(),a.prepare(base).bind(user.id).first<Aggregate>(),b.prepare(base).bind(user.id).first<Aggregate>(),
   db.prepare(markets).bind(user.id).all<Record<string,unknown>>(),a.prepare(markets).bind(user.id).all<Record<string,unknown>>(),b.prepare(markets).bind(user.id).all<Record<string,unknown>>(),
   db.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,SUM(CASE WHEN status='won' THEN 1 ELSE 0 END) AS won,SUM(CASE WHEN status='lost' THEN 1 ELSE 0 END) AS lost,SUM(CASE WHEN status='void' THEN 1 ELSE 0 END) AS void FROM coupons WHERE owner_id=?").bind(user.id).first<Record<string,number>>(),
   db.prepare("SELECT SUM(CASE WHEN transaction_type='stake' THEN ABS(amount) ELSE 0 END) AS total_staked,SUM(CASE WHEN transaction_type='return' THEN ABS(amount) ELSE 0 END) AS total_returned FROM bankroll_transactions WHERE owner_id=?").bind(user.id).first<Record<string,number>>(),
   db.prepare("SELECT balance_after FROM bankroll_transactions WHERE owner_id=? AND balance_after IS NOT NULL ORDER BY occurred_at DESC,id DESC LIMIT 1").bind(user.id).first<{balance_after:number|null}>(),
   odds.prepare(
    "SELECT COUNT(*) AS count FROM provider_odds WHERE owner_id=? " +
    "AND captured_at>=? AND captured_at<=? " +
    "AND COALESCE(provider_polled_at,captured_at)>=? AND COALESCE(provider_polled_at,captured_at)<=? " +
    "AND COALESCE(price_timestamp,provider_polled_at,captured_at)>=? AND COALESCE(price_timestamp,provider_polled_at,captured_at)<=? " +
    "AND phase='prematch' AND suspended=0 AND odds>1 " +
    "AND mapped_market IN ('1X2','DOUBLE_CHANCE','GOALS') AND trim(COALESCE(mapped_selection,''))<>'' " +
    "AND trim(COALESCE(bookmaker,''))<>'' AND lower(trim(bookmaker)) NOT IN ('unknown','n/a','none','null') " +
    "AND lower(COALESCE(provider,'')) NOT LIKE '%tipsaudit%' " +
    "AND lower(COALESCE(provider,'')) NOT LIKE '%fair%market%' " +
    "AND lower(COALESCE(provider,'')) NOT LIKE '%strikerapi%'"
   ).bind(user.id,quoteSince,quoteNow,quoteSince,quoteNow,quoteSince,quoteNow).first<{count:number}>()
  ]);
  const predictions=combine([p0??{} as Aggregate,p1??{} as Aggregate,p2??{} as Aggregate]),marketMap=new Map<string,{market:string;total:number;approved:number;rejected:number}>();
  for(const rows of [m0.results??[],m1.results??[],m2.results??[]])for(const row of rows){
   const key=String(row["market"]??"UNKNOWN"),v=marketMap.get(key)??{market:key,total:0,approved:0,rejected:0};
   v.total+=Number(row["total"]??0);v.approved+=Number(row["approved"]??0);v.rejected+=Number(row["rejected"]??0);marketMap.set(key,v);
  }
  const staked=Number(ledger?.["total_staked"]??0),returned=Number(ledger?.["total_returned"]??0),settled=predictions.won+predictions.lost;
  return jsonResponse({ok:true,predictions:{...predictions,win_rate:settled?Math.round(predictions.won/settled*1000)/10:null},
   coupons:{total:Number(coupons?.["total"]??0),pending:Number(coupons?.["pending"]??0),won:Number(coupons?.["won"]??0),lost:Number(coupons?.["lost"]??0),void:Number(coupons?.["void"]??0)},
   finance:{total_staked:Math.round(staked*100)/100,total_returned:Math.round(returned*100)/100,net_profit:Math.round((returned-staked)*100)/100,bankroll:balance?.balance_after??null,currency:"EUR"},
   markets:[...marketMap.values()],fresh_quotes:Number(quotes?.count??0)});
 }catch{return jsonResponse({ok:false,error:"STATISTICS_QUERY_FAILED"},503);}
});
