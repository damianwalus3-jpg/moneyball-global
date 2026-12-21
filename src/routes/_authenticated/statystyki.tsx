import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Target } from "lucide-react";
import { d1CouponsQuery, liveD1StatisticsQuery } from "@/lib/queries";
import { buildMonthlyCouponTrend, couponMatchesExactGroup, summarizeCoupons } from "@/lib/coupon-analytics";
import { Button } from "@/components/ui/button";
import { PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { fmtMoney, fmtPct } from "@/lib/format";
import { isCouponInCleanHistory } from "@/lib/coupon-history-policy";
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
 const couponRows=(couponQuery.data??[]).filter(c=>isCouponInCleanHistory({created_at:c.created_at,coupon_type:c.coupon_type}));
 const couponSummary=summarizeCoupons(couponRows);
 const controlMarketRows=s.markets.filter(m=>(m.approved_unselected?.total??0)>0).sort((a,b)=>(b.approved_unselected?.total??0)-(a.approved_unselected?.total??0));
 const couponGroups=[
  {type:"MAIN",title:"MAIN",description:"Kupony pojedyncze"},
  {type:"MEGA",title:"MEGA",description:"Kupony AKO"},
  {type:"JACKPOT",title:"JACKPOT",description:"Kupony wysokiego AKO"},
  {type:"TADZIA",title:"KUPONY TADZIA",description:"Autorski kupon · 3 mecze · EV ≥5%"},
  {type:"TEST",title:"TEST",description:"Kupony testowe"},
 ] as const;
 return <div><PageHeader eyebrow="Wyniki decyzji i finanse" title="Statystyki" description="Skuteczność prognoz, jakość decyzji i wynik finansowy w oparciu o zapisane oraz zweryfikowane dane." actions={<Button variant="outline" onClick={()=>void Promise.all([q.refetch(),couponQuery.refetch()])} disabled={q.isFetching||couponQuery.isFetching}>Odśwież</Button>}/>
  <section className="surface-hero mb-4 flex flex-wrap items-end justify-between gap-4 p-4 sm:p-5">
   <div><div className="eyebrow text-primary">Bilans finansowy</div><div className={`num mt-1 text-3xl font-bold sm:text-4xl ${s.finance.net_profit==null?"text-muted-foreground":s.finance.net_profit>=0?"text-success":"text-destructive"}`}>{s.finance.net_profit==null?"—":fmtMoney(s.finance.net_profit)}</div><p className="mt-1 text-xs text-muted-foreground">{s.finance.ledger_incomplete>0?"Niepełny rejestr kuponów — wynik netto jest ukryty do czasu naprawy księgowania.":"Bilans całego oficjalnego rejestru kuponów."} Kafle poniżej obejmują czystą historię od 17 grudnia 2026 r.</p></div>
   <div className="rounded-xl border border-border/80 bg-background/30 px-3 py-2 text-right"><div className="eyebrow">Aktualny bankroll</div><div className="num mt-1 text-xl font-semibold">{s.finance.bankroll==null?"—":fmtMoney(s.finance.bankroll)}</div></div>
  </section>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
   <StatCard label="Prognozy" value={s.predictions.total} icon={Target}/><StatCard label="Zatwierdzone" value={s.predictions.approved} tone="primary"/><StatCard label="Odrzucone" value={s.predictions.rejected}/><StatCard label="Skuteczność" value={fmtPct(s.predictions.win_rate)}/>
   <StatCard label="Kupony" value={s.coupons.total}/><StatCard label="W grze" value={s.coupons.pending}/><StatCard label="Świeże kursy (6h)" value={s.fresh_quotes}/><StatCard label="Bankroll" value={s.finance.bankroll==null?"—":fmtMoney(s.finance.bankroll)}/>
  </div>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><h2 className="font-bold uppercase">Historia, skuteczność i finanse kuponów</h2><p className="mt-1 max-w-2xl text-xs text-muted-foreground">Każdy kupon jest liczony jeden raz. Skuteczność = wygrane ÷ (wygrane + przegrane). Kwoty finansowe pochodzą z rzeczywistych transakcji wypłat i zwrotów w rejestrze bankrolla, nie z przewidywanych kursów. Kupony w grze nie są doliczane do bilansu.</p></div>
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
      const rows=couponRows.filter(c=>couponMatchesExactGroup(c.coupon_type,group.type));
      const stats=summarizeCoupons(rows);
      const typeMonthlyTrend=buildMonthlyCouponTrend(rows,6);
      const width=Math.max(0,Math.min(100,stats.winRate??0));
      const financeState=stats.netProfit==null
       ?stats.financialRecordsMissing>0?"NIEPEŁNE DANE":stats.settled===0?"BRAK ROZLICZEŃ":"BRAK DANYCH"
       :stats.netProfit>0?"NA PLUSIE":stats.netProfit<0?"NA MINUSIE":"NA ZERO";
      const financeTone=stats.netProfit==null?"text-muted-foreground":stats.netProfit>0?"text-success":stats.netProfit<0?"text-destructive":"text-muted-foreground";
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
       <div className="mt-4 rounded-xl border border-border p-3">
        <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
         <span className="text-sm font-semibold">Wynik finansowy</span>
         <span className={`rounded-full border border-current/20 px-2.5 py-1 text-[10px] font-bold ${financeTone}`}>{financeState}</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div><span className="text-xs text-muted-foreground">Wypłacone z wygranych</span><div className="num mt-1 text-base font-semibold">{stats.grossWinnings==null?"—":fmtMoney(stats.grossWinnings)}</div></div>
          <div><span className="text-xs text-muted-foreground">Stawki rozliczone</span><div className="num mt-1 text-base font-semibold">{stats.totalStaked==null?"—":fmtMoney(stats.totalStaked)}</div></div>
          <div><span className="text-xs text-muted-foreground">Stracone stawki</span><div className="num mt-1 text-base font-semibold">{stats.lostStakes==null?"—":fmtMoney(stats.lostStakes)}</div></div>
          <div><span className="text-xs text-muted-foreground">Zwroty (void / anulowane)</span><div className="num mt-1 text-base font-semibold">{stats.refunds==null?"—":fmtMoney(stats.refunds)}</div></div>
          <div><span className="text-xs text-muted-foreground">Wszystkie wypłaty i zwroty</span><div className="num mt-1 text-base font-semibold">{stats.totalReturned==null?"—":fmtMoney(stats.totalReturned)}</div></div>
         </div>
         <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
          <span className="font-semibold">Wynik netto</span>
          <strong className={`num text-lg ${financeTone}`}>{stats.netProfit==null?"—":fmtMoney(stats.netProfit)}</strong>
         </div>
         <div className="mt-2 flex items-center justify-between gap-2 text-sm"><span className="text-muted-foreground">ROI</span><strong className="num">{fmtPct(stats.roi)}</strong></div>
         <p className="mt-2 text-[10px] text-muted-foreground">Liczymy tylko faktyczne wpisy typu return powiązane z kuponem. Zwroty anulowanych i void kuponów są oddzielone od wypłat z wygranych. Brakującej kwoty nie szacujemy.</p>
        </div>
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
       {stats.financialRecordsMissing>0&&<p className="mt-2 text-xs text-warning">Brakuje stawki lub wymaganej transakcji wypłaty/zwrotu dla {stats.financialRecordsMissing} rozliczonych kuponów. Bilans netto i ROI nie są szacowane.</p>}
      </article>;
     })}
    </div>
    {couponSummary.otherStatus>0&&<p className="mt-3 text-xs text-muted-foreground">Poza standardowymi statusami: {couponSummary.otherStatus} rekordów. Zostają wyłączone ze skuteczności.</p>}


    <p className="mt-3 text-xs text-muted-foreground">Historia kuponów w tym zestawieniu obejmuje MAIN, MEGA, JACKPOT, TADZIA i TEST utworzone od 17 grudnia 2026 r. Analizy prognoz pozostają osobnym obszarem.</p>
   </>}
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Eksperyment · shadow only</div><h2 className="mt-1 font-bold uppercase">MAIN vs MAIN VALUE</h2><p className="mt-1 max-w-3xl text-xs text-muted-foreground">Porównanie na tych samych dniach i tej samej puli zweryfikowanych prognoz. MAIN wybiera najwyższe P; MAIN VALUE wymaga dodatkowo kursu co najmniej 1,40 i szereguje typy według EV. Oba warianty zachowują P&gt;65%, EV≥+3%, potwierdzony kurs prematch maksymalnie 6 godzin przed kickoffem i testową stawkę 5 €.</p></div>
    <span className="rounded-full border border-border px-3 py-1 text-xs font-bold">{s.main_value_shadow.eligible_days} dni sparowanych</span>
   </div>
   <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">MAIN · ROI</div><div className="num mt-1 text-xl font-bold">{fmtPct(s.main_value_shadow.development.baseline.roi_percent)}</div><div className="mt-1 text-[11px] text-muted-foreground">Development · {s.main_value_shadow.development.baseline.picks} typów</div></div>
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">VALUE · ROI</div><div className="num mt-1 text-xl font-bold">{fmtPct(s.main_value_shadow.development.value.roi_percent)}</div><div className="mt-1 text-[11px] text-muted-foreground">Development · {s.main_value_shadow.development.value.picks} typów</div></div>
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">MAIN · zysk netto</div><div className="num mt-1 text-xl font-bold">{fmtMoney(s.main_value_shadow.development.baseline.net_profit_eur)}</div><div className="mt-1 text-[11px] text-muted-foreground">Średni kurs {s.main_value_shadow.development.baseline.average_odds?.toFixed(2)??"—"}</div></div>
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">VALUE · zysk netto</div><div className="num mt-1 text-xl font-bold">{fmtMoney(s.main_value_shadow.development.value.net_profit_eur)}</div><div className="mt-1 text-[11px] text-muted-foreground">Średni kurs {s.main_value_shadow.development.value.average_odds?.toFixed(2)??"—"}</div></div>
   </div>
   <div className="mt-3 overflow-x-auto">
    <table className="w-full min-w-[560px] text-sm">
     <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Okres</th><th className="py-2 pr-3 text-right">Dni</th><th className="py-2 pr-3 text-right">MAIN ROI</th><th className="py-2 pr-3 text-right">VALUE ROI</th><th className="py-2 pr-3 text-right">MAIN zysk</th><th className="py-2 text-right">VALUE zysk</th></tr></thead>
     <tbody>{(["development","validation","holdout"] as const).map(key=>{const row=s.main_value_shadow[key];return <tr key={key} className="border-b border-border/70"><td className="py-2 pr-3 font-medium">{key==="development"?"Rozwojowy":key==="validation"?"Walidacyjny":"Holdout · nietknięty"}</td><td className="num py-2 pr-3 text-right">{row.days}</td><td className="num py-2 pr-3 text-right">{fmtPct(row.baseline.roi_percent)}</td><td className="num py-2 pr-3 text-right">{fmtPct(row.value.roi_percent)}</td><td className="num py-2 pr-3 text-right">{fmtMoney(row.baseline.net_profit_eur)}</td><td className="num py-2 text-right">{fmtMoney(row.value.net_profit_eur)}</td></tr>;})}</tbody>
    </table>
   </div>
   <p className="mt-3 text-xs text-warning">{s.main_value_shadow.promotion_gate_reason}</p>
   <p className="mt-1 text-[11px] text-muted-foreground">{s.main_value_shadow.note} Ten test nie tworzy kuponów, nie blokuje meczów i nie zmienia bankrolla ani generatora MAIN.</p>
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
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Test niezależny · te same mecze</div><h2 className="mt-1 font-bold uppercase">Moneyball vs API-Football Pro</h2><p className="mt-1 text-xs text-muted-foreground">Porównanie tylko kompletnych prognoz 1X2 zapisanych przed kickoffem i tych samych meczów z potwierdzonym wynikiem. Prognozy Pro pozostają shadow-only.</p></div>
    <div className="rounded-lg border border-border px-3 py-2 text-right"><div className="eyebrow">Wspólna próba</div><div className="num text-2xl font-bold">{s.provider_forecast_comparison.paired_fixtures}</div></div>
   </div>
   {s.provider_forecast_comparison.paired_fixtures===0?<p className="mt-3 text-sm text-muted-foreground">Brak wspólnych, kompletnych prognoz przedmeczowych z potwierdzonym wynikiem. Dostępne migawki Pro: {s.provider_forecast_comparison.snapshots_available} · odpowiedzi bez prognozy: {s.provider_forecast_comparison.snapshots_no_data}. To nie jest błąd modelu — brakuje jeszcze sparowanych danych do oceny.</p>:<>
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
     <div className="rounded-lg border border-border p-3"><div className="eyebrow">Moneyball · trafność</div><div className="num mt-1 text-xl font-bold">{fmtPct(s.provider_forecast_comparison.moneyball?.accuracy_percent??null)}</div></div>
     <div className="rounded-lg border border-border p-3"><div className="eyebrow">API-Football · trafność</div><div className="num mt-1 text-xl font-bold">{fmtPct(s.provider_forecast_comparison.api_football?.accuracy_percent??null)}</div></div>
     <div className="rounded-lg border border-border p-3"><div className="eyebrow">Moneyball · Brier</div><div className="num mt-1 text-xl font-bold">{s.provider_forecast_comparison.moneyball?.brier_score.toFixed(3)??"—"}</div></div>
     <div className="rounded-lg border border-border p-3"><div className="eyebrow">API-Football · Brier</div><div className="num mt-1 text-xl font-bold">{s.provider_forecast_comparison.api_football?.brier_score.toFixed(3)??"—"}</div></div>
    </div>
    <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
     <div><span className="text-muted-foreground">Zmiana trafności Pro względem Moneyball</span><div className="num font-semibold">{s.provider_forecast_comparison.api_football_accuracy_delta_percentage_points==null?"—":(s.provider_forecast_comparison.api_football_accuracy_delta_percentage_points>0?"+":"")+s.provider_forecast_comparison.api_football_accuracy_delta_percentage_points.toFixed(1)+" pp"}</div></div>
     <div><span className="text-muted-foreground">Zmiana Brier Pro minus Moneyball</span><div className="num font-semibold">{s.provider_forecast_comparison.api_football_brier_delta==null?"—":(s.provider_forecast_comparison.api_football_brier_delta>0?"+":"")+s.provider_forecast_comparison.api_football_brier_delta.toFixed(3)+" (niżej = lepiej)"}</div></div>
    </div>
   </>}
   {s.provider_forecast_comparison.status==="insufficient_sample"&&<p className="mt-3 text-xs text-warning">Próba jest mniejsza niż {s.provider_forecast_comparison.minimum_sample_size}. Nie wolno na tej podstawie wybierać zwycięskiego modelu ani łączyć prognoz.</p>}
   {s.provider_forecast_comparison.status==="reviewable"&&<p className="mt-3 text-xs text-muted-foreground">Próba osiągnęła minimum techniczne. Przed zmianą produkcji nadal wymagane są kolejne niezależne okna chronologiczne i kontrola kalibracji.</p>}
   <p className="mt-2 text-[11px] text-muted-foreground">{s.provider_forecast_comparison.note}</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Shadow · bez wpływu na kupony</div><h2 className="mt-1 font-bold uppercase">Moneyball vs konsensus rynku</h2><p className="mt-1 max-w-3xl text-xs text-muted-foreground">Prawdopodobieństwa rynku są liczone z kompletnych zestawów świeżych kursów prematch, po usunięciu marży bukmachera. Wymagamy co najmniej dwóch różnych bukmacherów. Double Chance jest wyprowadzane z pozbawionego marży 1X2, a rynki GOALS są normalizowane osobno dla każdej pary.</p></div>
    <div className="rounded-lg border border-border px-3 py-2 text-right"><div className="eyebrow">Typy porównane</div><div className="num text-2xl font-bold">{s.market_odds_shadow.predictions_with_consensus}/{s.market_odds_shadow.predictions_reviewed}</div></div>
   </div>
   <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">Świeże kursy</div><div className="num mt-1 text-xl font-bold">{s.market_odds_shadow.quote_rows_considered}</div></div>
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">Kompletne zestawy</div><div className="num mt-1 text-xl font-bold">{s.market_odds_shadow.complete_bookmaker_markets}</div></div>
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">Typy z konsensusem</div><div className="num mt-1 text-xl font-bold">{s.market_odds_shadow.predictions_with_consensus}</div></div>
    <div className="rounded-lg border border-border p-3"><div className="eyebrow">Brak konsensusu</div><div className="num mt-1 text-xl font-bold">{s.market_odds_shadow.predictions_without_consensus}</div></div>
   </div>
   {s.market_odds_shadow.status==="insufficient_quotes"?<p className="mt-3 text-sm text-muted-foreground">Brak świeżych, kompletnych kursów prematch. Nie wykorzystujemy archiwalnych kursów ani syntetycznych cen.</p>:s.market_odds_shadow.status==="insufficient_bookmakers"?<p className="mt-3 text-sm text-muted-foreground">Kursy istnieją, ale brakuje kompletnych zestawów od co najmniej {s.market_odds_shadow.minimum_bookmakers} bukmacherów na tych samych meczach. Konsensus nie został wyliczony.</p>:<div className="mt-3 overflow-x-auto">
    <table className="w-full min-w-[690px] text-sm">
     <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Rynek / typ</th><th className="py-2 pr-3 text-right">N</th><th className="py-2 pr-3 text-right">Bukmacherzy</th><th className="py-2 pr-3 text-right">P Moneyball</th><th className="py-2 pr-3 text-right">P rynku</th><th className="py-2 pr-3 text-right">Różnica P</th><th className="py-2 text-right">M / rynek</th></tr></thead>
     <tbody>{s.market_odds_shadow.groups.map(group=><tr key={group.market+"|"+group.selection} className="border-b border-border/70">
      <td className="py-2 pr-3 font-medium">{group.market==="1X2"?"1X2":group.market==="DOUBLE_CHANCE"?"Double Chance":"Gole / BTTS"} · {group.selection}</td>
      <td className="num py-2 pr-3 text-right">{group.sample}</td>
      <td className="num py-2 pr-3 text-right">{group.bookmakers}</td>
      <td className="num py-2 pr-3 text-right">{fmtPct(group.mean_model_probability_percent)}</td>
      <td className="num py-2 pr-3 text-right">{fmtPct(group.mean_market_probability_percent)}</td>
      <td className="num py-2 pr-3 text-right">{group.mean_edge_percentage_points>0?"+":""}{group.mean_edge_percentage_points.toFixed(1)} pp</td>
      <td className="num py-2 text-right">{group.model_above_market}/{group.model_below_market}</td>
     </tr>)}</tbody>
    </table>
   </div>}
   <p className="mt-3 text-[11px] text-muted-foreground">{s.market_odds_shadow.note} Średnia przewaga nie oznacza zysku ani trafności; raport jest wyłącznie porównaniem sygnałów. Nie wpływa na typy, kursy, MEGA, bankroll ani rozliczenia.</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Shadow · rozliczone prognozy</div><h2 className="mt-1 font-bold uppercase">Moneyball vs zapisany konsensus rynku</h2><p className="mt-1 max-w-3xl text-xs text-muted-foreground">Dla tych samych typów porównujemy prawdopodobieństwo Poissona z medianą kursów bez marży, zapisaną przed typowaniem na podstawie co najmniej dwóch różnych bukmacherów, których ceny są zsynchronizowane w oknie 15 minut. Niższy Brier oznacza lepszą jakość prognozy.</p></div>
    <div className="rounded-lg border border-border px-3 py-2 text-right"><div className="eyebrow">Wspólna próba</div><div className="num text-2xl font-bold">{s.market_consensus_settlement.sample}</div></div>
   </div>
   {s.market_consensus_settlement.groups.length===0?<p className="mt-3 text-sm text-muted-foreground">Brak jeszcze rozliczonych prognoz z zapisanym, przedmeczowym konsensusem minimum dwóch bukmacherów. Nowe kompletne skany zaczną budować tę próbę; starych rozliczonych prognoz bez snapshotu nie rekonstruujemy z opóźnionych cen.</p>:<div className="mt-3 overflow-x-auto">
    <table className="w-full min-w-[880px] text-sm">
     <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Rynek / typ</th><th className="py-2 pr-3 text-right">N</th><th className="py-2 pr-3 text-right">Trafność</th><th className="py-2 pr-3 text-right">Śr. P Moneyball</th><th className="py-2 pr-3 text-right">Brier M.</th><th className="py-2 pr-3 text-right">Śr. P rynku</th><th className="py-2 pr-3 text-right">Brier rynku</th><th className="py-2 text-right">Przewaga Brier</th></tr></thead>
     <tbody>{s.market_consensus_settlement.groups.map(group=><tr key={group.market+"|"+group.selection} className="border-b border-border/70">
      <td className="py-2 pr-3 font-medium">{group.market==="1X2"?"1X2":group.market==="DOUBLE_CHANCE"?"Double Chance":"Gole / BTTS"} · {group.selection}</td>
      <td className="num py-2 pr-3 text-right">{group.sample}{group.sample_warning?"*":""}</td>
      <td className="num py-2 pr-3 text-right">{fmtPct(group.hit_rate_percent)}</td>
      <td className="num py-2 pr-3 text-right">{fmtPct(group.mean_model_probability_percent)}</td>
      <td className="num py-2 pr-3 text-right">{group.model_brier_score.toFixed(3)}</td>
      <td className="num py-2 pr-3 text-right">{fmtPct(group.mean_market_probability_percent)}</td>
      <td className="num py-2 pr-3 text-right">{group.market_brier_score.toFixed(3)}</td>
      <td className="num py-2 text-right">{group.model_brier_improvement_vs_market>0?"+":""}{group.model_brier_improvement_vs_market.toFixed(3)}</td>
     </tr>)}</tbody>
    </table>
   </div>}
   <p className="mt-3 text-[11px] text-muted-foreground">Dodatnia przewaga Brier oznacza niższy błąd Moneyball niż konsensusu rynku. Gwiazdka oznacza próbę mniejszą niż {s.market_consensus_settlement.minimum_sample_size}; żadna zmiana modelu lub kuponów nie jest automatycznie uruchamiana na podstawie tego raportu.</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Walidacja chronologiczna · 60/20/20</div><h2 className="mt-1 font-bold uppercase">Moneyball vs konsensus rynku — próba przyszłych meczów</h2><p className="mt-1 max-w-3xl text-xs text-muted-foreground">Dla każdego meczu bierzemy jeden najwyżej oceniony typ Moneyball i porównujemy jego P z zapisaną przedmeczową medianą no-vig co najmniej dwóch zsynchronizowanych bukmacherów. Mecze są dzielone chronologicznie: 60% rozwój, 20% walidacja, 20% nietknięty holdout.</p></div>
    <div className="rounded-lg border border-border px-3 py-2 text-right"><div className="eyebrow">Unikalne mecze</div><div className="num text-2xl font-bold">{s.market_consensus_chronological.fixtures}</div></div>
   </div>
   {s.market_consensus_chronological.status==="insufficient_sample"&&<p className="mt-3 text-sm text-muted-foreground">Zbieramy nowe, pełne migawki przedmeczowe. Do minimalnej oceny potrzeba co najmniej 30 unikalnych meczów w walidacji oraz 30 w nietkniętym holdoucie.</p>}
   <div className="mt-3 overflow-x-auto">
    <table className="w-full min-w-[860px] text-sm">
     <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Okno</th><th className="py-2 pr-3 text-right">N</th><th className="py-2 pr-3 text-right">Trafność M.</th><th className="py-2 pr-3 text-right">Trafność rynku</th><th className="py-2 pr-3 text-right">Brier M.</th><th className="py-2 pr-3 text-right">Brier rynku</th><th className="py-2 pr-3 text-right">Δ Brier</th><th className="py-2 text-right">Log loss M / rynek</th></tr></thead>
     <tbody>{[
      {label:"Rozwojowa",block:s.market_consensus_chronological.development},
      {label:"Walidacja",block:s.market_consensus_chronological.validation},
      {label:"Holdout",block:s.market_consensus_chronological.holdout},
     ].map(item=><tr key={item.label} className="border-b border-border/70">
      <td className="py-2 pr-3 font-medium">{item.label}</td>
      <td className="num py-2 pr-3 text-right">{item.block.fixtures}</td>
      <td className="num py-2 pr-3 text-right">{item.block.moneyball.hit_rate_percent==null?"—":fmtPct(item.block.moneyball.hit_rate_percent)}</td>
      <td className="num py-2 pr-3 text-right">{item.block.bookmaker_market.hit_rate_percent==null?"—":fmtPct(item.block.bookmaker_market.hit_rate_percent)}</td>
      <td className="num py-2 pr-3 text-right">{item.block.moneyball.brier_score==null?"—":item.block.moneyball.brier_score.toFixed(4)}</td>
      <td className="num py-2 pr-3 text-right">{item.block.bookmaker_market.brier_score==null?"—":item.block.bookmaker_market.brier_score.toFixed(4)}</td>
      <td className="num py-2 pr-3 text-right">{item.block.market_minus_model_brier==null?"—":(item.block.market_minus_model_brier>0?"+":"")+item.block.market_minus_model_brier.toFixed(4)}</td>
      <td className="num py-2 text-right">{item.block.moneyball.log_loss==null||item.block.bookmaker_market.log_loss==null?"—":item.block.moneyball.log_loss.toFixed(3)+" / "+item.block.bookmaker_market.log_loss.toFixed(3)}</td>
     </tr>)}</tbody>
    </table>
   </div>
   <p className="mt-3 text-[11px] text-muted-foreground">{s.market_consensus_chronological.note} Ujemna różnica Brier oznacza lepszą kalibrację Moneyball; dodatnia — rynku. To porównanie jakości pojedynczej nogi, a nie skuteczności całych kuponów MEGA. Nie zmienia aktywnego generatora i nie zezwala automatycznie na promocję nowej strategii.</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Kalibracja całych kuponów</div><h2 className="mt-1 font-bold uppercase">Czy łączne P kuponu odpowiada rzeczywistej skuteczności?</h2><p className="mt-1 max-w-3xl text-xs text-muted-foreground">Porównujemy zapisane przy tworzeniu łączne prawdopodobieństwo kuponu z wynikiem całego kuponu. Wygrana oznacza, że wszystkie nogi wygrały; przegrana — co najmniej jedna noga przegrała. JACKPOT pokazujemy osobno według faktycznej liczby nóg.</p></div>
    <div className="rounded-lg border border-border px-3 py-2 text-right"><div className="eyebrow">Pełne kupony</div><div className="num text-2xl font-bold">{s.coupon_package_quality.eligible_coupons}</div></div>
   </div>
   <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
    <div className="rounded-xl border border-border p-3"><div className="eyebrow">Kupony w próbie</div><div className="num mt-1 text-xl font-bold">{s.coupon_package_quality.eligible_coupons}</div></div>
    <div className="rounded-xl border border-border p-3"><div className="eyebrow">Wykluczone rekordy</div><div className="num mt-1 text-xl font-bold">{s.coupon_package_quality.excluded_coupons}</div></div>
    <div className="rounded-xl border border-border p-3"><div className="eyebrow">Minimalna próba / grupa</div><div className="num mt-1 text-xl font-bold">{s.coupon_package_quality.minimum_sample_size}</div></div>
   </div>
   {s.coupon_package_quality.status==="insufficient_sample"&&<p className="mt-3 text-sm text-muted-foreground">Próba jest jeszcze mała. Traktuj wyniki poszczególnych grup jako wstępne, dopóki grupa nie osiągnie minimum {s.coupon_package_quality.minimum_sample_size} rozliczonych kuponów.</p>}
   {s.coupon_package_quality.groups.length===0?<p className="mt-3 text-sm text-muted-foreground">Brak kompletnych, rozliczonych kuponów z poprawnym łącznym P w czystej historii od 17.12.2026.</p>:<div className="mt-3 overflow-x-auto">
    <table className="w-full min-w-[850px] text-sm">
     <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Typ / nogi</th><th className="py-2 pr-3 text-right">N</th><th className="py-2 pr-3 text-right">Wygrane / przegrane</th><th className="py-2 pr-3 text-right">Skuteczność</th><th className="py-2 pr-3 text-right">Śr. zapisane P</th><th className="py-2 pr-3 text-right">Różnica trafność − P</th><th className="py-2 pr-3 text-right">Brier</th><th className="py-2 text-right">Log loss</th></tr></thead>
     <tbody>{s.coupon_package_quality.groups.map(group=><tr key={group.coupon_type+"|"+group.leg_count} className="border-b border-border/70">
      <td className="py-2 pr-3 font-medium">{group.coupon_type==="MAIN"?"MAIN":group.coupon_type==="MEGA"?"MEGA":group.coupon_type==="JACKPOT"?"JACKPOT":"TADZIA"} · {group.leg_count} {group.leg_count===1?"noga":"nogi"}</td>
      <td className="num py-2 pr-3 text-right">{group.sample}{group.sample_warning?"*":""}</td>
      <td className="num py-2 pr-3 text-right">{group.wins} / {group.losses}</td>
      <td className="num py-2 pr-3 text-right">{fmtPct(group.hit_rate_percent)}</td>
      <td className="num py-2 pr-3 text-right">{fmtPct(group.mean_predicted_probability_percent)}</td>
      <td className="num py-2 pr-3 text-right">{group.calibration_gap_percentage_points>0?"+":""}{group.calibration_gap_percentage_points.toFixed(1)} pp</td>
      <td className="num py-2 pr-3 text-right">{group.brier_score.toFixed(4)}</td>
      <td className="num py-2 text-right">{group.log_loss.toFixed(3)}</td>
     </tr>)}</tbody>
    </table>
   </div>}
   <p className="mt-3 text-[11px] text-muted-foreground">{s.coupon_package_quality.note} Ujemna różnica oznacza, że zapisane P było wyższe od zaobserwowanej skuteczności (możliwa nadmierna pewność). Dodatnia oznacza, że kupony wygrywały częściej, niż wskazywało zapisane P. Gwiazdka oznacza próbę poniżej {s.coupon_package_quality.minimum_sample_size}. Raport nie zmienia jeszcze selekcji kuponów.</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">MEGA · backtest pakietów</div><h2 className="mt-1 font-bold uppercase">Ranking 6 nóg po rezerwacji 3 MAIN</h2><p className="mt-1 max-w-3xl text-xs text-muted-foreground">Porównanie odtwarza dwie paczki MEGA po trzy zdarzenia dziennie. Trzy najlepsze unikalne mecze Moneyball są najpierw rezerwowane dla MAIN. Następnie te same sześć miejsc MEGA rankujemy według P modelu, P rynku bez marży, średniej 50/50 lub konserwatywnego minimum. Uwzględniamy wyłącznie zatwierdzone, rozliczone typy z EV ≥ 3%, potwierdzonym kursem i zsynchronizowaną migawką rynku.</p></div>
    <div className="rounded-lg border border-border px-3 py-2 text-right"><div className="eyebrow">Dni z kompletną pulą</div><div className="num text-2xl font-bold">{s.mega_package_market_backtest.eligible_days}</div></div>
   </div>
   {s.mega_package_market_backtest.status==="insufficient_sample"&&<p className="mt-3 text-sm text-muted-foreground">Za mało rozliczonych dni z kompletną pulą do uczciwego porównania. Potrzebujemy co najmniej 30 pakietów w walidacji i 30 w nietkniętym holdoucie.</p>}
   <div className="mt-3 overflow-x-auto">
    <table className="w-full min-w-[920px] text-sm">
     <thead><tr className="border-b border-border text-left text-xs text-muted-foreground"><th className="py-2 pr-3">Ranking</th><th className="py-2 pr-3 text-right">Rozwój N / trafność</th><th className="py-2 pr-3 text-right">Walidacja N / trafność</th><th className="py-2 pr-3 text-right">Holdout N / trafność</th><th className="py-2 pr-3 text-right">Holdout Brier M.</th><th className="py-2 text-right">Holdout Brier rynku</th></tr></thead>
     <tbody>{s.mega_package_market_backtest.strategies.map(item=><tr key={item.strategy} className="border-b border-border/70">
      <td className="py-2 pr-3 font-medium">{item.strategy==="MODEL_PROBABILITY"?"P Moneyball":item.strategy==="MARKET_FAIR_PROBABILITY"?"P rynku bez marży":item.strategy==="BLENDED_50_50"?"Model / rynek 50/50":"Konserwatywne minimum"}</td>
      <td className="num py-2 pr-3 text-right">{item.development.mega_packages.packages} / {item.development.mega_packages.hit_rate_percent==null?"—":fmtPct(item.development.mega_packages.hit_rate_percent)}</td>
      <td className="num py-2 pr-3 text-right">{item.validation.mega_packages.packages} / {item.validation.mega_packages.hit_rate_percent==null?"—":fmtPct(item.validation.mega_packages.hit_rate_percent)}</td>
      <td className="num py-2 pr-3 text-right">{item.holdout.mega_packages.packages} / {item.holdout.mega_packages.hit_rate_percent==null?"—":fmtPct(item.holdout.mega_packages.hit_rate_percent)}</td>
      <td className="num py-2 pr-3 text-right">{item.holdout.mega_packages.model_brier_score==null?"—":item.holdout.mega_packages.model_brier_score.toFixed(4)}</td>
      <td className="num py-2 text-right">{item.holdout.mega_packages.market_brier_score==null?"—":item.holdout.mega_packages.market_brier_score.toFixed(4)}</td>
     </tr>)}</tbody>
    </table>
   </div>
   <p className="mt-3 text-[11px] text-muted-foreground">{s.mega_package_market_backtest.note} Zwycięzca z okresu rozwojowego nie jest automatycznie wdrażany. Najpierw musi potwierdzić przewagę w walidacji i nietkniętym holdoucie; raport nie zmienia aktywnych kuponów.</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><div className="eyebrow text-primary">Kontrola błędu prognoz</div><h2 className="mt-1 font-bold uppercase">Kalibracja według rynku i wyboru</h2><p className="mt-1 text-xs text-muted-foreground">Średnie prawdopodobieństwo zestawiamy z faktycznym odsetkiem trafień. Brier i log loss mierzą błąd probabilistyczny — niższa wartość jest lepsza.</p></div>
    <div className="rounded-lg border border-border px-3 py-2 text-right"><div className="eyebrow">Zweryfikowane typy</div><div className="num text-2xl font-bold">{s.market_calibration.sample}</div></div>
   </div>
   {s.market_calibration.groups.length===0?<p className="mt-3 text-sm text-muted-foreground">Brak zatwierdzonych i rozliczonych typów bieżącego modelu do kalibracji.</p>:<div className="mt-3 space-y-3">
    {s.market_calibration.groups.map(group=><article key={group.market+"|"+group.selection} className="rounded-lg border border-border p-3">
     <div className="flex flex-wrap items-center justify-between gap-2"><div className="font-semibold">{group.market==="1X2"?"1X2":group.market==="DOUBLE_CHANCE"?"Double Chance":"Gole / BTTS"} · {group.selection}</div><div className="text-xs text-muted-foreground">N = {group.sample}{group.sample_warning?" · mała próba":""}</div></div>
     <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div><div className="eyebrow">Trafność</div><div className="num font-semibold">{fmtPct(group.hit_rate_percent)}</div></div>
      <div><div className="eyebrow">Średnie P modelu</div><div className="num font-semibold">{fmtPct(group.mean_probability_percent)}</div></div>
      <div><div className="eyebrow">Brier</div><div className="num font-semibold">{group.brier_score.toFixed(3)}</div></div>
      <div><div className="eyebrow">Log loss</div><div className="num font-semibold">{group.log_loss.toFixed(3)}</div></div>
     </div>
     {group.bins.length>0&&<div className="mt-3 overflow-x-auto"><div className="min-w-[420px]">
      <div className="grid grid-cols-4 gap-2 border-b border-border pb-1 text-[10px] font-semibold text-muted-foreground"><div>Przedział P</div><div>Próba</div><div>Śr. P</div><div>Rzeczywista trafność</div></div>
      {group.bins.map(bin=><div key={bin.label} className="grid grid-cols-4 gap-2 border-b border-border/60 py-1.5 text-xs"><div>{bin.label}</div><div className="num">{bin.sample}</div><div className="num">{fmtPct(bin.mean_probability_percent)}</div><div className="num">{fmtPct(bin.observed_hit_rate_percent)} <span className="text-muted-foreground">({bin.calibration_gap_percentage_points>0?"+":""}{bin.calibration_gap_percentage_points.toFixed(1)} pp)</span></div></div>)}
     </div></div>}
    </article>)}
   </div>}
   <p className="mt-3 text-[11px] text-muted-foreground">Raport obejmuje WYBRANE typy, z wynikiem zweryfikowanym, z modelu MONEYBALL D1 POISSON 1.0. Próg 30 obserwacji jest wyłącznie minimalnym ostrzeżeniem dla raportu; automatyczna kalibracja i zmiana kuponów pozostają wyłączone do czasu walidacji chronologicznej.</p>
  </section>
  <section className="surface-card analytics-section mt-4 p-4 sm:p-5"><h2 className="font-bold uppercase">Wynik finansowy</h2><div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
   <div><div className="eyebrow">Suma stawek</div><div className="num text-xl font-semibold">{s.finance.total_staked==null?"—":fmtMoney(s.finance.total_staked)}</div></div>
   <div><div className="eyebrow">Zwroty</div><div className="num text-xl font-semibold">{s.finance.total_returned==null?"—":fmtMoney(s.finance.total_returned)}</div></div>
   <div><div className="eyebrow">Zysk / strata netto</div><div className="num text-xl font-semibold text-muted-foreground">{s.finance.net_profit==null?"—":fmtMoney(s.finance.net_profit)}</div></div>
  </div></section>
  <section className="surface-card mt-4 p-4"><h2 className="mb-3 font-bold uppercase">Decyzje według rynku</h2>{s.markets.length===0?<p className="text-sm text-muted-foreground">Brak zapisanych decyzji.</p>:<div className="grid gap-2">{s.markets.map(m=><div key={m.market} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm"><strong>{m.market}</strong><span>Łącznie {m.total} · zatwierdzone {m.approved} · odrzucone {m.rejected}</span></div>)}</div>}</section>
  <p className="mt-3 text-xs text-muted-foreground">Skuteczność obejmuje tylko rozliczone prognozy. Nie jest gwarancją przyszłych wyników.</p>
 </div>;
}
