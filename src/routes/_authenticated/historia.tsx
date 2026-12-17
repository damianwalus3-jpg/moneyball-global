import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { CheckCircle2, History, RefreshCw, Search, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { fetchD1History, type D1HistoryCursor } from "@/lib/d1-api";
import { fmtOdds, fmtPct } from "@/lib/format";

type R = Record<string, unknown>;
type HistoryFilter = "all" | "approved" | "rejected";

export const Route = createFileRoute("/_authenticated/historia")({
  head: () => ({ meta: [{ title: "Historia — MONEYBALL GLOBAL 2.0" }] }),
  component: Historia,
});

function val(value: unknown, fallback = "—") {
  return value == null || value === "" ? fallback : String(value);
}

function dateLabel(value: unknown) {
  if (!value) return "Data nieznana";
  const date = new Date(String(value));
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleString("pl-BE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Historia() {
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const [search, setSearch] = useState("");
  const q = useInfiniteQuery({
    queryKey: ["d1-history"],
    queryFn: ({ pageParam }) => fetchD1History(100, pageParam),
    initialPageParam: null as D1HistoryCursor | null,
    getNextPageParam: (lastPage) => lastPage.next_cursor ?? undefined,
    staleTime: 20_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: (query) => (query.state.data?.pages.length ?? 0) > 1 ? false : 60_000,
    refetchIntervalInBackground: false,
  });

  const rows = (q.data?.pages.flatMap((page) => page.predictions) ?? []) as R[];
  const approved = rows.filter((row) => row["verdict"] === "WYBRANY").length;
  const rejected = rows.length - approved;
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pl");
    return rows.filter((row) => {
      const chosen = row["verdict"] === "WYBRANY";
      if (filter === "approved" && !chosen) return false;
      if (filter === "rejected" && chosen) return false;
      if (!term) return true;
      const match = row["match"] && typeof row["match"] === "object" ? row["match"] as R : {};
      return [
        match["home_team"], match["away_team"], match["competition"],
        row["market"], row["selection"], row["rationale"], row["rejection_reason"],
      ].some((value) => String(value ?? "").toLocaleLowerCase("pl").includes(term));
    });
  }, [rows, filter, search]);

  if (q.isPending) return <PageLoader />;
  if (q.isError || !q.data) {
    return (
      <div role="alert" className="surface-card p-5 text-sm text-destructive">
        <strong>Nie udało się wczytać historii.</strong>
        <p className="mt-1 text-muted-foreground">{q.error?.message ?? "Błąd połączenia z MONEYBALL D1."}</p>
        <Button className="mt-3" onClick={() => void q.refetch()} disabled={q.isFetching}>Ponów próbę</Button>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Dziennik decyzji modelu"
        title="Historia"
        description="Każda zatwierdzona i odrzucona prognoza wraz z meczem, prawdopodobieństwem, kursem i uzasadnieniem."
        actions={<Button variant="outline" onClick={() => void q.refetch()} disabled={q.isFetching}><RefreshCw className={q.isFetching ? "animate-spin" : ""} /> Odśwież</Button>}
      />

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Wczytane decyzje" value={rows.length} icon={History} />
        <StatCard label="Zatwierdzone" value={approved} tone="primary" icon={CheckCircle2} />
        <StatCard label="Odrzucone" value={rejected} tone="warning" icon={XCircle} />
      </div>

      <section className="surface-card mb-4 p-3 sm:p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Szukaj drużyny, ligi lub typu…" className="pl-9" />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant={filter === "all" ? "default" : "outline"} onClick={() => setFilter("all")}>Wszystkie · {rows.length}</Button>
          <Button size="sm" variant={filter === "approved" ? "default" : "outline"} onClick={() => setFilter("approved")}>Zatwierdzone · {approved}</Button>
          <Button size="sm" variant={filter === "rejected" ? "default" : "outline"} onClick={() => setFilter("rejected")}>Odrzucone · {rejected}</Button>
        </div>
      </section>

      {rows.length === 0 ? (
        <EmptyState icon={History} title="Historia jest pusta" description="Po pierwszym skanie pojawią się tu decyzje modelu." />
      ) : filtered.length === 0 ? (
        <div className="surface-card p-5 text-sm text-muted-foreground">Nie znaleziono decyzji spełniających wybrane kryteria.</div>
      ) : (
        <div className="grid gap-3">
          {filtered.map((row) => {
            const match = row["match"] && typeof row["match"] === "object" ? row["match"] as R : {};
            const coverage = row["data_coverage"] && typeof row["data_coverage"] === "object" ? row["data_coverage"] as R : {};
            const chosen = row["verdict"] === "WYBRANY";
            const probability = row["probability"] == null ? null : Number(row["probability"]);
            const odds = row["odds"] == null ? null : Number(row["odds"]);
            return (
              <article key={val(row["id"])} className="surface-card p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="eyebrow">{val(match["competition"])} · {val(match["country"])}</div>
                    <h2 className="mt-1 font-display text-xl font-bold tracking-wide">{val(match["home_team"])} <span className="text-muted-foreground">vs</span> {val(match["away_team"])}</h2>
                    <p className="mt-1 text-xs text-muted-foreground">{dateLabel(match["kickoff_at"])} · decyzja {dateLabel(row["created_at"])}</p>
                  </div>
                  <Badge variant={chosen ? "success" : "destructive"}>{chosen ? "ZATWIERDZONA" : "ODRZUCONA"}</Badge>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3"><div className="eyebrow">Rynek</div><div className="mt-1 text-sm font-semibold">{val(row["market"])}</div></div>
                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3"><div className="eyebrow">Typ</div><div className="mt-1 text-sm font-semibold">{val(row["selection"])}</div></div>
                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3"><div className="eyebrow">Prawdopodobieństwo</div><div className="num mt-1 text-lg font-semibold">{fmtPct(probability)}</div></div>
                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3"><div className="eyebrow">Kurs / EV</div><div className="num mt-1 text-lg font-semibold">{fmtOdds(odds)} <span className="text-xs text-muted-foreground">/ {val(coverage["ev_percent"])}%</span></div></div>
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">{val(row["rejection_reason"] ?? row["rationale"], "Brak dodatkowego uzasadnienia.")}</p>
              </article>
            );
          })}
        </div>
      )}
      {q.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button
            variant="outline"
            onClick={() => void q.fetchNextPage()}
            disabled={q.isFetchingNextPage}
          >
            {q.isFetchingNextPage ? "Wczytywanie starszych decyzji…" : "Wczytaj starsze decyzje"}
          </Button>
        </div>
      )}
      <p className="mt-4 text-xs text-muted-foreground">Wyniki są pobierane stronami ze wszystkich trzech baz D1. Historia jest odświeżana automatycznie; wyszukiwarka filtruje aktualnie wczytane strony. Skuteczność i rozliczenia opierają się wyłącznie na wynikach zweryfikowanych przez system.</p>
    </div>
  );
}
