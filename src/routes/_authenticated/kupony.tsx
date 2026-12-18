import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { cancelD1Coupon, createD1CouponBatch } from "@/lib/d1-api";
import { d1CouponPageDataQuery, d1LatestScanRunQuery } from "@/lib/queries";
import { isActivePredictionVersion, isCouponCandidate, isKickoffToday, hasFreshConfirmedOdds, hasMinimumCouponExpectedValue, buildCouponBatch, buildSingleCouponBatch, buildJackpotCoupon, JACKPOT_TARGET_ODDS, JACKPOT_MIN_ODDS, JACKPOT_MAX_ODDS } from "@/lib/domain";
import { fmtMoney, fmtOdds, fmtPct, matchLabel } from "@/lib/format";
import { formatCouponSelection, getCouponDisplayTotals } from "@/lib/coupon-display";
import type { Prediction } from "@/lib/types";
export const Route=createFileRoute("/_authenticated/kupony")({
 head:()=>({meta:[{title:"Kupony — MONEYBALL GLOBAL 2.0"}]}),
 // Coupon data loads inside React Query so a temporary D1/API failure
 // renders an inline retry state instead of the global route error screen.
 pendingComponent:PageLoader,component:Kupony
});
function statusLabel(v:string){return ({pending:"W grze",won:"Wygrany",lost:"Przegrany",void:"Zwrot",cancelled:"Anulowany"} as Record<string,string>)[v]??v;}
function couponSelection(market:unknown,selection:unknown){
 return formatCouponSelection(market,selection);
}
function predictionCoverage(value:unknown):Record<string,unknown>{
 return value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
}
function Kupony(){
 const client=useQueryClient(),query=useQuery({...d1CouponPageDataQuery(),staleTime:20_000,refetchOnWindowFocus:true,refetchOnReconnect:true,refetchInterval:60_000}),scan=useQuery({...d1LatestScanRunQuery(),staleTime:30_000,refetchOnWindowFocus:true,refetchInterval:5*60_000});
 const matches=query.data?.matches??[],predictions=query.data?.predictions??[],coupons=query.data?.coupons??[],legs=query.data?.legs??[];
 const matchById=useMemo(()=>new Map(matches.map(m=>[m.id,m])),[matches]);
 const predictionById=useMemo(()=>new Map(predictions.map(p=>[p.id,p])),[predictions]);
 const [couponMode,setCouponMode]=useState<"MAIN"|"MEGA"|"JACKPOT">("MEGA"),[preview,setPreview]=useState<Prediction[][]>([]);
 const [couponFilter,setCouponFilter]=useState<"all"|"pending"|"settled">("all");
 const saveRequestId=useRef<string|null>(null);
 const [name,setName]=useState("MONEYBALL"),now=Date.now();
 const activeMatchIds=new Set(legs.filter(l=>coupons.some(c=>c.id===l.coupon_id&&c.status==="pending")).map(l=>l.match_id).filter((x):x is string=>!!x));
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
 const autoCreatedForScan=useRef<string|null>(null);
 const save=useMutation({
  mutationFn:()=>{
   const requestId=saveRequestId.current;
   if(!requestId)throw new Error("Wygeneruj podgląd kuponu ponownie przed zapisem.");
   return createD1CouponBatch(preview,{requestId,namePrefix:name.trim()||"MONEYBALL",couponType:couponMode,scanRunId:scan.data?.id??null,stake:5,targetLegs:couponMode==="MAIN"?1:3,notes:couponMode==="JACKPOT"?"AKO target 2.90; actual legs "+(preview[0]?.length??0):null});
  },
  onSuccess:async(r)=>{toast.success("Zapisano "+r.created+" kupon(ów) po 5 €.");saveRequestId.current=null;setPreview([]);await client.invalidateQueries({queryKey:["d1-coupon-page-data"]});await client.invalidateQueries({queryKey:["d1-dashboard"]});await client.invalidateQueries({queryKey:["live-d1-statistics"]});},
  onError:(e:Error)=>toast.error(e.message)
 });
 useEffect(()=>{
  const scanRun=scan.data;
  if(query.isPending||query.isError||!scanRun?.id||scanRun.status!=="completed")return;
  const scanDate=String(scanRun.scan_date??"").slice(0,10);
  const todayKey=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  if(scanDate!==todayKey||autoCreatedForScan.current===scanRun.id)return;
  autoCreatedForScan.current=scanRun.id;
  const todayCoupons=coupons.filter(c=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Brussels",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(c.created_at))===todayKey);
  const alreadyMain=todayCoupons.some(c=>c.coupon_type==="MAIN");
  const alreadyMega=todayCoupons.some(c=>c.coupon_type==="MEGA");
  const run=async()=>{
   let created=0;
   try{
    const used=new Set(legs.filter(l=>coupons.some(c=>c.id===l.coupon_id&&c.status==="pending")).map(l=>l.match_id).filter((x):x is string=>!!x));
    const pool=uniqueCandidates.filter(p=>!used.has(p.match_id));
    if(!alreadyMain&&pool.length>=1){
     const main=buildSingleCouponBatch(pool,1);
     if(main.length){const out=await createD1CouponBatch(main,{requestId:crypto.randomUUID(),namePrefix:"MONEYBALL MAIN",couponType:"MAIN",scanRunId:scanRun.id,stake:5,targetLegs:1});created+=out.created;main[0].forEach(p=>used.add(p.match_id));}
    }
    if(!alreadyMega){
     const megaPool=pool.filter(p=>!used.has(p.match_id));
     const mega=buildCouponBatch(megaPool,1);
     if(mega.length&&mega[0].length===3){const out=await createD1CouponBatch(mega,{requestId:crypto.randomUUID(),namePrefix:"MONEYBALL MEGA",couponType:"MEGA",scanRunId:scanRun.id,stake:5,targetLegs:3});created+=out.created;}
    }
    if(created>0){
     toast.success("Automatycznie zapisano "+created+" kupon(y) po skanie: MAIN i/lub MEGA.");
     await Promise.all([client.invalidateQueries({queryKey:["d1-coupon-page-data"]}),client.invalidateQueries({queryKey:["d1-dashboard"]}),client.invalidateQueries({queryKey:["live-d1-statistics"]})]);
    }else if(!alreadyMain||!alreadyMega){
     toast.info("Skan zakończony. Brak wystarczającej liczby typów z aktualnym kursem do utworzenia wszystkich kuponów; kryteria pozostały bez zmian.");
    }
   }catch(error){toast.error(error instanceof Error?error.message:"Automatyczne tworzenie kuponów nie powiodło się.");}
  };
  void run();
 },[scan.data,query.isPending,query.isError,coupons,legs,uniqueCandidates,client]);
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
 const open=coupons.filter(c=>c.status==="pending"),won=coupons.filter(c=>c.status==="won").length,lost=coupons.filter(c=>c.status==="lost").length;
 const settledWon=coupons.filter(c=>c.status==="won");
 const settledLost=coupons.filter(c=>c.status==="lost");
 const grossPaid=settledWon.reduce((sum,c)=>sum+Math.max(0,Number(c.potential_return??0)),0);
 const netWon=settledWon.reduce((sum,c)=>sum+Math.max(0,Number(c.potential_return??0))-Math.max(0,Number(c.stake??5)),0);
 const lostAmount=settledLost.reduce((sum,c)=>sum+Math.max(0,Number(c.stake??5)),0);
 const netBalance=netWon-lostAmount;
 const listedCoupons=[...coupons].filter(c=>couponFilter==="all"||(couponFilter==="pending"?c.status==="pending":["won","lost","void","cancelled"].includes(c.status))).sort((a,b)=>Number(b.status==="pending")-Number(a.status==="pending")||b.created_at.localeCompare(a.created_at));
 return <div>
  <PageHeader eyebrow="Portfel kuponów · automatyczne rozliczenia" title="Kupony" description="Przejrzysty podgląd kuponów MAIN, MEGA i JACKPOT. Każda pozycja zachowuje zatwierdzone typy, zamrożone kursy i historię rozliczenia."/>
  {query.isError&&<section role="alert" className="surface-card mb-4 border border-destructive/40 p-4">
   <div className="font-semibold text-destructive">Nie udało się pobrać danych kuponów</div>
   <p className="mt-1 text-sm text-muted-foreground">{query.error instanceof Error?query.error.message:"Wystąpił błąd połączenia z MONEYBALL D1."}</p>
   <Button className="mt-3" size="sm" variant="outline" onClick={()=>void query.refetch()} disabled={query.isFetching}>{query.isFetching?"Ponawiam…":"Spróbuj ponownie"}</Button>
  </section>}
  <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4"><StatCard label="Kupony zapisane" value={coupons.length}/><StatCard label="W grze" value={open.length}/><StatCard label="Wygrane" value={won}/><StatCard label="Przegrane" value={lost}/></div>
  <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3"><StatCard label="Wypłaty brutto" value={fmtMoney(grossPaid)}/><StatCard label="Straty ze stawek" value={fmtMoney(lostAmount)}/><StatCard label="Bilans netto" value={fmtMoney(netBalance)}/></div>
  <section className="surface-card mb-5 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold uppercase">Generator kuponu</h2><Badge variant="outline">STAŁA STAWKA 5 €</Badge></div>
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
   <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 className="font-display text-xl font-bold tracking-wide">Zapisane kupony</h2><p className="mt-1 text-xs text-muted-foreground">Aktywne pozycje i pełna historia rozliczeń.</p></div><div className="flex flex-wrap gap-2"><Button size="sm" variant={couponFilter==="all"?"default":"outline"} onClick={()=>setCouponFilter("all")}>Wszystkie · {coupons.length}</Button><Button size="sm" variant={couponFilter==="pending"?"default":"outline"} onClick={()=>setCouponFilter("pending")}>W grze · {open.length}</Button><Button size="sm" variant={couponFilter==="settled"?"default":"outline"} onClick={()=>setCouponFilter("settled")}>Rozliczone · {coupons.length-open.length}</Button></div></div>
   {query.isPending?<PageLoader/>:query.isError?<div className="surface-card p-4 text-sm text-destructive">Nie udało się odczytać kuponów z D1. {query.error.message}</div>:coupons.length===0?<EmptyState icon={Ticket} title="Brak kuponów" description="Zatwierdzone typy pojawią się w generatorze po skanie."/>:listedCoupons.length===0?<div className="surface-card p-5 text-sm text-muted-foreground">Brak kuponów w wybranym widoku. Zmień filtr, aby zobaczyć pozostałe pozycje.</div>:<div className="grid gap-3">
    {listedCoupons.map(c=>{
     const couponLegs=legs.filter(l=>l.coupon_id===c.id).sort((a,b)=>a.leg_number-b.leg_number);
     const totals=getCouponDisplayTotals(c,couponLegs.map(l=>({odds:l.odds,prediction_odds:predictionById.get(l.prediction_id)?.odds??null})));
     return <article key={c.id} className="surface-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><strong className="text-base leading-6">{c.name}</strong><Badge variant={c.status==="won"?"success":c.status==="lost"?"destructive":c.status==="pending"?"secondary":"outline"}>{statusLabel(c.status)}</Badge></div>
      <div className="mt-1 text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString("pl-BE")} · {c.coupon_type} · {couponLegs.length} zdarzenia</div>
      <div className="mt-3 grid gap-2">
       {couponLegs.map((l,index)=>{
        const prediction=predictionById.get(l.prediction_id),coverage=predictionCoverage(prediction?.data_coverage);
        const price=l.odds??prediction?.odds??null,locked=coverage["odds_locked"]===true;
        const selection=l.pick??prediction?.selection??"—";
        return <div key={l.id} className="rounded-lg border border-border p-3">
         <div className="flex items-center justify-between gap-2"><span className="eyebrow">ZDARZENIE {index+1}</span>{locked&&<Badge variant="success">KURS ZABLOKOWANY</Badge>}</div>
         <div className="mt-1 font-semibold">{matchLabel(matchById.get(l.match_id??prediction?.match_id??""))}</div>
         <div className="mt-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"><div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Wybrany typ</div><div className="mt-0.5 text-sm font-bold">{couponSelection(prediction?.market ?? (l.prediction_type === "DC" ? "DOUBLE_CHANCE" : l.prediction_type),selection)}</div></div>
         <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm"><span>Kurs <strong>{fmtOdds(price)}</strong></span><span className="text-muted-foreground">{String(coverage["odds_bookmaker"]??"Kurs źródłowy zapisany w typie")}</span></div>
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
      {c.status==="pending"&&<Button className="mt-3" size="sm" variant="outline" onClick={()=>cancel.mutate(c.id)} disabled={cancel.isPending}><Trash2/> Anuluj i zwróć stawkę</Button>}
     </article>;
    })}
   </div>}
  </section>
 </div>;
}
