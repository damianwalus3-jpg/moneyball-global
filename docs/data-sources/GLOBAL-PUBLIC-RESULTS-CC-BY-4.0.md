# GLOBAL public results dataset attribution

Moneyball Global imports selected senior men's competition results from the
[Football Results Dataset](https://github.com/ddevetak/football-results-dataset)
by ddevetak, licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).

Attribution: **Football Results Dataset by ddevetak, licensed under CC BY 4.0**.

Source files currently allow-listed for GLOBAL supplemental history:
- India — Indian Super League
- Kuwait — Kuwait Premier League
- South Korea — K League 1 and K League 2
- Thailand — Thai League 1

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
