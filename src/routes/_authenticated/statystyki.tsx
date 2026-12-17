import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { fmtMoney, fmtPct } from "@/lib/format";
import { liveD1StatisticsQuery } from "@/lib/queries";
export const Route=createFileRoute("/_authenticated/statystyki")({
 head:()=>({meta:[{title:"Statystyki — MONEYBALL GLOBAL 2.0"}]}),
 loader:({context})=>context.queryClient.ensureQueryData(liveD1StatisticsQuery()),
 pendingComponent:PageLoader,component:Statystyki
});
function Statystyki(){
 const q=useQuery({...liveD1StatisticsQuery(),staleTime:20_000,refetchOnWindowFocus:true,refetchOnReconnect:true,refetchInterval:60_000});
 if(q.isPending)return <PageLoader/>;
 if(q.isError||!q.data)return <div className="surface-card p-4 text-sm text-destructive">Błąd odczytu statystyk D1: {q.error?.message} <Button size="sm" variant="outline" onClick={()=>void q.refetch()}>Odśwież</Button></div>;
 const s=q.data;
 return <div><PageHeader eyebrow="Wyniki decyzji i finanse" title="Statystyki" description="Skuteczność prognoz, jakość decyzji i wynik finansowy w oparciu o zapisane oraz zweryfikowane dane." actions={<Button variant="outline" onClick={()=>void q.refetch()} disabled={q.isFetching}>Odśwież</Button>}/>
  <section className="surface-hero mb-4 flex flex-wrap items-end justify-between gap-4 p-4 sm:p-5">
   <div><div className="eyebrow text-primary">Bilans finansowy</div><div className={`num mt-1 text-3xl font-bold sm:text-4xl ${s.finance.net_profit>=0?"text-success":"text-destructive"}`}>{fmtMoney(s.finance.net_profit)}</div><p className="mt-1 text-xs text-muted-foreground">Wynik netto zarejestrowany w statystykach MONEYBALL.</p></div>
   <div className="rounded-xl border border-border/80 bg-background/30 px-3 py-2 text-right"><div className="eyebrow">Aktualny bankroll</div><div className="num mt-1 text-xl font-semibold">{s.finance.bankroll==null?"—":fmtMoney(s.finance.bankroll)}</div></div>
  </section>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
   <StatCard label="Prognozy" value={s.predictions.total} icon={Target}/><StatCard label="Zatwierdzone" value={s.predictions.approved} tone="primary"/><StatCard label="Odrzucone" value={s.predictions.rejected}/><StatCard label="Skuteczność" value={fmtPct(s.predictions.win_rate)}/>
   <StatCard label="Kupony" value={s.coupons.total}/><StatCard label="W grze" value={s.coupons.pending}/><StatCard label="Świeże kursy (6h)" value={s.fresh_quotes}/><StatCard label="Bankroll" value={s.finance.bankroll==null?"—":fmtMoney(s.finance.bankroll)}/>
  </div>
  <section className="surface-card mt-4 p-4 sm:p-5"><h2 className="font-bold uppercase">Skuteczność wszystkich typów</h2><p className="mt-1 text-xs text-muted-foreground">Porównanie typów wykorzystanych w kuponach z zaakceptowanymi, ale niewybranymi. Wyniki liczone wyłącznie po zweryfikowanym rozliczeniu.</p><div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
   <div className="rounded-lg border border-border p-3"><div className="eyebrow">Wybrane do kuponów</div><div className="num text-2xl font-semibold">{s.selection_groups.selected.total}</div><div className="mt-1 text-sm">W: {s.selection_groups.selected.won} · P: {s.selection_groups.selected.lost} · Oczekujące: {s.selection_groups.selected.pending}</div><div className="mt-1 text-sm font-semibold">Skuteczność: {fmtPct(s.selection_groups.selected.win_rate)}</div></div>
   <div className="rounded-lg border border-border p-3"><div className="eyebrow">Zatwierdzone, niewybrane</div><div className="num text-2xl font-semibold">{s.selection_groups.approved_unselected.total}</div><div className="mt-1 text-sm">W: {s.selection_groups.approved_unselected.won} · P: {s.selection_groups.approved_unselected.lost} · Oczekujące: {s.selection_groups.approved_unselected.pending}</div><div className="mt-1 text-sm font-semibold">Skuteczność: {fmtPct(s.selection_groups.approved_unselected.win_rate)}</div></div>
   <div className="rounded-lg border border-border p-3"><div className="eyebrow">Odrzucone, niewybrane</div><div className="num text-2xl font-semibold">{s.selection_groups.rejected_unselected.total}</div><div className="mt-1 text-sm text-muted-foreground">Osobna grupa kontrolna — bez wpływu na bankroll.</div></div>
  </div></section>
  <section className="surface-card mt-4 p-4 sm:p-5"><h2 className="font-bold uppercase">Wynik finansowy</h2><div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
   <div><div className="eyebrow">Suma stawek</div><div className="num text-xl font-semibold">{fmtMoney(s.finance.total_staked)}</div></div>
   <div><div className="eyebrow">Zwroty</div><div className="num text-xl font-semibold">{fmtMoney(s.finance.total_returned)}</div></div>
   <div><div className="eyebrow">Zysk / strata netto</div><div className="num text-xl font-semibold text-muted-foreground">{fmtMoney(s.finance.net_profit)}</div></div>
  </div></section>
  <section className="surface-card mt-4 p-4"><h2 className="mb-3 font-bold uppercase">Decyzje według rynku</h2>{s.markets.length===0?<p className="text-sm text-muted-foreground">Brak zapisanych decyzji.</p>:<div className="grid gap-2">{s.markets.map(m=><div key={m.market} className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-sm"><strong>{m.market}</strong><span>Łącznie {m.total} · zatwierdzone {m.approved} · odrzucone {m.rejected}</span></div>)}</div>}</section>
  <p className="mt-3 text-xs text-muted-foreground">Skuteczność obejmuje tylko rozliczone prognozy. Nie jest gwarancją przyszłych wyników.</p>
 </div>;
}
