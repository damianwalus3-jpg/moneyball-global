import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Ticket, Wallet, Target, RefreshCw, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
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

async function loadDashboard(): Promise<Dashboard> {
  const response = await fetch("/api/d1/dashboard", { credentials: "same-origin", cache: "no-store" });
  const result = await response.json() as Dashboard & { error?: string };
  if (!response.ok || !result.ok) throw new Error(result.error ?? "Nie udało się pobrać danych z D1.");
  return result;
}

export const Route = createFileRoute("/_authenticated/panel")({
  head: () => ({ meta: [{ title: "Panel — MONEYBALL GLOBAL 2.0" }] }),
  component: Panel,
});

function Panel() {
  const dashboard = useQuery({ queryKey: ["d1-dashboard"], queryFn: loadDashboard, refetchOnWindowFocus: true });
  const data = dashboard.data;

  return (
    <div>
      <PageHeader
        eyebrow="Cloudflare D1 · Europe/Brussels"
        title="Panel"
        description="Bezpośredni dostęp do Twoich danych MONEYBALL."
        actions={<Button variant="outline" onClick={() => void dashboard.refetch()} disabled={dashboard.isFetching}><RefreshCw className={dashboard.isFetching ? "animate-spin" : ""} /> Odśwież</Button>}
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
        <div className="surface-card p-4">
          <div className="eyebrow text-primary">Połączenie aktywne</div>
          <h2 className="mt-1 text-lg font-bold">Dane odczytane z Cloudflare D1</h2>
          <p className="mt-2 text-sm text-muted-foreground">Data operacyjna: {data.day}. Supabase nie jest wymagany do otwarcia tego panelu.</p>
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
