# MONEYBALL — European daily scan coverage repair

Date: 2026-12-22 (Europe/Brussels)

## User goal
Analyse every eligible European senior men's football fixture available to the configured providers for the Europe/Brussels day. Preserve strict geographic-Europe, competition and team-scope checks; do not lower probability, model-history, odds freshness or +3% EV requirements.

## Verified API-Football catalogue contract
- The v3 `/leagues?season=YYYY` endpoint returns the full filtered season catalogue in one response.
- It does not support a `page` query parameter. A prior follow-up accidentally added `&page=1`; this could produce a provider parameter error and leave fixtures without authoritative league metadata.
- This repair restores the single supported request, uses cache version v3 to avoid trusting the cache created under the incorrect code, and sets catalogue request diagnostics to 1/1 when fetched.
- The API-Football egress relay and transport allowlist now reject `page` on `/leagues`; `/odds` and season `/fixtures` retain their documented pagination behavior.

## Daily fixture source coverage
- API-Football remains the primary fixture feed for eligible domestic senior leagues/cups and supported UEFA competitions.
- When API-Football returns a valid fixture list, the scan additionally reads the existing FootyNomad Europe senior domestic-league fixture list and adds only fixtures not represented by the primary feed.
- Cross-provider duplicate matching requires normalized country and competition equality, same ordered teams, and kickoff within four hours. Ambiguous cases remain separate rather than being silently merged.
- A FootyNomad duplicate can never overwrite a stored API-Football match row, stable fixture ID, provider forecast or frozen odds.
- The scan report exposes FootyNomad candidates, additions, duplicates and a safe fetch error. If FootyNomad is unavailable, the API-Football scan continues unchanged.
- FootyNomad remains a supplemental source, not a claim of exhaustive coverage of every European competition. API-Football is still responsible for broader cup/UEFA coverage.

## Unchanged safety and decision rules
- Geographic-Europe and senior men's competition/team exclusions are unchanged.
- No bookmaker freshness, model history, model probability, expected-value, stake, coupon or settlement thresholds were changed.
- No real-money bets are placed.
- API keys remain in their existing secure locations; no key is included in source or diagnostics.

## Verification status
- CI, TypeScript, unit tests, build, Wrangler dry-run and production deployment must be confirmed from the replacement pull request before the combined repair is considered released.
- An authenticated Android scan is still required to measure live API-Football fixture totals, FootyNomad additions/duplicates, eligible analysed matches, odds page coverage and fresh quotes.
- Never claim total European provider coverage or improved picks before those live counters are recorded.
