import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, RefreshCw, Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { cancelD1Coupon, fetchD1Health, runD1ResultsSync, type D1ResultsSyncSummary } from "@/lib/d1-api";
import { d1CouponPageDataQuery } from "@/lib/queries";
import { isActivePredictionVersion, isCouponCandidate, isKickoffToday, hasFreshConfirmedOdds, hasMinimumCouponExpectedValue } from "@/lib/domain";
import { fmtMoney, fmtOdds, fmtPct, matchLabel } from "@/lib/format";
import { formatCouponSelection, getCouponDisplayTotals, parseCouponCurrentOddsEvidence } from "@/lib/coupon-display";
import type { Prediction } from "@/lib/types";
import { useAction } from "@/lib/use-action";
import { filterCouponsByBrusselsDay, getBrusselsYesterdayKey, normalizeCouponNavigationSearch, type CouponDateFilter } from "@/lib/coupon-date-filter";
import { brusselsDayKey } from "@/lib/time";
import { couponMatchesExactGroup, type CouponAnalyticsGroup } from "@/lib/coupon-analytics";
export const Route=createFileRoute("/_authenticated/kupony")({
 validateSearch:(search:Record<string,unknown>)=>normalizeCouponNavigationSearch(search),
 head:()=>({meta:[{title:"Kupony — MONEYBALL GLOBAL 2.0"}]}),
 // Coupon data loads inside React Query so a temporary D1/API failure
 // renders an inline retry state instead of the global route error screen.
 pendingComponent:PageLoader,component:Kupony
});
function isActiveCouponStatus(v:string){return ["pending","open","in_play"].includes(String(v??"").trim().toLowerCase().replace(/[ -]+/g,"_"));}
function statusLabel(v:string){return isActiveCouponStatus(v)?"W grze":({won:"Wygrany",lost:"Przegrany",void:"Zwrot",cancelled:"Anulowany"} as Record<string,string>)[v]??v;}
function couponTypeLabel(value:unknown){const type=String(value??"").trim().toUpperCase();return ["MAIN","MEGA","EXTRA","JACKPOT","TEST"].includes(type)?type:"INNE";}
function couponMarketLabel(value:unknown){
 const market=String(value??"").trim().toUpperCase();
 if(market==="1X2")return "Wynik meczu · 1X2";
 if(market==="DOUBLE_CHANCE"||market==="DC")return "Podwójna szansa";
 if(market==="GOALS")return "Gole / BTTS";
 return market||"Rynek nieokreślony";
}
function couponSelection(market:unknown,selection:unknown){
 return formatCouponSelection(market,selection);
}
function predictionCoverage(value:unknown):Record<string,unknown>{
 return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
}
function Kupony(){
 const routeSearch=Route.useSearch();
 const client=useQueryClient(),query=useQuery({...d1CouponPageDataQuery(),staleTime:20_000,refetchOnWindowFocus:true,refetchOnReconnect:true,refetchInterval:60_000});
 const matches=query.data?.matches??[],predictions=query.data?.predictions??[],coupons=query.data?.coupons??[],legs=query.data?.legs??[],results=query.data?.results??[];
 const matchById=useMemo(()=>new Map(matches.map(m=>[m.id,m])),[matches]);
 const predictionById=useMemo(()=>new Map(predictions.map(p=>[p.id,p])),[predictions]);
 const resultByMatchId=useMemo(()=>new Map(results.map(r=>[r.match_id,r])),[results]);
 const [couponFilter,setCouponFilter]=useState<"all"|"pending"|"settled"|"won"|"lost">("all");
 const [couponDateFilter,setCouponDateFilter]=useState<CouponDateFilter>(routeSearch.couponDate);
 const [couponTypeFilter,setCouponTypeFilter]=useState<"ALL"|CouponAnalyticsGroup>(routeSearch.couponType);
 const now=Date.now();
 const [syncReport,setSyncReport]=useState<D1ResultsSyncSummary|null>(null);
 const autoSyncStarted=useRef(false);
 const didScrollToCouponList=useRef(false);
 useEffect(()=>{
  if(routeSearch.couponType==="ALL"||!query.data||didScrollToCouponList.current)return;
  didScrollToCouponList.current=true;
  document.getElementById("coupon-list")?.scrollIntoView({behavior:"smooth",block:"start"});
 },[query.data,routeSearch.couponType]);
 const showCouponOverview=(filter:typeof couponFilter)=>{
  setCouponFilter(filter);
  setCouponDateFilter("all");
  setCouponTypeFilter("ALL");
  document.getElementById("coupon-list")?.scrollIntoView({behavior:"smooth",block:"start"});
 };
 const invalidateCouponViews=useCallback(async()=>{
  await Promise.all([
   client.invalidateQueries({queryKey:["d1-coupon-page-data"]}),
   client.invalidateQueries({queryKey:["d1-dashboard"]}),
   client.invalidateQueries({queryKey:["live-d1-statistics"]}),
  ]);
 },[client]);
 useEffect(()=>{
  if(autoSyncStarted.current)return;
  autoSyncStarted.current=true;
  // The coupons page defaults to yesterday (Belgium time). When the last
  // automatic run is stale, settle in the background and refresh this page.
  void (async()=>{
   try{
    const health=await fetchD1Health();
    const lastRun=health.automatic_results_sync;
    let lastSummary: Record<string,unknown> = {};
    try{
     const parsed:unknown=JSON.parse(String(lastRun?.summary??"{}"));
     if(parsed&&typeof parsed==="object"&&!Array.isArray(parsed))lastSummary=parsed as Record<string,unknown>;
    }catch{/* Old or incomplete run summaries must trigger the new safe settlement pass. */}
    const hasCurrentSettlementDiagnostics=
     typeof lastSummary["coupon_reconciliation_sweep_examined"]==="number"&&
     typeof lastSummary["coupon_leg_snapshot_settlements"]==="number";
    const lastCompleted=Date.parse(String(lastRun?.completed_at??""));
    const isFresh=hasCurrentSettlementDiagnostics&&Number.isFinite(lastCompleted)&&Date.now()-lastCompleted<20*60_000;
    if(isFresh)return;
    const response=await runD1ResultsSync();
    setSyncReport(response.summary);
    await invalidateCouponViews();
   }catch(error){
    // Keep the saved coupons visible; the manual refresh button remains available.
    console.warn("Automatyczna synchronizacja kuponów nie powiodła się.",error);
   }
  })();
 },[invalidateCouponViews]);
 const refreshResults=useAction(async()=>{
  const response=await runD1ResultsSync();
  setSyncReport(response.summary);
  await invalidateCouponViews();
  return {...response.summary,status:response.status};
 },{
  success:r=>(r.status==="partial"?"Synchronizacja częściowa":r.status==="blocked"?"Synchronizacja zablokowana":"Synchronizacja zakończona")+
   " · potwierdzone wyniki "+(r.verified_results_saved??0)+
   " · rozliczone typy "+(r.predictions_settled??0)+
   " · kupony "+(r.coupons_settled??0),
 });
 const activeMatchIds=new Set(legs.filter(l=>coupons.some(c=>c.id===l.coupon_id&&isActiveCouponStatus(c.status))).map(l=>l.match_id).filter((x):x is string=>!!x));
 const candidates=predictions.filter(p=>isActivePredictionVersion(p.model_version))
  .filter(p=>isCouponCandidate(p,matchById.get(p.match_id),now))
  .filter(p=>isKickoffToday(matchById.get(p.match_id)?.kickoff_at,now))
  .filter(p=>hasFreshConfirmedOdds(p,now))
  .filter(p=>hasMinimumCouponExpectedValue(p))
  .filter(p=>!activeMatchIds.has(p.match_id))
  .sort((a,b)=>Number(b.probability)-Number(a.probability));
 const uniqueByMatch=new Map<string,Prediction>();
 for(const p of candidates){if(!uniqueByMatch.has(p.match_id))uniqueByMatch.set(p.match_id,p);}
 const uniqueCandidates=[...uniqueByMatch.values()];
 const rejectedToday=predictions.filter(p=>isActivePredictionVersion(p.model_version)&&p.verdict==="ODRZUCONY"&&p.settlement_status==="pending"&&isKickoffToday(matchById.get(p.match_id)?.kickoff_at,now)).sort((a,b)=>Number(b.probability??0)-Number(a.probability??0));
 const cancel=useMutation({
  mutationFn:cancelD1Coupon,
  onSuccess:async()=>{toast.success("Kupon anulowany, historia zachowana.");await client.invalidateQueries({queryKey:["d1-coupon-page-data"]});await client.invalidateQueries({queryKey:["d1-dashboard"]});},
  onError:(e:Error)=>toast.error(e.message)
 });
 const open=coupons.filter(c=>isActiveCouponStatus(c.status)),won=coupons.filter(c=>c.status==="won").length,lost=coupons.filter(c=>c.status==="lost").length;
 const settledWon=coupons.filter(c=>c.status==="won");
 const settledLost=coupons.filter(c=>c.status==="lost");
 const grossPaid=settledWon.reduce((sum,c)=>sum+Math.max(0,Number(c.potential_return??0)),0);
 const netWon=settledWon.reduce((sum,c)=>sum+Math.max(0,Number(c.potential_return??0))-Math.max(0,Number(c.stake??5)),0);
 const lostAmount=settledLost.reduce((sum,c)=>sum+Math.max(0,Number(c.stake??5)),0);
 const netBalance=netWon-lostAmount;
 const dateFilterNow=new Date(now);
 const todayKey=brusselsDayKey(dateFilterNow),yesterdayKey=getBrusselsYesterdayKey(dateFilterNow);
 const todayCoupons=filterCouponsByBrusselsDay(coupons,"today",dateFilterNow);
 const yesterdayCoupons=filterCouponsByBrusselsDay(coupons,"yesterday",dateFilterNow);
 const dateFilteredCoupons=filterCouponsByBrusselsDay(coupons,couponDateFilter,dateFilterNow);
 const dateFilteredTypeCoupons=dateFilteredCoupons.filter(c=>couponTypeFilter==="ALL"||couponMatchesExactGroup(c.coupon_type,couponTypeFilter));
 const dateFilteredOpen=dateFilteredTypeCoupons.filter(c=>isActiveCouponStatus(c.status));
 const dateFilteredWon=dateFilteredTypeCoupons.filter(c=>c.status==="won");
 const dateFilteredLost=dateFilteredTypeCoupons.filter(c=>c.status==="lost");
 const dateFilteredSettled=dateFilteredTypeCoupons.filter(c=>["won","lost","void","cancelled"].includes(c.status));
 const countCouponType=(filter:CouponAnalyticsGroup)=>dateFilteredCoupons.filter(c=>couponMatchesExactGroup(c.coupon_type,filter)).length;
 const dateLabel=(key:string)=>{const [,month,day]=key.split("-");return day+"."+month;};
 const listedCoupons=[...dateFilteredTypeCoupons].filter(c=>{
  if(couponFilter==="all")return true;
  if(couponFilter==="pending")return isActiveCouponStatus(c.status);
  if(couponFilter==="won"||couponFilter==="lost")return c.status===couponFilter;
  return ["won","lost","void","cancelled"].includes(c.status);
 }).sort((a,b)=>Number(isActiveCouponStatus(b.status))-Number(isActiveCouponStatus(a.status))||b.created_at.localeCompare(a.created_at));
 return <div>
  <PageHeader eyebrow="Portfel kuponów · automatyczne rozliczenia" title="Kupony" description="Przejrzysty podgląd kuponów MAIN, MEGA i JACKPOT. Każda pozycja zachowuje zatwierdzone typy, zamrożone kursy i historię rozliczenia." actions={<Button size="sm" variant="outline" onClick={()=>refreshResults.mutate({})} disabled={refreshResults.isPending}><RefreshCw className={refreshResults.isPending?"animate-spin":""}/>{refreshResults.isPending?"Rozliczam…":"Rozlicz teraz"}</Button>}/>
  {syncReport&&<section className="surface-card mb-4 p-3" aria-live="polite">
   <div className="font-semibold">Ostatnia synchronizacja wyników</div>
   <div className="mb-2 mt-2 rounded-lg border border-border p-3 text-sm">
    <div className="font-semibold">API-Football Pro · {syncReport.api_football_configured===true?"klucz skonfigurowany":syncReport.api_football_configured===false?"brak klucza":"brak danych o konfiguracji"}</div>
    <div className="mt-1 text-xs text-muted-foreground">Połączenie: {syncReport.api_football_transport==="dedicated_egress"?"dedykowany adres IP":syncReport.api_football_transport==="direct"?"bezpośrednie · współdzielone wyjście Cloudflare":syncReport.api_football_transport??"—"} · HTTP: {syncReport.api_football_http_status??"—"}</div>
    {syncReport.api_football_http_status===429&&<p className="mt-1 text-xs text-warning">API odrzuciło zapytanie limitem 429. Przy bezpośrednim wyjściu Cloudflare możliwy jest limit współdzielonego adresu IP. Wymagany jest dedykowany relay HTTPS; nie ponawiaj skanu wielokrotnie.</p>}
    <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
     <div><span className="text-muted-foreground">Zapytania</span><div className="num font-bold">{syncReport.api_football_requests??"—"}</div></div>
     <div><span className="text-muted-foreground">Pobrane mecze</span><div className="num font-bold">{syncReport.api_football_fixtures_received??"—"}</div></div>
     <div><span className="text-muted-foreground">Potwierdzenia API</span><div className="num font-bold">{syncReport.api_football_confirmations??"—"}</div></div>
     <div><span className="text-muted-foreground">Limit/min pozostały</span><div className="num font-bold">{syncReport.api_football_remaining_per_minute??"—"}</div></div>
    </div>
    {syncReport.api_football_remaining_daily!=null&&<div className="mt-1 text-xs text-muted-foreground">Pozostały dzienny limit API: {syncReport.api_football_remaining_daily}</div>}
   </div>
   <div className="mt-1 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
    <div><span className="text-muted-foreground">Mecze do sprawdzenia</span><div className="num font-bold">{syncReport.due_matches??"—"}</div></div>
    <div><span className="text-muted-foreground">Wyniki potwierdzone</span><div className="num font-bold">{syncReport.verified_results_saved??0}</div></div>
    <div><span className="text-muted-foreground">Typy rozliczone</span><div className="num font-bold">{syncReport.predictions_settled??0}</div></div>
    <div><span className="text-muted-foreground">Kupony rozliczone</span><div className="num font-bold">{syncReport.coupons_settled??0}</div></div>
   </div>
   <p className="mt-2 text-xs text-muted-foreground">Wynik jest zapisywany po zgodnym potwierdzeniu przez dwa niezależne źródła. Po synchronizacji dane kuponów i portfela odświeżają się automatycznie.</p>
   {(syncReport.coupon_leg_snapshot_settlements??0)>0&&<p className="mt-1 text-xs text-success">Rozliczone nogi z zapisanych typów kuponu: {syncReport.coupon_leg_snapshot_settlements}.</p>}
   {(syncReport.coupon_reconciliation_sweep_settled??0)>0&&<p className="mt-1 text-xs text-success">Kupony uzgodnione z wcześniej zapisanych wyników: {syncReport.coupon_reconciliation_sweep_settled}.</p>}
   {Object.keys(syncReport.unsupported_pending_market_selections??{}).length>0&&<details className="mt-2 text-xs text-warning"><summary className="cursor-pointer">Nierozpoznane formaty typów ({syncReport.unsupported_pending_predictions??0})</summary><ul className="mt-1 list-disc pl-5">{Object.entries(syncReport.unsupported_pending_market_selections??{}).map(([key,count])=><li key={key}>{key}: {count}</li>)}</ul></details>}
   {(syncReport.provider_errors?.length??0)>0&&<p className="mt-1 text-xs text-warning">Uwagi dostawców: {syncReport.provider_errors?.length}. Niepotwierdzone mecze pozostają oczekujące.</p>}
  </section>}
  {query.isError&&<section role="alert" className="surface-card mb-4 border border-destructive/40 p-4">
   <div className="font-semibold text-destructive">Nie udało się pobrać danych kuponów</div>
   <p className="mt-1 text-sm text-muted-foreground">{query.error instanceof Error?query.error.message:"Wystąpił błąd połączenia z MONEYBALL D1."}</p>
   <Button className="mt-3" size="sm" variant="outline" onClick={()=>void query.refetch()} disabled={query.isFetching}>{query.isFetching?"Ponawiam…":"Spróbuj ponownie"}</Button>
  </section>}
  <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
   <button type="button" aria-pressed={couponFilter==="all"&&couponDateFilter==="all"&&couponTypeFilter==="ALL"} aria-label={`Pokaż wszystkie zapisane kupony: ${coupons.length}`} data-active={couponFilter==="all"&&couponDateFilter==="all"&&couponTypeFilter==="ALL" ? "true" : "false"} onClick={()=>showCouponOverview("all")} className="surface-card metric-card group relative flex min-h-32 w-full flex-col overflow-hidden p-4 text-left transition-[border-color,background-color,transform] duration-150 hover:-translate-y-0.5 hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary active:translate-y-0 data-[active=true]:border-primary/60 data-[active=true]:bg-primary/[0.06] sm:p-5">
    <span className="eyebrow leading-snug">Kupony zapisane</span><span className="num mt-3 text-3xl font-semibold leading-none tracking-tight sm:text-[2rem]">{coupons.length}</span><span className="mt-auto flex items-center justify-between gap-2 pt-3 text-[11px] text-muted-foreground group-hover:text-primary"><span>Zobacz wszystkie</span><ChevronRight className="size-4"/></span>
   </button>
   <button type="button" aria-pressed={couponFilter==="pending"&&couponDateFilter==="all"&&couponTypeFilter==="ALL"} aria-label={`Pokaż kupony w grze: ${open.length}`} data-active={couponFilter==="pending"&&couponDateFilter==="all"&&couponTypeFilter==="ALL" ? "true" : "false"} onClick={()=>showCouponOverview("pending")} className="surface-card metric-card group relative flex min-h-32 w-full flex-col overflow-hidden p-4 text-left transition-[border-color,background-color,transform] duration-150 hover:-translate-y-0.5 hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary active:translate-y-0 data-[active=true]:border-primary/60 data-[active=true]:bg-primary/[0.06] sm:p-5">
    <span className="eyebrow leading-snug">W grze</span><span className="num mt-3 text-3xl font-semibold leading-none tracking-tight sm:text-[2rem]">{open.length}</span><span className="mt-auto flex items-center justify-between gap-2 pt-3 text-[11px] text-muted-foreground group-hover:text-primary"><span>Zobacz kupony w grze</span><ChevronRight className="size-4"/></span>
   </button>
   <button type="button" aria-pressed={couponFilter==="won"&&couponDateFilter==="all"&&couponTypeFilter==="ALL"} aria-label={`Pokaż wygrane kupony: ${won}`} data-active={couponFilter==="won"&&couponDateFilter==="all"&&couponTypeFilter==="ALL" ? "true" : "false"} onClick={()=>showCouponOverview("won")} className="surface-card metric-card group relative flex min-h-32 w-full flex-col overflow-hidden p-4 text-left transition-[border-color,background-color,transform] duration-150 hover:-translate-y-0.5 hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary active:translate-y-0 data-[active=true]:border-primary/60 data-[active=true]:bg-primary/[0.06] sm:p-5">
    <span className="eyebrow leading-snug">Wygrane</span><span className="num mt-3 text-3xl font-semibold leading-none tracking-tight sm:text-[2rem]">{won}</span><span className="mt-auto flex items-center justify-between gap-2 pt-3 text-[11px] text-muted-foreground group-hover:text-primary"><span>Zobacz wygrane</span><ChevronRight className="size-4"/></span>
   </button>
   <button type="button" aria-pressed={couponFilter==="lost"&&couponDateFilter==="all"&&couponTypeFilter==="ALL"} aria-label={`Pokaż przegrane kupony: ${lost}`} data-active={couponFilter==="lost"&&couponDateFilter==="all"&&couponTypeFilter==="ALL" ? "true" : "false"} onClick={()=>showCouponOverview("lost")} className="surface-card metric-card group relative flex min-h-32 w-full flex-col overflow-hidden p-4 text-left transition-[border-color,background-color,transform] duration-150 hover:-translate-y-0.5 hover:border-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary active:translate-y-0 data-[active=true]:border-primary/60 data-[active=true]:bg-primary/[0.06] sm:p-5">
    <span className="eyebrow leading-snug">Przegrane</span><span className="num mt-3 text-3xl font-semibold leading-none tracking-tight sm:text-[2rem]">{lost}</span><span className="mt-auto flex items-center justify-between gap-2 pt-3 text-[11px] text-muted-foreground group-hover:text-primary"><span>Zobacz przegrane</span><ChevronRight className="size-4"/></span>
   </button>
  </div>
  <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3"><StatCard label="Wypłaty brutto" value={fmtMoney(grossPaid)}/><StatCard label="Straty ze stawek" value={fmtMoney(lostAmount)}/><StatCard label="Bilans netto" value={fmtMoney(netBalance)}/></div>
  <section className="surface-card mb-5 border border-primary/30 p-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><h2 className="font-bold uppercase">Automatyczny pakiet dzienny</h2><p className="mt-1 text-sm text-muted-foreground">Moneyball sam wybiera i zapisuje kupony po zakończeniu dziennego skanu. Nie musisz uruchamiać generatora.</p></div>
    <Badge variant="outline">3 MAIN · 2 MEGA · 1 JACKPOT</Badge>
   </div>
   <div className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
    <div className="rounded-lg border border-border p-3"><strong>3 × MAIN</strong><div className="text-muted-foreground">Po jednym meczu</div></div>
    <div className="rounded-lg border border-border p-3"><strong>2 × MEGA</strong><div className="text-muted-foreground">Po trzy różne mecze</div></div>
    <div className="rounded-lg border border-border p-3"><strong>1 × JACKPOT</strong><div className="text-muted-foreground">AKO 2,80–3,00</div></div>
   </div>
   <p className="mt-3 text-xs text-muted-foreground">Każdy kupon ma wirtualną stawkę 5 €. System pilnuje braku powtórzonych meczów i nie obniża progów. Automatyczny skan uruchamia się po otwarciu strony „Mecze”, gdy klucz API-Football jest zapisany na tym urządzeniu.</p>
  </section>
  <section className="mb-5">
   <h2 className="mb-2 font-bold uppercase">Zatwierdzone typy — priorytet</h2>
   <p className="mb-3 text-sm text-muted-foreground">Najpierw pokazujemy wyłącznie typy zatwierdzone do kuponu, z aktualnym i potwierdzonym kursem.</p>
   {uniqueCandidates.length===0?<div className="surface-card p-4 text-sm text-muted-foreground">Brak zatwierdzonych typów z aktualnym kursem na dziś. Nie obniżamy kryteriów, aby sztucznie zapełnić listę.</div>:<div className="grid gap-2">
    {uniqueCandidates.map(p=><article key={p.id} className="surface-card border border-primary/30 p-3">
     <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant="success">ZATWIERDZONY</Badge><strong>Kurs {fmtOdds(p.odds)}</strong></div>
     <div className="mt-2 font-semibold">{matchLabel(matchById.get(p.match_id))}</div>
     <div className="mt-1 text-sm">{couponSelection(p.market,p.selection)}</div>
     <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm text-muted-foreground"><span>Prawdopodobieństwo: {fmtPct(p.probability)}</span><span>{String(predictionCoverage(p.data_coverage)["odds_bookmaker"]??"Potwierdzony bukmacher")}</span></div>
    </article>)}
   </div>}
  </section>
  <section className="mb-5">
   <h2 className="mb-2 font-bold uppercase">Niezatwierdzone typy — drugoplanowe</h2>
   <p className="mb-3 text-sm text-muted-foreground">Ta lista jest informacyjna. Żaden z tych typów nie trafia do generatora kuponów.</p>
   {rejectedToday.length===0?<div className="surface-card p-3 text-sm text-muted-foreground">Brak odrzuconych typów na dzisiejsze mecze.</div>:<div className="grid gap-2">
    {rejectedToday.map(p=><article key={p.id} className="surface-card p-3 opacity-80">
     <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant="outline">ODRZUCONY</Badge><span className="text-sm text-muted-foreground">{fmtPct(p.probability)}</span></div>
     <div className="mt-2 font-semibold">{matchLabel(matchById.get(p.match_id))}</div>
     <div className="mt-1 text-sm">{couponSelection(p.market,p.selection)}</div>
     <div className="mt-2 text-xs text-muted-foreground">Powód: {p.rejection_reason||"Typ nie przeszedł wszystkich wymaganych kryteriów."}</div>
    </article>)}
   </div>}
  </section>
  <section id="coupon-list" className="mb-6 scroll-mt-24">
   <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-display text-xl font-bold tracking-wide">Zapisane kupony</h2><p className="mt-1 text-xs text-muted-foreground">Kupony według dnia utworzenia · czas belgijski.</p></div></div>
   <div className="mb-2 flex flex-wrap gap-2">
    <Button size="sm" variant={couponDateFilter==="yesterday"?"default":"outline"} onClick={()=>setCouponDateFilter("yesterday")}>Wczoraj · {dateLabel(yesterdayKey)} · {yesterdayCoupons.length}</Button>
    <Button size="sm" variant={couponDateFilter==="today"?"default":"outline"} onClick={()=>setCouponDateFilter("today")}>Dzisiaj · {dateLabel(todayKey)} · {todayCoupons.length}</Button>
    <Button size="sm" variant={couponDateFilter==="all"?"default":"outline"} onClick={()=>setCouponDateFilter("all")}>Wszystkie dni · {coupons.length}</Button>
   </div>
   <div className="mb-3">
    <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Rodzaj kuponu</div>
    <div className="flex flex-wrap gap-2">
     <Button size="sm" variant={couponTypeFilter==="ALL"?"default":"outline"} onClick={()=>setCouponTypeFilter("ALL")}>Wszystkie · {dateFilteredCoupons.length}</Button>
     <Button size="sm" variant={couponTypeFilter==="MAIN"?"default":"outline"} onClick={()=>setCouponTypeFilter("MAIN")}>MAIN · {countCouponType("MAIN")}</Button>
     <Button size="sm" variant={couponTypeFilter==="MEGA"?"default":"outline"} onClick={()=>setCouponTypeFilter("MEGA")}>MEGA · {countCouponType("MEGA")}</Button>
     <Button size="sm" variant={couponTypeFilter==="EXTRA"?"default":"outline"} onClick={()=>setCouponTypeFilter("EXTRA")}>EXTRA · {countCouponType("EXTRA")}</Button>
     <Button size="sm" variant={couponTypeFilter==="JACKPOT"?"default":"outline"} onClick={()=>setCouponTypeFilter("JACKPOT")}>JACKPOT · {countCouponType("JACKPOT")}</Button>
     <Button size="sm" variant={couponTypeFilter==="TEST"?"default":"outline"} onClick={()=>setCouponTypeFilter("TEST")}>TEST · {countCouponType("TEST")}</Button>
     <Button size="sm" variant={couponTypeFilter==="OTHER"?"default":"outline"} onClick={()=>setCouponTypeFilter("OTHER")}>INNE · {countCouponType("OTHER")}</Button>
    </div>
   </div>
   <div className="mb-4 flex flex-wrap gap-2">
    <Button size="sm" variant={couponFilter==="all"?"default":"outline"} onClick={()=>setCouponFilter("all")}>Wszystkie · {dateFilteredTypeCoupons.length}</Button>
    <Button size="sm" variant={couponFilter==="pending"?"default":"outline"} onClick={()=>setCouponFilter("pending")}>W grze · {dateFilteredOpen.length}</Button>
    <Button size="sm" variant={couponFilter==="won"?"default":"outline"} onClick={()=>setCouponFilter("won")}>Wygrane · {dateFilteredWon.length}</Button>
    <Button size="sm" variant={couponFilter==="lost"?"default":"outline"} onClick={()=>setCouponFilter("lost")}>Przegrane · {dateFilteredLost.length}</Button>
    <Button size="sm" variant={couponFilter==="settled"?"default":"outline"} onClick={()=>setCouponFilter("settled")}>Rozliczone · {dateFilteredSettled.length}</Button>
   </div>
   {query.isPending?<PageLoader/>:query.isError?<div className="surface-card p-4 text-sm text-destructive">Nie udało się odczytać kuponów z D1. {query.error.message}</div>:coupons.length===0?<EmptyState icon={Ticket} title="Brak kuponów" description="Zatwierdzone typy pojawią się w generatorze po skanie."/>:dateFilteredCoupons.length===0?<div className="surface-card p-5 text-sm text-muted-foreground">{couponDateFilter==="yesterday"?"Nie ma jeszcze kuponów utworzonych wczoraj. Wybierz „Wszystkie dni”, aby zobaczyć pełną historię.":couponDateFilter==="today"?"Nie utworzono jeszcze kuponów dzisiaj. Wybierz „Wszystkie dni”, aby zobaczyć historię.":"Brak kuponów."}</div>:listedCoupons.length===0?<div className="surface-card p-5 text-sm text-muted-foreground">Brak kuponów w wybranym statusie dla tego dnia. Zmień filtr statusu, aby zobaczyć pozostałe pozycje.</div>:<div className="grid gap-3">
    {listedCoupons.map(c=>{
     const couponLegs=legs.filter(l=>l.coupon_id===c.id).sort((a,b)=>a.leg_number-b.leg_number);
     const currentOddsByMatch=new Map(parseCouponCurrentOddsEvidence(c.notes).map(item=>[item.match_id,item]));
     const totals=getCouponDisplayTotals(c,couponLegs.map(l=>({odds:l.odds,prediction_odds:predictionById.get(l.prediction_id)?.odds??null})));
     return <article key={c.id} className="surface-card coupon-ticket-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
       <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
         <strong className="text-base leading-6">{c.name}</strong>
         {totals.combinedOdds!=null
           ?<span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary"><span className="uppercase tracking-[0.12em]">AKO</span><span className="num text-sm">{fmtOdds(totals.combinedOdds)}</span></span>
           :<span className="inline-flex shrink-0 items-center rounded-full border border-warning/25 bg-warning/5 px-2.5 py-1 text-[11px] font-semibold text-warning">AKO niedostępne</span>}
        </div>
       </div>
       <Badge variant={c.status==="won"?"success":c.status==="lost"?"destructive":isActiveCouponStatus(c.status)?"secondary":"outline"}>{statusLabel(c.status)}</Badge>
      </div>
      <div className="mt-1 text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString("pl-BE")} · {couponTypeLabel(c.coupon_type)} · {couponLegs.length} zdarzenia</div>
      <div className="mt-3 grid gap-2">
       {couponLegs.map((l,index)=>{
        const prediction=predictionById.get(l.prediction_id),coverage=predictionCoverage(prediction?.data_coverage);
        const selection=l.pick??prediction?.selection??"—";
        const market=prediction?.market??(l.prediction_type==="DC"?"DOUBLE_CHANCE":l.prediction_type);
        // Prediction.match_id is the authoritative fixture link for legacy legs.
        const matchId=prediction?.match_id??l.match_id??"";
        const currentQuote=currentOddsByMatch.get(matchId);
        const price=l.odds??prediction?.odds??null;
        const locked=Boolean(currentQuote)||coverage["odds_locked"]===true;
        const matchResult=resultByMatchId.get(matchId);
        const hasScore=matchResult?.home_score!=null&&matchResult?.away_score!=null;
        return <div key={l.id} className="coupon-leg-card rounded-xl border border-border/80 p-3 sm:p-4">
         <div className="flex items-center justify-between gap-2"><span className="eyebrow">ZDARZENIE {index+1}</span>{locked&&<Badge variant="success">{currentQuote?"KURS PRZY ZAPISIE":"KURS HISTORYCZNY"}</Badge>}</div>
         <div className="mt-1 font-semibold">{matchLabel(matchById.get(matchId))}</div>
         <div className="mt-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
           <span className="eyebrow text-primary">Rynek</span>
           <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">{couponMarketLabel(market)}</span>
          </div>
          <div className="mt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Wybrany typ</div>
          <div className="mt-1 text-base font-bold leading-snug text-foreground sm:text-lg">{couponSelection(market,selection)}</div>
         </div>
         <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm"><span>Kurs kuponu <strong>{fmtOdds(price)}</strong></span><span className="text-muted-foreground">{currentQuote?currentQuote.bookmaker+" · "+currentQuote.provider:String(coverage["odds_bookmaker"]??"Kurs źródłowy zapisany w typie")}</span></div>
         {currentQuote&&<div className="mt-1 text-xs text-muted-foreground">Kurs przy zapisie: {fmtOdds(currentQuote.odds)} · pobrano {new Date(currentQuote.captured_at).toLocaleString("pl-BE",{timeZone:"Europe/Brussels"})}. Kurs w prognozie (historyczny): {fmtOdds(prediction?.odds??null)}.</div>}
         <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs">
          <span className={hasScore&&matchResult?.verified?"font-semibold text-success": "text-muted-foreground"}>{hasScore?("Wynik: "+matchResult!.home_score+":"+matchResult!.away_score+" · "+(matchResult!.verified?"potwierdzony":"niepotwierdzony")):"Wynik: oczekuje na potwierdzenie"}</span>
          <span className="text-muted-foreground">Rozliczenie typu: {statusLabel(l.status)}</span>
         </div>
        </div>;
       })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3 sm:grid-cols-3">
       <div><div className="eyebrow">Stawka</div><div className="num text-lg font-bold">{fmtMoney(totals.stake)}</div></div>
       <div><div className="eyebrow">Kurs AKO</div><div className="num text-lg font-bold">{fmtOdds(totals.combinedOdds)}</div></div>
       <div><div className="eyebrow">Zwrot brutto</div><div className="num text-lg font-bold">{fmtMoney(totals.grossReturn)}</div></div>
      </div>
      {totals.netProfit!=null&&<div className="mt-1 text-xs text-muted-foreground">Zysk netto po odjęciu stawki: <strong className="text-foreground">{fmtMoney(totals.netProfit)}</strong>.</div>}
      {c.status==="won"&&<div className="mt-2 rounded-md border border-border p-2 text-sm"><div>Wypłata brutto: <strong>{fmtMoney(c.potential_return)}</strong></div><div>Zysk netto: <strong>{fmtMoney(Number(c.potential_return??0)-Number(c.stake??5))}</strong></div></div>}
      {c.status==="lost"&&<div className="mt-2 rounded-md border border-border p-2 text-sm">Strata kuponu: <strong>{fmtMoney(-Number(c.stake??5))}</strong></div>}
      {c.status==="void"&&<div className="mt-2 rounded-md border border-border p-2 text-sm">Zwrot stawki: <strong>{fmtMoney(c.stake??5)}</strong> · wynik netto 0,00 €</div>}
      {totals.combinedOdds==null&&<div className="mt-2 text-xs text-warning">Brak pełnego zestawu zapisanych kursów — nie wyświetlam sztucznego kursu 0,00.</div>}
      {isActiveCouponStatus(c.status)&&<Button className="mt-3" size="sm" variant="outline" onClick={()=>cancel.mutate(c.id)} disabled={cancel.isPending}><Trash2/> Anuluj i zwróć stawkę</Button>}
     </article>;
    })}
   </div>}
  </section>
 </div>;
}
