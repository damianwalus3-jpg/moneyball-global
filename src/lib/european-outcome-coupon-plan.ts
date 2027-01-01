export type EuropeanOutcomeCouponType = "MAIN" | "JACKPOT" | "MEGA" | "TADZIA";

export interface EuropeanOutcomeCouponCandidate {
  id: string;
  match_id: string;
  fixture_key?: string | null;
  probability: number | null;
}

export interface EuropeanOutcomeCouponTargets {
  main: number;
  jackpot: number;
  mega: number;
  tadzia: number;
}

export interface EuropeanOutcomeCouponGroup {
  type: EuropeanOutcomeCouponType;
  targetLegs: 1 | 3;
  batches: EuropeanOutcomeCouponCandidate[][];
}

function fixtureKey(candidate: EuropeanOutcomeCouponCandidate): string {
  return String(candidate.fixture_key || candidate.match_id);
}

/**
 * Build the quote-free EUROPA fallback using the same four coupon types shown
 * in the app. It preserves calibrated probability and fixture uniqueness.
 *
 * This planner never invents odds or EV. The resulting PAPER records are only
 * settled against verified match results and never touch the bankroll.
 */
export function buildEuropeanOutcomeCouponPlan(input: {
  candidates: readonly EuropeanOutcomeCouponCandidate[];
  targets: EuropeanOutcomeCouponTargets;
  reservedFixtureKeys?: ReadonlySet<string>;
}): EuropeanOutcomeCouponGroup[] {
  const reserved = new Set(input.reservedFixtureKeys ?? []);
  const sorted = [...input.candidates]
    .filter((candidate) => {
      const probability = Number(candidate.probability);
      return Boolean(candidate.id && candidate.match_id) &&
        Number.isFinite(probability) && probability > 65 && probability <= 100;
    })
    .sort((left, right) =>
      Number(right.probability) - Number(left.probability) ||
      left.match_id.localeCompare(right.match_id) ||
      left.id.localeCompare(right.id),
    );

  const take = (
    count: number,
    predicate: (candidate: EuropeanOutcomeCouponCandidate) => boolean = () => true,
  ): EuropeanOutcomeCouponCandidate[] => {
    const selected: EuropeanOutcomeCouponCandidate[] = [];
    for (const candidate of sorted) {
      if (selected.length >= count) break;
      const key = fixtureKey(candidate);
      if (reserved.has(key) || !predicate(candidate)) continue;
      reserved.add(key);
      selected.push(candidate);
    }
    return selected;
  };

  const groups: EuropeanOutcomeCouponGroup[] = [];

  const mainBatches = take(Math.max(0, Math.floor(input.targets.main)))
    .map((candidate) => [candidate]);
  if (mainBatches.length) {
    groups.push({ type: "MAIN", targetLegs: 1, batches: mainBatches });
  }

  // JACKPOT keeps its stronger calibrated-probability requirement even when
  // odds are absent. Its AKO and EV are intentionally not calculated.
  if (input.targets.jackpot > 0) {
    const jackpot = take(3, (candidate) => Number(candidate.probability) >= 80);
    if (jackpot.length === 3) {
      groups.push({ type: "JACKPOT", targetLegs: 3, batches: [jackpot] });
    } else {
      // Do not reserve an incomplete group; those fixtures may still serve
      // lower-threshold types below.
      for (const candidate of jackpot) reserved.delete(fixtureKey(candidate));
    }
  }

  const megaBatches: EuropeanOutcomeCouponCandidate[][] = [];
  const megaCount = Math.max(0, Math.floor(input.targets.mega));
  for (let index = 0; index < megaCount; index += 1) {
    const batch = take(3);
    if (batch.length !== 3) {
      for (const candidate of batch) reserved.delete(fixtureKey(candidate));
      break;
    }
    megaBatches.push(batch);
  }
  if (megaBatches.length) {
    groups.push({ type: "MEGA", targetLegs: 3, batches: megaBatches });
  }

  if (input.targets.tadzia > 0) {
    const tadzia = take(3);
    if (tadzia.length === 3) {
      groups.push({ type: "TADZIA", targetLegs: 3, batches: [tadzia] });
    } else {
      for (const candidate of tadzia) reserved.delete(fixtureKey(candidate));
    }
  }

  return groups;
}
