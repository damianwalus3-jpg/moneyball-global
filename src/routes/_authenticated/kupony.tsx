import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { cancelD1Coupon, createD1CouponBatch, fetchD1Health, runD1ResultsSync, type D1ResultsSyncSummary } from "@/lib/d1-api";
import { d1CouponPageDataQuery, d1LatestScanRunQuery } from "@/lib/queries";
import { isActivePredictionVersion, isCouponCandidate, isKickoffToday, hasFreshConfirmedOdds, hasMinimumCouponExpectedValue, buildCouponBatch, buildSingleCouponBatch, buildJackpotCoupon, buildAutomaticCouponPackage, dailyCouponRequestId, JACKPOT_TARGET_ODDS, JACKPOT_MIN_ODDS, JACKPOT_MAX_ODDS } from "@/lib/domain";
import { fmtMoney, fmtOdds, fmtPct, matchLabel } from "@/lib/format";
import { formatCouponSelection, getCouponDisplayTotals } from "@/lib/coupon-display";
import type { Prediction } from "@/lib/types";
import { useAction } from "@/lib/use-action";
import { filterCouponsByBrusselsDay, getBrusselsYesterdayKey, type CouponDateFilter } from "@/lib/coupon-date-filter";
import { brusselsDayKey } from "@/lib/time";
import { couponMatchesExactGroup, type CouponAnalyticsGroup } from "@/lib/coupon-analytics";
export const Route=createFileRoute("/_authenticated/kupony")({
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
 const client=useQueryClient(),query=useQuery({...d1CouponPageDataQuery(),staleTime:20_000,refetchOnWindowFocus:true,refetchOnReconnect:true,refetchInterval:60_000}),scan=useQuery({...d1LatestScanRunQuery(),staleTime:30_000,refetchOnWindowFocus:true,refetchInterval:5*60_000});
 const matches=query.data?.matches??[],predictions=query.data?.predictions??[],coupons=query.data?.coupons??[],legs=query.data?.legs??[],results=query.data?.results??[];
 const matchById=useMemo(()=>new Map(matches.map(m=>[m.id,m])),[matches]);
 const predictionById=useMemo(()=>new Map(predictions.map(p=>[p.id,p])),[predictions]);
 const resultByMatchId=useMemo(()=>new Map(results.map(r=>[r.match_id,r])),[results]);
 const [couponMode,setCouponMode]=useState<"MAIN"|"MEGA"|"JACKPOT">("MEGA"),[preview,setPreview]=useState<Prediction[][]>([]);
 const [couponFilter,setCouponFilter]=useState<"all"|"pending"|"settled">("all");
 const [couponDateFilter,setCouponDateFilter]=useState<CouponDateFilter>("yesterday");
 const [couponTypeFilter,setCouponTypeFilter]=useState<"ALL"|CouponAnalyticsGroup>("ALL");
 const saveRequestId=useRef<string|null>(null);
 const [name,setName]=useState("MONEYBALL"),now=Date.now();
 const [syncReport,setSyncReport]=useState<D1ResultsSyncSummary|null>(null);
 const autoSyncStarted=useRef(false);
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
 const uniqueCandidates=[...uniqueByMatch.values()],coupon=preview[0]??[];
 const rejectedToday=predictions.filter(p=>isActivePredictionVersion(p.model_version)&&p.verdict==="ODRZUCONY"&&p.settlement_status==="pending"&&isKickoffToday(matchById.get(p.match_id)?.kickoff_at,now)).sort((a,b)=>Number(b.probability??0)-Number(a.probability??0));
 const combinedOdds=coupon.reduce((total,p)=>total*Number(p.odds),1),potentialReturn=Math.round(5*combinedOdds*100)/100;
 const save=useMutation({
  mutationFn:()=>{
   const requestId=saveRequestId.current;
   if(!requestId)throw new Error("Wygeneruj podgląd kuponu ponownie przed zapisem.");
   return createD1CouponBatch(preview,{requestId,namePrefix:name.trim()||"MONEYBALL",couponType:couponMode,scanRunId:scan.data?.id??null,stake:5,targetLegs:couponMode==="MAIN"?1:3,notes:couponMode==="JACKPOT"?"AKO target 2.90; actual legs "+(preview[0]?.length??0):null});
  },
  onSuccess:async(r)=>{toast.success("Zapisano "+r.created+" kupon(ów) po 5 €.");saveRequestId.current=null;setPreview([]);await client.invalidateQueries({queryKey:["d1-coupon-page-data"]});await client.invalidateQueries({queryKey:["d1-dashboard"]});await client.invalidateQueries({queryKey:["live-d1-statistics"]});},
  onError:(e:Error)=>toast.error(e.message)
 });
 const saveAutomaticPackage=useMutation({
  mutationFn:async(automaticPackage:{main:Prediction[][];mega:Prediction[][];jackpot:Prediction[]})=>{
   const dateKey=brusselsDayKey(new Date());
   const common={scanRunId:scan.data?.id??null,stake:5 as const};
   // Separate type requests are idempotent per Brussels day. If a network
   // failure interrupts the sequence, retrying safely replays completed groups.
   const main=await createD1CouponBatch(automaticPackage.main,{
    ...common,requestId:dailyCouponRequestId(dateKey,"MAIN"),namePrefix:"MONEYBALL AUTO MAIN",
    couponType:"MAIN",targetLegs:1,notes:"Automatyczny pakiet dzienny · MAIN",
   });
   const mega=await createD1CouponBatch(automaticPackage.mega,{
    ...common,requestId:dailyCouponRequestId(dateKey,"MEGA"),namePrefix:"MONEYBALL AUTO MEGA",
    couponType:"MEGA",targetLegs:3,notes:"Automatyczny pakiet dzienny · MEGA",
   });
   const jackpot=await createD1CouponBatch([automaticPackage.jackpot],{
    ...common,requestId:dailyCouponRequestId(dateKey,"JACKPOT"),namePrefix:"MONEYBALL AUTO JACKPOT",
    couponType:"JACKPOT",targetLegs:3,
    notes:"Automatyczny pakiet dzienny · AKO "+automaticPackage.jackpot.reduce((total,p)=>total*Number(p.odds),1).toFixed(2),
   });
   return {created:main.created+mega.created+jackpot.created,replayed:[main,mega,jackpot].filter((result)=>result.idempotentReplay).length};
  },
  onSuccess:async()=>{
   toast.success("Automatyczny pakiet zapisany: 3 MAIN, 2 MEGA i 1 JACKPOT · stawki łącznie 30 €.");
   await invalidateCouponViews();
  },
  onError:async(error:Error)=>{
   toast.error("Nie udało się dokończyć zapisu pakietu. Ponów próbę — zapisane grupy zostaną odtworzone bez duplikatów. "+error.message);
   await invalidateCouponViews();
  },
 });
 function generateAutomaticPackage(){
  const selected=buildAutomaticCouponPackage(uniqueCandidates);
  if(!selected){
   toast.info("Brak wystarczającej liczby mocnych typów z aktualnymi kursami, aby ułożyć pełny pakiet 3 MAIN + 2 MEGA + 1 JACKPOT. Nie obniżono kryteriów.");
   return;
  }
  saveAutomaticPackage.mutate(selected);
 }
 const cancel=useMutation({
  mutationFn:cancelD1Coupon,
  onSuccess:async()=>{toast.success("Kupon anulowany, historia zachowana.");await client.invalidateQueries({queryKey:["d1-coupon-page-data"]});await client.invalidateQueries({queryKey:["d1-dashboard"]});},
  onError:(e:Error)=>toast.error(e.message)
 });
 function generate(){
  const next = couponMode === "MAIN"
    ? buildSingleCouponBatch(uniqueCandidates,1)
    : couponMode === "MEGA"
      ? buildCouponBatch(uniqueCandidates,1)
      : (()=>{const jackpot=buildJackpotCoupon(uniqueCandidates);return jackpot.length? [jackpot] : [];})();
  saveRequestId.current=next.length?crypto.randomUUID():null;
  setPreview(next);
  if(couponMode==="JACKPOT"&&!next.length)toast.info("Nie znaleziono zestawu świeżych kursów dającego AKO 2,80–3,00. Nie obniżono kryteriów.");
}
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
 const dateFilteredSettled=dateFilteredTypeCoupons.filter(c=>["won","lost","void","cancelled"].includes(c.status));
 const countCouponType=(filter:CouponAnalyticsGroup)=>dateFilteredCoupons.filter(c=>couponMatchesExactGroup(c.coupon_type,filter)).length;
 const dateLabel=(key:string)=>{const [,month,day]=key.split("-");return day+"."+month;};
 const listedCoupons=[...dateFilteredTypeCoupons].filter(c=>couponFilter==="all"||(couponFilter==="pending"?isActiveCouponStatus(c.status):["won","lost","void","cancelled"].includes(c.status))).sort((a,b)=>Number(isActiveCouponStatus(b.status))-Number(isActiveCouponStatus(a.status))||b.created_at.localeCompare(a.created_at));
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
  <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4"><StatCard label="Kupony zapisane" value={coupons.length}/><StatCard label="W grze" value={open.length}/><StatCard label="Wygrane" value={won}/><StatCard label="Przegrane" value={lost}/></div>
  <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3"><StatCard label="Wypłaty brutto" value={fmtMoney(grossPaid)}/><StatCard label="Straty ze stawek" value={fmtMoney(lostAmount)}/><StatCard label="Bilans netto" value={fmtMoney(netBalance)}/></div>
  <section className="surface-card mb-5 border border-primary/30 p-4">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <div><h2 className="font-bold uppercase">Automatyczny pakiet dzienny</h2><p className="mt-1 text-sm text-muted-foreground">Moneyball sam wybiera najlepsze zatwierdzone mecze i zapisuje komplet kuponów.</p></div>
    <Badge variant="outline">6 KUPONÓW · 30 €</Badge>
   </div>
   <div className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
    <div className="rounded-lg border border-border p-3"><strong>3 × MAIN</strong><div className="text-muted-foreground">Po jednym meczu</div></div>
    <div className="rounded-lg border border-border p-3"><strong>2 × MEGA</strong><div className="text-muted-foreground">Po trzy różne mecze</div></div>
    <div className="rounded-lg border border-border p-3"><strong>1 × JACKPOT</strong><div className="text-muted-foreground">AKO 2,80–3,00</div></div>
   </div>
   <div className="mt-3 text-sm text-muted-foreground">Kandydaci spełniający kryteria: <strong className="text-foreground">{uniqueCandidates.length}</strong>. Jeden mecz może wystąpić tylko raz w całym pakiecie. Każdy kupon ma wirtualną stawkę 5 €.</div>
   <Button className="mt-3 w-full sm:w-auto" onClick={generateAutomaticPackage} disabled={saveAutomaticPackage.isPending||uniqueCandidates.length<10}>
    {saveAutomaticPackage.isPending?"Wybieram i zapisuję pakiet…":"Automatycznie wybierz i zapisz 6 kuponów"}
   </Button>
   <p className="mt-2 text-xs text-muted-foreground">Jeśli nie ma kompletu odpowiednio dobrych typów albo Jackpot nie mieści się w wymaganym kursie, pakiet nie zostanie utworzony. To wyłącznie zapis wirtualnych kuponów.</p>
  </section>
  <section className="surface-card mb-5 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold uppercase">Generator ręczny (opcjonalny)</h2><Badge variant="outline">STAŁA STAWKA 5 €</Badge></div>
   <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant={couponMode==="MAIN"?"default":"outline"} onClick={()=>{setCouponMode("MAIN");setPreview([]);saveRequestId.current=null;}}>MAIN · 1 mecz</Button><Button size="sm" variant={couponMode==="MEGA"?"default":"outline"} onClick={()=>{setCouponMode("MEGA");setPreview([]);saveRequestId.current=null;}}>MEGA · 3 mecze</Button><Button size="sm" variant={couponMode==="JACKPOT"?"default":"outline"} onClick={()=>{setCouponMode("JACKPOT");setPreview([]);saveRequestId.current=null;}}>JACKPOT · AKO 2.80–3.00</Button></div>
   <label className="mt-3 block text-xs text-muted-foreground">Nazwa kuponu</label><input value={name} onChange={e=>setName(e.target.value)} className="mt-1 h-9 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm"/>
   <div className="mt-3 text-sm text-muted-foreground">Dostępne zatwierdzone typy z kursem: <strong className="text-foreground">{uniqueCandidates.length}</strong>. Mecze użyte w kuponach pozostających w grze są pomijane.</div>
   <div className="mt-3 flex flex-wrap gap-2"><Button onClick={generate} disabled={uniqueCandidates.length<(couponMode==="MEGA"?3:1)}>Utwórz podgląd</Button><Button variant="outline" onClick={()=>{saveRequestId.current=null;setPreview([]);}} disabled={!preview.length}>Wyczyść</Button></div>
   {preview.length>0&&<div className="mt-4 rounded-xl border border-primary/30 p-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-bold">{couponMode==="MAIN"?"Kupon MAIN":couponMode==="MEGA"?"Kupon MEGA":"Kupon JACKPOT · AKO 2.80–3.00"}</div><Badge variant="outline">{coupon.length} mecz(e)</Badge></div>
    {coupon.map((p,index)=>{
     const coverage=predictionCoverage(p.data_coverage),locked=coverage["odds_locked"]===true;
     return <div key={p.id} className="mt-2 rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2"><span className="eyebrow">ZDARZENIE {index+1}</span>{locked&&<Badge variant="success">KURS ZABLOKOWANY</Badge>}</div>
      <div className="mt-1 font-semibold">{matchLabel(matchById.get(p.match_id))}</div>
      <div className="mt-1 text-sm">{couponSelection(p.market,p.selection)}</div>
      <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm"><span className="text-muted-foreground">Prawdopodobieństwo modelu {fmtPct(p.probability)}</span><strong>Kurs {fmtOdds(p.odds)}</strong></div>
      {typeof coverage["odds_bookmaker"]==="string"&&<div className="mt-1 text-xs text-muted-foreground">Bukmacher: {coverage["odds_bookmaker"]} · cena zapisana jako pierwsza potwierdzona</div>}
     </div>;
    })}
    {couponMode==="JACKPOT"&&<div className="mt-2 text-xs text-muted-foreground">Cel AKO: {JACKPOT_TARGET_ODDS.toFixed(2)} · akceptowany zakres {JACKPOT_MIN_ODDS.toFixed(2)}–{JACKPOT_MAX_ODDS.toFixed(2)}. Liczba meczów dobierana automatycznie.</div>}
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
     <div><div className="eyebrow">Stawka</div><div className="num text-xl font-bold">{fmtMoney(5)}</div></div>
     <div><div className="eyebrow">Kurs łączny</div><div className="num text-xl font-bold">{fmtOdds(combinedOdds)}</div></div>
     <div><div className="eyebrow">Zwrot brutto</div><div className="num text-xl font-bold">{fmtMoney(potentialReturn)}</div></div>
    </div>
    <div className="mt-2 text-sm text-muted-foreground">Szacowany zysk netto: <strong className="text-foreground">{fmtMoney(potentialReturn-5)}</strong>. Zwrot brutto nie jest gwarantowaną wygraną.</div>
    <Button className="mt-3 w-full sm:w-auto" onClick={()=>save.mutate()} disabled={save.isPending}>{save.isPending?"Zapisuję…":"Zapisz kupon i zarejestruj stawkę 5 €"}</Button>
   </div>}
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
  <section className="mb-6">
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
    <Button size="sm" variant={couponFilter==="settled"?"default":"outline"} onClick={()=>setCouponFilter("settled")}>Rozliczone · {dateFilteredSettled.length}</Button>
   </div>
   {query.isPending?<PageLoader/>:query.isError?<div className="surface-card p-4 text-sm text-destructive">Nie udało się odczytać kuponów z D1. {query.error.message}</div>:coupons.length===0?<EmptyState icon={Ticket} title="Brak kuponów" description="Zatwierdzone typy pojawią się w generatorze po skanie."/>:dateFilteredCoupons.length===0?<div className="surface-card p-5 text-sm text-muted-foreground">{couponDateFilter==="yesterday"?"Nie ma jeszcze kuponów utworzonych wczoraj. Wybierz „Wszystkie dni”, aby zobaczyć pełną historię.":couponDateFilter==="today"?"Nie utworzono jeszcze kuponów dzisiaj. Wybierz „Wszystkie dni”, aby zobaczyć historię.":"Brak kuponów."}</div>:listedCoupons.length===0?<div className="surface-card p-5 text-sm text-muted-foreground">Brak kuponów w wybranym statusie dla tego dnia. Zmień filtr statusu, aby zobaczyć pozostałe pozycje.</div>:<div className="grid gap-3">
    {listedCoupons.map(c=>{
     const couponLegs=legs.filter(l=>l.coupon_id===c.id).sort((a,b)=>a.leg_number-b.leg_number);
     const totals=getCouponDisplayTotals(c,couponLegs.map(l=>({odds:l.odds,prediction_odds:predictionById.get(l.prediction_id)?.odds??null})));
     return <article key={c.id} className="surface-card coupon-ticket-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2"><strong className="text-base leading-6">{c.name}</strong><Badge variant={c.status==="won"?"success":c.status==="lost"?"destructive":isActiveCouponStatus(c.status)?"secondary":"outline"}>{statusLabel(c.status)}</Badge></div>
      <div className="mt-1 text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString("pl-BE")} · {couponTypeLabel(c.coupon_type)} · {couponLegs.length} zdarzenia</div>
      <div className="mt-3 grid gap-2">
       {couponLegs.map((l,index)=>{
        const prediction=predictionById.get(l.prediction_id),coverage=predictionCoverage(prediction?.data_coverage);
        const price=l.odds??prediction?.odds??null,locked=coverage["odds_locked"]===true;
        const selection=l.pick??prediction?.selection??"—";
        const market=prediction?.market??(l.prediction_type==="DC"?"DOUBLE_CHANCE":l.prediction_type);
        // Prediction.match_id is the authoritative fixture link for legacy legs.
        const matchId=prediction?.match_id??l.match_id??"";
        const matchResult=resultByMatchId.get(matchId);
        const hasScore=matchResult?.home_score!=null&&matchResult?.away_score!=null;
        return <div key={l.id} className="coupon-leg-card rounded-xl border border-border/80 p-3 sm:p-4">
         <div className="flex items-center justify-between gap-2"><span className="eyebrow">ZDARZENIE {index+1}</span>{locked&&<Badge variant="success">KURS ZABLOKOWANY</Badge>}</div>
         <div className="mt-1 font-semibold">{matchLabel(matchById.get(matchId))}</div>
         <div className="mt-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
           <span className="eyebrow text-primary">Rynek</span>
           <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">{couponMarketLabel(market)}</span>
          </div>
          <div className="mt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Wybrany typ</div>
          <div className="mt-1 text-base font-bold leading-snug text-foreground sm:text-lg">{couponSelection(market,selection)}</div>
         </div>
         <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm"><span>Kurs <strong>{fmtOdds(price)}</strong></span><span className="text-muted-foreground">{String(coverage["odds_bookmaker"]??"Kurs źródłowy zapisany w typie")}</span></div>
         <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs">
          <span className={hasScore&&matchResult?.verified?"font-semibold text-success": "text-muted-foreground"}>{hasScore?("Wynik: "+matchResult!.home_score+":"+matchResult!.away_score+" · "+(matchResult!.verified?"potwierdzony":"niepotwierdzony")):"Wynik: oczekuje na potwierdzenie"}</span>
          <span className="text-muted-foreground">Rozliczenie typu: {statusLabel(l.status)}</span>
         </div>
        </div>;
       })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3 sm:grid-cols-3">
       <div><div className="eyebrow">Stawka</div><div className="num text-lg font-bold">{fmtMoney(totals.stake)}</div></div>
       <div><div className="eyebrow">Kurs łączny</div><div className="num text-lg font-bold">{fmtOdds(totals.combinedOdds)}</div></div>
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
