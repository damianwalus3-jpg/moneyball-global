# Checkpoint: rozdzielenie wyników FootyNomad + ESPN od API-Football

**Data:** 17.12.2026  
**Stan kodu:** wdrożony na produkcję  
**Stan runtime crona:** pierwszy przebieg po wdrożeniu jeszcze niepotwierdzony w chwili zapisu tego checkpointu

## Zasada architektury — obowiązuje

- API-Football pozostaje aktywny dla dotychczasowych zadań aplikacji (m.in. terminarz/fixtures, kursy i własne procesy). Nie wyłączono jego klucza, transportu ani relay.
- Nowy harmonogram rozliczeń D1 NIE wykonuje zapytań do API-Football.
- Nowy synchronizator wyników D1 pobiera wynik osobno z FootyNomad i osobno z ESPN.
- Wynik końcowy jest akceptowany tylko przy jednoznacznym dopasowaniu tego samego meczu, dacie brukselskiej, zgodnych drużyn/kickoff (tolerancja maks. 6 h), zgodnym statusie i identycznym wyniku.
- Gdy jedno źródło nie odpowiada, mecz jest niejednoznaczny/live/scheduled albo wyniki/statusy się różnią — mecz i kupon pozostają pending. Bez zgadywania.
- Dla statusów void wymagamy zgodności konkretnego powodu: postponed, cancelled lub abandoned.

## GitHub / wdrożenie

- Repo: `damianwalus3-jpg/moneyball-global`
- PR: #171 — https://github.com/damianwalus3-jpg/moneyball-global/pull/171
- PR został scalony 17.12.2026 o 16:07:46 UTC.
- Commit na `main`: `f63f7eb26fd3e6d930bda4b00c0f24d479e2861d`
- Cloudflare Worker: `moneyball-global`
- Produkcyjny URL: https://moneyball-global.damianwalus3.workers.dev
- Wersja Workera: `12db92a2-de86-491d-8c8b-cf89dbfb96fa`
- Cron Workera: `*/30 * * * *` (co 30 minut).

## Testy potwierdzone dla scalonego commita

- GitHub CI: SUCCESS.
- Testy Vitest: 309/309 PASS (39/39 plików).
- TypeScript: PASS.
- Build: PASS.
- Wrangler dry-run / bindings: PASS.
- Kontrola składni istniejącego relay API-Football: PASS.
- Cloudflare Workers Build check: SUCCESS.
- Deploy workflow: SUCCESS.
- Migracje D1: wszystkie cztery bazy `main`, `predictions_a`, `predictions_b`, `odds` mają 8/8 migracji i brak brakujących wymaganych tabel.

## Kontrola produkcyjnego health

Endpoint: https://moneyball-global.damianwalus3.workers.dev/api/d1/health

Ostatnia odpowiedź odczytana bezpośrednio po deploy (17.12.2026 ok. 17:10 Europe/Brussels):
- `ok=true`
- `schema_ready=true`
- `auth_crypto_ready=true`
- `api_football_key_configured=true`
- `api_football_transport=direct`
- `result_providers=["FootyNomad","ESPN"]`
- `result_provider_policy="dual-source-agreement-required"`
- wszystkie cztery bazy gotowe, 8/8 migracji, brak brakujących tabel
- `automatic_results_sync=null`

To potwierdza aktywną konfigurację i stan schematu, ale NIE potwierdza jeszcze wykonania crona ani rozliczenia prawdziwego meczu.

## Następny wymagany test runtime

Deploy zakończył się ok. 17:09 Europe/Brussels 17.12.2026. Następna granica crona to 17:30 Europe/Brussels.

