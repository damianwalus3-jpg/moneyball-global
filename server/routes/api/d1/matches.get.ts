import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
import { D1_MATCHES_SELECT, latestD1MatchPredictions } from "../../../utils/d1-match-page";
function dayKey(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
function coverage(value:unknown):Record<string,unknown>|null{if(value&&typeof value==="object"&&!Array.isArray(value))return value as Record<string,unknown>;if(typeof value!=="string"||!value)return null;try{const x:unknown=JSON.parse(value);return x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;}catch{return null;}}
export default defineHandler(async(event)=>{
 const request=event.req as unknown as Request,env=getD1Environment(request),db=env?.DB;
 if(!db)return jsonResponse({ok:false,error:"D1_BINDING_UNAVAILABLE"},503);
 const user=await getSessionUser(db,request);if(!user)return jsonResponse({ok:false,error:"UNAUTHENTICATED"},401);
 const day=new URL(request.url).searchParams.get("date")??dayKey();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return jsonResponse({ok:false,error:"INVALID_DATE"},400);
 try{
  const mr=await db.prepare(D1_MATCHES_SELECT).bind(user.id,day,day).all<Record<string,unknown>>();
  const matches=mr.results??[],ids=matches.map(x=>String(x["id"])),rows:Record<string,unknown>[]=[];
  const stores=[db,env.PREDICTIONS_A,env.PREDICTIONS_B].filter((store):store is typeof db=>Boolean(store));
  for(const store of stores){for(let i=0;i<ids.length;i+=80){const chunk=ids.slice(i,i+80);if(!chunk.length)continue;const q=chunk.map(()=>"?").join(",");const r=await store.prepare("SELECT id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,odds,settlement_status,data_source,data_coverage,rejection_reason,decision_status FROM predictions WHERE owner_id=? AND match_id IN ("+q+") ORDER BY created_at DESC,id DESC").bind(user.id,...chunk).all<Record<string,unknown>>();rows.push(...(r.results??[]));}}
  const predictions=latestD1MatchPredictions(rows).map(row=>({...row,data_coverage:coverage(row["data_coverage"])}));
  const providerForecasts:Record<string,unknown>[]=[];
  for(let offset=0;offset<ids.length;offset+=80){
   const chunk=ids.slice(offset,offset+80);
   if(!chunk.length)continue;
   const q=chunk.map(()=>" ?").join(",").replace(/ /g,"");
   const result=await db.prepare(
    "SELECT match_id,external_fixture_id,source,status,captured_at,winner_id,winner_name,winner_comment,home_percent,draw_percent,away_percent,win_or_draw,under_over,home_goals,away_goals,advice " +
    "FROM api_football_forecasts WHERE owner_id=? AND match_id IN ("+q+") ORDER BY captured_at DESC"
   ).bind(user.id,...chunk).all<Record<string,unknown>>();
   providerForecasts.push(...(result.results??[]));
  }
  const scan=await db.prepare("SELECT id,status,started_at,completed_at,matches_found,notes FROM scan_runs WHERE owner_id=? AND scan_date=? ORDER BY started_at DESC LIMIT 1").bind(user.id,day).first<Record<string,unknown>>();
  return jsonResponse({
   ok:true,date:day,matches,predictions,api_football_forecasts:providerForecasts,
   latest_scan:scan??null,api_football_configured:Boolean(env.API_FOOTBALL_KEY)
  });
 }catch{return jsonResponse({ok:false,error:"MATCHES_QUERY_FAILED"},503);}
});
