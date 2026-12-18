import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader } from "@/components/app/ui-bits";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { cancelD1Coupon, cleanD1CouponHistory, fetchD1Health, runD1ResultsSync } from "@/lib/d1-api";
import { d1CouponPageDataQuery } from "@/lib/queries";
import { fmtOdds, matchLabel } from "@/lib/format";
import { formatCouponSelection, getCouponDisplayTotals, parseCouponCurrentOddsEvidence } from "@/lib/coupon-display";
import { useAction } from "@/lib/use-action";
import { normalizeCouponNavigationSearch } from "@/lib/coupon-date-filter";
import { getCouponHistoryCleanupPreview, isCouponInCleanHistory } from "@/lib/coupon-history-policy";
export const Route=createFileRoute("/_authenticated/kupony")({
 validateSearch:(search:Record<string,unknown>)=>normalizeCouponNavigationSearch(search),
 head:()=>({meta:[{title:"Kupony — MONEYBALL GLOBAL 2.0"}]}),
 // Coupon data loads inside React Query so a temporary D1/API failure
 // renders an inline retry state instead of the global route error screen.
 pendingComponent:PageLoader,component:Kupony
});
function isActiveCouponStatus(v:string){return ["pending","open","in_play"].includes(String(v??"").trim().toLowerCase().replace(/[ -]+/g,"_"));}
function statusLabel(v:string){return isActiveCouponStatus(v)?"W grze":({won:"Wygrany",lost:"Przegrany",void:"Zwrot",cancelled:"Anulowany"} as Record<string,string>)[v]??v;}
function couponTypeLabel(value:unknown){const type=String(value??"").trim().toUpperCase();return ["MAIN","MEGA","JACKPOT","TEST"].includes(type)?type:"—";}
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
 const matches=query.data?.matches??[],predictions=query.data?.predictions??[],allCoupons=query.data?.coupons??[],legs=query.data?.legs??[],results=query.data?.results??[];
 const coupons=allCoupons.filter(isCouponInCleanHistory);
 const cleanupPreview=getCouponHistoryCleanupPreview(allCoupons);
 const matchById=useMemo(()=>new Map(matches.map(m=>[m.id,m])),[matches]);
 const predictionById=useMemo(()=>new Map(predictions.map(p=>[p.id,p])),[predictions]);
 const resultByMatchId=useMemo(()=>new Map(results.map(r=>[r.match_id,r])),[results]);
const [couponFilter,setCouponFilter]=useState<"all"|"pending"|"settled"|"won"|"lost">("all");
 const [cleanupDialogOpen,setCleanupDialogOpen]=useState(false);
 const autoSyncStarted=useRef(false);
 const showCouponOverview=(filter:typeof couponFilter)=>{
  setCouponFilter(filter);
  document.getElementById("coupon-list")?.scrollIntoView({behavior:"smooth",block:"start"});
 };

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
    import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader } from "@/components/app/ui-bits";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { cancelD1Coupon, cleanD1CouponHistory, fetchD1Health, runD1ResultsSync } from "@/lib/d1-api";
import { d1CouponPageDataQuery } from "@/lib/queries";
import { fmtOdds, matchLabel } from "@/lib/format";
import { formatCouponSelection, getCouponDisplayTotals, parseCouponCurrentOddsEvidence } from "@/lib/coupon-display";
import { useAction } from "@/lib/use-action";
import { normalizeCouponNavigationSearch } from "@/lib/coupon-date-filter";
import { getCouponHistoryCleanupPreview, isCouponInCleanHistory } from "@/lib/coupon-history-policy";
export const Route=createFileRoute("/_authenticated/kupony")({
 validateSearch:(search:Record<string,unknown>)=>normalizeCouponNavigationSearch(search),
 head:()=>({meta:[{title:"Kupony — MONEYBALL GLOBAL 2.0"}]}),
 // Coupon data loads inside React Query so a temporary D1/API failure
 // renders an inline retry state instead of the global route error screen.
 pendingComponent:PageLoader,component:Kupony
});
function isActiveCouponStatus(v:string){return ["pending","open","in_play"].includes(String(v??"").trim().toLowerCase().replace(/[ -]+/g,"_"));}
function statusLabel(v:string){return isActiveCouponStatus(v)?"W grze":({won:"Wygrany",lost:"Przegrany",void:"Zwrot",cancelled:"Anulowany"} as Record<string,string>)[v]??v;}
function couponTypeLabel(value:unknown){const type=String(value??"").trim().toUpperCase();return ["MAIN","MEGA","JACKPOT","TEST"].includes(type)?type:"—";}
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
 const matches=query.data?.matches??[],predictions=query.data?.predictions??[],allCoupons=query.data?.coupons??[],legs=query.data?.legs??[],results=query.data?.results??[];
 const coupons=allCoupons.filter(isCouponInCleanHistory);
 const cleanupPreview=getCouponHistoryCleanupPreview(allCoupons);
 const matchById=useMemo(()=>new Map(matches.map(m=>[m.id,m])),[matches]);
 const predictionById=useMemo(()=>new Map(predictions.map(p=>[p.id,p])),[predictions]);
 const resultByMatchId=useMemo(()=>new Map(results.map(r=>[r.match_id,r])),[results]);