Po tej granicy ponownie odczytać health endpoint i sprawdzić `automatic_results_sync`:
1. Czy istnieje rekord z `scheduled_at` i `completed_at`.
2. Czy `status` jest `success` albo `partial`; jeżeli `blocked`, przeanalizować `summary.reason` / `provider_errors`.
3. W `summary` sprawdzić `result_sources`, `public_feed_dates_requested`, `dual_source_confirmations`, `verified_results_saved`, `void_fixtures`, `predictions_settled`, `coupons_settled`, `provider_errors`.
4. Jeśli `due_matches=0`, cron wykonał się, ale nie było meczu do przetworzenia — nie oznacza to potwierdzenia źródeł na realnym meczu.
5. Jeśli `due_matches>0`, ale nie ma potwierdzeń, sprawdzić osobno awarie FootyNomad/ESPN, wybór lig ESPN, parser HTML FootyNomad i dokładność dopasowania.
6. Jeśli `verified_results_saved>0), sprawdzić konkretny mecz w `match_results`, predykcje, `coupon_legs`, status kuponu i dokładnie jedną transakcję zwrotu w bankrollu. Nie uznawać samego health za dowód rozliczenia kuponu.

## Ważne ograniczenia / nie robić

- Nie przywracać API-Football jako dostawcy wyników w nowym D1 schedulerze.
- Nie usuwać ani nie zmieniać niezależnych zadań API-Football, jego transportu/klucza/relay i procesu kursów.
- Nie zmieniać aktywnych funkcji Supabase `moneyball-results-sync` i `footynomad-sync` w ramach tego zadania bez osobnego audytu; nie mieszać ich z nowym D1 cronem.
- Nie scalać ani nie przepisywać historii kuponów ręcznie. PAPER kupony pozostają poza oficjalnym bankrolliem.
- Nie deklarować automatycznego rozliczenia bez rzeczywistego rekordu runu i sprawdzenia powiązanych danych.
- Historyczne dane sprzed migracji nie zostały automatycznie przeniesione do D1.

## Kontynuacja w nowym czacie

Rozpocznij od tego checkpointu. Nie powtarzaj prac nad PR #171 — jest scalony i wdrożony. Najpierw wykonaj runtime verification po cronie 17:30 Europe/Brussels dnia 17.12.2026, a potem napraw rzeczywistą przyczynę, jeśli wynik jest blocked/partial albo źródła się nie zgadzają. Zachowaj podział odpowiedzialności: API-Football — swoje dotychczasowe zadania; FootyNomad i ESPN — niezależne źródła wyniku w D1 schedulerze.


## Follow-up repair after PR #171 — 2026-12-17

- Static audit found that the first implementation could mark a match terminal before all downstream prediction-shard, coupon-leg and coupon-finance writes completed. A partial failure could then be skipped by later cron runs.
- Fixed in PR #172: https://github.com/damianwalus3-jpg/moneyball-global/pull/172 (MERGED).
- Main merge commit: `33b0d3d0a5b8c524935087bafd968fd6da1269e9`.
- Added retry recovery for already-settled predictions and coupon legs; the match becomes terminal only after downstream reconciliation succeeds. Preserved distinct `abandoned` state and made unmapped ESPN competitions visible in diagnostics.
- PR CI run `50100138542` SUCCESS; post-merge CI run `50100437124` SUCCESS; Cloudflare deploy `50100437082` SUCCESS.
- Deployed Worker version: `d34137ef-f780-4b82-85a2-291d8683e9fc`.
- Production health read at 17:25:45 Europe/Brussels confirmed all four D1 databases ready (8/8 migrations) and result providers FootyNomad + ESPN with dual-source agreement required.
- `automatic_results_sync=null` at that read, before the next cron boundary at 17:30. First scheduled runtime execution and any real coupon settlement remain unverified.
- Full follow-up: `docs/D1_SETTLEMENT_RETRY_SAFETY_CHECKPOINT_2026-12-17.md`.

## Runtime verification — 2026-12-17 17:30:35 Europe/Brussels

Live read performed after the 17:30 cron boundary:
https://moneyball-global.damianwalus3.workers.dev/api/d1/health

Observed response:
- `ok=true`, `auth_crypto_ready=true`, `schema_ready=true`.
- `api_football_key_configured=true`; `api_football_transport="direct"` (existing API-Football integration remains configured).
- `result_providers=["FootyNomad","ESPN"]`.
- `result_provider_policy="dual-source-agreement-required"`.
- D1 databases `main`, `predictions_a`, `predictions_b`, `odds`: all `ready=true`, migrations 8/8, no missing tables.
- `automatic_results_sync=null`.
- `mode="parallel-shards-readiness-only"`; `production_cutover=false`; `user_data_migrated=false`.

Runtime verdict:
- The cron execution is **NOT confirmed** by the production health response. Because `automatic_results_sync` is null, there is no persisted run record to inspect.
- Consequently `status`, `due_matches`, `provider_errors`, `result_sources`, `public_feed_dates_requested`, `dual_source_confirmations`, `verified_results_saved`, `void_fixtures`, `predictions_settled`, and `coupons_settled` are **not present / not measurable** in this response. Do not interpret them as zero.
- No concrete match, coupon, coupon-leg or bankroll transaction identifiers were exposed. No settlement or refund is claimed.
- The response still reports `mode="parallel-shards-readiness-only"` and `production_cutover=false`. This is a material warning: the deployment's health endpoint currently describes readiness-only mode, not a confirmed active production cutover for automatic result synchronization.

Next diagnosis required (no manual settlement):
1. Inspect the deployed Worker's cron handler and the actual scheduled trigger registration for the currently deployed version after PR #172. Confirm that the scheduled event dispatches the D1 results-sync handler rather than only the shard-readiness routine.
2. Inspect Worker invocation/cron logs around 17:30 and any persisted scheduler/run table directly. The health endpoint alone cannot distinguish “cron did not run” from “cron ran but did not persist its run metadata”.
3. If there is no invocation, fix the trigger/deployment configuration. If there is an invocation but no persisted run, fix the handler's run-record write and error reporting. Do not touch the independent API-Football jobs, keys, transport or relay.
4. Re-read health after the next actual cron run. Only proceed to match/coupon settlement audit when a non-null run record and concrete identifiers are available.


**Continue from PR #172 deployment; do not repeat PR #171 or #172. The next gate is a persisted run in `automatic_results_sync` and then inspection of the specific match/prediction/coupon/bankroll records.**


## PR #175 runtime follow-up — 2026-12-17 18:30 Europe/Brussels

- PR #175 merged: `9d7a642a2d4f022682ce1aad5592de51422234c6` (17:24:47 UTC). Expected Worker version supplied for verification: `327bb654-fcc3-43fc-a9f1-fee127693eee`; not independently confirmed against Cloudflare invocation metadata.
- Direct cache-busted production health read at 18:30:32 Europe/Brussels returned `ok=true`, all four D1 databases ready (8/8 migrations), API-Football configured/direct, and result providers FootyNomad + ESPN with dual-source agreement required.
- `automatic_results_sync=null`: no persisted scheduler run details, counts, provider errors or settlement IDs were returned. Do not interpret missing counters as zero.
- Cloudflare GraphQL `workersInvocationsScheduled` and Workers Logs were not accessible in this execution (no Cloudflare credentials/connector). Consequently the actual Cron fire, status, timestamps, environment and Worker version, and presence/absence of the requested log markers/errors remain unverified.
- No concrete verified match or downstream records were available; no settlement, coupon result or bankroll transaction is claimed. No manual production writes were performed.
- API-Football tasks/key/transport and all coupon rules remain unchanged (>65%, EV >= +3%, €5 virtual stake).

Next: query Cloudflare scheduled invocation analytics and Workers Logs read-only; reconcile any invocation with the durable D1 run row. Trace a real settlement only when concrete match/prediction/coupon/ledger identifiers exist.
