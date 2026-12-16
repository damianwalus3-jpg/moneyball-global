import { defineHandler } from "nitro";
import { getD1Environment, getSessionUser, jsonResponse } from "../../../utils/d1-auth";
export default defineHandler(async(event)=>{
 const request=event.req as unknown as Request,env=getD1Environment(request);
 const db=env?.DB,a=env?.PREDICTIONS_A,b=env?.PREDICTIONS_B;
 if(!db||!a||!b)return jsonResponse({ok:false,error:"D1_SHARD_BINDING_UNAVAILABLE"},503);
 const user=await getSessionUser(db,request);if(!user)return jsonResponse({ok:false,error:"UNAUTHENTICATED"},401);
 const limit=Math.max(1,Math.min(100,Number(new URL(request.url).searchParams.get("limit")??50)||50));
 try{
  const query="SELECT id,match_id,model_version,market,selection,probability,confidence,verdict,rationale,created_at,odds,settlement_status,verified,data_source,data_coverage,rejection_reason,result_status,settled_at,stake,potential_return,profit_loss FROM predictions WHERE owner_id=? ORDER BY created_at DESC,id DESC LIMIT ?";
  const [p0,p1,p2]=await Promise.all([
   db.prepare(query).bind(user.id,limit).all<Record<string,unknown>>(),
   a.prepare(query).bind(user.id,limit).all<Record<string,unknown>>(),
   b.prepare(query).bind(user.id,limit).all<Record<string,unknown>>()
  ]);
  const merged=[...(p0.results??[]),...(p1.results??[]),...(p2.results??[])].sort((x,y)=>String(y["created_at"]).localeCompare(String(x["created_at"]))).slice(0,limit);
  const ids=[...new Set(merged.map(x=>String(x["match_id"])))],matches:Record<string,unknown>[]=[];
  for(let offset=0;offset<ids.length;offset+=80){
   const chunk=ids.slice(offset,offset+80);if(!chunk.length)continue;
   const marks=chunk.map(()=>"?").join(",");
   const r=await db.prepare("SELECT id,home_team,away_team,country,competition,kickoff_at,status FROM matches WHERE owner_id=? AND id IN ("+marks+")").bind(user.id,...chunk).all<Record<string,unknown>>();
   matches.push(...(r.results??[]));
  }
  const byId=new Map(matches.map(m=>[String(m["id"]),m]));
  const predictions=merged.map(row=>({ ...row, match:byId.get(String(row["match_id"]))??null,
   data_coverage:typeof row["data_coverage"]==="string"?safeJson(row["data_coverage"]):row["data_coverage"]??null }));
  return jsonResponse({ok:true,predictions,next_cursor:null});
 }catch{return jsonResponse({ok:false,error:"HISTORY_QUERY_FAILED"},503);}
});
function safeJson(value:string):Record<string,unknown>|null{try{const x:unknown=JSON.parse(value);return x&&typeof x==="object"&&!Array.isArray(x)?x as Record<string,unknown>:null;}catch{return null;}}