const [couponFilter,setCouponFilter]=useState<"all"|"pending"|"settled"|"won"|"lost">("all");
 const [cleanupDialogOpen,setCleanupDialogOpen]=useState(false);
 const autoSyncStarted=useRef(false);
 const showCouponOverview=(filter:typeof couponFilter)=>{
  setCouponFilter(filter);
  document.getElementById("coupon-list")?.scrollIntoView({behavior:"smooth",block:"start"});
 };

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
    await runD1ResultsSync();
    
    await invalidateCouponViews();
   }catch(error){
    // Keep the saved coupons visible; the manual refresh button remains available.
    console.warn("Automatyczna synchronizacja kuponów nie powiodła się.",error);
   }
  })();
 },[invalidateCouponViews]);
 const refreshResults=useAction(async()=>{
  const response=await runD1ResultsSync();
  
  await invalidateCouponViews();
  return {...response.summary,status:response.status};
 },{
  success:r=>(r.status==="partial"?"Synchronizacja częściowa":r.status==="blocked"?"Synchronizacja zablokowana":"Synchronizacja zakończona")+
   " · potwierdzone wyniki "+(r.verified_results_saved??0)+
   " · rozliczone typy "+(r.predictions_settled??0)+
   " · kupony "+(r.coupons_settled??0),
 });
const cancel=useMutation({
  mutationFn:cancelD1Coupon,
  onSuccess:async()=>{toast.success("Kupon anulowany, historia zachowana.");await invalidateCouponViews();},
  onError:(e:Error)=>toast.error(e.message)
 });
 const cleanupHistory=useAction(async()=>cleanD1CouponHistory(),{
  success:r=>`Historia wyczyszczona: ${r.deleted_coupons} kuponów. Portfel i kwoty transakcji zachowane.`,
  onDone:()=>setCleanupDialogOpen(false),
 });
 const dateFilteredOpen=coupons.filter(c=>isActiveCouponStatus(c.status));
 const dateFilteredWon=coupons.filter(c=>c.status==="won");
 const dateFilteredLost=coupons.filter(c=>c.status==="lost");
 const dateFilteredSettled=coupons.filter(c=>["won","lost","void","cancelled"].includes(c.status));
 const listedCoupons=[...coupons].filter(c=>{
  if(couponFilter==="all")return true;
  if(couponFilter==="pending")return isActiveCouponStatus(c.status);
  if(couponFilter==="won"||couponFilter==="lost")return c.status===couponFilter;
  return ["won","lost","void","cancelled"].includes(c.status);
 }).sort((a,b)=>Number(isActiveCouponStatus(b.status))-Number(isActiveCouponStatus(a.status))||b.created_at.localeCompare(a.created_at));
