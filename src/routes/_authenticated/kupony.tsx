import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { cancelD1Coupon, createD1CouponBatch } from "@/lib/d1-api";
import { d1CouponPageDataQuery, d1LatestScanRunQuery } from "@/lib/queries";
import { isActivePredictionVersion, isCouponCandidate, isKickoffToday, hasFreshConfirmedOdds, buildCouponBatch } from "@/lib/domain";
import { fmtMoney, fmtOdds, fmtPct, matchLabel } from "@/lib/format";
import type { Prediction } from "@/lib/types";
export const Route=createFileRoute("/_authenticated/kupony")({
 head:()=>({meta:[{title:"Kupony — MONEYBALL GLOBAL 2.0"}]}),
 loader:({context})=>Promise.all([context.queryClient.ensureQueryData(d1CouponPageDataQuery()),context.queryClient.ensureQueryData(d1LatestScanRunQuery())]),
 pendingComponent:PageLoader,component:Kupony
});
function statusLabel(v:string){return ({pending:"W grze",won:"Wygrany",lost:"Przegrany",void:"Zwrot",cancelled:"Anulowany"} as Record<string,string>)[v]??v;}
function Kupony(){
 const client=useQueryClient(),query=useQuery(d1CouponPageDataQuery()),scan=useQuery(d1LatestScanRunQuery());
 const matches=query.data?.matches??[],predictions=query.data?.predictions??[],coupons=query.data?.coupons??[],legs=query.data?.legs??[];
 const matchById=useMemo(()=>new Map(matches.map(m=>[m.id,m])),[matches]);
 const predictionById=useMemo(()=>new Map(predictions.map(p=>[p.id,p])),[predictions]);
 const [legsCount,setLegsCount]=useState<1|3>(3),[preview,setPreview]=useState<Prediction[][]>([]);
 const saveRequestId=useRef<string|null>(null);
 const [name,setName]=useState("MONEYBALL"),now=Date.now();
 const activeMatchIds=new Set(legs.filter(l=>coupons.some(c=>c.id===l.coupon_id&&c.status==="pending")).map(l=>l.match_id).filter((x):x is string=>!!x));
 const candidates=predictions.filter(p=>isActivePredictionVersion(p.model_version))
  .filter(p=>isCouponCandidate(p,matchById.get(p.match_id),now))
  .filter(p=>isKickoffToday(matchById.get(p.match_id)?.kickoff_at,now))
  .filter(p=>hasFreshConfirmedOdds(p,now))
  .filter(p=>!activeMatchIds.has(p.match_id))
  .sort((a,b)=>Number(b.probability)-Number(a.probability));
 const uniqueByMatch=new Map<string,Prediction>();
 for(const p of candidates){if(!uniqueByMatch.has(p.match_id))uniqueByMatch.set(p.match_id,p);}
 const uniqueCandidates=[...uniqueByMatch.values()],coupon=preview[0]??[];
 const combinedOdds=coupon.reduce((total,p)=>total*Number(p.odds),1),potentialReturn=Math.round(5*combinedOdds*100)/100;
 const save=useMutation({
  mutationFn:()=>{
   const requestId=saveRequestId.current;
   if(!requestId)throw new Error("Wygeneruj podgląd kuponu ponownie przed zapisem.");
   return createD1CouponBatch(preview,{requestId,namePrefix:name.trim()||"MONEYBALL",couponType:legsCount===1?"MAIN":"MEGA",scanRunId:scan.data?.id??null,stake:5,targetLegs:legsCount});
  },
  onSuccess:async(r)=>{toast.success("Zapisano "+r.created+" kupon(ów) po 5 €.");saveRequestId.current=null;setPreview([]);await client.invalidateQueries({queryKey:["d1-coupon-page-data"]});await client.invalidateQueries({queryKey:["d1-dashboard"]});await client.invalidateQueries({queryKey:["live-d1-statistics"]});},
  onError:(e:Error)=>toast.error(e.message)
 });
 const cancel=useMutation({
  mutationFn:cancelD1Coupon,
  onSuccess:async()=>{toast.success("Kupon anulowany, historia zachowana.");await client.invalidateQueries({queryKey:["d1-coupon-page-data"]});await client.invalidateQueries({queryKey:["d1-dashboard"]});},
  onError:(e:Error)=>toast.error(e.message)
 });
 function generate(){const next=legsCount===1?(uniqueCandidates[0]?[[uniqueCandidates[0]]]:[]):buildCouponBatch(uniqueCandidates,1);saveRequestId.current=next.length?crypto.randomUUID():null;setPreview(next);}
 const open=coupons.filter(c=>c.status==="pending"),won=coupons.filter(c=>c.status==="won").length,lost=coupons.filter(c=>c.status==="lost").length;
 return <div>
  <PageHeader eyebrow="Wyłącznie zatwierdzone prognozy z aktualnym kursem" title="Kupony" description="Każdy nowy kupon ma stawkę €5. Kurs łączny × stawka pokazuje szacowany zwrot brutto."/>
  <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4"><StatCard label="Kupony zapisane" value={coupons.length}/><StatCard label="W grze" value={open.length}/><StatCard label="Wygrane" value={won}/><StatCard label="Przegrane" value={lost}/></div>
  <section className="surface-card mb-5 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold uppercase">Generator kuponu</h2><Badge variant="outline">STAŁA STAWKA 5 €</Badge></div>
   <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant={legsCount===1?"default":"outline"} onClick={()=>{setLegsCount(1);setPreview([]);saveRequestId.current=null;}}>Single · 1 mecz</Button><Button size="sm" variant={legsCount===3?"default":"outline"} onClick={()=>{setLegsCount(3);setPreview([]);saveRequestId.current=null;}}>MEGA · 3 mecze</Button></div>
   <label className="mt-3 block text-xs text-muted-foreground">Nazwa kuponu</label><input value={name} onChange={e=>setName(e.target.value)} className="mt-1 h-9 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm"/>
   <div className="mt-3 text-sm text-muted-foreground">Dostępne zatwierdzone typy z kursem: <strong className="text-foreground">{uniqueCandidates.length}</strong>. Mecze użyte w kuponach pozostających w grze są pomijane.</div>
   <div className="mt-3 flex flex-wrap gap-2"><Button onClick={generate} disabled={uniqueCandidates.length<legsCount}>Utwórz podgląd</Button><Button variant="outline" onClick={()=>{saveRequestId.current=null;setPreview([]);}} disabled={!preview.length}>Wyczyść</Button></div>
   {preview.length>0&&<div className="mt-4 rounded-lg border border-primary/30 p-3"><div className="font-semibold">{legsCount===1?"Kupon single":"Kupon MEGA"}</div>
    {coupon.map(p=><div key={p.id} className="mt-2 flex flex-wrap justify-between gap-2 text-sm"><span>{matchLabel(matchById.get(p.match_id))} · {p.market} · {p.selection} · {fmtPct(p.probability)}</span><strong>{fmtOdds(p.odds)}</strong></div>)}
    <div className="mt-3 grid grid-cols-2 gap-3"><div><div className="eyebrow">Kurs łączny</div><div className="num text-xl font-bold">{fmtOdds(combinedOdds)}</div></div><div><div className="eyebrow">Zwrot brutto</div><div className="num text-xl font-bold">{fmtMoney(potentialReturn)}</div></div></div>
    <div className="mt-1 text-xs text-muted-foreground">Stawka €5 · szacowany zysk netto {fmtMoney(potentialReturn-5)}. To wyliczenie, nie gwarancja.</div>
    <Button className="mt-3" onClick={()=>save.mutate()} disabled={save.isPending}>{save.isPending?"Zapisuję…":"Zapisz kupon i zarejestruj stawkę 5 €"}</Button>
   </div>}
  </section>
  <section><h2 className="mb-2 font-bold uppercase">Historia kuponów</h2>
   {query.isPending?<PageLoader/>:query.isError?<div className="surface-card p-4 text-sm text-destructive">Nie udało się odczytać kuponów z D1. {query.error.message}</div>:coupons.length===0?<EmptyState icon={Ticket} title="Brak kuponów" description="Zatwierdzone typy pojawią się w generatorze po skanie."/>:<div className="grid gap-2">
    {[...coupons].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(c=>{
     const couponLegs=legs.filter(l=>l.coupon_id===c.id),prices=couponLegs.map(l=>Number(l.odds??predictionById.get(l.prediction_id)?.odds??0));
     const combined=c.combined_odds??prices.reduce((t,v)=>t*v,1),gross=c.potential_return??Number(c.stake??5)*combined;
     return <article key={c.id} className="surface-card p-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{c.name}</strong><Badge variant={c.status==="won"?"success":c.status==="lost"?"destructive":c.status==="pending"?"secondary":"outline"}>{statusLabel(c.status)}</Badge></div>
      <div className="mt-1 text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString("pl-BE")} · {c.coupon_type} · {c.target_legs} zdarzenia</div>
      {couponLegs.map(l=><div key={l.id} className="mt-2 text-sm">{matchLabel(matchById.get(l.match_id??""))} · {l.pick??predictionById.get(l.prediction_id)?.selection} · kurs {fmtOdds(l.odds??predictionById.get(l.prediction_id)?.odds)}</div>)}
      <div className="mt-2 flex flex-wrap gap-x-4 text-sm"><span>Stawka <strong>{fmtMoney(c.stake)}</strong></span><span>Kurs <strong>{fmtOdds(combined)}</strong></span><span>Zwrot brutto <strong>{fmtMoney(gross)}</strong></span></div>
      {c.status==="pending"&&<Button className="mt-2" size="sm" variant="outline" onClick={()=>cancel.mutate(c.id)} disabled={cancel.isPending}><Trash2/> Anuluj i zwróć stawkę</Button>}
     </article>;
    })}
   </div>}
  </section>
 </div>;
}
