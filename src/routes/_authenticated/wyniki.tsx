import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { CheckCircle2, RefreshCw, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { DataError, EmptyState, PageHeader, PageLoader, SelectionBadge, SettlementBadge, TypeBadge } from "@/components/app/ui-bits";
import { fmtMoney, fmtOdds, fmtPct, matchLabel } from "@/lib/format";
import { resultsPagesQuery } from "@/lib/queries";
import { useAction } from "@/lib/use-action";
import { brusselsDayKey, fmtTime } from "@/lib/time";
import { runD1ResultsSync, type D1ResultsSyncSummary } from "@/lib/d1-api";
import type { Prediction } from "@/lib/types";

export const Route = createFileRoute("/_authenticated/wyniki")({
  loader: ({ context }) => context.queryClient.ensureInfiniteQueryData(resultsPagesQuery({ filter: "all", search: "" })),
  head: () => ({ meta: [{ title: "Wyniki · MONEYBALL GLOBAL 2.0" }, { name: "description", content: "Chronologiczna historia wyników meczów i rozliczeń typów." }] }),
  pendingComponent: PageLoader,
  errorComponent: DataError,
  component: Wyniki,
});

type Filter = "all" | "final" | "rejected" | "jackpot";
function profitFor(p: Prediction): number | null {
  if (p.profit_loss != null && Number.isFinite(Number(p.profit_loss))) return Number(p.profit_loss);
  const stake = Number(p.stake ?? 5);
  if (p.settlement_status === "lost") return -stake;
  if (p.settlement_status === "void") return 0;
  if (p.settlement_status === "won" && p.odds != null && Number(p.odds) > 1) return stake * (Number(p.odds) - 1);
  return null;
}
function resultConfirmationReasonLabel(reason: string): string {
  const labels: Record<string, string> = {
    FOOTYNOMAD_MATCH_MISSING: "brak meczu w FootyNomad",
    FOOTYNOMAD_MATCH_NOT_UNIQUE: "więcej niż jeden pasujący mecz w FootyNomad",
    ESPN_MATCH_MISSING: "brak meczu w ESPN",
    ESPN_MATCH_NOT_UNIQUE: "więcej niż jeden pasujący mecz w ESPN",
    OPENLIGADB_MATCH_NOT_UNIQUE: "więcej niż jeden pasujący mecz w OpenLigaDB",
    OPENLIGADB_NOT_CONFIRMED: "OpenLigaDB nie potwierdził końcowego wyniku",
    THESPORTSDB_MATCH_NOT_UNIQUE: "więcej niż jeden pasujący mecz w TheSportsDB",
    THESPORTSDB_MATCH_MISSING: "brak dokładnego meczu w TheSportsDB",
    THESPORTSDB_NOT_CONFIRMED: "TheSportsDB nie potwierdził końcowego wyniku",
    THESPORTSDB_REQUEST_FAILED: "błąd połączenia z TheSportsDB",
    THESPORTSDB_RATE_LIMITED_REST_OF_RUN: "TheSportsDB wstrzymany po limicie HTTP 429",
    API_FOOTBALL_INDEPENDENT_SCORE_OR_STATUS_MISMATCH: "API-Football nie zgadza się z niezależnym źródłem",
    THESPORTSDB_QUERY_LIMIT_REACHED: "limit dodatkowych zapytań TheSportsDB w tym przebiegu",
    OPENMATCHDAY_MATCH_NOT_UNIQUE: "więcej niż jeden pasujący rekord Open Matchday",
    OPENMATCHDAY_SOURCE_CONFLICT: "różne źródła Open Matchday podają inny wynik",
    OPENMATCHDAY_NOT_CONFIRMED: "Open Matchday nie potwierdził końcowego wyniku",
    STATUS_MISMATCH: "różny status meczu w obu źródłach",
    VOID_STATUS_MISMATCH: "różny status przełożenia/anulowania",
    NOT_FINAL: "co najmniej jedno źródło nie potwierdziło końcowego statusu",
    FOOTYNOMAD_SCORE_MISSING: "brak wyniku w FootyNomad",
    ESPN_SCORE_MISSING: "brak wyniku w ESPN",
    SCORE_MISMATCH: "sprzeczne wyniki w źródłach",
  };
  return labels[reason] ?? reason;
}

function Wyniki() {
  const [filter, setFilter] = useState<Filter>("all");
  const [syncReport, setSyncReport] = useState<D1ResultsSyncSummary | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(handle);
  }, [search]);
  const pageQuery = useInfiniteQuery(resultsPagesQuery({ filter, search: debouncedSearch }));
  const rows = pageQuery.data?.pages.flatMap((page) => page.rows) ?? [];
  const summary = pageQuery.data?.pages[0];
  const refresh = useAction(async () => {
    const response = await runD1ResultsSync();
    setSyncReport(response.summary);
    return { ...response.summary, status: response.status };
  }, {
    success: r => (r.status === "partial" ? "Synchronizacja częściowa" : "Synchronizacja zakończona") +
      " · potwierdzone wyniki " + (r.verified_results_saved ?? 0) +
      " · rozliczone typy " + (r.predictions_settled ?? 0),
  });

  const totalPicks = summary?.picks_count ?? 0;
  const selectedPicks = summary?.selected_picks ?? 0;
  const verified = summary?.verified ?? 0;
  const needsResult = summary?.needs_result ?? 0;
  const grouped = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = brusselsDayKey(row.match.kickoff_at!);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)!.push(row);
  }
  return <div>
    <PageHeader eyebrow="Tracker · godziny Belgii (CET/CEST)" title="Wyniki · chronologicznie" description="Wyniki meczów oraz rozliczenia typów FINAL, ODRZUCONY i JACKPOT." actions={<Button variant="outline" onClick={()=>refresh.mutate({})} disabled={refresh.isPending}><RefreshCw className={refresh.isPending ? "animate-spin" : ""}/>{refresh.isPending ? "Aktualizuję…" : "Odśwież"}</Button>} />
    {syncReport && (
      <section className="surface-card mb-4 grid gap-3 p-4" aria-live="polite">
        <div>
          <h2 className="font-semibold">Diagnostyka ostatniej synchronizacji</h2>
          <p className="text-xs text-muted-foreground">Wynik jest zapisywany dopiero po zgodnym potwierdzeniu przez dwa niezależne źródła. Gdy FootyNomad lub ESPN nie ma meczu, system może użyć TheSportsDB albo OpenLigaDB; konflikt źródeł zawsze blokuje rozliczenie.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div><div className="text-xs text-muted-foreground">FootyNomad · mecze</div><div className="num text-lg font-bold">{syncReport.footynomad_fixture_candidates ?? "—"}</div></div>
          <div><div className="text-xs text-muted-foreground">ESPN · ligi sprawdzone</div><div className="num text-lg font-bold">{syncReport.espn_leagues_queried ?? "—"}</div></div>
          <div><div className="text-xs text-muted-foreground">ESPN · mecze</div><div className="num text-lg font-bold">{syncReport.espn_fixtures_received ?? "—"}</div></div>
          <div><div className="text-xs text-muted-foreground">TheSportsDB · zapytania / mecze</div><div className="num text-lg font-bold">{syncReport.the_sports_db_queries ?? 0} / {syncReport.the_sports_db_fixtures_received ?? 0}</div></div>
          <div><div className="text-xs text-muted-foreground">OpenLigaDB · ligi / mecze</div><div className="num text-lg font-bold">{syncReport.openligadb_leagues_queried?.length ?? 0} / {syncReport.openligadb_fixtures_received ?? 0}</div></div>
          <div><div className="text-xs text-muted-foreground">Open Matchday · ligi / mecze</div><div className="num text-lg font-bold">{syncReport.openmatchday_competitions_queried?.length ?? 0} / {syncReport.openmatchday_fixtures_received ?? 0}</div></div>
          <div><div className="text-xs text-muted-foreground">Rozgrywki bez mapowania ESPN</div><div className="num text-lg font-bold">{syncReport.unmapped_competitions ?? "—"}</div></div>
        </div>
        {(syncReport.api_football_cooldown_until || syncReport.the_sports_db_cooldown_until || syncReport.api_football_transport) && (
          <div className="rounded-lg border border-border p-3 text-xs">
            <div className="mb-2 font-semibold">Ochrona źródeł przed limitami</div>
            {syncReport.api_football_transport && (
              <div>
                API-Football · {syncReport.api_football_transport === "direct"
                  ? "bezpośrednie wyjście Cloudflare (współdzielony adres IP)"
                  : syncReport.api_football_transport === "dedicated_egress"
                    ? "dedykowany relay"
                    : syncReport.api_football_transport}
                {syncReport.api_football_cooldown_until
                  ? " · wstrzymany do " + new Date(syncReport.api_football_cooldown_until).toLocaleString("pl-BE")
                  : ""}
              </div>
            )}
            {syncReport.the_sports_db_cooldown_until && (
              <div className="mt-1">
                TheSportsDB · przerwa po HTTP 429 do {new Date(syncReport.the_sports_db_cooldown_until).toLocaleString("pl-BE")}
                {" · seria limitów: " + (syncReport.the_sports_db_cooldown_count ?? 0)}
              </div>
            )}
            {syncReport.the_sports_db_rate_limited && !syncReport.the_sports_db_cooldown_until && (
              <div className="mt-1">TheSportsDB · limit zapytań wykryty; pozostałe zapytania pominięte.</div>
            )}
          </div>
        )}
        {syncReport.espn_leagues_requested?.length ? (
          <div className="text-xs text-muted-foreground">Kody lig ESPN odpytane: {syncReport.espn_leagues_requested.join(", ")}</div>
        ) : null}
        {Object.keys(syncReport.espn_fixtures_by_league ?? {}).length > 0 && (
          <div className="text-xs text-muted-foreground">
            Mecze zwrócone przez ligę: {Object.entries(syncReport.espn_fixtures_by_league ?? {}).map(([league, count]) => league + " " + count).join(" · ")}
          </div>
        )}
        {(syncReport.espn_failed_leagues?.length ?? 0) > 0 && (
          <div className="text-xs text-warning">Błędy zapytań ESPN: {syncReport.espn_failed_leagues?.join(", ")}</div>
        )}
        {(syncReport.unmapped_competition_labels?.length ?? 0) > 0 && (
          <div className="text-xs text-warning">Brak mapowania ESPN: {syncReport.unmapped_competition_labels?.join(" · ")}</div>
        )}
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded-full border border-border px-3 py-1.5">Mecze kwalifikowane do sprawdzenia: {syncReport.due_matches ?? "—"}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Poza zakresem w tej partii: {syncReport.out_of_scope_matches ?? "—"}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Daty źródeł: {syncReport.provider_dates_requested ?? "—"}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Daty sprawdzone w źródłach: {syncReport.public_feed_dates_requested ?? "—"}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Kandydaci sprawdzeni: {syncReport.d1_match_candidates_checked ?? "—"}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Niejednoznaczne mecze D1: {syncReport.ambiguous_d1_match_candidates ?? "—"}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Potwierdzenia ogółem: {syncReport.dual_source_confirmations ?? 0}</span>
          <span className="rounded-full border border-border px-3 py-1.5">OpenLigaDB potwierdził: {syncReport.openligadb_confirmations ?? 0}</span>
          <span className="rounded-full border border-border px-3 py-1.5">Open Matchday potwierdził: {syncReport.openmatchday_confirmations ?? 0}</span>
          <span className="rounded-full border border-border px-3 py-1.5">TheSportsDB potwierdził: {syncReport.the_sports_db_confirmations ?? 0}</span>
        </div>
        {Object.keys(syncReport.unconfirmed_reasons ?? {}).length > 0 && (
          <div className="grid gap-1 text-sm">
            <div className="text-xs font-semibold uppercase text-muted-foreground">Dlaczego wynik nie został potwierdzony</div>
            {Object.entries(syncReport.unconfirmed_reasons ?? {}).map(([reason, count]) => (
              <div key={reason} className="flex justify-between gap-3"><span>{resultConfirmationReasonLabel(reason)}</span><strong className="num">{count}</strong></div>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          Źródło zbiorcze: <a className="underline" href="https://github.com/oladeeayo/open-matchday" target="_blank" rel="noreferrer">Open Matchday</a> (dane odświeżane raz dziennie; używane tylko rekordy fixturedl, soccerway i fd.co.uk, bez kopii ESPN/OpenLigaDB; użytek niekomercyjny).
        </p>
        {(syncReport.provider_errors?.length ?? 0) > 0 && (
          <div className="text-xs text-warning">Uwagi źródeł i mapowania: {syncReport.provider_errors?.length}. Szczegóły zapisano w audycie synchronizacji.</div>
        )}
      </section>
    )}
    <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <div className="surface-card p-3"><div className="text-xs text-muted-foreground">Mecze z typami</div><div className="num text-xl font-bold">{summary?.matches_count ?? 0}</div></div>
      <div className="surface-card p-3"><div className="text-xs text-muted-foreground">Liczba typów</div><div className="num text-xl font-bold">{totalPicks}</div><div className="text-xs text-muted-foreground">{selectedPicks} wybranych</div></div>
      <div className="surface-card p-3"><div className="text-xs text-muted-foreground">Wyniki potwierdzone</div><div className="num text-xl font-bold text-success">{verified}/{summary?.matches_count ?? 0}</div></div>
      <div className="surface-card p-3"><div className="text-xs text-muted-foreground">Do uzupełnienia</div><div className="num text-xl font-bold text-warning">{needsResult}</div></div>
    </div>
    <div className="filter-toolbar mb-4">
      {([["all","Wszystkie"],["final","FINAL"],["rejected","Odrzucone"],["jackpot","JACKPOT"]] as [Filter,string][]).map(([key,label])=><Button key={key} size="sm" variant={filter===key?"default":"outline"} onClick={()=>setFilter(key)}>{label}</Button>)}
      <div className="relative min-w-0 flex-1"><Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground"/><Input className="pl-8" placeholder="Szukaj meczu lub ligi…" value={search} onChange={e=>setSearch(e.target.value)}/></div>
    </div>
    <div className="mb-4 flex flex-wrap gap-2 text-xs">
      <span className="rounded-full border border-border px-3 py-2">● {verified} / {summary?.matches_count ?? 0} z potwierdzonym wynikiem</span>
      <span className="rounded-full border border-warning/40 px-3 py-2 text-warning">{needsResult} wyników do sprawdzenia</span>
      <span className="rounded-full border border-border px-3 py-2">Godziny: Belgia (CET/CEST)</span>
    </div>
    {pageQuery.isPending ? <div className="surface-card p-6 text-center text-sm text-muted-foreground">Ładowanie wyników…</div>
      : pageQuery.isError ? <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-4 text-sm"><span className="text-destructive">Nie udało się pobrać wyników: {pageQuery.error.message}</span><Button size="sm" variant="outline" onClick={() => pageQuery.refetch()}>Spróbuj ponownie</Button></div>
      : rows.length === 0 ? <EmptyState icon={CheckCircle2} title="Brak meczów z typami w tym okresie" description="Historia pozostaje zapisana w bazie. Ta lista pokazuje ostatnie 72 godziny i najbliższe 24 godziny."/> :
      <div className="grid gap-6">{Array.from(grouped.entries()).map(([day,items])=><section key={day}>
        <div className="mb-2 flex items-center justify-between border-b border-border pb-2"><div className="font-semibold">{day === brusselsDayKey(new Date()) ? "Dzisiaj" : "Historia · " + day}</div><Badge variant="muted">{items.length} meczów</Badge></div>
        <div className="grid gap-2">{items.map(({match,result,picks})=><article key={match.id} data-status={String(match.status ?? "").toLowerCase()} className="surface-card match-card p-3 sm:p-4">
          <div className="flex items-start gap-3">
            <div className="w-14 shrink-0"><div className="num text-sm font-bold">{fmtTime(match.kickoff_at)}</div><div className="text-xs text-muted-foreground">{day.slice(5)}</div></div>
            <div className="min-w-0 flex-1"><div className="font-semibold leading-snug">{matchLabel(match)}</div><div className="mt-1 text-xs text-muted-foreground">{match.competition ?? match.league ?? "—"}</div></div>
            <div className="shrink-0 text-right">{result && result.home_score != null && result.away_score != null ? <><div className="num text-xl font-extrabold">{result.home_score} : {result.away_score}</div><div className="text-xs text-muted-foreground">{result.verified ? "Koniec · potwierdzony" : "Wynik niepotwierdzony"}</div></> : <><div className="text-sm font-semibold">{match.status === "live" ? "LIVE" : match.status === "finished" ? "Brak wyniku" : "—"}</div><div className="text-xs text-muted-foreground">{match.status}</div></>}</div>
          </div>
          <div className="mt-3 grid gap-2 border-t border-border pt-3">{picks.map(p=><div key={p.id} className="rounded-lg bg-secondary/25 p-2.5">
            <div className="flex flex-wrap items-center gap-2"><TypeBadge type={p.market}/><span className="font-semibold">{p.selection}</span><span className="text-xs text-muted-foreground">{fmtPct(p.probability)}</span><SelectionBadge status={p.verdict}/><span className="flex-1"/>{p.verdict==="WYBRANY" ? <SettlementBadge status={p.settlement_status}/> : <span className="text-xs text-muted-foreground">Nieobstawiony</span>}</div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"><span>{p.group_name}</span>{p.verdict==="WYBRANY" && <><span>Kurs {fmtOdds(p.odds)}</span><span>Stawka {fmtMoney(p.stake ?? 5)}</span><span>Możliwy zwrot {fmtMoney(p.potential_return ?? (p.odds ? Number(p.stake ?? 5)*Number(p.odds) : null))}</span>{p.verified && <strong className={profitFor(p)==null ? "" : profitFor(p)!>=0 ? "text-success" : "text-destructive"}>Netto {fmtMoney(profitFor(p))}</strong>}</>}</div>
            {p.rationale && <p className="mt-1 text-xs text-muted-foreground">{p.rationale}</p>}
          </div>)}</div>
        </article>)}</div>
      </section>)}</div>}
    {pageQuery.hasNextPage && <div className="mt-4 flex justify-center"><Button variant="outline" onClick={() => pageQuery.fetchNextPage()} disabled={pageQuery.isFetchingNextPage}>{pageQuery.isFetchingNextPage ? "Wczytywanie…" : "Wczytaj kolejne 30 meczów"}</Button></div>}
  </div>;
}
