import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Ticket, Wallet, Target, RefreshCw, AlertTriangle, History, TrendingUp, TrendingDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader, StatCard } from "@/components/app/ui-bits";
import { fmtMoney } from "@/lib/format";

type Dashboard = {
  ok: boolean;
  day: string;
  matches_today: number;
  predictions_today: number;
  coupons_in_play: number;
  bankroll: number | null;
  currency: string;
};
type Coupon = {
  id: string;
  name: string | null;
  coupon_type: string;
  status: string;
  stake: number | null;
  potential_return: number | null;
  created_at: string;
  settled_at?: string | null;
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
] as const;
function statusLabel(status: string) {
  return ({ pending: "W grze", open: "W grze", in_play: "W grze", won: "Wygrany", lost: "Przegrany", void: "Zwrot", cancelled: "Anulowany" } as Record<string, string>)[status] ?? status;
}
function statusVariant(status: string): "success" | "destructive" | "secondary" | "outline" {
  if (status === "won") return "success";
  if (status === "lost") return "destructive";
  if (["pending", "open", "in_play"].includes(status)) return "secondary";
  return "outline";
}
function couponType(coupon: Coupon) {
  const type = String(coupon.coupon_type ?? "").toUpperCase();
  if (type === "EXTRA") return "MEGA";
  return type;
}
function groupStats(coupons: Coupon[]) {
  const won = coupons.filter(c => c.status === "won");
  const lost = coupons.filter(c => c.status === "lost");
  const active = coupons.filter(c => ["pending", "open", "in_play"].includes(c.status));
  const stake = (c: Coupon) => Math.max(0, Number(c.stake ?? 5));
  const returned = (c: Coupon) => Math.max(0, Number(c.potential_return ?? 0));
  const profit = won.reduce((sum, c) => sum + returned(c) - stake(c), 0) - lost.reduce((sum, c) => sum + stake(c), 0);
  return { won: won.length, lost: lost.length, active: active.length, profit, settled: won.length + lost.length };
}

export const Route = createFileRoute("/_authenticated/panel")({
  head: () => ({ meta: [{ title: "Panel — MONEYBALL GLOBAL 2.0" }] }),
  component: Panel,
});

