export type MoneyballNewCouponType = "MAIN" | "MEGA" | "JACKPOT" | "TADZIA";

export interface MoneyballCouponCreateRequest {
  request_id: string;
  coupons: string[][];
  options: {
    namePrefix: string;
    nameStartNumber: number;
    couponType: MoneyballNewCouponType;
    scanRunId?: string | null;
    stake: number;
    notes?: string | null;
    targetLegs: 1 | 3;
    scanScope: "europe" | "global";
    targetDate?: string;
    bootstrapG6?: boolean;
    outcomeOnly?: boolean;
  };
}

export interface CouponLegOddsSnapshotInput {
  odds: number;
  provider: string;
  bookmaker: string;
  quoteId: string;
  capturedAt: string;
  providerPolledAt?: string | null;
  priceTimestamp?: string | null;
  sourceUrl?: string | null;
  observationId?: string | null;
  recordKind?: "BASELINE_CACHE" | "LIVE_OBSERVATION" | null;
  kickoffAt: string;
  phase: string;
  suspended: boolean;
  scanScope: "europe" | "global";
  nowMs?: number;
}

export interface CouponLegOddsSnapshot {
  odds: number;
  odds_source: string;
  odds_bookmaker: string;
  odds_quote_id: string;
  odds_observation_id: string | null;
  odds_record_kind: "BASELINE_CACHE" | "LIVE_OBSERVATION" | null;
  odds_captured_at: string;
  odds_provider_polled_at: string | null;
  odds_price_timestamp: string | null;
  odds_source_url: string | null;
  odds_snapshot_policy: "GLOBAL_FIRST_CONFIRMED_IMMUTABLE" | "SAME_SCAN_DECISION_SNAPSHOT" | "LATEST_CONFIRMED_PREMATCH_IMMUTABLE";
}

/** Copy one accepted scan quote into the coupon leg's permanent decision record.
 * The observation may be old; it must never be future-dated, unconfirmed or suspended.
 */
export function buildCouponLegOddsSnapshot(input: CouponLegOddsSnapshotInput): CouponLegOddsSnapshot {
  const nowMs = input.nowMs ?? Date.now();
  const odds = Number(input.odds);
  const provider = String(input.provider ?? "").trim();
  const bookmaker = String(input.bookmaker ?? "").trim();
  const quoteId = String(input.quoteId ?? "").trim();
  const capturedAt = String(input.capturedAt ?? "").trim();
  const phase = String(input.phase ?? "").trim().toLowerCase();
  const providerPolledAt = String(input.providerPolledAt ?? "").trim();
  const priceTimestamp = String(input.priceTimestamp ?? "").trim();
  const sourceUrl = String(input.sourceUrl ?? "").trim();
  const kickoffAt = String(input.kickoffAt ?? "").trim();
  const kickoffMs = Date.parse(kickoffAt);
  const manual = provider.toLowerCase() === "manual";
  const capturedMs = Date.parse(capturedAt);
  const polledMs = Date.parse(providerPolledAt);
  const priceMs = Date.parse(priceTimestamp);
  if (!Number.isFinite(odds) || odds <= 1 || !provider || /tipsaudit|fair.?market|strikerapi/i.test(provider) ||
      !bookmaker || /^(unknown|n\/a|none|null)$/i.test(bookmaker) || !quoteId ||
      !Number.isFinite(capturedMs) || capturedMs > nowMs ||
      !Number.isFinite(kickoffMs) || capturedMs >= kickoffMs ||
      phase !== "prematch" || input.suspended) {
    throw new Error("Nie można zamrozić niepotwierdzonego lub nieprawidłowego kursu kuponu.");
  }
  if (manual) {
    if (!/^https?:\/\/[^\s]+$/i.test(sourceUrl)) {
      throw new Error("Ręczny kurs wymaga zapisania źródłowego adresu URL.");
    }
  } else if (
    !Number.isFinite(polledMs) || polledMs > nowMs || polledMs > capturedMs || polledMs >= kickoffMs ||
    !Number.isFinite(priceMs) || priceMs > nowMs || priceMs > capturedMs || priceMs >= kickoffMs
  ) {
    throw new Error("Kurs dostawcy nie ma kompletnych, nieprzyszłych znaczników czasu; snapshot nie został zapisany.");
  }
  return {
    odds,
    odds_source: provider,
    odds_bookmaker: bookmaker,
    odds_quote_id: quoteId,
    odds_observation_id: input.observationId || null,
    odds_record_kind: input.recordKind || null,
    odds_captured_at: capturedAt,
    odds_provider_polled_at: providerPolledAt || null,
    odds_price_timestamp: priceTimestamp || null,
    odds_source_url: sourceUrl || null,
    odds_snapshot_policy: input.scanScope === "global"
      ? "GLOBAL_FIRST_CONFIRMED_IMMUTABLE"
      : input.recordKind
        ? "LATEST_CONFIRMED_PREMATCH_IMMUTABLE"
        : "SAME_SCAN_DECISION_SNAPSHOT",
  };
}

