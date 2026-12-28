import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Ticket, Target, RefreshCw, AlertTriangle, History, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader, StatCard } from "@/components/app/ui-bits";
import { fmtMoney, fmtPct } from "@/lib/format";
import {
  getCouponAnalyticsType,
  getCouponLedgerFinancials,
  isSettledCouponStatus,
  normalizeCouponStatus,
  summarizeCoupons,
} from "@/lib/coupon-analytics";
import { formatCouponSelection } from "@/lib/coupon-display";
import { isCouponInCleanHistory } from "@/lib/coupon-history-policy";
import logo from "@/assets/logo.png";

type Dashboard = {
  ok: boolean;
  day: string;
  matches_today: number;
  predictions_today: number;
  coupons_in_play: number;
  bankroll: number | null;
  currency: string;
};
type CouponLeg = {
  id: string;
  leg_number: number;
  status: string;
  odds: number | null;
  home_team?: string | null;
  away_team?: string | null;
  competition?: string | null;
  market?: string | null;
  selection?: string | null;
  home_score?: number | null;
  away_score?: number | null;
  result_verified?: boolean | number | null;
  result_source?: string | null;
};
type Coupon = {
  id: string;
  name: string | null;
  coupon_type: string;
  status: string;
  stake: number | null;
  potential_return: number | null;
  recorded_return?: number | null;
  return_transaction_count?: number;
  recorded_stake?: number | null;
  stake_transaction_count?: number;
  source_class?: string | null;
  combined_odds?: number | null;
  created_at: string;
  settled_at?: string | null;
  legs?: CouponLeg[];
};
type CouponsResponse = { ok: boolean; coupons: Coupon[] };

async function loadDashboard(): Promise<Dashboard> {
  const response = await fetch("/api/d1/dashboard", { credentials: "same-origin", cache: "no-store" });
  const result = await response.json() as Dashboard & { error?: string };
  if (!response.ok || !result.ok) throw new Error(result.error ?? "Nie udało się pobrać danych z D1.");
  return result;
}
async function loadCoupons(): Promise<CouponsResponse> {
  const response = await fetch("/api/d1/coupons", { credentials: "same-origin", cache: "no-store" });
  const result = await response.json() as CouponsResponse & { error?: string };
  if (!response.ok || !result.ok) throw new Error(result.error ?? "Nie udało się pobrać historii kuponów.");
  return result;
}
const groups = [
  { type: "MAIN", title: "MAIN", subtitle: "Kupony pojedyncze" },
  { type: "MEGA", title: "MEGA", subtitle: "Kupony AKO" },
  { type: "JACKPOT", title: "JACKPOT", subtitle: "Kupony wysokiego AKO" },
  { type: "TADZIA", title: "KUPONY TADZIA", subtitle: "Autorski kupon · 3 mecze · EV ≥5%" },
] as const;
function statusLabel(status: string) {
  const normalized = normalizeCouponStatus(status);
  return ({
    pending: "W grze", open: "W grze", in_play: "W grze",
    won: "Wygrany", lost: "Przegrany", void: "Zwrot",
    cancelled: "Anulowany", canceled: "Anulowany",
  } as Record<string, string>)[normalized] ?? status;
}
function statusVariant(status: string): "success" | "destructive" | "secondary" | "outline" {
  const normalized = normalizeCouponStatus(status);
  if (normalized === "won") return "success";
  if (normalized === "lost") return "destructive";
  if (["pending", "open", "in_play"].includes(normalized)) return "secondary";
  return "outline";
}
function couponType(coupon: Coupon) {
  return getCouponAnalyticsType(coupon.coupon_type);
}
function couponNet(coupon: Coupon): number | null {
  if (!isSettledCouponStatus(coupon.status)) return null;
  const finance = getCouponLedgerFinancials(coupon);
  return finance.complete ? finance.netProfit : null;
}
function couponReturnPresentation(coupon: Coupon): {
  label: string;
  amount: number | null;
  incomplete: boolean;
} {
  const isPaper = String(coupon.source_class ?? "UNCLASSIFIED").trim().toUpperCase() === "PAPER";
  if (!isSettledCouponStatus(coupon.status)) {
    const potential = coupon.potential_return == null ? null : Number(coupon.potential_return);
    return {
      label: "Potencjalny zwrot",
      amount: potential != null && Number.isFinite(potential) && potential >= 0 ? potential : null,
      incomplete: false,
    };
  }
  if (isPaper) {
    return { label: "Poza oficjalnym bilansem", amount: null, incomplete: false };
  }
  const finance = getCouponLedgerFinancials(coupon);
  return {
    label: finance.complete ? "Wypłata / zwrot z rejestru" : "Rozliczenie finansowe niepełne",
    amount: finance.complete ? finance.payout : null,
    incomplete: !finance.complete,
  };
}
function groupStats(coupons: Coupon[]) {
  const stats = summarizeCoupons(coupons);
  return { ...stats, active: stats.pending, voided: stats.void, profit: stats.netProfit };
}
function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pl-BE");
}

