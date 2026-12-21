import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { CheckCircle2, History, RefreshCw, Search, XCircle, Trophy, Ticket, Target } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, PageLoader, StatCard } from "@/components/app/ui-bits";
import { fetchD1Coupons, fetchD1History, type D1HistoryCursor } from "@/lib/d1-api";
import { fmtOdds, fmtPct } from "@/lib/format";
import { liveD1StatisticsQuery } from "@/lib/queries";
import { isCouponInCleanHistory } from "@/lib/coupon-history-policy";
import { getCouponLedgerFinancials } from "@/lib/coupon-analytics";
import { calculateQuoteMetrics } from "@/lib/quote-metrics";

type R = Record<string, unknown>;
type HistoryFilter = "all" | "approved" | "rejected";
type CouponHistoryFilter = "all" | "won" | "lost" | "void" | "cancelled";
type ControlFilter = "all" | "pending" | "won" | "lost" | "void" | "unverified";
function couponStatusLabel(status: unknown) {
  const key = String(status ?? "").toLowerCase();
  if (key === "won") return "WYGRANY";
  if (key === "lost") return "PRZEGRANY";
  if (key === "void") return "ZWROT";
  if (key === "cancelled" || key === "canceled") return "ANULOWANY";
  return "OCZEKUJĄCY";
}
function couponStatusKey(value: unknown) {
  const status=String(value??"").trim().toLowerCase();
  return status==="canceled"?"cancelled":status;
}
function couponTypeLabel(type: unknown) {
  const key = String(type ?? "").trim().toUpperCase();
  return ["MAIN", "MEGA", "JACKPOT", "TEST"].includes(key) ? key : "—";
}
function predictionSettlementStatus(row: R): ControlFilter {
  const status = String(row["settlement_status"] ?? "pending").toLowerCase();
  const verified = row["verified"] === true || Number(row["verified"]) === 1;
  if ((status === "won" || status === "lost") && !verified) return "unverified";
  return status === "won" || status === "lost" || status === "void" ? status : "pending";
}
function predictionSettlementLabel(status: ControlFilter) {
  if (status === "won") return "WYGRANY";
  if (status === "lost") return "PRZEGRANY";
  if (status === "void") return "ZWROT";
  if (status === "unverified") return "NIEPOTWIERDZONY";
  return "OCZEKUJE";
}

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
  const [couponFilter, setCouponFilter] = useState<CouponHistoryFilter>("all");
  const [controlFilter, setControlFilter] = useState<ControlFilter>("all");
  const [search, setSearch] = useState("");
  const couponQuery = useQuery({
    queryKey: ["d1-coupons"],
    queryFn: fetchD1Coupons,
    staleTime: 20_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60_000,
  });
  const statisticsQuery = useQuery({
    ...liveD1StatisticsQuery(),
    staleTime: 20_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60_000,
  });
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
  const controlRows = rows.filter((row) => row["verdict"] === "WYBRANY" && row["included_in_coupon"] !== true);
  const controlMarketRows = (statisticsQuery.data?.markets ?? [])
    .filter((market) => (market.approved_unselected?.total ?? 0) > 0)
    .sort((left, right) => (right.approved_unselected?.total ?? 0) - (left.approved_unselected?.total ?? 0));
  const filteredControlRows = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pl");
    return controlRows.filter((row) => {
      const status = predictionSettlementStatus(row);
      if (controlFilter !== "all" && status !== controlFilter) return false;
      if (!term) return true;
      const match = row["match"] && typeof row["match"] === "object" ? row["match"] as R : {};
      return [
        match["home_team"], match["away_team"], match["competition"],
        row["market"], row["selection"],
      ].some((value) => String(value ?? "").toLocaleLowerCase("pl").includes(term));
    });
  }, [controlRows, controlFilter, search]);
  const couponRows = ((couponQuery.data ?? []) as unknown as R[]).filter((coupon) =>
    isCouponInCleanHistory({
      created_at: typeof coupon["created_at"] === "string" ? coupon["created_at"] : null,
      coupon_type: typeof coupon["coupon_type"] === "string" ? coupon["coupon_type"] : null,
    }),
  );
  const settledCoupons = couponRows.filter((coupon) => ["won", "lost", "void", "cancelled"].includes(couponStatusKey(coupon["status"])));
  const wonCoupons = settledCoupons.filter((coupon) => couponStatusKey(coupon["status"]) === "won").length;
  const lostCoupons = settledCoupons.filter((coupon) => couponStatusKey(coupon["status"]) === "lost").length;
  const voidCoupons = settledCoupons.filter((coupon) => couponStatusKey(coupon["status"]) === "void").length;
  const cancelledCoupons = settledCoupons.filter((coupon) => couponStatusKey(coupon["status"]) === "cancelled").length;
  const filteredCoupons = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pl");
    return settledCoupons.filter((coupon) => {
      const status = couponStatusKey(coupon["status"]);
      if (couponFilter !== "all" && status !== couponFilter) return false;
      if (!term) return true;
      const legs = Array.isArray(coupon["legs"]) ? coupon["legs"] as R[] : [];
      return [
        coupon["name"], coupon["coupon_type"],
        ...legs.flatMap((leg) => [leg["home_team"], leg["away_team"], leg["competition"], leg["market"], leg["selection"], leg["pick"]]),
      ].some((value) => String(value ?? "").toLocaleLowerCase("pl").includes(term));
    });
  }, [settledCoupons, couponFilter, search]);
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
        eyebrow="Archiwum kuponów i prognoz"
        title="Historia"
        description="Archiwum kuponów od 17.12.2026. Starsze kupony oraz EXTRA i INNE nie są wyświetlane."
        actions={<Button variant="outline" onClick={() => { void q.refetch(); void couponQuery.refetch(); void statisticsQuery.refetch(); }} disabled={q.isFetching || couponQuery.isFetching || statisticsQuery.isFetching}><RefreshCw className={q.isFetching || couponQuery.isFetching || statisticsQuery.isFetching ? "animate-spin" : ""} /> Odśwież</Button>}
      />

      <section className="surface-card mb-5 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="eyebrow text-primary">Archiwum rozliczeń</div>
            <h2 className="mt-1 flex items-center gap-2 text-lg font-bold"><Ticket className="size-5" /> Kupony rozliczone</h2>
            <p className="mt-1 text-xs text-muted-foreground">Tutaj trafiają kupony zakończone jako wygrane, przegrane lub zwrócone. Oczekujące pozostają w zakładce Kupony.</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => void couponQuery.refetch()} disabled={couponQuery.isFetching}>
            <RefreshCw className={couponQuery.isFetching ? "animate-spin" : ""} /> Odśwież kupony
          </Button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Rozliczone" value={settledCoupons.length} icon={Ticket} />
          <StatCard label="Wygrane" value={wonCoupons} tone="primary" icon={Trophy} />
          <StatCard label="Przegrane" value={lostCoupons} tone="warning" icon={XCircle} />
          <StatCard label="Skuteczność" value={wonCoupons + lostCoupons > 0 ? fmtPct(wonCoupons / (wonCoupons + lostCoupons) * 100) : "—"} />
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          {([
            ["all", "Wszystkie", settledCoupons.length],
            ["won", "Wygrane", wonCoupons],
            ["lost", "Przegrane", lostCoupons],
            ["void", "Zwroty", voidCoupons],
            ["cancelled", "Anulowane", cancelledCoupons],
          ] as const).map(([key, label, count]) => (
            <Button key={key} size="sm" variant={couponFilter === key ? "default" : "outline"} onClick={() => setCouponFilter(key)}>{label} · {count}</Button>
          ))}
        </div>
        {couponQuery.isPending ? (
          <p className="mt-4 text-sm text-muted-foreground">Ładowanie rozliczonych kuponów…</p>
        ) : couponQuery.isError ? (
          <div role="alert" className="mt-4 text-sm text-destructive">Nie udało się pobrać kuponów: {couponQuery.error instanceof Error ? couponQuery.error.message : "błąd D1"} <Button size="sm" variant="outline" onClick={() => void couponQuery.refetch()}>Ponów</Button></div>
        ) : filteredCoupons.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
            Brak kuponów w tej kategorii. Gdy system rozliczy kupon, pojawi się tutaj automatycznie.
          </div>
        ) : (
          <div className="mt-4 grid gap-3">
            {filteredCoupons.map((coupon) => {
              const status = couponStatusKey(coupon["status"]);
              const legs = Array.isArray(coupon["legs"]) ? coupon["legs"] as R[] : [];
              const stake = coupon["stake"] == null ? null : Number(coupon["stake"]);
              const odds = coupon["combined_odds"] == null ? null : Number(coupon["combined_odds"]);
              const financial = getCouponLedgerFinancials({
                status,
                stake,
                recorded_return: coupon["recorded_return"] == null ? null : Number(coupon["recorded_return"]),
                return_transaction_count: coupon["return_transaction_count"] == null ? 0 : Number(coupon["return_transaction_count"]),
                recorded_stake: coupon["recorded_stake"] == null ? null : Number(coupon["recorded_stake"]),
                stake_transaction_count: coupon["stake_transaction_count"] == null ? 0 : Number(coupon["stake_transaction_count"]),
                source_class: typeof coupon["source_class"] === "string" ? coupon["source_class"] : null,
              });
              const payout = financial.payout;
              const profit = financial.netProfit;
              return (
                <article key={val(coupon["id"])} className="surface-card history-coupon-card p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="eyebrow">{couponTypeLabel(coupon["coupon_type"])} · utworzony {dateLabel(coupon["created_at"])}</div>
                      <h3 className="mt-1 font-semibold">{val(coupon["name"], "Kupon")}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">Rozliczono: {dateLabel(coupon["settled_at"])}</p>
                    </div>
                    <Badge variant={status === "won" ? "success" : status === "lost" ? "destructive" : "secondary"}>{couponStatusLabel(status)}</Badge>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-lg bg-muted/30 p-3"><div className="eyebrow">Kurs AKO</div><div className="num mt-1 font-semibold">{fmtOdds(odds)}</div></div>
                    <div className="rounded-lg bg-muted/30 p-3"><div className="eyebrow">Stawka</div><div className="num mt-1 font-semibold">{stake == null ? "—" : stake.toFixed(2) + " €"}</div></div>
                    <div className="rounded-lg bg-muted/30 p-3"><div className="eyebrow">Rzeczywisty zwrot</div><div className="num mt-1 font-semibold">{payout == null ? "—" : payout.toFixed(2) + " €"}</div></div>
                    <div className="rounded-lg bg-muted/30 p-3"><div className="eyebrow">Bilans kuponu</div><div className={`num mt-1 font-semibold ${profit != null && profit > 0 ? "text-success" : profit != null && profit < 0 ? "text-destructive" : ""}`}>{profit == null ? "—" : (profit > 0 ? "+" : "") + profit.toFixed(2) + " €"}</div></div>
                  </div>
                  {!financial.complete && <p className="mt-2 text-xs text-warning">Brak kompletnego zapisu zwrotu/stawki w księdze bankrolla. Nie zastępuję brakujących danych prognozowaną kwotą.</p>}
                  {legs.length > 0 && <div className="mt-3 divide-y divide-border rounded-lg border border-border">
                    {legs.map((leg, index) => {
                      const legStatus = String(leg["status"] ?? "").toLowerCase();
                      const scoreKnown = leg["home_score"] != null && leg["away_score"] != null && (leg["result_verified"] === true || Number(leg["result_verified"]) === 1);
                      return <div key={val(leg["id"], String(index))} className="flex flex-wrap items-center justify-between gap-2 p-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold">{val(leg["home_team"])} vs {val(leg["away_team"])}</div>
                          <div className="mt-1 text-xs text-muted-foreground">{val(leg["competition"])} · {val(leg["market"], val(leg["prediction_type"]))}: {val(leg["selection"], val(leg["pick"]))} · kurs {fmtOdds(leg["odds"] == null ? null : Number(leg["odds"]))}</div>
                          {scoreKnown && <div className="mt-1 text-xs font-semibold">Wynik: {String(leg["home_score"])}:{String(leg["away_score"])} · źródła: {val(leg["result_source"])}</div>}
                        </div>
                        <Badge variant={legStatus === "won" ? "success" : legStatus === "lost" ? "destructive" : "secondary"}>{couponStatusLabel(legStatus)}</Badge>
                      </div>;
                    })}
                  </div>}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="surface-card mb-5 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="eyebrow text-primary">Pula kontrolna · poza kuponami</div>
            <h2 className="mt-1 flex items-center gap-2 text-lg font-bold"><Target className="size-5" /> Zatwierdzone typy, których nie wybraliśmy</h2>
            <p className="mt-1 max-w-3xl text-xs text-muted-foreground">To prognozy zaakceptowane przez algorytm, które nigdy nie zostały dodane do żadnego kuponu. Aplikacja śledzi ich wyniki osobno. Nie są to zagrane kupony i nie wpływają na bankroll. Typ dodany kiedykolwiek do kuponu pozostaje w grupie wybranej, także po anulowaniu kuponu.</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => void statisticsQuery.refetch()} disabled={statisticsQuery.isFetching}>
            <RefreshCw className={statisticsQuery.isFetching ? "animate-spin" : ""} /> Odśwież statystyki
          </Button>
        </div>
        {statisticsQuery.isPending ? (
          <p className="mt-4 text-sm text-muted-foreground">Ładowanie wyników puli kontrolnej…</p>
        ) : statisticsQuery.isError || !statisticsQuery.data ? (
          <p role="alert" className="mt-4 text-sm text-destructive">Nie udało się pobrać globalnych statystyk niewybranych typów. {statisticsQuery.error instanceof Error ? statisticsQuery.error.message : ""}</p>
        ) : (() => {
          const control = statisticsQuery.data.selection_groups.approved_unselected;
          return (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-5">
                <StatCard label="Zatwierdzone poza kuponami" value={control.total} />
                <StatCard label="Wygrane" value={control.won} tone="primary" icon={Trophy} />
                <StatCard label="Przegrane" value={control.lost} tone="warning" icon={XCircle} />
                <StatCard label="Oczekujące" value={control.pending} />
                <StatCard label="Skuteczność" value={fmtPct(control.win_rate)} />
              </div>
              {control.void > 0 && <p className="mt-2 text-xs text-muted-foreground">Zwroty: {control.void} · wyłączone z mianownika skuteczności.</p>}
              <div className="mt-4">
                <h3 className="mb-2 text-sm font-bold">Skuteczność według rynku</h3>
                {controlMarketRows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Brak zatwierdzonych typów poza kuponami.</p>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {controlMarketRows.map((market) => {
                      const stats = market.approved_unselected!;
                      return (
                        <div key={market.market} className="rounded-lg border border-border p-3">
                          <div className="font-semibold">{market.market}</div>
                          <div className="mt-1 text-xs text-muted-foreground">W: {stats.won} · P: {stats.lost} · Oczekujące: {stats.pending} · Zwroty: {stats.void}</div>
                          <div className="mt-2 flex items-center justify-between gap-2 text-sm"><span className="text-muted-foreground">{stats.total} typów</span><strong className="num">{fmtPct(stats.win_rate)}</strong></div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          );
        })()}
        <div className="mt-5 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold">Lista niewybranych typów · wczytane strony: {controlRows.length}</h3>
            <span className="text-xs text-muted-foreground">Wyniki W/P tylko po weryfikacji</span>
          </div>
          <div className="mt-3 relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Szukaj drużyny, ligi lub rynku…" className="pl-9" />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {([
              ["all", "Wszystkie", controlRows.length],
              ["pending", "Oczekują", controlRows.filter((row) => predictionSettlementStatus(row) === "pending").length],
              ["won", "Wygrane", controlRows.filter((row) => predictionSettlementStatus(row) === "won").length],
              ["lost", "Przegrane", controlRows.filter((row) => predictionSettlementStatus(row) === "lost").length],
              ["void", "Zwroty", controlRows.filter((row) => predictionSettlementStatus(row) === "void").length],
              ["unverified", "Niepotwierdzone", controlRows.filter((row) => predictionSettlementStatus(row) === "unverified").length],
            ] as const).map(([key, label, count]) => (
              <Button key={key} size="sm" variant={controlFilter === key ? "default" : "outline"} onClick={() => setControlFilter(key)}>{label} · {count}</Button>
            ))}
          </div>
          {filteredControlRows.length === 0 ? (
            <div className="mt-4 rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
              Brak niewybranych typów na aktualnie wczytanych stronach w tej kategorii.
            </div>
          ) : (
            <div className="mt-4 grid gap-2">
              {filteredControlRows.map((row) => {
                const match = row["match"] && typeof row["match"] === "object" ? row["match"] as R : {};
                const coverage = row["data_coverage"] && typeof row["data_coverage"] === "object" ? row["data_coverage"] as R : {};
                const status = predictionSettlementStatus(row);
                const probability = row["probability"] == null ? null : Number(row["probability"]);
                const odds = row["odds"] == null ? null : Number(row["odds"]);
                const historicalMetrics = calculateQuoteMetrics(probability,odds,Number(row["stake"]??5));
                const decisionQuoteStatus = String(coverage["decision_quote_status"]??"");
                const decisionMetrics = decisionQuoteStatus==="FRESH_CONFIRMED"
                  ?calculateQuoteMetrics(probability,coverage["decision_quote_odds"],Number(row["stake"]??5))
                  :null;
                const badgeVariant = status === "won" ? "success" : status === "lost" ? "destructive" : "secondary";
                return (
                  <article key={val(row["id"])} className="rounded-lg border border-border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs text-muted-foreground">{val(match["competition"])} · zatwierdzono {dateLabel(row["created_at"])}</div>
                        <div className="mt-1 font-semibold">{val(match["home_team"])} vs {val(match["away_team"])}</div>
                        <div className="mt-1 text-xs text-muted-foreground">{dateLabel(match["kickoff_at"])}</div>
                      </div>
                      <Badge variant={badgeVariant}>{predictionSettlementLabel(status)}</Badge>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="rounded-md bg-muted/30 p-2"><div className="eyebrow">Rynek</div><div className="mt-1 text-sm font-semibold">{val(row["market"])}</div></div>
                      <div className="rounded-md bg-muted/30 p-2"><div className="eyebrow">Wybrany typ</div><div className="mt-1 text-sm font-semibold">{val(row["selection"])}</div></div>
                      <div className="rounded-md bg-muted/30 p-2"><div className="eyebrow">Prawdopodobieństwo</div><div className="num mt-1 text-sm font-semibold">{fmtPct(row["probability"] == null ? null : Number(row["probability"]))}</div></div>
                      <div className="rounded-md bg-muted/30 p-2"><div className="eyebrow">Kurs / EV historyczne</div><div className="num mt-1 text-sm font-semibold">{fmtOdds(odds)} / {historicalMetrics.ev_percent==null?"—":historicalMetrics.ev_percent.toFixed(2)+"%"}</div></div>
                    </div>
                    {decisionMetrics&&<div className="mt-2 rounded-md border border-border p-2 text-xs">Bieżąca decyzja: {fmtOdds(Number(coverage["decision_quote_odds"]))} · EV {decisionMetrics.ev_percent==null?"—":(decisionMetrics.ev_percent>0?"+":"")+decisionMetrics.ev_percent.toFixed(2)+"%"} · {val(coverage["decision_quote_bookmaker"])} · {dateLabel(coverage["decision_quote_captured_at"])}</div>}
                    {decisionQuoteStatus==="NO_FRESH_QUOTE"&&<div className="mt-2 text-xs text-warning">Brak świeżego kursu do nowej decyzji. Pierwsza cena pozostaje wyłącznie historyczna.</div>}
                    <div className="mt-2 text-xs text-muted-foreground">{status === "won" || status === "lost" ? "Wynik rozliczony i zweryfikowany." : status === "void" ? "Typ zwrócony; nie wpływa na skuteczność." : status === "unverified" ? "Wynik czeka na niezależne potwierdzenie." : "Oczekuje na zakończenie meczu i weryfikację wyniku."}</div>
                  </article>
                );
              })}
            </div>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Statystyki powyżej obejmują całą bazę. Lista pokazuje aktualnie wczytane strony Historii; starsze pozycje są dostępne przez przycisk „Wczytaj starsze decyzje” poniżej.</p>
        </div>
      </section>

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatCard label="Wczytane decyzje" value={rows.length} icon={History} />
        <StatCard label="Zatwierdzone" value={approved} tone="primary" icon={CheckCircle2} />
        <StatCard label="Odrzucone" value={rejected} tone="warning" icon={XCircle} />
      </div>

      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><History className="size-5" /> Dziennik prognoz</h2>
      <section className="surface-card mb-4 p-3 sm:p-4">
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
            const historicalMetrics = calculateQuoteMetrics(probability,odds,Number(row["stake"]??5));
            const decisionQuoteStatus = String(coverage["decision_quote_status"]??"");
            const decisionMetrics = decisionQuoteStatus==="FRESH_CONFIRMED"
              ?calculateQuoteMetrics(probability,coverage["decision_quote_odds"],Number(row["stake"]??5))
              :null;
            return (
              <article key={val(row["id"])} data-verdict={chosen ? "WYBRANY" : "ODRZUCONY"} className="surface-card prediction-card p-4 sm:p-5">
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
                  <div className="rounded-lg border border-border/80 bg-muted/20 p-3"><div className="eyebrow">Kurs / EV historyczne</div><div className="num mt-1 text-lg font-semibold">{fmtOdds(odds)} <span className="text-xs text-muted-foreground">/ {historicalMetrics.ev_percent==null?"—":historicalMetrics.ev_percent.toFixed(2)+"%"}</span></div></div>
                </div>
                {decisionMetrics&&<div className="mt-2 rounded-md border border-border p-3 text-sm">Bieżąca decyzja: {fmtOdds(Number(coverage["decision_quote_odds"]))} · EV {decisionMetrics.ev_percent==null?"—":(decisionMetrics.ev_percent>0?"+":"")+decisionMetrics.ev_percent.toFixed(2)+"%"} · {val(coverage["decision_quote_bookmaker"])} · {dateLabel(coverage["decision_quote_captured_at"])}</div>}
                {decisionQuoteStatus==="NO_FRESH_QUOTE"&&<p className="mt-2 text-xs text-warning">Brak świeżego kursu do nowej decyzji. Pierwszy zapisany kurs jest wyłącznie historyczny.</p>}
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