export const D1_COUPON_MATCH_VALIDATION_COLUMNS = [
  "id", "owner_id", "home_team", "away_team", "kickoff_at", "status",
  "competition", "country", "gender", "league", "kickoff_date", "source", "external_id",
] as const;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseMoneyballCouponCreateRequest(value: unknown): MoneyballCouponCreateRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Nieprawidłowe dane żądania kuponu.");
  }
  const input = value as Record<string, unknown>;
  const options = input["options"];
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new Error("Brak ustawień zapisu kuponu.");
  }
  const opts = options as Record<string, unknown>;
  const requestId = input["request_id"];
  if (typeof requestId !== "string" || !UUID_PATTERN.test(requestId)) {
    throw new Error("Wymagany jest prawidłowy identyfikator żądania.");
  }

  const targetLegs = opts["targetLegs"];
  const couponType = opts["couponType"];
  if (targetLegs !== 1 && targetLegs !== 3) {
    throw new Error("Nieprawidłowy typ kuponu.");
  }
  if (
    targetLegs === 3 && couponType !== "MEGA" && couponType !== "JACKPOT" && couponType !== "TADZIA"
  ) {
    throw new Error("Typ kuponu nie pasuje do liczby zdarzeń.");
  }
  const scanScopeValue = opts["scanScope"];
  const scanScope = scanScopeValue == null ? "europe" : scanScopeValue;
  if (scanScope !== "europe" && scanScope !== "global") {
    throw new Error("Nieprawidłowy zakres kuponu.");
  }
  const outcomeOnlyValue = opts["outcomeOnly"];
  if (outcomeOnlyValue != null && typeof outcomeOnlyValue !== "boolean") {
    throw new Error("Nieprawidłowy tryb kuponu statystycznego.");
  }
  const outcomeOnly = outcomeOnlyValue === true;
  if (outcomeOnly && scanScope !== "europe") {
    throw new Error("Kupony statystyczne są dostępne wyłącznie w module EUROPA.");
  }
  if (opts["stake"] !== (outcomeOnly ? 0 : 5)) {
    throw new Error(outcomeOnly
      ? "Kupon statystyczny nie może mieć stawki ani wpisu portfela."
      : "Stała stawka MONEYBALL wynosi dokładnie 5,00 € na kupon.");
  }

  const namePrefix = typeof opts["namePrefix"] === "string" ? opts["namePrefix"].trim() : "";
  if (!namePrefix || namePrefix.length > 100) {
    throw new Error("Nazwa kuponu jest wymagana i może mieć maksymalnie 100 znaków.");
  }
  const nameStartNumber = opts["nameStartNumber"] == null ? 1 : Number(opts["nameStartNumber"]);
  if (!Number.isInteger(nameStartNumber) || nameStartNumber < 1 || nameStartNumber > 999) {
    throw new Error("Nieprawidłowy numer początkowy kuponu.");
  }
  const notesValue = opts["notes"];
  const notes = notesValue == null ? null : typeof notesValue === "string" ? notesValue.trim() : null;
  if (notes != null && notes.length > 500) {
    throw new Error("Notatka kuponu może mieć maksymalnie 500 znaków.");
  }
  const isMarkedPartialMega = couponType === "MEGA" &&
    targetLegs === 1 &&
    notes?.startsWith("MEGA_PARTIAL_SINGLE_V1") === true;
  if (targetLegs === 1 && couponType === "MEGA" && !isMarkedPartialMega) {
    throw new Error("Kupon MEGA z jednym zdarzeniem wymaga jawnego znacznika częściowego.");
  }
  if (targetLegs === 1 && couponType !== "MAIN" && !isMarkedPartialMega) {
    throw new Error("Typ kuponu nie pasuje do liczby zdarzeń.");
  }
  const targetDateValue = opts["targetDate"];
  let targetDate: string | undefined;
  if (targetDateValue != null) {
    if (typeof targetDateValue !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateValue)) {
      throw new Error("Nieprawidłowa data docelowa kuponu.");
    }
    const targetDateParsed = new Date(targetDateValue + "T00:00:00.000Z");
    if (!Number.isFinite(targetDateParsed.getTime()) || targetDateParsed.toISOString().slice(0, 10) !== targetDateValue) {
      throw new Error("Nieprawidłowa data docelowa kuponu.");
    }
    targetDate = targetDateValue;
  }
  const bootstrapValue = opts["bootstrapG6"];
  if (bootstrapValue != null && typeof bootstrapValue !== "boolean") {
    throw new Error("Nieprawidłowy tryb kuponu kontrolnego G6.");
  }
  const bootstrapG6 = bootstrapValue === true;
  if (bootstrapG6 && (scanScope !== "global" || couponType !== "MAIN" || targetLegs !== 1)) {
    throw new Error("Kupon kontrolny G6 musi być pojedynczym kuponem MAIN w zakresie GLOBAL.");
  }
  const scanRunIdValue = opts["scanRunId"];
  const scanRunId =
    scanRunIdValue == null
      ? null
      : typeof scanRunIdValue === "string" && UUID_PATTERN.test(scanRunIdValue)
        ? scanRunIdValue
        : null;
  if (scanRunIdValue != null && scanRunId == null) {
    throw new Error("Nieprawidłowy identyfikator skanu.");
  }

  const rawCoupons = input["coupons"];
  if (!Array.isArray(rawCoupons) || rawCoupons.length < 1 || rawCoupons.length > 10) {
    throw new Error("Jedno żądanie może zapisać od 1 do 10 kuponów.");
  }
  if (couponType === "TADZIA" && rawCoupons.length !== 1) {
    throw new Error("Kupony Tadzia pozwalają zapisać maksymalnie jeden kupon dziennie.");
  }
  const allIds: string[] = [];
  if (bootstrapG6 && rawCoupons.length !== 1) {
    throw new Error("Kupon kontrolny G6 może zapisać tylko jeden kupon.");
  }
  const coupons = rawCoupons.map((raw, index) => {
    const validLegCount = couponType === "JACKPOT"
      ? Array.isArray(raw) && raw.length >= 3 && raw.length <= 20
      : Array.isArray(raw) && raw.length === targetLegs;
    if (!validLegCount) {
      throw new Error(couponType === "JACKPOT"
        ? "Kupon Jackpot " + (index + 1) + " musi zawierać od 3 do 20 zdarzeń."
        : "Kupon " + (index + 1) + " musi zawierać dokładnie " + targetLegs + " zdarzenie/zdarzenia.");
    }
    const ids = raw.map((id: unknown) => {
      if (typeof id !== "string" || !UUID_PATTERN.test(id)) {
        throw new Error(`Kupon ${index + 1} zawiera nieprawidłowy identyfikator prognozy.`);
      }
      return id;
    });
    if (new Set(ids).size !== ids.length) {
      throw new Error(`Kupon ${index + 1} zawiera powtórzoną prognozę.`);
    }
    allIds.push(...ids);
    return ids;
  });

  if (new Set(allIds).size !== allIds.length) {
    throw new Error("Ten sam mecz nie może wystąpić więcej niż raz w zapisywanym zestawie kuponów.");
  }

  return {
    request_id: requestId,
    coupons,
    options: {
      namePrefix,
      nameStartNumber,
      couponType: couponType as MoneyballNewCouponType,
      scanRunId,
      stake: outcomeOnly ? 0 : 5,
      notes,
      targetLegs,
      scanScope,
      ...(targetDate ? { targetDate } : {}),
      ...(bootstrapG6 ? { bootstrapG6: true } : {}),
      ...(outcomeOnly ? { outcomeOnly: true } : {}),
    },
  };
}

export function calculateCouponOdds(odds: number[]): number {
  if (odds.length === 0 || odds.some((value) => !Number.isFinite(value) || value <= 1)) {
    throw new Error("Każde zdarzenie kuponu wymaga potwierdzonego kursu większego niż 1,00.");
  }
  const combined = odds.reduce((total, value) => total * value, 1);
  return Math.round(combined * 100) / 100;
}

export function calculateCouponPotentialReturn(stake: number, combinedOdds: number): number {
  return Math.round(stake * combinedOdds * 100) / 100;
}
