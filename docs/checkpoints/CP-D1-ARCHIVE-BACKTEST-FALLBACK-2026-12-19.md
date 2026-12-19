# CP — D1 European archive backtest fallback — 2026-12-19

## Cel
Naprawić awarię backtestu europejskiej historii archiwalnej w Cloudflare D1 i zagwarantować, że procedura awaryjna nie zużyje limitu zapytań darmowego Workera.

## Zmiana
- Zachowano podstawowe, indeksowane zapytanie kandydatów historii.
- Po pierwszym błędzie zapytania indeksowanego backtest przełącza wszystkie pozostałe partie w tym wywołaniu na sprawdzony czytnik historii używany przez skan live.
- Zapasowy czytnik buduje osobne zapytanie dla każdego meczu docelowego, z własnym odcięciem historii dokładnie przed kickoffem tego meczu.
- Do D1 wysyłane są partie po maksymalnie 10 zapytań przez jedno `db.batch()`. Dla maksymalnie 200 celów ścieżka archiwum wykonuje najwyżej 21 wywołań D1: jedno nieudane zapytanie indeksowane i 20 partii awaryjnych. Jeżeli indeksowana ścieżka działa, wykonuje maksymalnie 20 zapytań.
- Jeżeli awaryjna partia sama zawiedzie, kod zgłasza błąd z identyfikatorami meczów. Nie dzieli jej na setki osobnych wywołań i nie pomija żadnego meczu po cichu.
- Zachowane reguły danych: zgodność kraju, sezony od 2024, wyniki od 2025-01-01, tylko FT/AET/PEN, maksymalnie 80 wcześniejszych spotkań na drużynę.
- Endpoint backtestu przekazuje do UI bardziej szczegółowy kod i przyczynę awarii.

## Weryfikacja — commit a6100fdde1648c4f312df85d5269e9b78d110312
GitHub Actions — Moneyball CI: **SUCCESS**
- 68/68 plików testowych PASS.
- 581/581 testów PASS.
- Deno geographic Europe scope: PASS.
- Deno type-check Edge Functions: PASS.
- TypeScript: PASS.
- Build aplikacji / Cloudflare Worker: PASS.
- Cloudflare Cron Trigger i scheduled handler: PASS.
- Wrangler Worker bindings dry-run: PASS.

Dodatkowy test symuluje błąd pierwszego zapytania indeksowanego dla 200 meczów i potwierdza przejście na 20 partii awaryjnych po 10 instrukcji, bez mnożenia wywołań D1.

## Bezpieczeństwo / zakres
- Nie zmieniono produkcyjnego algorytmu Poissona ani prognoz live.
- Nie zmieniono progów EV, kursów, kuponów, stawek, bankrolla ani zasad typowania.
- Brak migracji schematu, zapisu archiwum lub zmian w danych użytkownika.
- Warianty wag świeżości 180/365/730 dni pozostają eksperymentalne i nie są aktywne w skanerze live.
- Backtest na prawdziwym archiwum produkcyjnym wymaga zalogowanej sesji właściciela. PASS CI potwierdza kod i symulowane zachowanie D1, ale nie jest jeszcze dowodem, że rzeczywisty wynik modelu będzie trafniejszy.

## Repozytorium i PR
- Repo: damianwalus3-jpg/moneyball-global
- Branch: fix/archive-backtest-d1-batch-fallback-20261219
- PR: #307
- Commit zweryfikowany: a6100fdde1648c4f312df85d5269e9b78d110312
- PR #307: squash merged.
- Merge commit: 372543ccbef5b37114649b8c422c6076b9c945f6.
- GitHub CI na main: SUCCESS.
- Cloudflare deploy run: 50522618009 — SUCCESS.
- Cloudflare Worker Version ID: 8e441b1a-2fcf-492a-84a2-db17f2f8694c.
- Produkcyjny read-only SQL smoke test: PASS; EXPLAIN używa obu indeksów, kandydatów historii znaleziono 1046.
- Wszystkie cztery produkcyjne D1 bazy: ready, 14/14 migracji, brak brakujących tabel.
- Niezależny GET publicznego /api/d1/health po wdrożeniu: ok=true, schema_ready=true.
- Status produkcyjnego cutover pozostaje false — to odrębna, niezmieniana bramka migracyjna.
- Status Vercel: zewnętrzny check zgłosił `build-rate-limit`; nie jest to błąd testów ani kompilacji Moneyball. GitHub CI wyżej zakończył się SUCCESS.
