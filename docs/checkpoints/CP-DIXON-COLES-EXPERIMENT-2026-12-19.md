# CP — Dixon-Coles low-score experiment — 2026-12-19

## Cel
Dodać do Moneyball kontrolowany eksperyment korekty zależności niskich wyników Dixon-Coles i porównać go z obecnym, niezależnym Poissonem na tych samych meczach testowych.

## Metoda
Niezależny model Poissona zakłada niezależność bramek obu drużyn. Dixon-Coles wprowadza korektę `tau` tylko dla wyników 0:0, 0:1, 1:0 i 1:1:
- 0:0 → 1 - lambda_home × lambda_away × rho
- 0:1 → 1 + lambda_home × rho
- 1:0 → 1 + lambda_away × rho
- 1:1 → 1 - rho
Pozostałe wyniki nie są korygowane. Po korekcie masa prawdopodobieństwa jest normalizowana; oczekiwane gole (lambda) pozostają bez zmian.

## Warianty do porównania
- rho = -0.03
- rho = -0.06
- rho = -0.09
- rho = -0.12

Są to stałe warianty analizy czułości, nie parametry estymowane na próbie testowej. Backtest ma porównać accuracy, Brier, log loss i błąd kalibracji dla tej samej próby spotkań, z tą samą historią do 80 meczów oraz ścisłym odcięciem historii na kickoffie badanego meczu.

## Weryfikacja kodu (commit 573d816362def574c82bfb96ff3cdd03e3464bd7)
- Moneyball CI: SUCCESS.
- 68/68 plików testowych PASS.
- 582/582 testów PASS.
- Deno Europe scope i Edge Function type-check: PASS.
- TypeScript: PASS.
- Produkcyjny build Cloudflare Worker: PASS.
- Cloudflare Cron Trigger validation: PASS.
- Wrangler bindings dry-run: PASS.

## Wyniki rzeczywistego backtestu produkcyjnego
Szczegóły w `docs/checkpoints/CP-PRODUCTION-ARCHIVE-WALK-FORWARD-BENCHMARK-2026-12-19.md`.
- Archiwum produkcyjne: 11,259 fixtures, 11,259 completed results; 8,024 history rows w zakresie 2025+.
- 368 stratified chronological targets z okresu 2025-05-03 — 2026-09-20; 367 prawidłowych prognoz.
- Podział chronologiczny: 220 development, 74 validation, 73 final holdout.
- Dixon-Coles rho -0.03/-0.06/-0.09/-0.12 nie pokazał stabilnej przewagi; w development i validation pogarszał Brier/log loss, a na holdout zmiany były małe i bez poprawy trafności. Nie wdrażamy go live.
- Recency 365 dni wybrany na development uzyskał na holdout identyczną trafność jak equal-weight 80 (49.3%), ale nieznacznie lepszy Brier 0.6186 vs 0.6192, log loss 1.0305 vs 1.0307 oraz ECE 0.0348 vs 0.0546. To sygnał obiecujący, lecz efekt na final holdout jest mały i wymaga kolejnych okresów.
- Decyzja: recency 365 pozostaje shadow/test-only, Dixon-Coles test-only; brak przełączenia live scan.

## Bezpieczeństwo
- Warianty Dixon-Coles są eksperymentalne.
- Brak parametru `dixon_coles_rho` zachowuje dotychczasowe wyniki bazowego Poissona.
- Skaner live nadal wywołuje bazowy Poisson bez opcji; żadna prognoza live, kupon, stawka, bankroll, kurs ani próg EV nie został zmieniony.
- Nie wykonano migracji schematu ani zapisów do D1.
- Nie uznajemy wariantu za lepszy bez rzeczywistego, chronologicznego wyniku backtestu na odpowiednio dużej próbie.

## Repozytorium i PR
- Repo: damianwalus3-jpg/moneyball-global
- Branch: feat/dixon-coles-backtest-candidates-20261219
- PR: #308 (squash merged, merge commit 5ed426b8a4d83612829a761d6106d1d11d3b8ae7)
- Main CI: run 50523526121 SUCCESS; Cloudflare deploy: run 50523526038 SUCCESS
- Public health po wdrożeniu: ok=true, schema_ready=true, wszystkie 4 bazy D1 gotowe 14/14; production_cutover pozostaje false jako osobna bramka migracyjna
- Zakres: wyłącznie silnik Poissona, testy, kalkulacja metryk backtestu, typy API i tabela w zakładce Mecze.