export const Route = createFileRoute("/_authenticated/panel")({
  head: () => ({ meta: [{ title: "Panel — MONEYBALL GLOBAL 2.0" }] }),
  component: Panel,
});

function Panel() {
  const [expandedType, setExpandedType] = useState<string | null>(null);
  const dashboard = useQuery({ queryKey: ["d1-dashboard"], queryFn: loadDashboard, refetchOnWindowFocus: true, refetchOnReconnect: true, refetchInterval: 60_000, staleTime: 20_000 });
  const couponQuery = useQuery({ queryKey: ["d1-dashboard-coupons"], queryFn: loadCoupons, refetchOnWindowFocus: true, refetchOnReconnect: true, refetchInterval: 60_000, staleTime: 20_000 });
  const data = dashboard.data;
  const coupons = (couponQuery.data?.coupons ?? []).filter(isCouponInCleanHistory);
  const allStats = groupStats(coupons);
  const completed = [...coupons].filter(c => isSettledCouponStatus(c.status))
    .sort((a, b) => String(b.settled_at ?? b.created_at).localeCompare(String(a.settled_at ?? a.created_at))).slice(0, 8);
  const outcomeSegments = [
    { label: "Wygrane", value: allStats.won, color: "bg-primary" },
    { label: "Przegrane", value: allStats.lost, color: "bg-destructive" },
    { label: "W grze", value: allStats.pending, color: "bg-warning" },
    { label: "Zwroty / anulowane", value: allStats.void + allStats.cancelled, color: "bg-muted-foreground/70" },
  ];
  const outcomeTotal = outcomeSegments.reduce((total, segment) => total + segment.value, 0);

  return (
    <div>
      <PageHeader
        eyebrow="Cloudflare D1 · Europe/Brussels"
        title="Panel"
        description="Wyniki, historia i rentowność kuponów MONEYBALL w jednym miejscu."
        actions={<Button variant="outline" onClick={() => { void dashboard.refetch(); void couponQuery.refetch(); }} disabled={dashboard.isFetching || couponQuery.isFetching}><RefreshCw className={dashboard.isFetching || couponQuery.isFetching ? "animate-spin" : ""} /> Odśwież</Button>}
      />
      <section className="surface-hero dashboard-hero mb-5 overflow-hidden p-4 sm:p-6">
        <div className="dashboard-hero-art" aria-hidden="true">
          <svg viewBox="0 0 360 220" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="1" y="1" width="358" height="218" rx="18" stroke="currentColor" strokeOpacity=".36" />
            <path d="M180 1V219M1 110H359" stroke="currentColor" strokeOpacity=".34" />
            <circle cx="180" cy="110" r="52" stroke="currentColor" strokeOpacity=".42" />
            <circle cx="180" cy="110" r="3" fill="currentColor" />
            <path d="M1 66H48V154H1M359 66H312V154H359" stroke="currentColor" strokeOpacity=".38" />
            <path d="M1 85H22V135H1M359 85H338V135H359" stroke="currentColor" strokeOpacity=".38" />
            <path d="M1 18H27V202H1M359 18H333V202H359" stroke="currentColor" strokeOpacity=".18" />
          </svg>
          <div className="dashboard-hero-ball"><img src={logo} alt="" /></div>
          <span className="dashboard-hero-orbit dashboard-hero-orbit--one" />
          <span className="dashboard-hero-orbit dashboard-hero-orbit--two" />
        </div>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
                <span className="size-1.5 rounded-full bg-primary" /> Centrum operacyjne
              </span>
              <span className="text-xs text-muted-foreground">Europa · czas belgijski</span>
            </div>
            <h2 className="mt-3 font-display text-3xl font-bold tracking-wide sm:text-4xl">Twoje MONEYBALL</h2>
            <p className="mt-1 max-w-xl text-sm leading-6 text-muted-foreground">
              Mecze, prognozy, kupony i rozliczenia w jednym przejrzystym miejscu. Dane panelu odświeżają się automatycznie.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild><Link to="/mecze"><CalendarDays /> Przejdź do meczów</Link></Button>
            <Button variant="outline" asChild><Link to="/kupony" search={{couponType:"ALL",couponDate:"yesterday"}}><Ticket /> Moje kupony</Link></Button>
            <Button variant="outline" asChild><Link to="/statystyki"><BarChart3 /> Statystyki</Link></Button>
          </div>
        </div>
        {data?.day && <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3 text-xs text-muted-foreground">
          <span>Dzień operacyjny: <strong className="text-foreground">{data.day}</strong></span>
          <span className="inline-flex items-center gap-1.5"><RefreshCw className="size-3" /> Automatyczne odświeżanie co minutę</span>
        </div>}
      </section>
      {dashboard.isLoading && <div className="surface-card p-5 text-sm text-muted-foreground">Ładowanie panelu z Cloudflare D1…</div>}
      {dashboard.isError && <div role="alert" className="surface-card mb-4 flex gap-3 border-destructive/40 p-4 text-sm">
        <AlertTriangle className="size-5 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1"><strong>Nie udało się otworzyć danych panelu.</strong><p className="mt-1 text-muted-foreground">{dashboard.error instanceof Error ? dashboard.error.message : "Błąd połączenia z D1."}</p><Button className="mt-3" size="sm" onClick={() => void dashboard.refetch()}>Spróbuj ponownie</Button></div>
      </div>}
      {data && <>
        <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Kupony w historii" value={couponQuery.isLoading ? "…" : couponQuery.isError ? "—" : allStats.total} icon={Ticket} />
          <StatCard label="Rozliczone (W + P)" value={couponQuery.isLoading ? "…" : couponQuery.isError ? "—" : allStats.settled} icon={History} />
          <StatCard label="Skuteczność kuponów" value={couponQuery.isLoading ? "…" : couponQuery.isError ? "—" : fmtPct(allStats.winRate)} icon={Target} />
          <StatCard label="W grze" value={couponQuery.isLoading ? "…" : couponQuery.isError ? "—" : allStats.active} icon={CalendarDays} />
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-border px-3 py-2 text-xs text-muted-foreground">
          <span>Dzisiaj: <strong className="text-foreground">{data.matches_today}</strong> meczów</span>
          <span>Prognozy: <strong className="text-foreground">{data.predictions_today}</strong></span>
          <span>Bankroll: <strong className="text-foreground">{data.bankroll == null ? "—" : fmtMoney(data.bankroll)}</strong></span>
        </div>

        <section className="surface-card mb-4 p-4">
          <div className="flex items-center justify-between gap-2">
            <div><div className="eyebrow text-primary">Wynik całego MONEYBALL</div><h2 className="mt-1 text-xl font-bold">Bilans kuponów</h2></div>
            <History className="size-6 text-muted-foreground" />
          </div>
          {couponQuery.isLoading ? <p className="mt-3 text-sm text-muted-foreground">Ładowanie historii kuponów…</p> : couponQuery.isError ? <div role="alert" className="mt-3 text-sm text-destructive">Nie udało się pobrać statystyk kuponów. {couponQuery.error instanceof Error ? couponQuery.error.message : ""}</div> : <>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">Wygrane</div><div className="num mt-1 text-2xl font-bold">{allStats.won}</div></div>
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">Przegrane</div><div className="num mt-1 text-2xl font-bold">{allStats.lost}</div></div>
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">Zwroty / anulowane</div><div className="num mt-1 text-2xl font-bold">{allStats.void + allStats.cancelled}</div></div>
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">Skuteczność</div><div className="num mt-1 text-2xl font-bold">{fmtPct(allStats.winRate)}</div></div>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
              <div><div className="eyebrow">Bilans netto</div><div className={`num mt-1 text-2xl font-bold ${allStats.profit == null ? "text-muted-foreground" : allStats.profit >= 0 ? "text-primary" : "text-destructive"}`}>{allStats.profit == null ? "—" : (allStats.profit > 0 ? "+" : "") + fmtMoney(allStats.profit)}</div></div>
              <div className="text-right"><div className="eyebrow">ROI</div><div className="num mt-1 text-2xl font-bold">{fmtPct(allStats.roi)}</div></div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Skuteczność liczy wyłącznie wygrane i przegrane kupony. Zwroty, anulowane i oczekujące są raportowane osobno.</p>
            <div className="mt-4 border-t border-border/80 pt-4">
              <div className="flex items-center justify-between gap-3">
                <span className="eyebrow text-primary">Struktura kuponów</span>
                <span className="num text-xs text-muted-foreground">{outcomeTotal} łącznie</span>
              </div>
              {outcomeTotal === 0 ? <p className="mt-2 text-sm text-muted-foreground">Brak zapisanych kuponów do pokazania.</p> : <>
                <div className="mt-3 flex h-3 overflow-hidden rounded-full bg-muted" role="img" aria-label="Wykres struktury statusów kuponów">
                  {outcomeSegments.filter(segment => segment.value > 0).map(segment => (
                    <div key={segment.label} className={segment.color} style={{ width: (segment.value / outcomeTotal * 100) + "%" }} title={segment.label + ": " + segment.value} />
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
                  {outcomeSegments.map(segment => (
                    <div key={segment.label} className="flex min-w-0 items-center gap-2 text-xs">
                      <span className={"size-2.5 shrink-0 rounded-full " + segment.color} />
                      <span className="min-w-0 truncate text-muted-foreground">{segment.label}</span>
                      <strong className="num ml-auto">{segment.value}</strong>
                    </div>
                  ))}
                </div>
              </>}
            </div>
            {allStats.financialRecordsMissing > 0 && <p className="mt-3 text-xs text-warning">Brakuje pełnych kwot dla {allStats.financialRecordsMissing} rozliczonych kuponów. Bilans i ROI nie są szacowane.</p>}
          </>}
        </section>

        <section className="mb-4">
          <div className="mb-2 flex items-center justify-between gap-2"><h2 className="font-bold uppercase">Nasze trzy rodzaje kuponów</h2><Button size="sm" variant="outline" asChild><Link to="/kupony" search={{couponType:"ALL",couponDate:"yesterday"}}>Otwórz zakładkę Kupony</Link></Button></div>
          <div className="grid gap-3 sm:grid-cols-3">
            {groups.map(group => {
              const own = coupons.filter(c => couponType(c) === group.type);
              const stats = groupStats(own);
              const expanded = expandedType === group.type;
              return <article key={group.type} className="surface-card p-4">
                <button type="button" className="flex w-full items-start justify-between gap-2 text-left" aria-expanded={expanded} aria-controls={`dashboard-coupons-${group.type}`} onClick={() => setExpandedType(expanded ? null : group.type)}>
                  <span><span className="eyebrow text-primary">{group.title}</span><span className="mt-1 block font-bold">{group.subtitle}</span><span className="mt-1 block text-xs text-muted-foreground">{stats.total} zapisanych kuponów · dotknij, aby zobaczyć listę</span></span>
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border"><Ticket className="size-5 text-primary" /></span>
                </button>
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div><div className="text-muted-foreground">W grze</div><strong className="num text-lg">{stats.active}</strong></div>
                  <div><div className="text-muted-foreground">Wygrane / przegrane</div><strong className="num text-lg">{stats.won} / {stats.lost}</strong></div>
                  <div><div className="text-muted-foreground">Skuteczność</div><strong className="num text-lg">{stats.winRate == null ? "—" : stats.winRate.toFixed(1) + "%"}</strong></div>
                  <div><div className="text-muted-foreground">ROI</div><strong className="num text-lg">{stats.roi == null ? "—" : (stats.roi > 0 ? "+" : "") + stats.roi.toFixed(1) + "%"}</strong></div>
                </div>
                <div className="mt-3 border-t border-border pt-3"><div className="text-xs text-muted-foreground">Bilans netto</div><div className={`num text-xl font-bold ${stats.profit == null ? "text-muted-foreground" : stats.profit >= 0 ? "text-primary" : "text-destructive"}`}>{stats.profit == null ? "—" : (stats.profit > 0 ? "+" : "") + fmtMoney(stats.profit)}</div></div>
                {expanded && <div id={`dashboard-coupons-${group.type}`} className="mt-4 space-y-3 border-t border-border pt-3">
                  {own.length === 0 ? <p className="text-sm text-muted-foreground">Nie zapisano jeszcze kuponów tego rodzaju.</p> : own.map(c => {
                    const returnInfo = couponReturnPresentation(c);
                    return <div key={c.id} className="rounded-lg border border-border p-3">
                    <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="break-words font-semibold">{c.name || group.title}</div><div className="mt-1 text-xs text-muted-foreground">{dateLabel(c.created_at)} · stawka {fmtMoney(Number(c.stake ?? 5))}</div></div><Badge variant={statusVariant(c.status)}>{statusLabel(c.status)}</Badge></div>
                    <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>Kurs AKO: {c.combined_odds == null ? "—" : Number(c.combined_odds).toFixed(2)}</span><span>{returnInfo.label}: {returnInfo.amount == null ? "—" : fmtMoney(returnInfo.amount)}</span></div>
                    {returnInfo.incomplete && <p className="mt-1 text-xs text-warning">Brakuje zgodnych wpisów stawki lub wypłaty w rejestrze bankrolla. Nie pokazuję prognozy jako otrzymanej wypłaty.</p>}
                    {c.legs && c.legs.length > 0 && <div className="mt-2 space-y-1">
                      {c.legs.slice().sort((a,b) => a.leg_number - b.leg_number).map((leg,index) => <div key={leg.id} className="rounded-md bg-muted/40 p-2 text-xs">
                        <div className="flex items-center justify-between gap-2"><span className="font-medium">{leg.home_team || "Drużyna"} – {leg.away_team || "Drużyna"}</span><span className="shrink-0 text-muted-foreground">{leg.odds == null ? "—" : Number(leg.odds).toFixed(2)}</span></div>
                        <div className="mt-1 text-muted-foreground">{leg.competition || "Rozgrywki"} · {statusLabel(leg.status)}</div>
                        {leg.market && leg.selection && <div className="mt-1 font-semibold">{formatCouponSelection(leg.market, leg.selection)}</div>}
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                          <span>{leg.home_score != null && leg.away_score != null
                            ? "Wynik: " + leg.home_score + ":" + leg.away_score + " · " + (leg.result_verified === true || Number(leg.result_verified) === 1 ? "potwierdzony" : "niepotwierdzony")
                            : "Wynik: oczekuje na potwierdzenie"}</span>
                        </div>
                      </div>)}
                    </div>}
                    <div className={`mt-2 text-right text-sm font-bold ${couponNet(c) == null ? "text-muted-foreground" : couponNet(c)! > 0 ? "text-primary" : couponNet(c)! < 0 ? "text-destructive" : "text-muted-foreground"}`}>Wynik netto: {couponNet(c) == null ? "—" : (couponNet(c)! > 0 ? "+" : "") + fmtMoney(couponNet(c))}</div>
                  </div>;
                  })}
                  <Button size="sm" variant="outline" className="w-full" asChild><Link to="/kupony" search={{couponType:"ALL",couponDate:"yesterday"}}>Przejdź do pełnej listy kuponów</Link></Button>
                </div>}
              </article>;
            })}
          </div>
        </section>

        <section className="surface-card mb-4 p-4">
          <div className="flex items-center justify-between gap-2"><div><div className="eyebrow text-primary">Archiwum</div><h2 className="mt-1 text-lg font-bold">Ostatnie rozliczone kupony</h2></div><History className="size-5 text-muted-foreground" /></div>
          {couponQuery.isError ? <p className="mt-3 text-sm text-destructive">Nie udało się odczytać historii rozliczeń. Spróbuj odświeżyć panel.</p> : completed.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nie ma jeszcze rozliczonych kuponów w historii.</p> : <div className="mt-3 divide-y divide-border">
            {completed.map(c => {
              const net = couponNet(c);
              return <div key={c.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><div className="truncate font-semibold">{c.name || couponType(c)}</div><div className="mt-1 text-xs text-muted-foreground">{couponType(c)} · {dateLabel(c.settled_at ?? c.created_at)}</div></div>
                <div className="shrink-0 text-right"><Badge variant={statusVariant(c.status)}>{statusLabel(c.status)}</Badge><div className={`num mt-1 text-sm font-bold ${net == null ? "text-muted-foreground" : net > 0 ? "text-primary" : net < 0 ? "text-destructive" : "text-muted-foreground"}`}>{net == null ? "—" : (net > 0 ? "+" : "") + fmtMoney(net)}</div></div>
              </div>;
            })}
          </div>}
          <Button className="mt-3 w-full" variant="outline" asChild><Link to="/kupony" search={{couponType:"ALL",couponDate:"yesterday"}}>Pełna historia i szczegóły kuponów</Link></Button>
        </section>

        <div className="surface-card p-4">
          <div className="eyebrow text-primary">Połączenie aktywne</div>
          <h2 className="mt-1 text-lg font-bold">Dane odczytane z Cloudflare D1</h2>
          <p className="mt-2 text-sm text-muted-foreground">Data operacyjna: {data.day}. Statystyki i historia są pobierane z zapisanych kuponów, bez ingerencji w generator.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild><Link to="/mecze">Mecze</Link></Button>
            <Button variant="outline" asChild><Link to="/kupony" search={{couponType:"ALL",couponDate:"yesterday"}}>Kupony</Link></Button>
            <Button variant="outline" asChild><Link to="/bankroll">Bankroll</Link></Button>
          </div>
        </div>
      </>}
    </div>
  );
}
