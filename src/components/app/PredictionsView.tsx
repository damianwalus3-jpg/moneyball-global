import { ChevronDown, ChevronUp, Pencil, Plus, Target } from "lucide-react";
import { useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDelete, EmptyState, PageHeader, SelectionBadge, SettlementBadge, StatCard } from "@/components/app/ui-bits";
import { PredictionForm } from "@/components/forms/PredictionForm";
import { deleteD1Prediction, fetchD1PredictionCouponLegs, fetchD1PredictionMatches, fetchD1PredictionsPage, updateD1Prediction, type D1PredictionsPageCursor } from "@/lib/d1-api";
import { FIXED_STAKE_EUR, impliedProbability, isEligibleEuropeanMatch, MARKET_LABELS, PICK_LABELS } from "@/lib/domain";
import { fmtMoney, fmtOdds, fmtPct, matchLabel } from "@/lib/format";
import { useAction } from "@/lib/use-action";
import { fmtDateTime } from "@/lib/time";
import { calculateQuoteMetrics } from "@/lib/quote-metrics";
import type { Market, Prediction } from "@/lib/types";

function sourceLabel(source?: string | null) {
  if (!source) return "brak źródła";
  if (source === "NO_VERIFIED_SOURCE") return "brak potwierdzonych danych";
  if (source === "TIPSAUDIT_FAIR_MARKET") return "rynek fair TipsAudit";
  return source.replace(/_/g, " ");
}

function coverageLabel(coverage?: Record<string, unknown> | null, dataSource?: string | null) {
  if (!coverage) return "brak metadanych pokrycia";
  const homeXg = Number(coverage["historical_xg_home_matches"] ?? coverage["xg_home_matches"] ?? 0);
  const awayXg = Number(coverage["historical_xg_away_matches"] ?? coverage["xg_away_matches"] ?? 0);
  const xgSources = Array.isArray(coverage["historical_xg_sources"])
    ? (coverage["historical_xg_sources"] as unknown[]).map(String)
    : Array.isArray(coverage["xg_sources"])
      ? (coverage["xg_sources"] as unknown[]).map(String)
      : [];
  const xgLabel = coverage["historical_xg_used"]
    ? `xG ✓ (H ${homeXg} / G ${awayXg}${xgSources.length ? " · " + [...new Set(xgSources)].join(", ") : ""})`
    : "xG niewykorzystane";
  const storedModel = String(coverage["model_source"] ?? "");
  const legacySource = String(dataSource ?? "");
  const marketOnly = /movi|tipsaudit|striker|bet365|unibet|leovegas|manual/i.test(legacySource);
  const model = storedModel || (!marketOnly ? legacySource : "");
  const modelLabel = model.startsWith("EXTERNAL_MODEL")
    ? "zewnętrzny model · brak potwierdzonych metadanych wejściowych"
    : model ? sourceLabel(model) : "źródło nieopisane";
  return [
    "model " + modelLabel,
    "historia " + (coverage["verified_history"] ? "✓" : "—"),
    xgLabel,
    ...(coverage["xgoals_public_results"] ? ["xGoalsPro · wyniki W/D/L (nie xG)"] : []),
    "Elo " + (coverage["elo_used"] ? "✓" : "—"),
    "FootyNomad " + (coverage["footynomad_last5"] ? "✓" : "—"),
    "GitHub " + (coverage["keyless_github_last10"] ? "✓" : "—"),
  ].join(" · ");
}