function Panel() {
  const dashboard = useQuery({ queryKey: ["d1-dashboard"], queryFn: loadDashboard, refetchOnWindowFocus: true });
  const couponQuery = useQuery({ queryKey: ["d1-dashboard-coupons"], queryFn: loadCoupons, refetchOnWindowFocus: true });
  const data = dashboard.data;
  const coupons = couponQuery.data?.coupons ?? [];
  const allStats = groupStats(coupons);
  const completed = [...coupons].filter(c => ["won", "lost", "void", "cancelled"].includes(c.status))
    .sort((a, b) => String(b.settled_at ?? b.created_at).localeCompare(String(a.settled_at ?? a.created_at))).slice(0, 8);

  return (
    <div>
      <PageHeader
        eyebrow="Cloudflare D1 · Europe/Brussels"
        title="Panel"
        description="Wyniki, historia i rentowność kuponów MONEYBALL w jednym miejscu."
        actions={<Button variant="outline" onClick={() => { void dashboard.refetch(); void couponQuery.refetch(); }} disabled={dashboard.isFetching || couponQuery.isFetching}><RefreshCw className={dashboard.isFetching || couponQuery.isFetching ? "animate-spin" : ""} /> Odśwież</Button>}
      />
      {dashboard.isLoading && <div className="surface-card p-5 text-sm text-muted-foreground">Ładowanie panelu z bezpiecznej bazy D1…</div>}
      {dashboard.isError && <div role="alert" className="surface-card mb-4 flex gap-3 border-destructive/40 p-4 text-sm">
        <AlertTriangle className="size-5 shrink-0 text-destructive" />
        <div className="min-w-0 flex-1"><strong>Nie udało się otworzyć danych panelu.</strong><p className="mt-1 text-muted-foreground">{dashboard.error instanceof Error ? dashboard.error.message : "Błąd połączenia z D1."}</p><Button className="mt-3" size="sm" onClick={() => void dashboard.refetch()}>Spróbuj ponownie</Button></div>
      </div>}
      {data && <>
        <div className="mb-4 grid grid-cols-2 gap-3">
          <StatCard label="Mecze dzisiaj" value={data.matches_today} icon={CalendarDays} />
          <StatCard label="Prognozy dzisiaj" value={data.predictions_today} icon={Target} />
          <StatCard label="Kupony w grze" value={data.coupons_in_play} icon={Ticket} />
          <StatCard label="Bankroll" value={data.bankroll == null ? "—" : fmtMoney(data.bankroll)} icon={Wallet} />
        </div>

        <section className="surface-card mb-4 p-4">
          <div className="flex items-center justify-between gap-2">
            <div><div className="eyebrow text-primary">Wynik całego MONEYBALL</div><h2 className="mt-1 text-xl font-bold">Bilans kuponów</h2></div>
            <History className="size-6 text-muted-foreground" />
          </div>
          {couponQuery.isError ? <div role="alert" className="mt-3 text-sm text-destructive">Nie udało się pobrać statystyk kuponów. {couponQuery.error instanceof Error ? couponQuery.error.message : ""}</div> : <>
            <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">Wygrane</div><div className="num mt-1 text-2xl font-bold">{allStats.won}</div></div>
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">Przegrane</div><div className="num mt-1 text-2xl font-bold">{allStats.lost}</div></div>
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">W grze</div><div className="num mt-1 text-2xl font-bold">{allStats.active}</div></div>
              <div className="rounded-xl border border-border p-3"><div className="eyebrow">Bilans netto</div><div className={`num mt-1 text-2xl font-bold ${allStats.profit >= 0 ? "text-primary" : "text-destructive"}`}>{allStats.profit > 0 ? "+" : ""}{fmtMoney(allStats.profit)}</div></div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Bilans obejmuje rozliczone kupony: wygrana = zwrot minus stawka, przegrana = minus stawka. Kupony w grze nie są doliczane do zysku.</p>
          </>}
        </section>

        <section className="mb-4">
          <div className="mb-2 flex items-center justify-between gap-2"><h2 className="font-bold uppercase">Nasze trzy rodzaje kuponów</h2><Button size="sm" asChild><Link to="/kupony">Otwórz wszystkie kupony</Link></Button></div>
          <div className="grid gap-3 sm:grid-cols-3">
            {groups.map(group => {
              const own = coupons.filter(c => couponType(c) === group.type);
              const stats = groupStats(own);
              return <article key={group.type} className="surface-card p-4">
                <div className="flex items-start justify-between gap-2"><div><div className="eyebrow text-primary">{group.title}</div><h3 className="mt-1 font-bold">{group.subtitle}</h3></div><Ticket className="size-5 text-muted-foreground" /></div>
                <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                  <div><div className="text-muted-foreground">W grze</div><strong className="num text-lg">{stats.active}</strong></div>
                  <div><div className="text-muted-foreground">Wygrane / przegrane</div><strong className="num text-lg">{stats.won} / {stats.lost}</strong></div>
                </div>
                <div className="mt-3 border-t border-border pt-3"><div className="text-xs text-muted-foreground">Bilans netto</div><div className={`num text-xl font-bold ${stats.profit >= 0 ? "text-primary" : "text-destructive"}`}>{stats.profit > 0 ? "+" : ""}{fmtMoney(stats.profit)}</div></div>
                <Button className="mt-3 w-full" variant="outline" asChild><Link to="/kupony">Zobacz kupony {group.title}</Link></Button>
              </article>;
            })}
          </div>
        </section>

        <section className="surface-card mb-4 p-4">
          <div className="flex items-center justify-between gap-2"><div><div className="eyebrow text-primary">Archiwum</div><h2 className="mt-1 text-lg font-bold">Ostatnie rozliczone kupony</h2></div><History className="size-5 text-muted-foreground" /></div>
          {completed.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Nie ma jeszcze rozliczonych kuponów w historii.</p> : <div className="mt-3 divide-y divide-border">
            {completed.map(c => {
              const net = c.status === "won" ? Math.max(0, Number(c.potential_return ?? 0)) - Math.max(0, Number(c.stake ?? 5)) : c.status === "lost" ? -Math.max(0, Number(c.stake ?? 5)) : 0;
              return <div key={c.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0"><div className="truncate font-semibold">{c.name || couponType(c)}</div><div className="mt-1 text-xs text-muted-foreground">{couponType(c)} · {new Date(c.settled_at ?? c.created_at).toLocaleDateString("pl-BE")}</div></div>
                <div className="shrink-0 text-right"><Badge variant={statusVariant(c.status)}>{statusLabel(c.status)}</Badge><div className={`num mt-1 text-sm font-bold ${net > 0 ? "text-primary" : net < 0 ? "text-destructive" : "text-muted-foreground"}`}>{net > 0 ? "+" : ""}{fmtMoney(net)}</div></div>
              </div>;
            })}
          </div>}
          <Button className="mt-3 w-full" variant="outline" asChild><Link to="/kupony">Pełna historia i szczegóły kuponów</Link></Button>
        </section>

        <div className="surface-card p-4">
          <div className="eyebrow text-primary">Połączenie aktywne</div>
          <h2 className="mt-1 text-lg font-bold">Dane odczytane z Cloudflare D1</h2>
          <p className="mt-2 text-sm text-muted-foreground">Data operacyjna: {data.day}. Statystyki i historia są pobierane z zapisanych kuponów, bez ingerencji w generator.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button asChild><Link to="/mecze">Mecze</Link></Button>
            <Button variant="outline" asChild><Link to="/kupony">Kupony</Link></Button>
            <Button variant="outline" asChild><Link to="/bankroll">Bankroll</Link></Button>
          </div>
        </div>
      </>}
    </div>
  );
}
