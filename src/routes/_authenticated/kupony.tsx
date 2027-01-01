import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Ticket, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, PageLoader } from "@/components/app/ui-bits";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  cancelD1Coupon,
  cleanD1CouponHistory,
  cleanD1JackpotHistory,
  fetchD1Health,
  runD1DailyScan,
  runD1ResultsSync,
} from "@/lib/d1-api";
import {
  getBrowserApiFootballOddsContinuationState,
  readBrowserApiFootballKey,
} from "@/lib/api-football-browser";
import { d1CouponPageDataQuery } from "@/lib/queries";
import { fmtMoney, fmtOdds, matchLabel } from "@/lib/format";
import {
  formatCouponSelection,
  couponLegExpectedValuePercent,
  getCouponDisplayTotals,
  getCouponOddsIntegrity,
  parseCouponCurrentOddsEvidence,
} from "@/lib/coupon-display";
import { getCouponLedgerFinancials, isSettledCouponStatus, normalizeCouponStatus } from "@/lib/coupon-analytics";
import { useAction } from "@/lib/use-action";
import {
  filterCouponsByBrusselsDay,
  getCouponEffectiveBrusselsDay,
  getTodayEuropeanAutomaticCoupons,
  isHiddenCancelledEuropeanAutomaticCoupon,
  normalizeCouponNavigationSearch,
} from "@/lib/coupon-date-filter";
import { addCalendarDaysToDayKey, brusselsDayKey } from "@/lib/time";
import {
  getCouponHistoryCleanupPreview,
  isCouponInCleanHistory,
} from "@/lib/coupon-history-policy";

export const Route = createFileRoute("/_authenticated/kupony")({
  validateSearch: (search: Record<string, unknown>) => normalizeCouponNavigationSearch(search),
  head: () => ({ meta: [{ title: "Kupony — MONEYBALL GLOBAL 2.0" }] }),
  pendingComponent: PageLoader,
  component: Kupony,
});

function isActiveCouponStatus(value: string) {
  return ["pending", "open", "in_play"].includes(
    String(value ?? "").trim().toLowerCase().replace(/[ -]+/g, "_"),
  );
}

function statusLabel(value: string) {
  const status = normalizeCouponStatus(value);
  return isActiveCouponStatus(status)
    ? "W grze"
    : ({
        won: "Wygrany",
        lost: "Przegrany",
        void: "Zwrot",
        cancelled: "Anulowany",
        canceled: "Anulowany",
      } as Record<string, string>)[status] ?? value;
}

function couponTypeLabel(value: unknown, targetLegs?: number) {
  const type = String(value ?? "").trim().toUpperCase();
  if (type === "MEGA" && Number(targetLegs) === 1) return "MEGA MINI · pojedynczy";
  return type === "TADZIA" ? "Kupony Tadzia" : type === "JACKPOT" ? "JACKPOT PRIME" : ["MAIN", "MEGA", "TEST"].includes(type) ? type : "—";
}

function couponMarketLabel(value: unknown) {
  const market = String(value ?? "").trim().toUpperCase();
  if (market === "1X2") return "Wynik meczu · 1X2";
  if (market === "DOUBLE_CHANCE" || market === "DC") return "Podwójna szansa";
  if (market === "GOALS") return "Gole / BTTS";
  return market || "Rynek nieokreślony";
}

function couponSelection(market: unknown, selection: unknown) {
  return formatCouponSelection(market, selection);
}