function oddsFreshnessLabel(coverage?: Record<string, unknown> | null) {
  const decisionStatus = String(coverage?.["decision_quote_status"] ?? "").toUpperCase();
  const decisionRecordKind = String(coverage?.["decision_quote_record_kind"] ?? "");
  const decisionQuoteId = String(coverage?.["decision_quote_id"] ?? "").trim();
  const decisionSource = coverage?.["decision_quote_source"] ? String(coverage["decision_quote_source"]) : "";
  const decisionBookmaker = coverage?.["decision_quote_bookmaker"] ? " / " + String(coverage["decision_quote_bookmaker"]) : "";
  const decisionCapturedAt = coverage?.["decision_quote_captured_at"]
    ? String(coverage["decision_quote_captured_at"])
    : "";
  if (decisionStatus === "CONFIRMED_PREMATCH" &&
      (decisionRecordKind === "BASELINE_CACHE" || decisionRecordKind === "LIVE_OBSERVATION") &&
      decisionQuoteId && Number.isFinite(Date.parse(decisionCapturedAt))) {
    return "ostatni potwierdzony kurs przedmeczowy" +
      (decisionSource ? " · " + decisionSource : "") +
      decisionBookmaker + " · " +
      new Date(decisionCapturedAt).toLocaleString("pl-BE", { timeZone: "Europe/Brussels" }) +
      " · historyczna obserwacja (bukmacher mógł już zmienić cenę)";
  }
  const status = String(coverage?.["odds_status"] ?? "");
  const source = coverage?.["odds_source"] ? String(coverage["odds_source"]) : "";
  const bookmaker = coverage?.["odds_bookmaker"] ? " / " + String(coverage["odds_bookmaker"]) : "";
  const capturedAt = coverage?.["odds_captured_at"] ? String(coverage["odds_captured_at"]) : "";
  const stamp = capturedAt ? Date.parse(capturedAt) : NaN;
  const ageHours = Number.isFinite(stamp) ? (Date.now() - stamp) / 3_600_000 : Number.POSITIVE_INFINITY;
  if (status === "SUSPENDED") return `kurs zawieszony${source ? " · " + source + bookmaker : ""}`;
  if (status === "STALE" || (Number.isFinite(ageHours) && (ageHours < 0 || ageHours > 6))) {
    return `kurs nieaktualny${source ? " · " + source + bookmaker : ""}${Number.isFinite(stamp) ? " · " + new Date(stamp).toLocaleString("pl-BE", { timeZone: "Europe/Brussels" }) : ""}`;
  }
  if (status === "MISSING" || (!source && !status)) return "kurs: brak potwierdzonego źródła";
  if (!source || !Number.isFinite(stamp)) return "kurs: brak potwierdzonego czasu pobrania";
  if (ageHours < 0) return `kurs ${source}${bookmaker} · nieprawidłowy czas źródła`;
  return `kurs potwierdzony ${source}${bookmaker} · ${new Date(stamp).toLocaleString("pl-BE", { timeZone: "Europe/Brussels" })} · aktualny (≤6 h)`;
}

