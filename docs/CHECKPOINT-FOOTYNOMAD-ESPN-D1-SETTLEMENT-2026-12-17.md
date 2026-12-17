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
