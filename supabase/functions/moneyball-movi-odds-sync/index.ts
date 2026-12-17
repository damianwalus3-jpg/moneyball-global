import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { isEligibleDomesticSeniorLeague } from "../_shared/domestic-league-scope.ts";
import { isGeographicEuropeCountry } from "../_shared/geographic-europe.ts";
import { isExcludedSeniorTeam, isWomensTeam } from "../_shared/team-normalization.ts";
import { shouldSkipMoviOddsSync } from "../_shared/movi-odds-config.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MOVI_KEY = Deno.env.get("MOVIODDS_API_KEY") || "";
const API_FOOTBALL_KEY = Deno.env.get("API_FOOTBALL_KEY") || "";
const ODDSPAPI_KEY = Deno.env.get("ODDSPAPI_API_KEY") || "";
const ODDSPAPI_BASE = "https://api.oddspapi.io/v4";
const API_FOOTBALL_BASE = "https://v3.football.api-sports.io";
const BASE = "https://moviodds.com";
const CORS = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-cron-token","Access-Control-Allow-Methods":"GET,POST,OPTIONS"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...CORS,"Content-Type":"application/json","Cache-Control":"no-store"}});
const norm=(v:unknown)=>String(v??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/&/g,"and").replace(/[^a-z0-9]+/g," ").trim();
async function db(path:string,method="GET",body?:unknown,prefer="return=representation"){
 const r=await fetch(SUPABASE_URL+"/rest/v1/"+path,{method,headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"application/json",Prefer:prefer},body:body===undefined?undefined:JSON.stringify(body)});
 const t=await r.text();let j:any;try{j=t?JSON.parse(t):null}catch{j=t}if(!r.ok)throw new Error("Supabase "+r.status+": "+String(j?.message||j).slice(0,500));return j;
}
async function authorized(token:string){
 if(!token)return false;
 const r=await fetch(SUPABASE_URL+"/rest/v1/rpc/moneyball_cron_token_valid",{method:"POST",headers:{apikey:SERVICE_KEY,Authorization:"Bearer "+SERVICE_KEY,"Content-Type":"application/json"},body:JSON.stringify({p_token:token})});
 return r.ok&&(await r.json())===true;
}
async function apiFootball(path:string){
 if(!API_FOOTBALL_KEY)throw new Error("API_FOOTBALL_KEY is not configured.");
 const r=await fetch(API_FOOTBALL_BASE+path,{headers:{"x-apisports-key":API_FOOTBALL_KEY},signal:AbortSignal.timeout(25000)});
 const payload=await r.json().catch(()=>({}));
 if(!r.ok||payload?.errors&&Object.keys(payload.errors).length)throw new Error("API-Football HTTP "+r.status+": "+JSON.stringify(payload?.errors||{}).slice(0,400));
 return payload;
}
async function movi(path:string){
 const headers:Record<string,string>={"Accept":"application/json","Accept-Encoding":"gzip"};
 if(shouldSkipMoviOddsSync(MOVI_KEY))throw new Error("MOVIODDS_API_KEY is not configured; provider requests are disabled.");
 if(MOVI_KEY)headers["X-API-Key"]=MOVI_KEY;
 const r=await fetch(BASE+path,{headers,signal:AbortSignal.timeout(45000)});
 const raw=await r.text();
 if(!r.ok)throw new Error("MoviOdds HTTP "+r.status+": "+raw.slice(0,200));
 return JSON.parse(raw);
}
function selectionFor(q:any,home:string,away:string):{market:string;selection:string}|null{
 const group=String(q.group_name||"").toLowerCase(),label=String(q.label||"").trim(),side=String(q.side||"").toLowerCase(),line=String(q.line||"").trim();
 if(group==="full time result"||group==="match result"){
  const l=norm(label),h=norm(home),a=norm(away);
  const s=(l==="home"||l===h)?"1":(l==="draw"||l==="the draw"||l==="x")?"X":(l==="away"||l===a)?"2":null;
  return s?{market:"1X2",selection:s}:null;
 }
 if(group==="double chance"){
  const l=norm(label),compact=l.replace(/\s/g,"");
  let s=["1x","x2","12"].includes(compact)?compact.toUpperCase():null;
  const h=norm(home),a=norm(away),hasHome=!!h&&l.includes(h),hasAway=!!a&&l.includes(a),hasDraw=l.includes("draw");
  if(!s&&hasDraw&&hasHome)s="1X";
  else if(!s&&hasDraw&&hasAway)s="X2";
  else if(!s&&hasHome&&hasAway)s="12";
  return s?{market:"DOUBLE_CHANCE",selection:s}:null;
 }
 if(group==="both teams to score"){
  const l=norm(label);
  return (l==="yes"||l==="no")?{market:"GOALS",selection:"BTTS_"+l.toUpperCase()}:null;
 }
 if(/goal(s)? over\/under|goal line|alternative total goals|match goals/.test(group)){
  const n=Number(line.replace(",","."));
  const isOver=side==="over"||side==="o"||norm(label).startsWith("over");
  const isUnder=side==="under"||side==="u"||norm(label).startsWith("under");
  if(Number.isFinite(n)&&(isOver||isUnder))return {market:"GOALS",selection:(isOver?"OVER_":"UNDER_")+String(n)};
 }
 return null;
}
function apiFootballSelection(bet:any,value:any):{market:string;selection:string}|null{
 const market=norm(bet?.name),label=norm(value?.value),line=String(value?.handicap??"").replace(",",".");
 if(market==="match winner"){
  const selection=label==="home"?"1":label==="draw"?"X":label==="away"?"2":null;
  return selection?{market:"1X2",selection}:null;
 }
 if(market==="double chance"){
  const selection=label==="home draw"||label==="draw home"?"1X":label==="draw away"||label==="away draw"?"X2":label==="home away"||label==="away home"?"12":null;
  return selection?{market:"DOUBLE_CHANCE",selection}:null;
 }
 if(market==="both teams score"){
  return label==="yes"?{market:"GOALS",selection:"BTTS_YES"}:label==="no"?{market:"GOALS",selection:"BTTS_NO"}:null;
 }
 if(/goals over under|over under/.test(market)){
  const direction=label.startsWith("over")?"OVER":label.startsWith("under")?"UNDER":null;
  const number=line||((String(value?.value||"").match(/([0-9]+(?:\.[0-9]+)?)/)||[])[1]||"");
  return direction&&["1.5","2.5","3.5"].includes(number)?{market:"GOALS",selection:direction+"_"+number}:null;
 }
 return null;
}
async function syncApiFootballOdds(day:string,matches:any[]){
 const fixturePayload=await apiFootball("/fixtures?date="+encodeURIComponent(day)+"&timezone=Europe/Brussels");
 const fixtures=Array.isArray(fixturePayload.response)?fixturePayload.response:[];
 const aliases:Record<string,string>={"bayern munchen":"bayern munich","cologne":"koln","fc cologne":"koln","estac troyes":"troyes","le havre ac":"le havre","athletic bilbao":"athletic"};
 const teamKey=(value:any)=>{const key=norm(value).replace(/\b(fc|cf|sc|ac|afc|club)\b/g," ").replace(/\s+/g," ").trim().replace(/^\d+\s*/,"");return aliases[key]||key;};
 const matched:any[]=[];
 const used=new Set<number>();
 for(const match of matches){
  const home=teamKey(match.home_team),away=teamKey(match.away_team),kickoff=Date.parse(match.kickoff_at||"");
  if(!home||!away||!Number.isFinite(kickoff))continue;
  let best:any=null,bestDelta=Infinity;
  for(const fixture of fixtures){
   const id=Number(fixture.fixture?.id),fh=teamKey(fixture.teams?.home?.name),fa=teamKey(fixture.teams?.away?.name);
   if(!Number.isFinite(id)||used.has(id)||home!==fh||away!==fa)continue;
   const appCountry=norm(match.country),apiCountry=norm(fixture.league?.country);
   if(appCountry&&apiCountry&&appCountry!==apiCountry)continue;
   const ft=Date.parse(fixture.fixture?.date||"");
   const delta=Math.abs(ft-kickoff);
   if(!Number.isFinite(ft)||delta>4*60*60*1000)continue;
   if(delta<bestDelta){best=fixture;bestDelta=delta;}
  }
  if(best){used.add(Number(best.fixture.id));matched.push({match,fixture:best});}
 }
 const captured=new Date().toISOString(),capturedMs=Date.parse(captured),rows:any[]=[];
 const bookmakersSeen=new Set<string>(),acceptedBookmakers=new Set<string>();
 let oddsChecked=0,oddsErrors=0,missingUpdateTimestamps=0,staleUpdates=0,futureUpdates=0,suspendedQuotes=0;
 for(const pair of matched){
  const {match,fixture}=pair;
  let oddsPayload:any;
  try{oddsPayload=await apiFootball("/odds?fixture="+encodeURIComponent(String(fixture.fixture.id)));oddsChecked++;}
  catch(_){oddsErrors++;continue;}
  for(const oddsFixture of oddsPayload.response||[]){
   const updatedAt=String(oddsFixture.update??"").trim();
   const updatedMs=Date.parse(updatedAt);
   if(!updatedAt||!Number.isFinite(updatedMs)){missingUpdateTimestamps++;continue;}
   if(updatedMs>capturedMs){futureUpdates++;continue;}
   if(capturedMs-updatedMs>6*60*60*1000){staleUpdates++;continue;}
   for(const bookmaker of oddsFixture.bookmakers||[]){
    const bookmakerName=String(bookmaker.name||"").trim();
    if(!bookmakerName)continue;
    bookmakersSeen.add(bookmakerName);
    for(const bet of bookmaker.bets||[]){
     for(const value of bet.values||[]){
      const mapped=apiFootballSelection(bet,value),odd=Number(value.odd);
      if(value.suspended===true){suspendedQuotes++;continue;}
      if(!mapped||!Number.isFinite(odd)||odd<=1)continue;
      const ownerId=match.owner_id||match.user_id;
      if(!ownerId)continue;
      rows.push({
       owner_id:ownerId,match_id:match.id,provider:"API-Football",provider_fixture_id:String(fixture.fixture.id),
       bookmaker:bookmakerName,sport:"soccer",market_group_id:String(bet.id||bet.name),market_id:String(bet.id||bet.name),
       market_name:String(bet.name||"Unknown"),selection_id:String(value.value||"")+"|"+String(value.handicap||""),
       selection_label:value.value??null,selection_side:value.value??null,selection_line:value.handicap??null,
       selection_handicap:value.handicap??null,odds:odd,suspended:false,phase:"prematch",
       price_timestamp:updatedAt,provider_polled_at:captured,captured_at:captured,
       raw_quote:{fixture_id:fixture.fixture.id,bookmaker,bet,value},mapped_market:mapped.market,mapped_selection:mapped.selection
      });
      acceptedBookmakers.add(bookmakerName);
     }
    }
   }
  }
 }
 for(let i=0;i<rows.length;i+=250){
  await db("provider_odds?on_conflict=provider,provider_fixture_id,bookmaker,market_group_id,market_id,selection_id","POST",rows.slice(i,i+250),"resolution=merge-duplicates,return=minimal");
 }
 return {ok:true,provider:"API-Football",date:day,fixture_requests:1,fixtures_found:fixtures.length,app_matches:matches.length,matched_fixtures:matched.length,odds_requests:oddsChecked,odds_errors:oddsErrors,bookmaker_policy:"any named bookmaker",bookmakers_seen:[...bookmakersSeen].sort(),accepted_bookmakers:[...acceptedBookmakers].sort(),quotes_saved:rows.length,missing_update_timestamps:missingUpdateTimestamps,stale_updates:staleUpdates,future_updates:futureUpdates,suspended_quotes:suspendedQuotes,unmatched_matches:matches.filter(m=>!matched.some(x=>x.match.id===m.id)).map(m=>({home:m.home_team,away:m.away_team,kickoff:m.kickoff_at})),note:rows.length?"Imported real fresh pre-match prices from all named bookmakers returned by API-Football.":"API-Football returned no usable fresh named-bookmaker quotes; missing/stale/suspended prices were rejected and no synthetic odds were created."};
}

