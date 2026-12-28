import { isGeographicEuropeCountry } from "../../supabase/functions/_shared/geographic-europe";

/** Apply the production geographic-Europe boundary to each benchmark row. */
export function filterGeographicEuropeRows<T extends { country?: unknown }>(
  rows: readonly T[],
): T[] {
  return rows.filter((row) => isGeographicEuropeCountry(row.country));
}
