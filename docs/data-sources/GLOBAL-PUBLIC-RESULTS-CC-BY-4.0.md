# GLOBAL public results dataset attribution

Moneyball Global imports selected senior men's competition results from the
[Football Results Dataset](https://github.com/ddevetak/football-results-dataset)
by ddevetak, licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).

Attribution: **Football Results Dataset by ddevetak, licensed under CC BY 4.0**.

Source files currently allow-listed for GLOBAL supplemental history (13 exact league/season datasets):
- India — Indian Super League (2024-25 and 2025-26)
- Kuwait — Kuwait Premier League (2024-25 and 2025-26)
- South Korea — K League 1 and K League 2 (2024 and 2025)
- Thailand — Thai League 1 (2024-25 and 2025-26)
- Brazil — Série A and Série B (2024 only; 2025 is already in OpenFootball): 753 results
- China — Super League (2024 only; 2025 is already in OpenFootball): 240
- Japan — J1 (2024 only; 2025 is already in OpenFootball) and J2 (2024 and 2025): 1,140
- Saudi Arabia — Pro League (2025-26 only; 2024-25 is in OpenFootball) and First Division (2024-25 and 2025-26): 919
- Morocco — Botola Pro (2025-26 only; 2024-25 is in OpenFootball): 240

Only explicitly missing league-seasons are selected. The second batch adds 3,292
results, for a combined candidate archive of 5,110 results. Each CSV file has a
source league key and an exact season-label allow-list so overlapping seasons
cannot duplicate fixtures already covered by OpenFootball.

Production import progress verified on 2026-12-28: the India CSV has been
imported successfully (247 results from two seasons). The other twelve dataset
files remain in the resumable 15-minute queue.

Only completed men's match results with valid full-time scores and an exact UTC
kickoff timestamp are imported. Seasons beginning before 2024 are excluded.
Egypt and all women's competitions are excluded. The import normalizes the CSV
rows into a separate D1 table, stores the original raw-file URL and license URL
on each row, and records the import timestamp.

These records are supplemental public match-result history for the GLOBAL
forecast model only. They are not bookmaker odds, pre-match price snapshots,
owner-verified match settlements or G3 market-validation evidence. They are
never written into EUROPA's archive scope, match_results, provider_odds,
coupon legs or bankroll transactions.