return <div>
  <PageHeader eyebrow="Historia kuponów · czas belgijski" title="Kupony" description="Czysta historia od 17 grudnia 2026 r. · MAIN, MEGA, JACKPOT i TEST." actions={<div className="flex flex-wrap gap-2">
   <AlertDialog open={cleanupDialogOpen} onOpenChange={setCleanupDialogOpen}>
    <AlertDialogTrigger asChild><Button size="sm" variant="destructive" disabled={cleanupHistory.isPending||cleanupPreview.total===0}><Trash2/> {cleanupPreview.total>0?"Wyczyść starą historię":"Historia czysta"}</Button></AlertDialogTrigger>
    <AlertDialogContent>
     <AlertDialogHeader>
      <AlertDialogTitle>Wyczyścić historię kuponów?</AlertDialogTitle>
      <AlertDialogDescription>
       Zostaną usunięte {cleanupPreview.total} kupony: wszystkie utworzone przed 17.12.2026 00:00 czasu belgijskiego oraz wszystkie EXTRA i INNE, niezależnie od daty.
      </AlertDialogDescription>
     </AlertDialogHeader>
     <div className="rounded-lg border border-border p-3 text-sm">
      <div className="flex justify-between gap-3"><span>Utworzone przed 17 grudnia</span><strong>{cleanupPreview.beforeStart}</strong></div>
      <div className="mt-1 flex justify-between gap-3"><span>EXTRA</span><strong>{cleanupPreview.extra}</strong></div>
      <div className="mt-1 flex justify-between gap-3"><span>INNE</span><strong>{cleanupPreview.other}</strong></div>
      <div className="mt-2 border-t border-border pt-2 flex justify-between gap-3"><span>Łącznie do usunięcia (bez duplikatów)</span><strong>{cleanupPreview.total}</strong></div>
     </div>
     <p className="text-xs text-muted-foreground">MAIN, MEGA, JACKPOT i TEST od 17 grudnia pozostaną. Wpisy portfela, stawki, zwroty, kwoty i saldo nie zostaną zmienione — zostanie odłączone tylko techniczne powiązanie wpisu z usuwanym kuponem. Prognozy, mecze i wyniki pozostają nietknięte.</p>
     <AlertDialogFooter>
      <AlertDialogCancel disabled={cleanupHistory.isPending}>Anuluj</AlertDialogCancel>
      <AlertDialogAction disabled={cleanupHistory.isPending||cleanupPreview.total===0} onClick={(event)=>{event.preventDefault();cleanupHistory.mutate();}}>
       {cleanupHistory.isPending?"Czyszczę…":"Tak, usuń starą historię"}
      </AlertDialogAction>
     </AlertDialogFooter>
    </AlertDialogContent>
   </AlertDialog>
   <Button size="sm" variant="outline" onClick={()=>refreshResults.mutate({})} disabled={refreshResults.isPending}><RefreshCw className={refreshResults.isPending?"animate-spin":""}/>{refreshResults.isPending?"Rozliczam…":"Rozlicz teraz"}</Button>
  </div>}/>
  {query.isError&&<section role="alert" className="surface-card mb-4 border border-destructive/40 p-4">
   <div className="font-semibold text-destructive">Nie udało się pobrać danych kuponów</div>
   <p className="mt-1 text-sm text-muted-foreground">{query.error instanceof Error?query.error.message:"Wystąpił błąd połączenia z MONEYBALL D1."}</p>
   <Button className="mt-3" size="sm" variant="outline" onClick={()=>void query.refetch()} disabled={query.isFetching}>{query.isFetching?"Ponawiam…":"Spróbuj ponownie"}</Button>
  </section>}
<section id="coupon-list" className="mb-6 scroll-mt-24">
  <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
   <div><h2 className="font-display text-xl font-bold tracking-wide">Historia zapisanych kuponów</h2><p className="mt-1 text-xs text-muted-foreground">Od 17.12.2026 · czas belgijski. Stare kupony oraz EXTRA i INNE nie są uwzględniane.</p></div>
  </div>
  <div className="mb-4 flex flex-wrap gap-2">
   <Button size="sm" variant={couponFilter==="all"?"default":"outline"} onClick={()=>setCouponFilter("all")}>Wszystkie · {coupons.length}</Button>
   <Button size="sm" variant={couponFilter==="pending"?"default":"outline"} onClick={()=>setCouponFilter("pending")}>W grze · {dateFilteredOpen.length}</Button>
   <Button size="sm" variant={couponFilter==="won"?"default":"outline"} onClick={()=>setCouponFilter("won")}>Wygrane · {dateFilteredWon.length}</Button>
   <Button size="sm" variant={couponFilter==="lost"?"default":"outline"} onClick={()=>setCouponFilter("lost")}>Przegrane · {dateFilteredLost.length}</Button>
   <Button size="sm" variant={couponFilter==="settled"?"default":"outline"} onClick={()=>setCouponFilter("settled")}>Rozliczone · {dateFilteredSettled.length}</Button>
  </div>
    {query.isPending?<PageLoader/>:query.isError?<div className="surface-card p-4 text-sm text-destructive">Nie udało się odczytać kuponów z D1. {query.error.message}</div>:listedCoupons.length===0?<div className="surface-card p-5 text-sm text-muted-foreground">{coupons.length===0?"Brak kuponów od 17 grudnia. Po zakończeniu skanu zapisane kupony MAIN, MEGA i JACKPOT pojawią się tutaj.":"Brak kuponów w wybranym statusie."}</div>:<div className="grid gap-3">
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
