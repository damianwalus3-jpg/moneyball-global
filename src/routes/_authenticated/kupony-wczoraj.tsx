import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Archive, RefreshCw, Ticket } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { d1CouponPageDataQuery } from "@/lib/queries";
import { filterCouponsByBrusselsDay, getBrusselsYesterdayKey } from "@/lib/coupon-date-filter";
import { brusselsDayKey } from "@/lib/time";
import { fmtMoney, fmtOdds, matchLabel } from "@/lib/format";
import { formatCouponSelection, getCouponDisplayTotals } from "@/lib/coupon-display";
import { Link } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/kupony-wczoraj")({
  head: () => ({ meta: [{ title: "Kupony z wczoraj — MONEYBALL GLOBAL 2.0" }] }),
  pendingComponent: PageLoader,
  component: YesterdayCoupons,
});

type R = Record<string, unknown>;
function active(status: string) {
  return ["pending", "open", "in_play"].includes(String(status ?? "").trim().toLowerCase().replace(/[ -]+/g, "_"));
}
function statusLabel(status: string) {
  return active(status) ? "W grze" : ({ won: "Wygrany", lost: "Przegrany", void: "Zwrot", cancelled: "Anulowany" } as Record<string, string>)[status] ?? status;
}
function YesterdayCoupons() {
  const query = useQuery({ ...d1CouponPageDataQuery(), staleTime: 20_000, refetchOnWindowFocus: true, refetchOnReconnect: true, refetchInterval: 60_000 });
  const [filter, setFilter] = useState<"all" | "pending" | "settled">("all");
  const { coupons = [], legs = [], matches = [], predictions = [], results = [] } = query.data ?? {};
  const predictionById = useMemo(() => new Map(predictions.map(p => [p.id, p])), [predictions]);
  const matchById = useMemo(() => new Map(matches.map(m => [m.id, m])), [matches]);
  const resultByMatchId = useMemo(() => new Map(results.map(r => [r.match_id, r])), [results]);
  const now = new Date();
  const yesterdayKey = getBrusselsYesterdayKey(now);
  const yesterday = filterCouponsByBrusselsDay(coupons, "yesterday", now);
  const open = yesterday.filter(c => active(c.status));
  const settled = yesterday.filter(c => ["won", "lost", "void", "cancelled"].includes(c.status));
  const shown = yesterday.filter(c => filter === "all" || (filter === "pending" ? active(c.status) : ["won", "lost", "void", "cancelled"].includes(c.status)));
  const won = yesterday.filter(c => c.status === "won").length;
  const lost = yesterday.filter(c => c.status === "lost").length;
  const label = brusselsDayKey(now) === yesterdayKey ? yesterdayKey : yesterdayKey.split("-").reverse().join(".");
  return <div>
    <PageHeader eyebrow="Archiwum dzienne · czas belgijski" title="Kupony z wczoraj" description={`Osobne miejsce na kupony utworzone ${label}. Zachowujemy zapisane typy, kursy, wyniki i historię rozliczeń.`} actions={<Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}><RefreshCw className={query.isFetching ? "animate-spin" : ""}/> Odśwież</Button>}/>
    <div className="mb-4 flex flex-wrap gap-2"><Button variant="outline" asChild><Link to="/kupony"><Ticket/> Wróć do kuponów</Link></Button></div>
    {query.isPending ? <PageLoader/> : query.isError ? <div role="alert" className="surface-card p-4 text-sm text-destructive">Nie udało się pobrać kuponów: {query.error.message}<Button className="mt-3" size="sm" onClick={() => void query.refetch()}>Spróbuj ponownie</Button></div> : <>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4"><StatCard label="Kupony z wczoraj" value={yesterday.length} icon={Archive}/><StatCard label="W grze" value={open.length}/><StatCard label="Wygrane" value={won}/><StatCard label="Przegrane" value={lost}/></div>
      <section className="surface-card mb-4 p-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>Wszystkie · {yesterday.length}</Button>
          <Button size="sm" variant={filter === "pending" ? "default" : "outline"} onClick={() => setFilter("pending")}>W grze · {open.length}</Button>
          <Button size="sm" variant={filter === "settled" ? "default" : "outline"} onClick={() => setFilter("settled")}>Rozliczone · {settled.length}</Button>
        </div>
      </section>
      {yesterday.length === 0 ? <EmptyState icon={Archive} title="Brak kuponów z wczoraj" description="Kupony zapisane w poprzednim dniu belgijskim pojawią się tutaj automatycznie. Starsza historia pozostaje dostępna w sekcji Historia."/> : shown.length === 0 ? <div className="surface-card p-4 text-sm text-muted-foreground">Brak kuponów w wybranym statusie.</div> : <div className="grid gap-3">
        {shown.map(c => {
          const couponLegs = legs.filter(l => l.coupon_id === c.id).sort((a,b) => a.leg_number-b.leg_number);
          const totals = getCouponDisplayTotals(c, couponLegs.map(l => ({ odds: l.odds, prediction_odds: predictionById.get(l.prediction_id)?.odds ?? null })));
          return <article key={c.id} className="surface-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-2"><strong className="text-base">{c.name}</strong><Badge variant={c.status === "won" ? "success" : c.status === "lost" ? "destructive" : active(c.status) ? "secondary" : "outline"}>{statusLabel(c.status)}</Badge></div>
            <div className="mt-1 text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString("pl-BE")} · {c.coupon_type} · {couponLegs.length} zdarzenia</div>
            <div className="mt-3 grid gap-2">
              {couponLegs.map((l,index) => {
                const p = predictionById.get(l.prediction_id);
                const matchId = p?.match_id ?? l.match_id ?? "";
                const result = resultByMatchId.get(matchId);
                const hasScore = result?.home_score != null && result?.away_score != null;
                const pick = l.pick ?? p?.selection ?? "—";
                return <div key={l.id} className="rounded-lg border border-border p-3">
                  <div className="eyebrow">ZDARZENIE {index+1}</div>
                  <div className="mt-1 font-semibold">{matchLabel(matchById.get(matchId))}</div>
                  <div className="mt-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"><div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Wybrany typ</div><div className="text-sm font-bold">{formatCouponSelection(p?.market ?? (l.prediction_type === "DC" ? "DOUBLE_CHANCE" : l.prediction_type), pick)}</div></div>
                  <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm"><span>Kurs <strong>{fmtOdds(l.odds ?? p?.odds ?? null)}</strong></span><span className="text-xs text-muted-foreground">{String(p?.data_coverage?.odds_bookmaker ?? "Zapisany kurs")}</span></div>
                  <div className="mt-2 border-t border-border pt-2 text-xs text-muted-foreground">{hasScore ? `Wynik: ${result!.home_score}:${result!.away_score} · ${result!.verified ? "potwierdzony" : "niepotwierdzony"}` : "Wynik: oczekuje na potwierdzenie"} · Rozliczenie typu: {statusLabel(l.status)}</div>
                </div>;
              })}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3 sm:grid-cols-3">
              <div><div className="eyebrow">Stawka</div><div className="num text-lg font-bold">{fmtMoney(totals.stake)}</div></div>
              <div><div className="eyebrow">Kurs łączny</div><div className="num text-lg font-bold">{fmtOdds(totals.combinedOdds)}</div></div>
              <div><div className="eyebrow">Zwrot brutto</div><div className="num text-lg font-bold">{fmtMoney(totals.grossReturn)}</div></div>
            </div>
            {totals.netProfit != null && <div className="mt-1 text-xs text-muted-foreground">Zysk netto: <strong className="text-foreground">{fmtMoney(totals.netProfit)}</strong>.</div>}
          </article>;
        })}
      </div>}
    </>}
  </div>;
}
