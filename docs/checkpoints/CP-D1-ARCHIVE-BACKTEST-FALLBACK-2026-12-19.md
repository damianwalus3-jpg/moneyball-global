# CP — D1 European archive backtest fallback — 2026-12-19

## Cel
Naprawić sytuację, w której backtest historii europejskiej nie kończył odczytu archiwum z D1 po błędzie zoptymalizowanego zapytania zbiorczego.

## Zmiana
- Zachowano podstawową, indeksowaną ścieżkę odczytu historii dla partii celów.
- Dodano ścieżkę awaryjną opartą na istniejącym czytniku historii archiwalnej używanym przez skan live.
- Awaryjny odczyt przygotowuje osobne zapytanie dla każdego meczu testowego i ogranicza historię do jego własnego kickoffu.
- Zapytania awaryjne są wysyłane partiami D1 do 10; przy błędzie partia jest dzielona rekurencyjnie. Jeżeli pojedynczy odczyt nadal zawiedzie, błąd jest zgłaszany z ID meczu — żaden fragment nie jest po cichu pomijany.
- Zachowane reguły źródeł: kraj docelowy, sezony od 2024, wyniki od 2025-01-01, wyłącznie FT/AET/PEN, maksymalnie 80 wcześniejszych meczów na drużynę.
- Diagnostyka endpointu backtestu pokazuje teraz dokładniejszą przyczynę błędu, zamiast ogólnego komunikatu.

## Testy potwierdzone dla commitu f236ee73826d97e1cef2a5db19d441d6281e3b86
- GitHub Actions — Moneyball CI: SUCCESS.
- 68/68 plików testowych, 581/581 testów PASS.
- Deno geographic Europe scope: PASS.
- Deno type-check Edge Functions: PASS.
- TypeScript: PASS.
- Build Cloudflare Worker: PASS.
- Cloudflare Cron Trigger / scheduled handler validation: PASS.
- Wrangler Worker bindings dry-run: PASS.
- Osobny workflow PR verification: SUCCESS.

## Bezpieczeństwo / zakres
- Nie zmieniono produkcyjnego algorytmu Poissona ani prognoz live.
- Nie zmieniono progów EV, kursów, kuponów, stawek, bankrolla ani zasad typowania.
- Brak migracji schematu, zapisu archiwum lub zmian w danych użytkownika.
- Funkcje wag świeżości 180/365/730 dni pozostają eksperymentalne i nie są aktywne w skanerze live.
- Backtest musi zostać uruchomiony na zalogowanej sesji właściciela, aby otrzymać wynik na prawdziwym archiwum produkcyjnym. Testy CI potwierdzają kod i ścieżkę awaryjną, ale same nie dowodzą, że produkcyjna próbka danych jest kompletna ani że nowy model poprawia skuteczność.

## Repozytorium i PR
- Repo: damianwalus3-jpg/moneyball-global
- Branch: fix/archive-backtest-d1-batch-fallback-20261219
- PR: #307
- Commit testowany: f236ee73826d97e1cef2a5db19d441d6281e3b86
- Status wdrożenia: oczekuje na scaleniu PR i końcową weryfikację wdrożenia Cloudflare.
