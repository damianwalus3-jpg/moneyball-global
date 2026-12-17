import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
function dayKey(){return new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
function coverage(value:unknown):Record<string,unknown>|null{if(value&&typeof value==="object"&&!Array.isArray(value))return value as Record<string,unknown>;if(typeof value!=="string"||!value)return null;try{const x:unknown=JSON.parse(value);return x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;}catch{return null;}}
export default defineHandler(async(event)=>{
 const request=event.req as unknown as Request,env=getD1Environment(request),db=env?.DB;
 if(!db)return jsonResponse({ok:false,error:"D1_BINDING_UNAVAILABLE"},503);
 const user=await getSessionUser(db,request);if(!user)return jsonResponse({ok:false,error:"UNAUTHENTICATED"},401);
 const day=new URL(request.url).searchParams.get("date")??dayKey();
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return jsonResponse({ok:false,error:"INVALID_DATE"},400);
 try{
  const mr=await db.prepare("SELECT id,external_id,source,competition,country,gender,home_team,away_team,kickoff_at,kickoff_date,status FROM matches WHERE owner_id=? AND (kickoff_date=? OR substr(kickoff_at,1,10)=?) ORDER BY COALESCE(kickoff_at,kickoff_date),id LIMIT 5000").bind(user.id,day,day).all<Record<string,unknown>>();
  const matches=mr.results??[],ids=matches.map(x=>String(x["id"])),rows:Record<string,unknown>[]=[];
  const stores=[db,env.PREDICTIONS_A,env.PREDICTIONS_B].filter((store):store is typeof db=>Boolean(store));
  for(const store of stores){for(let i=0;i<ids.length;i+=80){const chunk=ids.slice(i,i+80);if(!chunk.length)continue;const q=chunk.map(()=>"?").join(",");const r=await store.prepare("SELECT id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,odds,settlement_status,data_source,data_coverage,rejection_reason,decision_status FROM predictions WHERE owner_id=? AND match_id IN ("+q+") ORDER BY created_at DESC,id DESC").bind(user.id,...chunk).all<Record<string,unknown>>();rows.push(...(r.results??[]));}}
  const seen=new Set<string>(),predictions=rows.flatMap(row=>{const key=String(row["match_id"])+"|"+String(row["market"])+"|"+String(row["selection"]??"—");if(seen.has(key))return[];seen.add(key);return[{...row,data_coverage:coverage(row["data_coverage"])}];});
  const scan=await db.prepare("SELECT id,status,started_at,completed_at,matches_found,notes FROM scan_runs WHERE owner_id=? AND scan_date=? ORDER BY started_at DESC LIMIT 1").bind(user.id,day).first<Record<string,unknown>>();
  return jsonResponse({ok:true,date:day,matches,predictions,latest_scan:scan??null,api_football_configured:Boolean(env.API_FOOTBALL_KEY)});
 }catch{return jsonResponse({ok:false,error:"MATCHES_QUERY_FAILED"},503);}
});