export function PredictionsView({ market }: { market: Market }) {
  const [verdictFilter, setVerdictFilter] = useState<"all" | "WYBRANY" | "ODRZUCONY">("all");
  const [modelScope, setModelScope] = useState<"current" | "all">("current");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Prediction | null>(null);
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const pageQuery = useInfiniteQuery({
    queryKey: ["prediction-pages", market, modelScope, verdictFilter, query],
    queryFn: ({ pageParam }) => fetchD1PredictionsPage({
      market,
      modelScope,
      verdict: verdictFilter,
      search: query,
      cursor: pageParam,
    }),
    initialPageParam: null as D1PredictionsPageCursor | null,
    getNextPageParam: (lastPage) => lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined,
    staleTime: 45_000,
    gcTime: 600_000,
    refetchOnWindowFocus: true,
  });
  const rawList = useMemo(
    () => pageQuery.data?.pages.flatMap((page) => page.rows) ?? [],
    [pageQuery.data],
  );
  const visiblePredictionIds = useMemo(() => [...new Set(rawList.map((prediction) => prediction.id))], [rawList]);
  const couponLegsQuery = useQuery({
    queryKey: ["prediction-coupon-legs", visiblePredictionIds],
    queryFn: () => fetchD1PredictionCouponLegs(visiblePredictionIds),
    enabled: visiblePredictionIds.length > 0,
    staleTime: 60_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
  const couponLegs = couponLegsQuery.data ?? [];
  const couponLegsReady = visiblePredictionIds.length === 0 || (!couponLegsQuery.isPending && !couponLegsQuery.isError);
  const pageMatches = useMemo(
    () => pageQuery.data?.pages.flatMap((page) => page.matches) ?? [],
    [pageQuery.data],
  );
  const byId = useMemo(() => new Map(pageMatches.map((match) => [match.id, match])), [pageMatches]);
  const list = useMemo(
    () => rawList.filter((prediction) => {
      const match = byId.get(prediction.match_id);
      return !!match && isEligibleEuropeanMatch(match);
    }),
    [rawList, byId],
  );
  const formMatchesQuery = useQuery({
    queryKey: ["d1-prediction-form-matches"],
    queryFn: fetchD1PredictionMatches,
    enabled: open,
    staleTime: 120_000,
    gcTime: 600_000,
    refetchInterval: false,
  });
  const formMatches = (formMatchesQuery.data ?? []).filter(isEligibleEuropeanMatch);
  const stats = pageQuery.data?.pages[0];
  const rate = stats && stats.settled > 0
    ? { rate: (stats.won / stats.settled) * 100, won: stats.won, settled: stats.settled }
    : { rate: null, won: 0, settled: 0 };
  const toggle = useAction((prediction: Prediction) => {
    const promoting = prediction.verdict === "ODRZUCONY";
    const odds = prediction.odds == null ? null : Number(prediction.odds);
    const alreadyUsed = couponLegs.some((leg) => leg.prediction_id === prediction.id);
    return updateD1Prediction(prediction.id, {
      verdict: promoting ? "WYBRANY" : "ODRZUCONY",
      ...(!alreadyUsed && promoting ? {
        stake: FIXED_STAKE_EUR,
        potential_return: odds != null && Number.isFinite(odds) && odds > 1
          ? Math.round(FIXED_STAKE_EUR * odds * 100) / 100
          : null,
      } : {}),
    });
  });
  const remove = useAction(async (id: string) => {
    if (!couponLegsReady) throw new Error("Nie udało się sprawdzić powiązań z kuponami. Odśwież stronę i spróbuj ponownie.");
    if (couponLegs.some((leg) => leg.prediction_id === id))
      throw new Error("Nie można usunąć prognozy użytej w kuponie. Zachowaj historię i zmień werdykt na ODRZUCONY.");
    await deleteD1Prediction(id);
  }, { success: "Usunięto prognozę" });

  return (
    <div>
      <PageHeader
        eyebrow={market === "DOUBLE_CHANCE" ? "1X · X2 · 12" : market === "GOALS" ? "BTTS · OVER / UNDER" : "1 · X · 2"}
        title={MARKET_LABELS[market] === "Gole / BTTS" ? "Prognozy goli" : market === "DOUBLE_CHANCE" ? "Double Chance" : "Prognozy 1X2"}
        description="Prawdopodobieństwo modelu jest oddzielone od kursu bukmachera. Skuteczność obejmuje wyłącznie zweryfikowane rozliczenia."
        actions={<Button onClick={() => { setEditing(null); setOpen(true); }}><Plus /> Dodaj prognozę</Button>}
      />
      {couponLegsQuery.isError && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <span className="text-destructive">Nie udało się sprawdzić, czy prognozy są użyte w kuponach. Edycja i usuwanie pozostają zablokowane do czasu poprawnego sprawdzenia.</span>
          <Button size="sm" variant="outline" onClick={() => { void couponLegsQuery.refetch(); }}>Ponów sprawdzanie</Button>
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Skuteczność WYBRANE" value={fmtPct(rate.rate)} hint={`${rate.won}/${rate.settled} zweryfikowanych`} tone="primary" />
        <StatCard label="Rozliczone" value={rate.settled} />
        <StatCard label="Oczekujące" value={stats?.pending_count ?? 0} />
        <StatCard label="Wszystkie" value={stats?.total_count ?? 0} />
      </div>
      <div className="mb-2 flex flex-wrap gap-2">
        <Button size="sm" variant={modelScope === "current" ? "default" : "outline"} onClick={() => setModelScope("current")}>Aktywny model</Button>
        <Button size="sm" variant={modelScope === "all" ? "default" : "outline"} onClick={() => setModelScope("all")}>Wszystkie wersje</Button>
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        {(["all", "WYBRANY", "ODRZUCONY"] as const).map((verdict) => (
          <Button key={verdict} size="sm" variant={verdictFilter === verdict ? "default" : "outline"} onClick={() => setVerdictFilter(verdict)}>
            {verdict === "all" ? "Wszystkie" : verdict}
          </Button>
        ))}
        <Input placeholder="Szukaj…" value={query} onChange={(event) => setQuery(event.target.value)} className="h-8 max-w-xs" />
      </div>
      {pageQuery.isPending ? (
        <div className="surface-card p-6 text-center text-sm text-muted-foreground">Ładowanie prognoz…</div>
      ) : pageQuery.isError ? (
        <div className="surface-card flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <span className="text-destructive">Nie udało się pobrać prognoz: {pageQuery.error.message}</span>
          <Button size="sm" variant="outline" onClick={() => pageQuery.refetch()}>Spróbuj ponownie</Button>
        </div>
      ) : list.length === 0 ? (
        <EmptyState icon={Target} title="Brak prognoz" description="Dodaj prognozę lub zmień filtry." />
      ) : (
        <div className="grid gap-2">
          {list.map((prediction) => {
            const match = byId.get(prediction.match_id);
            const implied = impliedProbability(prediction.odds);
            // The displayed odds may come from a provider quote, while market_reference_bookmaker
            // belongs to the separate fair-market probability feed. Never mix those sources.
            const referenceBookmaker = prediction.odds != null
              ? String(prediction.data_coverage?.["odds_bookmaker"] ?? "")
              : "";
            const fairOdds = prediction.data_coverage?.["market_source"] === "TIPSAUDIT_FAIR_MARKET"
              ? prediction.data_coverage["fair_odds"] as { home?: number; draw?: number; away?: number } | null
              : null;
            const fairProb = fairOdds && [fairOdds.home, fairOdds.draw, fairOdds.away].every((value) => Number.isFinite(Number(value)) && Number(value) > 1)
              ? { home: 1 / Number(fairOdds.home), draw: 1 / Number(fairOdds.draw), away: 1 / Number(fairOdds.away) }
              : null;
            const fairSelectionProbability = fairProb
              ? ({ "1": fairProb.home, X: fairProb.draw, "2": fairProb.away, "1X": fairProb.home + fairProb.draw, X2: fairProb.draw + fairProb.away, "12": fairProb.home + fairProb.away } as Record<string, number>)[prediction.selection]
              : null;
            const fairSelectionOdds = fairSelectionProbability != null && fairSelectionProbability > 0 ? 1 / fairSelectionProbability : null;
            return (
              <div key={prediction.id} data-verdict={prediction.verdict} data-market={prediction.market} className="surface-card prediction-card grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-3 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                <div className="num flex size-12 items-center justify-center rounded-2xl border border-primary/20 bg-primary/10 text-lg font-bold text-primary shadow-[0_0_24px_-12px_var(--primary)]">
                  {prediction.selection}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{matchLabel(match)}</div>
                  <div className="prediction-pick mt-2 rounded-xl border border-primary/40 bg-primary/10 px-3 py-3">
                    <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-primary">Wybrany typ · {MARKET_LABELS[prediction.market]}</div>
                    <div className="mt-0.5 text-base font-extrabold leading-snug text-foreground sm:text-lg">{prediction.selection === "—" ? "—" : PICK_LABELS[prediction.selection]}</div>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {match?.competition ?? match?.league ?? "—"} · {match?.kickoff_at ? fmtDateTime(match.kickoff_at) : match?.kickoff_date ? match.kickoff_date + " · godzina nieznana" : "brak daty"}
                  </div>
                  <div className="break-words text-xs text-muted-foreground">Dane modelu: {coverageLabel(prediction.data_coverage, prediction.data_source)}</div>
                  <div className="break-words text-xs text-muted-foreground">{oddsFreshnessLabel(prediction.data_coverage)}</div>
                  {fairOdds && <div className="text-xs text-muted-foreground">Kurs fair dla typu: {fmtOdds(fairSelectionOdds)} · 1/X/2: {fmtOdds(fairOdds.home)} / {fmtOdds(fairOdds.draw)} / {fmtOdds(fairOdds.away)} · <a href="https://tipsaudit.com" target="_blank" rel="noreferrer" className="underline">Data: TipsAudit</a> (bez marży, nie jest ofertą bukmachera)</div>}
                  {prediction.probability == null && <div className="text-xs text-warning">Brak wystarczających potwierdzonych danych — prawdopodobieństwo nie zostało wygenerowane.</div>}
                  {prediction.rationale && <div className="text-xs text-muted-foreground">Uzasadnienie: {prediction.rationale}</div>}
                  {prediction.note && !prediction.note.trim().startsWith("{") && <div className="text-xs text-muted-foreground">{prediction.note}</div>}
                </div>
                <div className="col-span-2 grid min-w-0 gap-3 border-t border-border pt-3 sm:col-span-1 sm:row-span-2 sm:content-start sm:justify-items-end sm:border-0 sm:pt-0">
                  <div className="grid w-full grid-cols-2 gap-2 sm:min-w-44 sm:grid-cols-1">
                    <div className="prediction-metric"><span>Szansa modelu</span><strong>{fmtPct(prediction.probability)}</strong></div>
                    <div className="prediction-metric">
                      <div className="min-w-0"><span>Kurs bukmachera</span><small className="truncate">{referenceBookmaker || "Źródło kursu zapisane w prognozie"}</small></div>
                      <strong>{fmtOdds(prediction.odds)}</strong>
                    </div>
                  </div>
                  <div className="flex w-full flex-wrap items-center justify-between gap-2 sm:w-auto sm:justify-end">
                    <div className="flex flex-wrap items-center gap-2">
                      <button onClick={() => toggle.mutate(prediction)} title="Przełącz werdykt"><SelectionBadge status={prediction.verdict} /></button>
                      <SettlementBadge status={prediction.settlement_status} />
                      {implied != null && <span className="num text-[10px] text-muted-foreground">Imp. {fmtPct(implied)}</span>}
                      {prediction.verified && <span className="text-xs text-success">Zweryfikowano</span>}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button variant="outline" size="sm" onClick={() => setExpandedId(expandedId === prediction.id ? null : prediction.id)}>
                        {expandedId === prediction.id ? <ChevronUp /> : <ChevronDown />} Szczegóły
                      </Button>
                      <Button variant="ghost" size="icon" aria-label="Edytuj" title={!couponLegsReady ? "Sprawdzanie powiązań kuponów" : couponLegs.some((leg) => leg.prediction_id === prediction.id) ? "Prognoza jest użyta w kuponie" : "Edytuj"} disabled={!couponLegsReady || couponLegs.some((leg) => leg.prediction_id === prediction.id)} onClick={() => { setEditing(prediction); setOpen(true); }}><Pencil /></Button>
                      {couponLegsReady && !couponLegs.some((leg) => leg.prediction_id === prediction.id) && <ConfirmDelete onConfirm={() => remove.mutate(prediction.id)} />}
                    </div>
                  </div>
                </div>
                {expandedId === prediction.id && (
                  <div className="col-span-2 grid gap-3 rounded-lg border border-border bg-muted/20 p-3 text-sm sm:grid-cols-2">
                    <div className="min-w-0">
                      <div className="eyebrow mb-1">Dlaczego taki typ?</div>
                      <p className="whitespace-pre-wrap break-words">{prediction.rationale || "Silnik nie zapisał szczegółowego uzasadnienia dla tej prognozy."}</p>
                      {prediction.note && !prediction.note.trim().startsWith("{") && <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{prediction.note}</p>}
                    </div>
                    <div className="grid content-start gap-2">
                      <div><span className="eyebrow">Model</span><p className="break-words">{prediction.model_version}</p></div>
                      <div><span className="eyebrow">Poziom pewności</span><p>{prediction.confidence || "nie podano"}</p></div>
                      <div><span className="eyebrow">Źródła i pokrycie</span><p className="break-words">{sourceLabel(prediction.data_source)} · {coverageLabel(prediction.data_coverage)}</p></div>
                      <div><span className="eyebrow">Rynek / pierwszy kurs historyczny</span><p>{MARKET_LABELS[prediction.market]} · {prediction.selection} · {fmtOdds(prediction.odds)}{referenceBookmaker ? ` · ${referenceBookmaker}` : ""} · EV {calculateQuoteMetrics(prediction.probability,prediction.odds,Number(prediction.stake??5)).ev_percent==null?"—":calculateQuoteMetrics(prediction.probability,prediction.odds,Number(prediction.stake??5)).ev_percent!.toFixed(2)+"%"}</p></div>
                      {prediction.data_coverage?.["decision_quote_status"]==="FRESH_CONFIRMED"&&<div className="rounded-lg border border-border p-3 sm:col-span-2">
                         <div className="eyebrow mb-1">Bieżąca decyzja · świeży kurs</div>
                         <p>{fmtOdds(prediction.data_coverage["decision_quote_odds"]==null?null:Number(prediction.data_coverage["decision_quote_odds"]))} · {String(prediction.data_coverage["decision_quote_bookmaker"]??"—")} · {prediction.data_coverage["decision_quote_ev_percent"]==null?"EV —":"EV "+Number(prediction.data_coverage["decision_quote_ev_percent"]).toFixed(2)+"%"} · {prediction.data_coverage["decision_quote_potential_return"]==null?"zwrot —":"zwrot "+fmtMoney(Number(prediction.data_coverage["decision_quote_potential_return"]))}</p>
                         <p className="mt-1 text-xs text-muted-foreground">Pierwszy kurs i możliwa wypłata w historii pozostają niezmienne; ten wiersz opisuje wyłącznie cenę wykorzystaną w ostatniej decyzji.</p>
                       </div>}
                       {prediction.data_coverage?.["decision_quote_status"]==="NO_FRESH_QUOTE"&&<div className="rounded-lg border border-warning/40 p-3 text-xs text-warning sm:col-span-2">Brak świeżego kursu do bieżącej decyzji. Pierwszy zapisany kurs jest tylko historyczny.</div>}
                       {prediction.verdict === "WYBRANY" && (() => {
                        const stake = Number(prediction.stake ?? 4);
                        const potentialReturn = prediction.potential_return != null
                          ? Number(prediction.potential_return)
                          : prediction.odds != null && Number(prediction.odds) > 1
                            ? Math.round(stake * Number(prediction.odds) * 100) / 100
                            : null;
                        const potentialProfit = potentialReturn == null ? null : Math.round((potentialReturn - stake) * 100) / 100;
                        return (
                          <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 sm:col-span-2">
                            <div className="eyebrow mb-2">Rozliczenie pojedynczego typu · pierwszy kurs zapisany</div>
                            <div className="grid grid-cols-2 gap-3">
                              <div><span className="text-xs text-muted-foreground">Stawka</span><p className="num font-semibold">{fmtMoney(stake)}</p></div>
                              <div><span className="text-xs text-muted-foreground">Zwrot przy pierwszym kursie</span><p className="num font-semibold">{fmtMoney(potentialReturn)}</p></div>
                              <div><span className="text-xs text-muted-foreground">Zysk netto przy pierwszym kursie</span><p className="num font-semibold text-success">{fmtMoney(potentialProfit)}</p></div>
                              <div><span className="text-xs text-muted-foreground">Wynik rozliczenia</span><p className={prediction.profit_loss != null && prediction.profit_loss > 0 ? "num font-semibold text-success" : prediction.profit_loss != null && prediction.profit_loss < 0 ? "num font-semibold text-destructive" : "num font-semibold"}>{prediction.verified ? fmtMoney(prediction.profit_loss) : "Oczekuje na wynik"}</p></div>
                            </div>
                            {prediction.odds == null && <p className="mt-2 text-xs text-warning">Brak zapisanego kursu — potencjalna wypłata i zysk nie są wyliczane.</p>}
                          </div>
                        );
                      })()}
                      <div><span className="eyebrow">Mecz / termin</span><p>{match?.competition ?? match?.league ?? "Rozgrywki niepodane"} · {match?.kickoff_at ? fmtDateTime(match.kickoff_at) : match?.kickoff_date ?? "Termin nieznany"}</p></div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          {pageQuery.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button variant="outline" onClick={() => pageQuery.fetchNextPage()} disabled={pageQuery.isFetchingNextPage}>
                {pageQuery.isFetchingNextPage ? "Wczytywanie…" : "Wczytaj kolejne 50"}
              </Button>
            </div>
          )}
        </div>
      )}
      <PredictionForm open={open} onOpenChange={setOpen} market={market} prediction={editing} matches={formMatches} matchesLoading={open && formMatchesQuery.isPending} />
    </div>
  );
}