function whenProposalKickoff(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Godzina nieznana"
    : date.toLocaleString("pl-BE", {
        timeZone: "Europe/Brussels",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function Kupony() {
  const { couponType: navigationCouponType, couponDate: navigationCouponDate } = Route.useSearch();
  const navigate = useNavigate();
  const client = useQueryClient();
  const query = useQuery({
    ...d1CouponPageDataQuery(),
    staleTime: 20_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: 60_000,
  });

  const matches = query.data?.matches ?? [];
  const allCoupons = query.data?.coupons ?? [];
  const legs = query.data?.legs ?? [];
  const results = query.data?.results ?? [];
  const proposals = query.data?.proposals ?? [];
  const proposalLegs = query.data?.proposal_legs ?? [];
  const outcomeOnlyCoupons = allCoupons.filter((coupon) =>
    String(coupon.source_class ?? "").trim().toUpperCase() === "PAPER" &&
    String(coupon.notes ?? "").includes("EUROPA_OUTCOME_ONLY_V1"),
  );
  const outcomeOnlyCouponIds = new Set(outcomeOnlyCoupons.map((coupon) => coupon.id));
  const outcomeOnlyWins = outcomeOnlyCoupons.filter((coupon) => normalizeCouponStatus(coupon.status) === "won").length;
  const outcomeOnlyLosses = outcomeOnlyCoupons.filter((coupon) => normalizeCouponStatus(coupon.status) === "lost").length;
  const outcomeOnlyPending = outcomeOnlyCoupons.filter((coupon) => isActiveCouponStatus(coupon.status)).length;
  const outcomeOnlySettled = outcomeOnlyWins + outcomeOnlyLosses;
  const outcomeOnlyWinRate = outcomeOnlySettled > 0 ? outcomeOnlyWins / outcomeOnlySettled * 100 : null;
  const outcomeOnlyLegs = legs.filter((leg) => outcomeOnlyCouponIds.has(leg.coupon_id));
  const outcomeOnlyLegWins = outcomeOnlyLegs.filter((leg) => normalizeCouponStatus(leg.status) === "won").length;
  const outcomeOnlyLegLosses = outcomeOnlyLegs.filter((leg) => normalizeCouponStatus(leg.status) === "lost").length;
  const outcomeOnlyLegSettled = outcomeOnlyLegWins + outcomeOnlyLegLosses;
  const outcomeOnlyLegHitRate = outcomeOnlyLegSettled > 0 ? outcomeOnlyLegWins / outcomeOnlyLegSettled * 100 : null;
  const outcomeOnlyByType = (["MAIN", "MEGA"] as const).map((type) => {
    const rows = outcomeOnlyCoupons.filter((coupon) => String(coupon.coupon_type).toUpperCase() === type);
    const wins = rows.filter((coupon) => normalizeCouponStatus(coupon.status) === "won").length;
    const losses = rows.filter((coupon) => normalizeCouponStatus(coupon.status) === "lost").length;
    const settled = wins + losses;
    return { type, total: rows.length, wins, losses, winRate: settled > 0 ? wins / settled * 100 : null };
  });

  const cleanCoupons = allCoupons.filter(isCouponInCleanHistory)
    .filter((coupon) => !isHiddenCancelledEuropeanAutomaticCoupon(coupon));
  const todayKey = brusselsDayKey(new Date());
  const tomorrowKey = addCalendarDaysToDayKey(todayKey, 1);
  const todayAutomaticEuropeanCoupons = getTodayEuropeanAutomaticCoupons(allCoupons);
  const todayAutomaticEuropeanStake = todayAutomaticEuropeanCoupons.reduce(
    (total, coupon) => total + Math.max(0, Number(coupon.stake ?? 0) || 0),
    0,
  );
  const matchesNavigationType = (coupon: (typeof cleanCoupons)[number]) => {
    if (navigationCouponType === "ALL") return true;
    const type = String(coupon.coupon_type ?? "").trim().toUpperCase();
    if (navigationCouponType === "OTHER") {
      return !["MAIN", "MEGA", "JACKPOT", "TADZIA", "TEST"].includes(type);
    }
    return type === navigationCouponType;
  };
  const tomorrowCoupons = cleanCoupons
    .filter((coupon) => getCouponEffectiveBrusselsDay(coupon) === tomorrowKey)
    .filter(matchesNavigationType)
    .sort((left, right) => right.created_at.localeCompare(left.created_at));
  // Upcoming coupons have their own section. Keeping them out of the historical
  // list avoids duplicates in the ALL date filter; after midnight their target
  // date equals today and they naturally re-enter the regular Today view.
  const dateScopedCoupons = filterCouponsByBrusselsDay(cleanCoupons, navigationCouponDate)
    .filter((coupon) => {
      const effectiveDay = getCouponEffectiveBrusselsDay(coupon);
      return effectiveDay == null || effectiveDay <= todayKey;
    });
  const coupons = dateScopedCoupons.filter(matchesNavigationType);
  const cleanupPreview = getCouponHistoryCleanupPreview(allCoupons);
  const jackpotCoupons = allCoupons.filter(
    (coupon) => String(coupon.coupon_type ?? "").trim().toUpperCase() === "JACKPOT",
  );
  const jackpotCouponIds = new Set(jackpotCoupons.map((coupon) => coupon.id));
  const jackpotHistoryLegCount = legs.filter((leg) => jackpotCouponIds.has(leg.coupon_id)).length;

  const matchById = useMemo(() => new Map(matches.map((match) => [match.id, match])), [matches]);
  const resultByMatchId = useMemo(
    () => new Map(results.map((result) => [result.match_id, result])),
    [results],
  );

  const [couponFilter, setCouponFilter] = useState<"all" | "pending" | "settled" | "won" | "lost">("all");
  const [cleanupDialogOpen, setCleanupDialogOpen] = useState(false);
  const [jackpotCleanupDialogOpen, setJackpotCleanupDialogOpen] = useState(false);
  const [todayAutoCancelDialogOpen, setTodayAutoCancelDialogOpen] = useState(false);
  const autoSyncStarted = useRef(false);

  const invalidateCouponViews = useCallback(async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["d1-bankroll"] }),
      client.invalidateQueries({ queryKey: ["d1-coupon-page-data"] }),
      client.invalidateQueries({ queryKey: ["d1-latest-scan-run"] }),
      client.invalidateQueries({ queryKey: ["d1-dashboard"] }),
      client.invalidateQueries({ queryKey: ["d1-dashboard-coupons"] }),
      client.invalidateQueries({ queryKey: ["live-d1-match-page"] }),
      client.invalidateQueries({ queryKey: ["live-d1-statistics"] }),
      client.resetQueries({ queryKey: ["results-pages"] }),
      client.resetQueries({ queryKey: ["prediction-pages"] }),
      client.invalidateQueries({ queryKey: ["prediction-coupon-legs"] }),
      client.invalidateQueries({ queryKey: ["dashboard-summary"] }),
      client.invalidateQueries({ queryKey: ["dashboard-selected-picks"] }),
      client.invalidateQueries({ queryKey: ["coupon-finance-summary"] }),
      client.invalidateQueries({ queryKey: ["jackpot-entries"] }),
      client.invalidateQueries({ queryKey: ["tracker-categories"] }),
      client.invalidateQueries({ queryKey: ["tracker-category-summary"] }),
      client.invalidateQueries({ queryKey: ["d1-coupons"] }),
    ]);
  }, [client]);

  useEffect(() => {
    if (autoSyncStarted.current) return;
    autoSyncStarted.current = true;

    void (async () => {
      try {
        const health = await fetchD1Health();
        const lastRun = health.automatic_results_sync;
        let lastSummary: Record<string, unknown> = {};
        try {
          const parsed: unknown = JSON.parse(String(lastRun?.summary ?? "{}"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            lastSummary = parsed as Record<string, unknown>;
          }
        } catch {
          // Older or incomplete run summaries trigger the safe settlement pass.
        }
        const hasCurrentSettlementDiagnostics =
          typeof lastSummary["coupon_reconciliation_sweep_examined"] === "number" &&
          typeof lastSummary["coupon_leg_snapshot_settlements"] === "number";
        const lastCompleted = Date.parse(String(lastRun?.completed_at ?? ""));
        const isFresh =
          hasCurrentSettlementDiagnostics &&
          Number.isFinite(lastCompleted) &&
          Date.now() - lastCompleted < 20 * 60_000;
        if (isFresh) return;

        await runD1ResultsSync();
        await invalidateCouponViews();
      } catch (error) {
        console.warn("Automatyczna synchronizacja kuponów nie powiodła się.", error);
      }
    })();
  }, [invalidateCouponViews]);

  const refreshResults = useAction(
    async () => {
      const response = await runD1ResultsSync();
      await invalidateCouponViews();
      if (response.status === "running") {
        window.setTimeout(() => {
          void invalidateCouponViews();
        }, Math.max(5_000, Math.min(60_000, response.retry_after_ms ?? 15_000)));
      }
      return { ...response.summary, status: response.status };
    },
    {
      success: (result) =>
        (result.status === "running"
          ? "Synchronizacja wyników już trwa — kupony odświeżą się automatycznie"
          : result.status === "partial"
            ? "Synchronizacja częściowa"
            : result.status === "blocked"
              ? "Synchronizacja zablokowana"
              : "Synchronizacja zakończona") +
        " · potwierdzone wyniki " +
        (result.verified_results_saved ?? 0) +
        " · rozliczone typy " +
        (result.predictions_settled ?? 0) +
        " · kupony " +
        (result.coupons_settled ?? 0),
    },
  );

  const cancel = useMutation({
    mutationFn: cancelD1Coupon,
    onSuccess: async () => {
      toast.success("Kupon anulowany, historia zachowana.");
      await invalidateCouponViews();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const cancelTodayAndRescan = useMutation({
    mutationFn: async (couponIds: string[]) => {
      if (!readBrowserApiFootballKey()) {
        throw new Error("Klucz API-Football nie jest zapisany w tej przeglądarce. Nie anulowano żadnego kuponu.");
      }
      const continuation = getBrowserApiFootballOddsContinuationState(todayKey, Date.now(), "europe");
      if (continuation.blockedReason === "DAILY_LIMIT") {
        throw new Error("Dzienny limit API-Football jest wyczerpany. Kupony pozostają bez zmian.");
      }
      if (continuation.blockedReason === "MINUTE_LIMIT") {
        throw new Error("Aktywny limit minutowy API-Football. Kupony pozostają bez zmian.");
      }

      // Run and verify the replacement EUROPA scan first. If provider access,
      // odds pagination or the scan fails, existing coupons stay untouched.
      const scan = await runD1DailyScan("europe", true, false, todayKey);
      if (scan.global_analysis_only || scan.tomorrow_analysis_only ||
          scan.scan_scope !== "europe" || scan.api_football_odds_complete !== true ||
          scan.api_football_diagnostic) {
        throw new Error("Nowy skan EUROPA nie zakończył się kompletnie. Żaden dzisiejszy kupon nie został anulowany.");
      }

      let cancelled = 0;
      let refunded = 0;
      const failedIds: string[] = [];
      for (const couponId of couponIds) {
        try {
          const result = await cancelD1Coupon(couponId);
          cancelled += 1;
          refunded += result.refund;
        } catch {
          failedIds.push(couponId);
        }
      }
      return { scan, cancelled, refunded, failedIds, requested: couponIds.length };
    },
    onSuccess: async (result) => {
      await invalidateCouponViews();
      if (result.failedIds.length > 0) {
        toast.error(
          "Skan EUROPA zakończony. Anulowano " + result.cancelled + "/" + result.requested +
          " kuponów; " + result.failedIds.length + " wymaga ponowienia. Nie uruchamiam generatora.",
        );
        return;
      }
      setTodayAutoCancelDialogOpen(false);
      toast.success(
        "Skan EUROPA zakończony: " + result.scan.matches_found +
        " meczów. Anulowano " + result.cancelled + " dzisiejszych kuponów; zwrot " +
        fmtMoney(result.refunded) + ". Otwieram generator nowych kuponów.",
      );
      await navigate({ to: "/mecze" });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const cleanupHistory = useAction(async () => cleanD1CouponHistory(), {
    success: (result) =>
      "Usunięto " +
      result.deleted_coupons +
      " kuponów. Zachowane Kupony Tadzia: " + (result.tadzia_preserved ?? 0) + ". Wpisy rejestru JACKPOT: " +
      result.jackpot_entries_deleted +
      ". Stawki, zwroty, saldo i historia portfela zachowane.",
    onDone: () => setCleanupDialogOpen(false),
  });

  const cleanupJackpotHistory = useAction(async () => cleanD1JackpotHistory(), {
    success: (result) =>
      "Wyczyszczono historię JACKPOT PRIME: " + result.deleted_coupons +
      " kuponów, " + result.deleted_coupon_legs + " nóg i " +
      result.jackpot_entries_deleted + " wpisów rejestru. Stawki, zwroty, kwoty i saldo portfela zachowane.",
    onDone: () => setJackpotCleanupDialogOpen(false),
  });

  const inPlayCoupons = coupons.filter((coupon) => isActiveCouponStatus(coupon.status));
  const wonCoupons = coupons.filter((coupon) => normalizeCouponStatus(coupon.status) === "won");
  const lostCoupons = coupons.filter((coupon) => normalizeCouponStatus(coupon.status) === "lost");
  const settledCoupons = coupons.filter((coupon) => isSettledCouponStatus(coupon.status));

  const listedCoupons = [...coupons]
    .filter((coupon) => {
      if (couponFilter === "all") return true;
      if (couponFilter === "pending") return isActiveCouponStatus(coupon.status);
      if (couponFilter === "won" || couponFilter === "lost") return normalizeCouponStatus(coupon.status) === couponFilter;
      return isSettledCouponStatus(coupon.status);
    })
    .sort(
      (left, right) =>
        Number(isActiveCouponStatus(right.status)) -
          Number(isActiveCouponStatus(left.status)) ||
        right.created_at.localeCompare(left.created_at),
    );

  return (
    <div>
      <PageHeader
        eyebrow="Historia kuponów · czas belgijski"
        title="Kupony"
        description="Czysta historia od 17 grudnia 2026 r. · MAIN, MEGA, JACKPOT PRIME, Kupony Tadzia i TEST."
        actions={
          <div className="flex flex-wrap gap-2">
            {todayAutomaticEuropeanCoupons.length > 0 && (
              <AlertDialog open={todayAutoCancelDialogOpen} onOpenChange={setTodayAutoCancelDialogOpen}>
                <AlertDialogTrigger asChild>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={cancelTodayAndRescan.isPending || query.isLoading}
                  >
                    <RefreshCw className={cancelTodayAndRescan.isPending ? "animate-spin" : ""} />
                    {cancelTodayAndRescan.isPending
                      ? "Skanuję i anuluję…"
                      : "Anuluj dzisiejsze kupony · " + todayAutomaticEuropeanCoupons.length}
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Wykonać nowy skan EUROPA i anulować dzisiejsze kupony?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Najpierw aplikacja uruchomi pełny skan EUROPA na dzisiejszą datę czasu belgijskiego.
                      Dopiero po potwierdzeniu kompletnego skanu anuluje aktywne kupony MONEYBALL AUTO z dzisiaj.
                      Jeżeli skan nie przejdzie albo kursy będą niekompletne, kupony pozostaną bez zmian.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <div className="rounded-lg border border-border p-3 text-sm">
                    <div className="flex justify-between gap-3">
                      <span>Aktywne kupony EUROPA do anulowania</span>
                      <strong>{todayAutomaticEuropeanCoupons.length}</strong>
                    </div>
                    <div className="mt-1 flex justify-between gap-3">
                      <span>Stawki do zwrotu</span>
                      <strong>{fmtMoney(todayAutomaticEuropeanStake)}</strong>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Rozliczone kupony, kupony ręczne i GLOBAL pozostaną nietknięte. Stawki wrócą przez
                    istniejący rejestr portfela, a historia kuponów zostanie zachowana — nie usuwamy
                    transakcji ani wyników.
                  </p>
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={cancelTodayAndRescan.isPending}>Zostaw bez zmian</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={cancelTodayAndRescan.isPending || todayAutomaticEuropeanCoupons.length === 0}
                      onClick={(event) => {
                        event.preventDefault();
                        cancelTodayAndRescan.mutate(todayAutomaticEuropeanCoupons.map((coupon) => coupon.id));
                      }}
                    >
                      {cancelTodayAndRescan.isPending ? "Skanuję…" : "Tak, skanuj i anuluj kupony"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            <AlertDialog open={jackpotCleanupDialogOpen} onOpenChange={setJackpotCleanupDialogOpen}>
              <AlertDialogTrigger asChild>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={cleanupJackpotHistory.isPending || jackpotCoupons.length === 0}
                >
                  <Trash2 />
                  {jackpotCoupons.length > 0
                    ? "Usuń historię JACKPOT PRIME · " + jackpotCoupons.length
                    : "JACKPOT PRIME · historia czysta"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Usunąć dotychczasową historię JACKPOT PRIME?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Z Twojego konta zostanie usuniętych {jackpotCoupons.length} kuponów JACKPOT
                    oraz {jackpotHistoryLegCount} zapisanych nóg. Pozostałe typy kuponów nie zostaną usunięte.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="rounded-lg border border-border p-3 text-sm">
                  <div className="flex justify-between gap-3">
                    <span>Kupony JACKPOT</span>
                    <strong>{jackpotCoupons.length}</strong>
                  </div>
                  <div className="mt-1 flex justify-between gap-3">
                    <span>Nogi kuponów</span>
                    <strong>{jackpotHistoryLegCount}</strong>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  Usunięte zostaną też wpisy rejestru JACKPOT i dzienne blokady idempotencji,
                  aby nowa seria mogła wystartować od zera. MAIN, MEGA, Kupony Tadzia, TEST,
                  prognozy, mecze i wyniki pozostają. Wpisy portfela zostaną tylko odłączone od
                  usuniętych kuponów — wszystkie kwoty, stawki, zwroty i saldo pozostaną bez zmian.
                </p>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={cleanupJackpotHistory.isPending}>Anuluj</AlertDialogCancel>
                  <AlertDialogAction
                    disabled={cleanupJackpotHistory.isPending || jackpotCoupons.length === 0}
                    onClick={(event) => {
                      event.preventDefault();
                      cleanupJackpotHistory.mutate({});
                    }}
                  >
                    {cleanupJackpotHistory.isPending ? "Usuwam…" : "Tak, usuń historię JACKPOT"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <AlertDialog open={cleanupDialogOpen} onOpenChange={setCleanupDialogOpen}>
              <AlertDialogTrigger asChild>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={cleanupHistory.isPending || cleanupPreview.total === 0}
                >
                  <Trash2 />
                  {cleanupPreview.total > 0 ? "Wyczyść starą historię" : "Historia czysta"}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Wyczyścić historię kuponów?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Zostaną usunięte {cleanupPreview.total} kupony: wszystkie utworzone przed
                    17.12.2026 00:00 czasu belgijskiego oraz wszystkie EXTRA i INNE, niezależnie
                    od daty.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <div className="rounded-lg border border-border p-3 text-sm">
                  <div className="flex justify-between gap-3">
                    <span>Utworzone przed 17 grudnia</span>
                    <strong>{cleanupPreview.beforeStart}</strong>
                  </div>
                  <div className="mt-1 flex justify-between gap-3">
                    <span>EXTRA</span>
                    <strong>{cleanupPreview.extra}</strong>
                  </div>
                  <div className="mt-1 flex justify-between gap-3">
                    <span>Kupony Tadzia w historii</span>
                    <strong>{cleanupPreview.tadzia}</strong>
                  </div>
                  <div className="mt-1 flex justify-between gap-3">
                    <span>INNE</span>
                    <strong>{cleanupPreview.other}</strong>
                  </div>
                  <div className="mt-2 flex justify-between gap-3 border-t border-border pt-2">
                    <span>Łącznie do usunięcia (bez duplikatów)</span>
                    <strong>{cleanupPreview.total}</strong>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  MAIN, MEGA, JACKPOT, Kupony Tadzia i TEST od 17 grudnia pozostaną. Wpisy portfela, stawki,
                  zwroty, kwoty i saldo nie zostaną zmienione — zostanie odłączone tylko techniczne
                  powiązanie wpisu z usuwanym kuponem. Powiązane wpisy rejestru JACKPOT zostaną usunięte,
                  aby nie blokowały kasowania kuponów. Prognozy, mecze i wyniki pozostają nietknięte.
                </p>
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={cleanupHistory.isPending}>Anuluj</AlertDialogCancel>
                  <AlertDialogAction
                    disabled={cleanupHistory.isPending || cleanupPreview.total === 0}
                    onClick={(event) => {
                      event.preventDefault();
                      cleanupHistory.mutate({});
                    }}
                  >
                    {cleanupHistory.isPending ? "Czyszczę…" : "Tak, usuń starą historię"}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            <Button
              size="sm"
              variant="outline"
              onClick={() => refreshResults.mutate({})}
              disabled={refreshResults.isPending}
            >
              <RefreshCw className={refreshResults.isPending ? "animate-spin" : ""} />
              {refreshResults.isPending ? "Rozliczam…" : "Rozlicz teraz"}
            </Button>
          </div>
        }
      />

      {query.isError && (
        <section role="alert" className="surface-card mb-4 border border-destructive/40 p-4">
          <div className="font-semibold text-destructive">Nie udało się pobrać danych kuponów</div>
          <p className="mt-1 text-sm text-muted-foreground">
            {query.error instanceof Error
              ? query.error.message
              : "Wystąpił błąd połączenia z MONEYBALL D1."}
          </p>
          <Button
            className="mt-3"
            size="sm"
            variant="outline"
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {query.isFetching ? "Ponawiam…" : "Spróbuj ponownie"}
          </Button>
        </section>
      )}

      {!query.isPending && !query.isError && outcomeOnlyCoupons.length > 0 && (
        <section className="surface-card mb-6 p-3 sm:p-4" aria-label="Skuteczność kuponów statystycznych EUROPA">
          <div className="eyebrow text-primary">EUROPA · kupony statystyczne</div>
          <h2 className="mt-1 font-display text-xl font-bold">Skuteczność typów bez kursów</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Kupony rozliczamy według rzeczywistych, zweryfikowanych wyników. Nie mają kursów, stawek ani wypłat i nie wpływają na portfel.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Trafione kupony</div>
              <div className="mt-1 text-lg font-bold num">{outcomeOnlyWins}/{outcomeOnlySettled}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Skuteczność kuponów</div>
              <div className="mt-1 text-lg font-bold num">{outcomeOnlyWinRate == null ? "—" : outcomeOnlyWinRate.toFixed(1) + "%"}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">Trafione nogi</div>
              <div className="mt-1 text-lg font-bold num">{outcomeOnlyLegWins}/{outcomeOnlyLegSettled}</div>
            </div>
            <div className="rounded-lg border border-border p-3">
              <div className="text-xs text-muted-foreground">W trakcie</div>
              <div className="mt-1 text-lg font-bold num">{outcomeOnlyPending}</div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>Skuteczność nóg: <strong className="text-foreground">{outcomeOnlyLegHitRate == null ? "—" : outcomeOnlyLegHitRate.toFixed(1) + "%"}</strong></span>
            {outcomeOnlyByType.map((item) => (
              <span key={item.type}>{item.type}: <strong className="text-foreground">{item.wins}/{item.wins + item.losses}</strong> · {item.winRate == null ? "—" : item.winRate.toFixed(1) + "%"}</span>
            ))}
          </div>
        </section>
      )}

      {!query.isPending && !query.isError && (
        <section className="surface-card mb-6 p-3 sm:p-4" aria-label="Propozycje kuponów oczekujące na kurs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="eyebrow text-primary">EUROPA · analiza bez kursów</div>
              <h2 className="mt-1 font-display text-xl font-bold">Starsze propozycje oczekujące na kurs</h2>
              <p className="mt-1 max-w-3xl text-xs text-muted-foreground">
                Te typy nie znikają, gdy dostawca nie zwróci ceny. To propozycje analityczne, a nie aktywne kupony:
                nie mają kursu, EV, stawki ani potencjalnej wypłaty i nie zmieniają bankrolla.
              </p>
            </div>
            <Badge variant={proposals.length ? "secondary" : "outline"}>
              {proposals.length} propozycji
            </Badge>
          </div>
          {proposals.length === 0 ? (
            <EmptyState
              icon={Ticket}
              title="Brak starszych propozycji"
              description="Nowe skany EUROPA zapisują teraz kupony statystyczne i rozliczają je po zweryfikowanych wynikach."
            />
          ) : (
            <div className="grid gap-3">
              {proposals.map((proposal) => {
                const legsForProposal = proposalLegs
                  .filter((leg) => leg.proposal_id === proposal.id)
                  .sort((left, right) => left.leg_number - right.leg_number);
                const typeLabel = proposal.proposal_type === "JACKPOT"
                  ? "JACKPOT PRIME · propozycja"
                  : proposal.proposal_type === "TADZIA"
                    ? "TADZIA · propozycja"
                    : proposal.proposal_type === "MEGA"
                      ? "MEGA · propozycja"
                      : "MAIN · propozycja";
                return (
                  <article key={proposal.id} className="rounded-xl border border-border bg-background/60 p-3 sm:p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold">{typeLabel}</div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {proposal.target_date} · {legsForProposal.length}/{proposal.target_legs} zdarzeń · ważna do {new Date(proposal.expires_at).toLocaleString("pl-BE", { timeZone: "Europe/Brussels" })}
                        </div>
                      </div>
                      <Badge variant="outline">OCZEKUJE NA KURS</Badge>
                    </div>
                    <div className="mt-3 grid gap-2">
                      {legsForProposal.map((leg) => (
                        <div key={leg.id} className="rounded-lg border border-border/80 bg-background p-3">
                          <div className="text-sm font-semibold">
                            {leg.home_team} – {leg.away_team}
                          </div>
                          <div className="mt-1 text-xs text-muted-foreground">
                            {leg.competition} · {whenProposalKickoff(leg.kickoff_at)} · {couponMarketLabel(leg.market)} · {couponSelection(leg.market, leg.selection)}
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                            <span>P modelu <strong>{Number(leg.raw_probability).toFixed(1)}%</strong></span>
                            <span>P po kalibracji <strong>{Number(leg.calibrated_probability).toFixed(1)}%</strong></span>
                            <span>Historia <strong>{leg.home_history_matches}/10 · {leg.away_history_matches}/10</strong></span>
                            <span>Pokrycie <strong>{Number(leg.model_coverage_percent).toFixed(0)}%</strong></span>
                          </div>
                          <div className="mt-2 text-[11px] text-muted-foreground">
                            Kurs: brak potwierdzonej oferty · EV i wypłata nie są obliczane
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {!query.isPending && !query.isError && (
        <section className="surface-card mb-6 p-3 sm:p-4" aria-label="Kupony na następny dzień">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="eyebrow text-primary">Następny dzień · Europe/Brussels</div>
              <h2 className="mt-1 font-display text-xl font-bold">Kupony na jutro</h2>
              <p className="mt-1 text-xs text-muted-foreground">
                {tomorrowKey} · osobny pakiet. Po północy te same kupony automatycznie pojawią się w widoku dzisiejszym.
              </p>
            </div>
            <Badge variant={tomorrowCoupons.length ? "success" : "secondary"}>
              {tomorrowCoupons.length} kuponów
            </Badge>
          </div>
          {tomorrowCoupons.length === 0 ? (
            <EmptyState
              icon={Ticket}
              title="Brak kuponów na jutro"
              description="Po ukończeniu jutrzejszego skanu Moneyball zapisze tutaj tylko kupony, których wszystkie mecze przejdą aktualne bramki jakości."
            />
          ) : (
            <div className="grid gap-3">
              {tomorrowCoupons.map((coupon) => {
                const isPaperCoupon = String(coupon.source_class ?? "UNCLASSIFIED").trim().toUpperCase() === "PAPER";
                const couponLegs = legs
                  .filter((leg) => leg.coupon_id === coupon.id)
                  .sort((left, right) => left.leg_number - right.leg_number);
                return (
                  <article key={coupon.id} className="rounded-xl border border-primary/25 bg-primary/[0.03] p-3 sm:p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold">{coupon.name}</div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {couponTypeLabel(coupon.coupon_type, coupon.target_legs)} · {couponLegs.length} zdarzenia · zapisano {new Date(coupon.created_at).toLocaleString("pl-BE", { timeZone: "Europe/Brussels" })}
                        </div>
                      </div>
                      <Badge variant={isActiveCouponStatus(coupon.status) ? "secondary" : "outline"}>
                        {isPaperCoupon && isActiveCouponStatus(coupon.status) ? "Statystyczny · oczekuje" : statusLabel(coupon.status)}
                      </Badge>
                    </div>
                    <div className="mt-3 grid gap-2">
                      {couponLegs.map((leg) => {
                        const market = leg.prediction_type === "DC" ? "DOUBLE_CHANCE" : leg.prediction_type ?? "UNKNOWN";
                        return (
                          <div key={leg.id} className="rounded-lg border border-border/80 bg-background/60 p-2.5">
                            <div className="text-sm font-semibold">{matchLabel(matchById.get(leg.match_id ?? ""))}</div>
                            <div className="mt-1 text-xs text-muted-foreground">
                              {couponMarketLabel(market)} · {couponSelection(market, leg.pick)} · kurs {fmtOdds(leg.odds)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
                      <div className="flex flex-wrap gap-4 text-sm">
                        <span>Stawka <strong>{fmtMoney(coupon.stake)}</strong></span>
                        <span>Kurs AKO <strong>{fmtOdds(coupon.combined_odds ?? coupon.total_odds)}</strong></span>
                        <span>Potencjalny zwrot <strong>{fmtMoney(coupon.potential_return)}</strong></span>
                      </div>
                      {isActiveCouponStatus(coupon.status) && (
                        <Button size="sm" variant="outline" onClick={() => cancel.mutate(coupon.id)} disabled={cancel.isPending}>
                          <Trash2 /> Anuluj kupon
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section id="coupon-list" className="mb-6 scroll-mt-24">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold tracking-wide">Historia zapisanych kuponów</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Od 17.12.2026 · czas belgijski. Stare kupony oraz EXTRA i INNE nie są uwzględniane.
            </p>
          </div>
        </div>

        {(navigationCouponType !== "ALL" || navigationCouponDate !== "all") && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
            <span>
              Filtr historii: <strong>{navigationCouponType === "ALL" ? "wszystkie typy" : navigationCouponType}</strong>
              {" · "}
              <strong>{navigationCouponDate === "all" ? "wszystkie daty" : navigationCouponDate === "today" ? "dzisiaj (Belgia)" : "wczoraj (Belgia)"}</strong>
            </span>
            <Button asChild size="sm" variant="outline">
              <Link to="/kupony" search={{ couponType: "ALL", couponDate: "all" }}>Pokaż całą historię</Link>
            </Button>
          </div>
        )}

        <div className="mb-4 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={couponFilter === "all" ? "default" : "outline"}
            onClick={() => setCouponFilter("all")}
          >
            Wszystkie · {coupons.length}
          </Button>
          <Button
            size="sm"
            variant={couponFilter === "pending" ? "default" : "outline"}
            onClick={() => setCouponFilter("pending")}
          >
            W grze · {inPlayCoupons.length}
          </Button>
          <Button
            size="sm"
            variant={couponFilter === "won" ? "default" : "outline"}
            onClick={() => setCouponFilter("won")}
          >
            Wygrane · {wonCoupons.length}
          </Button>
          <Button
            size="sm"
            variant={couponFilter === "lost" ? "default" : "outline"}
            onClick={() => setCouponFilter("lost")}
          >
            Przegrane · {lostCoupons.length}
          </Button>
          <Button
            size="sm"
            variant={couponFilter === "settled" ? "default" : "outline"}
            onClick={() => setCouponFilter("settled")}
          >
            Rozliczone · {settledCoupons.length}
          </Button>
        </div>

        {query.isPending ? (
          <PageLoader />
        ) : query.isError ? (
          <div className="surface-card p-4 text-sm text-destructive">
            Nie udało się odczytać kuponów z D1. {query.error.message}
          </div>
        ) : listedCoupons.length === 0 ? (
          <EmptyState
            icon={Ticket}
            title="Brak kuponów od 17 grudnia"
            description="Po zapisaniu kupony MAIN, MEGA i JACKPOT pojawią się tutaj."
          />
        ) : (
          <div className="grid gap-3">
            {listedCoupons.map((coupon) => {
              const couponLegs = legs
                .filter((leg) => leg.coupon_id === coupon.id)
                .sort((left, right) => left.leg_number - right.leg_number);
              const currentOddsByMatch = new Map(
                parseCouponCurrentOddsEvidence(coupon.notes).map((item) => [item.match_id, item]),
              );
              const displayLegPrices = couponLegs.map((leg) => {
                const linkedMatchId = leg.match_id ?? "";
                return {
                  odds: leg.odds,
                  saved_quote_odds: currentOddsByMatch.get(linkedMatchId)?.odds ?? null,
                };
              });
              const expectedLegCount = coupon.coupon_type === "JACKPOT"
                ? Math.max(3, couponLegs.length)
                : undefined;
              const totals = getCouponDisplayTotals(coupon, displayLegPrices, expectedLegCount);
              const oddsIntegrity = getCouponOddsIntegrity(coupon, displayLegPrices, expectedLegCount);
              const normalizedCouponStatus = normalizeCouponStatus(coupon.status);
              const isCouponSettled = isSettledCouponStatus(coupon.status);
              const isPaperCoupon = String(coupon.source_class ?? "UNCLASSIFIED").trim().toUpperCase() === "PAPER";
              const ledgerFinancials = getCouponLedgerFinancials(coupon);
              const displayedGrossReturn = isPaperCoupon
                ? null
                : isCouponSettled
                  ? ledgerFinancials.complete ? ledgerFinancials.payout : null
                  : totals.grossReturn;
              const displayedNetProfit = isPaperCoupon
                ? null
                : isCouponSettled
                  ? ledgerFinancials.complete ? ledgerFinancials.netProfit : null
                  : totals.netProfit;
              const grossReturnLabel = isPaperCoupon
                ? "Kupon statystyczny · bez wypłaty"
                : isCouponSettled
                  ? "Rzeczywista wypłata / zwrot"
                  : "Potencjalny zwrot";

              return (
                <article key={coupon.id} className="surface-card coupon-ticket-card p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-base leading-6">{coupon.name}</strong>
                        {isPaperCoupon && (
                          <Badge variant="outline">STATYSTYCZNY · BEZ STAWKI</Badge>
                        )}
                        {totals.combinedOdds != null ? (
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">
                            <span className="uppercase tracking-[0.12em]">AKO</span>
                            <span className="num text-sm">{fmtOdds(totals.combinedOdds)}</span>
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center rounded-full border border-warning/25 bg-warning/5 px-2.5 py-1 text-[11px] font-semibold text-warning">
                            {isPaperCoupon ? "STATYSTYCZNY" : "AKO niedostępne"}
                          </span>
                        )}
                      </div>
                    </div>
                    <Badge
                      variant={
                        normalizedCouponStatus === "won"
                          ? "success"
                          : normalizedCouponStatus === "lost"
                            ? "destructive"
                            : isActiveCouponStatus(coupon.status)
                              ? "secondary"
                              : "outline"
                      }
                    >
                      {isPaperCoupon && isActiveCouponStatus(coupon.status) ? "Statystyczny · oczekuje" : statusLabel(coupon.status)}
                    </Badge>
                  </div>

                  <div className="mt-1 text-xs text-muted-foreground">
                    {new Date(coupon.created_at).toLocaleString("pl-BE")} ·{" "}
                    {couponTypeLabel(coupon.coupon_type,coupon.target_legs)} · {couponLegs.length} zdarzenia
                  </div>
                  {!isPaperCoupon && oddsIntegrity.hasMismatch && (
                    <div className="mt-2 rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                      <strong>NIEZGODNOŚĆ KURSÓW.</strong>{" "}
                      AKO zapisane: {fmtOdds(oddsIntegrity.storedCombinedOdds)} ·
                      iloczyn zapisanych kursów zdarzeń: {fmtOdds(oddsIntegrity.calculatedCombinedOdds)}.
                      Dane kuponu wymagają kontroli; nie traktuj kwoty zwrotu jako niezależnie zweryfikowanej.
                    </div>
                  )}
                  {!isPaperCoupon && oddsIntegrity.verificationUnavailable && (
                    <div className="mt-2 rounded-lg border border-warning/35 bg-warning/5 px-3 py-2 text-xs text-warning">
                      <strong>NIE MOŻNA ZWERYFIKOWAĆ KURSÓW.</strong>{" "}
                      Brakuje pełnego zestawu zapisanych cen kuponu lub ich historycznego potwierdzenia.
                      Kurs z rekordu prognozy nie zastępuje kursu zaakceptowanego przy zapisie kuponu.
                    </div>
                  )}

                  <div className="mt-3 grid gap-2">
                    {couponLegs.map((leg, index) => {
                      const selection = leg.pick ?? "—";
                      const market = leg.prediction_type === "DC"
                        ? "DOUBLE_CHANCE"
                        : leg.prediction_type ?? "UNKNOWN";
                      const matchId = leg.match_id ?? "";
                      const currentQuote = currentOddsByMatch.get(matchId);
                      const price = isPaperCoupon ? null : leg.odds ?? currentQuote?.odds ?? null;
                      const locked = !isPaperCoupon && (Boolean(currentQuote) || leg.odds != null);
                      const matchResult = resultByMatchId.get(matchId);
                      const hasScore =
                        matchResult?.home_score != null && matchResult?.away_score != null;

                      return (
                        <div
                          key={leg.id}
                          className="coupon-leg-card rounded-xl border border-border/80 p-3 sm:p-4"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="eyebrow">ZDARZENIE {index + 1}</span>
                            {locked && (
                              <Badge variant="success">
                                {currentQuote ? "KURS PRZY ZAPISIE" : "KURS HISTORYCZNY"}
                              </Badge>
                            )}
                          </div>
                          <div className="mt-1 font-semibold">
                            {matchLabel(matchById.get(matchId))}
                          </div>
                          <div className="mt-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3 py-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="eyebrow text-primary">Rynek</span>
                              <span className="rounded-full border border-border bg-background/60 px-2.5 py-1 text-[11px] font-semibold text-muted-foreground">
                                {couponMarketLabel(market)}
                              </span>
                            </div>
                            <div className="mt-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                              Wybrany typ
                            </div>
                            <div className="mt-1 text-base font-bold leading-snug text-foreground sm:text-lg">
                              {couponSelection(market, selection)}
                            </div>
                          </div>
                          {leg.probability != null ? (
                            <div className="mt-2 text-xs text-muted-foreground">
                              {isPaperCoupon ? "P po kalibracji: " : "P modelu: "}
                              <strong>{Number(leg.probability).toFixed(1)}%</strong>
                              {couponLegExpectedValuePercent(leg.probability, price) != null && (
                                <>
                                  {" · "}EV przy zapisanym kursie:{" "}
                                  <strong>{couponLegExpectedValuePercent(leg.probability, price)!.toFixed(1)}%</strong>
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="mt-2 text-xs text-muted-foreground">
                              P modelu i EV: brak zapisanych danych.
                            </div>
                          )}
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                            {isPaperCoupon
                              ? <span className="text-muted-foreground">Typ statystyczny · bez kursu</span>
                              : <span>Kurs kuponu <strong>{fmtOdds(price)}</strong></span>}
                            <span className="text-muted-foreground">
                              {isPaperCoupon
                                ? "Rozliczenie po wyniku meczu"
                                : currentQuote
                                  ? currentQuote.bookmaker + " · " + currentQuote.provider
                                  : "Źródło kursu nie zostało zapisane"}
                            </span>
                          </div>
                          {!isPaperCoupon && currentQuote && (
                            <div className="mt-1 text-xs text-muted-foreground">
                              Kurs przy zapisie: {fmtOdds(currentQuote.odds)} · pobrano{" "}
                              {new Date(currentQuote.captured_at).toLocaleString("pl-BE", {
                                timeZone: "Europe/Brussels",
                              })}.
                            </div>
                          )}
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs">
                            <span
                              className={
                                hasScore && matchResult?.verified
                                  ? "font-semibold text-success"
                                  : "text-muted-foreground"
                              }
                            >
                              {hasScore
                                ? "Wynik: " +
                                  matchResult!.home_score +
                                  ":" +
                                  matchResult!.away_score +
                                  " · " +
                                  (matchResult!.verified ? "potwierdzony" : "niepotwierdzony")
                                : "Wynik: oczekuje na potwierdzenie"}
                            </span>
                            <span className="text-muted-foreground">
                              Rozliczenie typu: {statusLabel(leg.status)}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3 sm:grid-cols-3">
                    <div>
                      <div className="eyebrow">Stawka</div>
                      <div className="num text-lg font-bold">{fmtMoney(totals.stake)}</div>
                    </div>
                    <div>
                      <div className="eyebrow">Kurs AKO</div>
                      <div className="num text-lg font-bold">{fmtOdds(totals.combinedOdds)}</div>
                    </div>
                    <div>
                      <div className="eyebrow">{grossReturnLabel}</div>
                      <div className="num text-lg font-bold">{fmtMoney(displayedGrossReturn)}</div>
                    </div>
                  </div>

                  {displayedNetProfit != null && (
                    <div className="mt-1 text-xs text-muted-foreground">
                      Zysk netto według{" "}
                      <strong className="text-foreground">
                        {isCouponSettled ? "rzeczywistych transakcji bankrolla" : "zapisanego kursu kuponu"}
                      </strong>: {fmtMoney(displayedNetProfit)}.
                    </div>
                  )}
                  {isCouponSettled && !isPaperCoupon && !ledgerFinancials.complete && (
                    <div className="mt-2 rounded-md border border-warning/35 bg-warning/5 p-2 text-xs text-warning">
                      <strong>NIEPEŁNE ROZLICZENIE FINANSOWE.</strong>{" "}
                      Brakuje zgodnej transakcji stawki lub wymaganej wypłaty/zwrotu w rejestrze bankrolla.
                      Nie pokazuję prognozowanego zwrotu jako otrzymanej wypłaty ani nie wyliczam ROI.
                    </div>
                  )}
                  {totals.combinedOdds == null && (
                    <div className="mt-2 text-xs text-warning">
                      Brak pełnego zestawu zapisanych kursów — nie wyświetlam sztucznego kursu 0,00.
                    </div>
                  )}
                  {isActiveCouponStatus(coupon.status) && (
                    <Button
                      className="mt-3"
                      size="sm"
                      variant="outline"
                      onClick={() => cancel.mutate(coupon.id)}
                      disabled={cancel.isPending}
                    >
                      <Trash2 /> Anuluj i zwróć stawkę
                    </Button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
