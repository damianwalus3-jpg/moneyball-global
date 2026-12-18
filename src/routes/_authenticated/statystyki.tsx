import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Target } from "lucide-react";
import { d1CouponsQuery, liveD1StatisticsQuery } from "@/lib/queries";
import { buildMonthlyCouponTrend, couponMatchesExactGroup, summarizeCoupons } from "@/lib/coupon-analytics";
import { Button } from "@/components/ui/button";
import { PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { fmtMoney, fmtPct } from "@/lib/format";
export const Route=createFileRoute("/_authenticated/statystyki")({
 head:()=>({meta:[{title:"Statystyki — MONEYBALL GLOBAL 2.0"}]}),
 loader:({context})=>context.queryClient.ensureQueryData(liveD1StatisticsQuery()),
 pendingComponent:PageLoader,component:Statystyki
});
function Statystyki(){
 const q=useQuery({...liveD1StatisticsQuery(),staleTime:20_000,refetchOnWindowFocus:true,refetchOnReconnect:true,refetchInterval:60_000});
 const couponQuery=useQuery({...d1CouponsQuery(),staleTime:30_000,refetchOnWindowFocus:true,refetchOnReconnect:true,refetchInterval:5*60_000});
 if(q.isPending)return <PageLoader/>;
 if(q.isError||!q.data)return <div className="surface-card p-4 text-sm text-destructive">Błąd odczytu statystyk D1: {q.error?.message} <Button size="sm" variant="outline" onClick={()=>void q.refetch()}>Odśwież</Button></div>;
 const s=q.data;
 const couponRows=couponQuery.data??[];
 const couponSummary=summarizeCoupons(couponRows);
 const controlMarketRows=s.markets.filter(m=>(m.approved_unselected?.total??0)>0).sort((a,b)=>(b.approved_unselected?.total??0)-(a.approved_unselected?.total??0));
 const couponGroups=[
  {type:"MAIN",title:"MAIN",description:"Kupony pojedyncze"},
  {type:"MEGA",title:"MEGA",description:"Kupony AKO"},
  {type:"EXTRA",title:"EXTRA",description:"Kupony dodatkowe"},
  {type:"JACKPOT",title:"JACKPOT",description:"Kupony wysokiego AKO"},
  {type:"TEST",title:"TEST",description:"Kupony testowe"},
  {type:"OTHER",title:"INNE",description:"Pozostałe typy historyczne"},
 ] as const;
 return <div><PageHeader eyebrow="Wyniki decyzji i finanse" title="Statystyki" description="Skuteczność prognoz, jakość decyzji i wynik finansowy w oparciu o zapisane oraz zweryfikowane dane." actions={<Button variant="outline" onClick={()=>void q.refetch()} disabled={q.isFetching}>Odśwież</Button>}/>
  <section className="surface-hero mb-4 flex flex-wrap items-end justify-between gap-4 p-4 sm:p-5">
   <div><div className="eyebrow text-primary">Bilans finansowy</div><div className={`num mt-1 text-3xl font-bold sm:text-4xl ${s.finance.net_profit>=0?"text-success":"text-destructive"}`}>{fmtMoney(s.finance.net_profit)}</div><p className="mt-1 text-xs text-muted-foreground">Wynik netto zarejestrowany w statystykach MONEYBALL.</p></div>
   <div className="rounded-xl border border-border/80 bg-background/30 px-3 py-2 text-right"><div className="eyebrow">Aktualny bankroll</div><div className="num mt-1 text-xl font-semibold">{s.finance.bankroll==null?"—":fmtMoney(s.finance.bankroll)}</div></div>
  </section>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
   <StatCard label="Prognozy" value={s.predictions.total} icon={Target}/><StatCard label="Zatwierdzone" value={s.predictions.approved} tone="primary"/><StatCard label="Odrzucone" value={s.predictions.rejected}/><StatCard label="Skuteczność" value={fmtPct(s.predictions.win_rate)}/>
   <StatCard label="Kupony" value={s.coupons.total}/><StatCard label="W grze" value={s.coupons.pending}/><StatCard label="Świeże kursy (6h)" value={s.fresh_quotes}/><StatCard label="Bankroll" value={s.finance.bankroll==null?"—":fmtMoney(s.finance.bankroll)}/>
  </div>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><h2 className="font-bold uppercase">Historia i skuteczność kuponów</h2><p className="mt-1 max-w-2xl text-xs text-muted-foreground">Każdy zapisany kupon liczony jest jeden raz. Skuteczność = wygrane ÷ (wygrane + przegrane). Kupony w grze, zwroty i anulowane nie zmieniają tego procentu.</p></div>
    <Button size="sm" variant="outline" asChild><Link to="/kupony" search={{couponType:"ALL",couponDate:"all"}}>Otwórz pełną historię</Link></Button>
   </div>
   {couponQuery.isPending?<p className="mt-4 text-sm text-muted-foreground">Ładowanie historii kuponów…</p>:couponQuery.isError?<div role="alert" className="mt-4 text-sm text-destructive">Nie udało się pobrać historii kuponów: {couponQuery.error instanceof Error?couponQuery.error.message:"błąd odczytu D1"} <Button className="ml-2" size="sm" variant="outline" onClick={()=>void couponQuery.refetch()}>Ponów</Button></div>:<>
    <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
     <div className="rounded-xl border border-border p-3"><div className="eyebrow">Kupony zapisane</div><div className="num mt-1 text-2xl font-bold">{couponSummary.total}</div></div>
     <div className="rounded-xl border border-border p-3"><div className="eyebrow">Rozliczone (W + P)</div><div className="num mt-1 text-2xl font-bold">{couponSummary.settled}</div></div>
     <div className="rounded-xl border border-border p-3"><div className="eyebrow">Skuteczność kuponów</div><div className="num mt-1 text-2xl font-bold">{fmtPct(couponSummary.winRate)}</div></div>
     <div className="rounded-xl border border-border p-3"><div className="eyebrow">Oczekujące</div><div className="num mt-1 text-2xl font-bold">{couponSummary.pending}</div></div>
    </div>
    <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
     {couponGroups.map(group=>{
      const rows=couponRows.filter(c=>couponMatchesExactGroup(c.coupon_type,group.type as "MAIN"|"MEGA"|"EXTRA"|"JACKPOT"|"TEST"|"OTHER"));
      const stats=summarizeCoupons(rows);
      const typeMonthlyTrend=buildMonthlyCouponTrend(rows,6);
      const width=Math.max(0,Math.min(100,stats.winRate??0));
      return <article key={group.type} className="surface-card analytics-group-card p-4">
       <div className="flex items-start justify-between gap-2"><div><div className="eyebrow text-primary">{group.title}</div><h3 className="mt-1 font-semibold">{group.description}</h3></div><div className="flex flex-col items-end gap-2"><span className="rounded-full border border-border px-2.5 py-1 text-xs font-semibold">{stats.total} kuponów</span>{stats.total>0?<Button size="sm" variant="outline" asChild><Link to="/kupony" search={{couponType:group.type,couponDate:"all"}}>Zobacz kupony</Link></Button>:<Button size="sm" variant="outline" disabled>Brak kuponów</Button>}</div></div>
       <div className="mt-4 flex items-end justify-between gap-2"><span className="text-sm text-muted-foreground">Skuteczność</span><strong className="num text-2xl">{fmtPct(stats.winRate)}</strong></div>
       <div className="mt-2 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={"Skuteczność "+group.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={width}><div className="h-full rounded-full bg-primary transition-[width]" style={{width:width+"%"}}/></div>
       <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
        <div><span className="text-muted-foreground">Wygrane</span><div className="num font-semibold">{stats.won}</div></div>
        <div><span className="text-muted-foreground">Przegrane</span><div className="num font-semibold">{stats.lost}</div></div>
        <div><span className="text-muted-foreground">W grze</span><div className="num font-semibold">{stats.pending}</div></div>
        <div><span className="text-muted-foreground">Zwroty / anulowane</span><div className="num font-semibold">{stats.void+stats.cancelled}</div></div>
       </div>
       <div className="mt-4 flex items-center justify-between gap-2 border-t border-border pt-3 text-sm"><span className="text-muted-foreground">ROI</span><strong className="num">{fmtPct(stats.roi)}</strong></div>
       <div className="mt-1 flex items-center justify-between gap-2 text-sm"><span className="text-muted-foreground">Bilans netto</span><strong className="num">{stats.netProfit==null?"—":fmtMoney(stats.netProfit)}</strong></div>
       <div className="mt-4 border-t border-border pt-3">
        <h4 className="text-xs font-bold uppercase text-muted-foreground">Historia skuteczności · {group.title}</h4>
        {typeMonthlyTrend.length===0?<p className="mt-2 text-xs text-muted-foreground">Brak rozliczonych kuponów tego rodzaju w historii miesięcznej.</p>:<div className="mt-3 space-y-2">
         {typeMonthlyTrend.map(month=><div key={month.key} className="grid grid-cols-[48px_1fr_auto] items-center gap-2">
          <span className="text-[11px] capitalize text-muted-foreground">{month.label}</span>
          <div className="min-w-0">
           <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={"Skuteczność "+group.title+" "+month.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={month.winRate}><div className="h-full rounded-full bg-primary" style={{width:month.winRate+"%"}}/></div>
           <div className="mt-1 text-[10px] text-muted-foreground">W: {month.won} · P: {month.lost}</div>
          </div>
          <strong className="num text-xs">{fmtPct(month.winRate)}</strong>
         </div>)}
        </div>}
       </div>
       {stats.financialRecordsMissing>0&&<p className="mt-2 text-xs text-warning">Brakuje danych finansowych dla {stats.financialRecordsMissing} kuponów. ROI nie jest szacowane.</p>}
      </article>;
     })}
    </div>
    {couponSummary.otherStatus>0&&<p className="mt-3 text-xs text-muted-foreground">Poza standardowymi statusami: {couponSummary.otherStatus} rekordów. Zostają wyłączone ze skuteczności.</p>}


    <p className="mt-3 text-xs text-muted-foreground">Każdy rodzaj ma własne liczniki, skuteczność, miesięczną historię trafień, ROI i bilans netto. MAIN, MEGA, EXTRA, JACKPOT i TEST są liczone niezależnie — EXTRA nie jest łączony z MEGA.</p>
   </>}
  </section>
  <section className="surface-hero analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Pula kontrolna · poza kuponami</div><h2 className="mt-1 text-xl font-bold">Prognozy zatwierdzone, ale niewybrane</h2><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Śledzimy wszystkie zaakceptowane przez MONEYBALL typy, które nie zostały dodane do żadnego kuponu. To niezależny pomiar jakości prognoz — nie wpływa na bankroll ani wynik kuponów.</p></div>
    <div className="rounded-xl border border-border bg-background/40 px-3 py-2 text-right"><div className="eyebrow">Skuteczność</div><div className="num text-3xl font-bold">{fmtPct(s.selection_groups.approved_unselected.win_rate)}</div><div className="text-[11px] text-muted-foreground">W / (W + P)</div></div>
   </div>
   <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
    <div className="rounded-xl border border-border bg-background/40 p-3"><div className="eyebrow">Zatwierdzone poza kuponami</div><div className="num mt-1 text-2xl font-bold">{s.selection_groups.approved_unselected.total}</div></div>
    <div className="rounded-xl border border-border bg-background/40 p-3"><div className="eyebrow">Trafione</div><div className="num mt-1 text-2xl font-bold">{s.selection_groups.approved_unselected.won}</div></div>
    <div className="rounded-xl border border-border bg-background/40 p-3"><div className="eyebrow">Nietrafione</div><div className="num mt-1 text-2xl font-bold">{s.selection_groups.approved_unselected.lost}</div></div>
    <div className="rounded-xl border border-border bg-background/40 p-3"><div className="eyebrow">Oczekujące</div><div className="num mt-1 text-2xl font-bold">{s.selection_groups.approved_unselected.pending}</div></div>
    <div className="rounded-xl border border-border bg-background/40 p-3"><div className="eyebrow">Zwroty / void</div><div className="num mt-1 text-2xl font-bold">{s.selection_groups.approved_unselected.void}</div></div>
   </div>
   <div className="mt-4 rounded-xl border border-border bg-background/40 p-3">
    <div className="flex items-center justify-between gap-2"><h3 className="font-bold">Skuteczność według rynku</h3><span className="text-[11px] text-muted-foreground">Tylko zweryfikowane wyniki</span></div>
    {controlMarketRows.length===0?<p className="mt-3 text-sm text-muted-foreground">Brak zatwierdzonych, niewybranych prognoz w zapisanej historii.</p>:<div className="mt-2 divide-y divide-border">
     {controlMarketRows.map(m=>{
      const row=m.approved_unselected!;
      const label=m.market==="1X2"?"1X2":m.market==="DOUBLE_CHANCE"?"Double Chance":m.market==="GOALS"?"Gole / BTTS":m.market;
      return <div key={m.market} className="grid grid-cols-[1fr_auto] items-center gap-3 py-3">
       <div className="min-w-0"><div className="font-semibold">{label}</div><div className="mt-1 text-xs text-muted-foreground">Łącznie {row.total} · W: {row.won} · P: {row.lost} · oczekujące: {row.pending} · void: {row.void}</div></div>
       <div className="text-right"><div className="num text-lg font-bold">{fmtPct(row.win_rate)}</div><div className="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{width:Math.max(0,Math.min(100,row.win_rate??0))+"%"}}/></div></div>
      </div>;
     })}
    </div>}
   </div>
   <p className="mt-3 text-xs text-muted-foreground">Do puli trafiają wyłącznie prognozy ze statusem WYBRANY, które nie występują w żadnym rekordzie coupon_legs. Wygrane i przegrane wymagają zweryfikowanego wyniku meczu. Typ dodany kiedykolwiek do kuponu pozostaje w grupie wybranych, także gdy kupon został później anulowany.</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5"><h2 className="font-bold uppercase">Porównanie grup</h2><p className="mt-1 text-xs text-muted-foreground">Wyniki prognoz w kuponach porównujemy z zatwierdzonymi typami, których nigdy nie użyto w kuponie. Odrzucone pozostają osobną grupą.</p><div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
   <div className="rounded-lg border border-border p-3"><div className="eyebrow">Wybrane do kuponów</div><div className="num text-2xl font-semibold">{s.selection_groups.selected.total}</div><div className="mt-1 text-sm">W: {s.selection_groups.selected.won} · P: {s.selection_groups.selected.lost} · Oczekujące: {s.selection_groups.selected.pending}</div><div className="mt-1 text-sm font-semibold">Skuteczność: {fmtPct(s.selection_groups.selected.win_rate)}</div></div>
   <div className="rounded-lg border border-border p-3"><div className="eyebrow">Odrzucone, niewybrane</div><div className="num text-2xl font-semibold">{s.selection_groups.rejected_unselected.total}</div><div className="mt-1 text-sm text-muted-foreground">Osobna grupa kontrolna — nie jest mieszana z prognozami zaakceptowanymi.</div></div>
  </div></section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5"><h2 className="font-bold uppercase">Wynik finansowy</h2><div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
   <div><div className="eyebrow">Suma stawek</div><div className="num text-xl font-semibold">{fmtMoney(s.finance.total_staked)}</div></div>
   <div><div className="eyebrow">Zwroty</div><div className="num text-xl font-semibold">{fmtMoney(s.finance.total_returned)}</div></div>
   <div><div className="eyebrow">Zysk / strata netto</div><div className="num text-xl font-semibold text-muted-foreground">{fmtMoney(s.finance.net_profit)}</div></div>
  </div></section>
  <section className="surface-card mt-4 p-4"><h2 className="mb-3 font-bold uppercase">Decyzje według rynku</h2>{s.markets.length===0?<p className="text-sm text-muted-foreground">Brak zapisanych decyzji.</p>:<div className="grid gap-2">{s.markets.map(m=><div key={m.market} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm"><strong>{m.market}</strong><span>Łącznie {m.total} · zatwierdzone {m.approved} · odrzucone {m.rejected}</span></div>)}</div>}</section>
  <p className="mt-3 text-xs text-muted-foreground">Skuteczność obejmuje tylko rozliczone prognozy. Nie jest gwarancją przyszłych wyników.</p>
 </div>;
}