async function oddsPapi(path:string){
 if(!ODDSPAPI_KEY)throw new Error("ODDSPAPI_API_KEY is not configured.");
 const url=new URL(ODDSPAPI_BASE+path);
 url.searchParams.set("apiKey",ODDSPAPI_KEY);
 const response=await fetch(url.toString(),{signal:AbortSignal.timeout(30000)});
 const payload=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error("OddsPapi HTTP "+response.status+": "+String(payload?.message||payload?.error||"provider request failed").slice(0,300));
 return payload;
}
function oddsPapiSelection(market:any,outcomeName:string):{market:string;selection:string}|null{
 const type=norm(market?.marketType),name=norm(market?.marketName),outcome=norm(outcomeName);
 if(type==="1x2"||name.includes("full time result")||name==="match winner"){
  const selection=["1","home","home win"].includes(outcome)?"1":["x","draw"].includes(outcome)?"X":["2","away","away win"].includes(outcome)?"2":null;
  return selection?{market:"1X2",selection}:null;
 }
 if(type.includes("double")||name.includes("double chance")){
  const selection=["1x","home or draw","home draw"].includes(outcome)?"1X":["x2","draw or away","draw away"].includes(outcome)?"X2":["12","home or away","home away"].includes(outcome)?"12":null;
  return selection?{market:"DOUBLE_CHANCE",selection}:null;
 }
 if(name.includes("both teams to score")||name==="btts"){
  return ["yes","both teams to score yes"].includes(outcome)?{market:"GOALS",selection:"BTTS_YES"}:["no","both teams to score no"].includes(outcome)?{market:"GOALS",selection:"BTTS_NO"}:null;
 }
 if((type==="totals"||name.includes("over under"))&&!name.includes("both teams")){
  const line=String(market?.handicap??"").replace(",",".");
  const direction=outcome.startsWith("over")?"OVER":outcome.startsWith("under")?"UNDER":null;
  return direction&&["1.5","2.5","3.5"].includes(line)?{market:"GOALS",selection:direction+"_"+line}:null;
 }
 return null;
}
async function syncOddsPapi(day:string,matches:any[]){
 const [tournamentPayload,marketPayload]=await Promise.all([
  oddsPapi("/tournaments?sportId=10&language=en"),
  oddsPapi("/markets?language=en")
 ]);
 const tournaments=Array.isArray(tournamentPayload)?tournamentPayload:Array.isArray(tournamentPayload?.data)?tournamentPayload.data:[];
 const markets=Array.isArray(marketPayload)?marketPayload:Array.isArray(marketPayload?.data)?marketPayload.data:[];
 const eligibleTournaments=tournaments.filter((t:any)=>isGeographicEuropeCountry(String(t.categoryName||""))&&isEligibleDomesticSeniorLeague(String(t.categoryName||""),String(t.tournamentName||""))&&Number(t.futureFixtures||0)+Number(t.upcomingFixtures||0)+Number(t.liveFixtures||0)>0);
 const tournamentIds=eligibleTournaments.map((t:any)=>Number(t.tournamentId)).filter((id:number)=>Number.isFinite(id)&&id>0);
 if(!tournamentIds.length)return {ok:true,provider:"OddsPapi",date:day,tournaments_checked:0,fixtures_found:0,app_matches:matches.length,matched_fixtures:0,quotes_saved:0,note:"No active European domestic senior tournaments returned by OddsPapi."};
 const oddsPayload=await oddsPapi("/odds-by-tournaments?tournamentIds="+encodeURIComponent(tournamentIds.join(","))+"&bookmakers=bwin.be&language=en&verbosity=3&oddsFormat=decimal");
 const fixtures=Array.isArray(oddsPayload)?oddsPayload:Array.isArray(oddsPayload?.data)?oddsPayload.data:Array.isArray(oddsPayload?.response)?oddsPayload.response:[];
 const aliases:Record<string,string>={"bayern munchen":"bayern munich","cologne":"koln","fc cologne":"koln","estac troyes":"troyes","le havre ac":"le havre","athletic bilbao":"athletic"};
 const teamKey=(value:any)=>{const key=norm(value).replace(/\b(fc|cf|sc|ac|afc|club)\b/g," ").replace(/\s+/g," ").trim().replace(/^\d+\s*/,"");return aliases[key]||key;};
 const marketById=new Map(markets.filter((m:any)=>Number(m.sportId)===10).map((m:any)=>[String(m.marketId),m]));
 const matched:any[]=[],used=new Set<string>();
 for(const match of matches){
  const home=teamKey(match.home_team),away=teamKey(match.away_team),kickoff=Date.parse(match.kickoff_at||"");
  if(!home||!away||!Number.isFinite(kickoff))continue;
  let best:any=null,bestDelta=Infinity;
  for(const fixture of fixtures){
   const id=String(fixture.fixtureId||"");
   if(!id||used.has(id)||home!==teamKey(fixture.participant1Name)||away!==teamKey(fixture.participant2Name))continue;
   const appCountry=norm(match.country),apiCountry=norm(fixture.categoryName);
   if(appCountry&&apiCountry&&appCountry!==apiCountry)continue;
   const start=Date.parse(fixture.startTime||"");
   const delta=Math.abs(start-kickoff);
   if(!Number.isFinite(start)||delta>4*60*60*1000)continue;
   if(delta<bestDelta){best=fixture;bestDelta=delta;}
  }
  if(best){used.add(String(best.fixtureId));matched.push({match,fixture:best});}
 }
 const captured=new Date().toISOString(),rows:any[]=[],bookmakersSeen=new Set<string>();
 for(const pair of matched){
  const {match,fixture}=pair,bookmaker=fixture.bookmakerOdds?.["bwin.be"];
  if(!bookmaker||bookmaker.bookmakerIsActive!==true||bookmaker.suspended===true)continue;
  for(const [marketId,marketData] of Object.entries(bookmaker.markets||{}) as [string,any][]){
   const meta=marketById.get(String(marketId)) as any;
   if(!meta||meta.playerProp===true||marketData?.marketActive===false)continue;
   for(const [outcomeId,outcomeData] of Object.entries(marketData.outcomes||{}) as [string,any][]){
    const outcomeMeta=(meta.outcomes||[]).find((item:any)=>String(item.outcomeId)===String(outcomeId));
    const outcomeName=String(outcomeMeta?.outcomeName||outcomeData?.outcomeName||"");
    const mapped=oddsPapiSelection(meta,outcomeName);
    const player=outcomeData?.players?.["0"]||outcomeData?.players?.[0]||null;
    const odd=Number(player?.price);
    if(!mapped||!player||player.active!==true||!Number.isFinite(odd)||odd<=1)continue;
    const ownerId=match.owner_id||match.user_id;
    if(!ownerId)continue;
    bookmakersSeen.add("Bwin Belgium");
    rows.push({
     owner_id:ownerId,match_id:match.id,provider:"OddsPapi",provider_fixture_id:String(fixture.fixtureId),
     bookmaker:"Bwin Belgium",sport:"soccer",market_group_id:String(marketId),market_id:String(marketId),
     market_name:String(meta.marketName||"Unknown"),selection_id:String(outcomeId),selection_label:outcomeName,selection_side:outcomeName,
     selection_line:meta.handicap??null,selection_handicap:meta.handicap??null,odds:odd,suspended:false,phase:"prematch",
     price_timestamp:player.bookmakerChangedAt||player.changedAt||fixture.updatedAt||captured,provider_polled_at:captured,captured_at:captured,
     raw_quote:{fixtureId:fixture.fixtureId,fixturePath:bookmaker.fixturePath,bookmaker,market:meta,marketData,outcome:outcomeMeta,player},
     mapped_market:mapped.market,mapped_selection:mapped.selection
    });
   }
  }
 }
 for(let i=0;i<rows.length;i+=250){
  await db("provider_odds?on_conflict=provider,provider_fixture_id,bookmaker,market_group_id,market_id,selection_id","POST",rows.slice(i,i+250),"resolution=merge-duplicates,return=minimal");
 }
 return {ok:true,provider:"OddsPapi",date:day,bookmaker:"Bwin Belgium",tournaments_checked:eligibleTournaments.length,fixtures_found:fixtures.length,app_matches:matches.length,matched_fixtures:matched.length,quotes_saved:rows.length,bookmakers_seen:[...bookmakersSeen],unmatched_matches:matches.filter(m=>!matched.some(x=>x.match.id===m.id)).map(m=>({home:m.home_team,away:m.away_team,kickoff:m.kickoff_at})),request_count:3,monthly_free_tier_budget_note:"Three API requests per sync; scheduled twice daily to stay within the 250-request free allowance."};
}

Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:CORS});
 if(req.method==="GET")return json({ok:true,service:"Moneyball odds sync",primary_provider:MOVI_KEY?"MoviOdds":API_FOOTBALL_KEY?"API-Football (all bookmakers)":ODDSPAPI_KEY?"OddsPapi fallback (Bwin Belgium)":"none",movi_key_configured:!!MOVI_KEY,api_football_key_configured:!!API_FOOTBALL_KEY,oddspapi_key_configured:!!ODDSPAPI_KEY,mode:"provider fallback diagnostics enabled",note:"API-Football is preferred when MoviOdds is not configured; OddsPapi is fallback-only. No odds are fabricated."});
 if(req.method!=="POST")return json({error:"POST required"},405);
 try{
  if(!(await authorized(req.headers.get("x-cron-token")||"")))return json({error:"Unauthorized"},401);
  const body=await req.json().catch(()=>({}));
  if(shouldSkipMoviOddsSync(MOVI_KEY)&&API_FOOTBALL_KEY&&body.mode==="diagnostic"){
   const day=String(body.date||new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()));
   const [status,bookmakers,fixturePayload]=await Promise.all([
    apiFootball("/status"),
    apiFootball("/odds/bookmakers?search=Bwin"),
    apiFootball("/fixtures?date="+encodeURIComponent(day)+"&timezone=Europe/Brussels")
   ]);
   const appMatches=await db("matches?select=id,home_team,away_team,kickoff_at,kickoff_date,competition,country&kickoff_date=eq."+encodeURIComponent(day)+"&order=kickoff_at.asc");
   const fixtureSamples=(fixturePayload.response||[]).map((x:any)=>({fixture_id:x.fixture?.id,date:x.fixture?.date,home:x.teams?.home?.name,away:x.teams?.away?.name,country:x.league?.country,league:x.league?.name}));
   const bookmakerNames=(bookmakers.response||[]).map((x:any)=>({id:x.id,name:x.name}));
   return json({ok:true,mode:"diagnostic",provider:"API-Football",date:day,key_configured:true,requests:status.response?.requests?{current:status.response.requests.current,daily_limit:status.response.requests.limit_day}:null,bwin_bookmakers:bookmakerNames,app_matches:appMatches,fixtures_found:fixtureSamples.length,api_fixtures:fixtureSamples});
  }
  const now=new Date(),defaultDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(now),day=String(body.date||defaultDay);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day))return json({ok:false,error:"Invalid date; expected YYYY-MM-DD."},400);
  const owner=String(body.owner_id||"");
  const ownerFilter=owner?"&owner_id=eq."+encodeURIComponent(owner):"";
  const rawMatches=await db("matches?select=id,owner_id,user_id,home_team,away_team,competition,league,country,gender,kickoff_at,kickoff_date,status&kickoff_date=eq."+encodeURIComponent(day)+"&order=kickoff_at.asc"+ownerFilter);
   const matches=(rawMatches||[]).filter((match:any)=>{
   const gender=String(match.gender??"").toLowerCase();
   return isEligibleDomesticSeniorLeague(match.country,match.competition||match.league)
    && (!gender||gender==="men")
    && !isWomensTeam(match.home_team)&&!isWomensTeam(match.away_team)
    && !isExcludedSeniorTeam(match.home_team)&&!isExcludedSeniorTeam(match.away_team);
  });
  if(shouldSkipMoviOddsSync(MOVI_KEY)){
   if(API_FOOTBALL_KEY)return json(await syncApiFootballOdds(day,matches));
   if(ODDSPAPI_KEY)return json(await syncOddsPapi(day,matches));
   return json({ok:true,skipped:true,reason:"No odds provider key is configured; no odds were changed.",provider_requests:0},200);
  }
  const catalog=await movi("/catalog?sport=soccer");
  const fixtures=Array.isArray(catalog.fixtures)?catalog.fixtures:[];
  const pairs:any[]=[];
  const used=new Set<string>();
  for(const m of matches||[]){
   const h=norm(m.home_team),a=norm(m.away_team),kt=Date.parse(m.kickoff_at||"");
   if(!h||!a||!Number.isFinite(kt))continue;
   let best:any=null,bestScore=Infinity;
   for(const f of fixtures){
    if(used.has(String(f.id)))continue;
    if(norm(f.home)!==h||norm(f.away)!==a)continue;
    const ft=Date.parse(f.kickoff_utc||"");
    const delta=Math.abs(ft-kt);
    if(!Number.isFinite(ft)||delta>6*3600000)continue;
    const score=delta+(norm(m.competition||m.league)===norm(f.league)?0:300000);
    if(score<bestScore){best=f;bestScore=score;}
   }
   if(best){used.add(String(best.id));pairs.push({match:m,fixture:best});}
  }
  const processed:any[]=[];
  let errors=0;
  for(let i=0;i<pairs.length;i+=12){
   const batch=pairs.slice(i,i+12);
   const results=await Promise.all(batch.map(async pair=>{
    try{
     const snap=await movi("/snapshot?fi="+encodeURIComponent(String(pair.fixture.id)));
     return {pair,snap};
    }catch(e){errors++;return {pair,snap:null,error:String(e)}}
   }));
   for(const item of results){
    if(!item.snap||!Array.isArray(item.snap.quotes))continue;
    const {match,fixture}=item.pair;
    const quotes=item.snap.quotes as any[];
    const rows=quotes.filter(q=>!q.suspended&&Number(q.odds_dec)>1&&Number.isFinite(Number(q.odds_dec))).map(q=>{
     const mapped=selectionFor(q,match.home_team,match.away_team);
     return {owner_id:match.owner_id||match.user_id,match_id:match.id,provider:"MoviOdds",provider_fixture_id:String(fixture.id),bookmaker:"bet365",sport:"soccer",market_group_id:String(q.group_id||""),market_id:String(q.market_id||""),market_name:String(q.group_name||"Unknown"),selection_id:String(q.sel_id||""),selection_label:q.label??null,selection_side:q.side??null,selection_line:q.line??null,selection_handicap:q.handicap??null,odds:Number(q.odds_dec),suspended:!!q.suspended,phase:String(q.phase|| (fixture.in_play?"inplay":"prematch")),price_timestamp:q.ts||null,provider_polled_at:item.snap.polled_at||item.snap.server_time||null,captured_at:new Date().toISOString(),raw_quote:q,mapped_market:mapped?.market??null,mapped_selection:mapped?.selection??null};
    }).filter(r=>r.owner_id&&r.selection_id&&r.market_group_id);
    for(let j=0;j<rows.length;j+=250){
     await db("provider_odds?on_conflict=provider,provider_fixture_id,bookmaker,market_group_id,market_id,selection_id","POST",rows.slice(j,j+250),"resolution=merge-duplicates,return=minimal");
    }
    processed.push({match_id:match.id,provider_fixture_id:String(fixture.id),quotes:rows.length,home:fixture.home,away:fixture.away});
   }
  }
  return json({ok:true,provider:"MoviOdds",bookmaker:"bet365",catalog_count:fixtures.length,app_matches:matches.length,matched_fixtures:pairs.length,snapshots_ok:processed.length,quotes_saved:processed.reduce((n,x)=>n+x.quotes,0),snapshot_errors:errors,processed,server_time:catalog.server_time||new Date().toISOString(),note:"Coverage is limited to fixtures found in both catalogs and markets currently priced by bet365."});
 }catch(e){return json({ok:false,error:String(e)},500)}
});