# CP — League-relative Poisson benchmark — 2026-12-19

## Cel
Sprawdzić, czy korekta niezależnego Poissona o średnie gole ligi oraz względną siłę ataku i obrony drużyn poprawia prognozy 1X2 na rzeczywistym, wspólnym archiwum produkcyjnym D1.

## Dane
- Archiwum D1: 11,259 fixtures i 11,259 kompletnych wyników.
- Pobrano 8,024 historyczne rekordy z zakresu 2025+.
- 368 chronologicznie rozłożonych target fixtures z okresu 2025-05-03 — 2026-09-20.
- 367 z 368 targetów miało prawidłowe prognozy modelu bazowego.
- Chronologiczny podział: development 220, validation 74, final holdout 74 targety (73 prognozy).
- Każdy target używał wyłącznie wyników z tym samym `league_id`, zakończonych przed kickoffem badanego meczu.
- Średnie gole ligi liczono tylko, gdy dostępnych było minimum 20 wcześniejszych spotkań tej samej ligi.
- Warianty priory `venue_shrinkage_matches`: 4, 8, 12. Wybór wariantu odbywał się tylko na development (najwcześniejsze 60%).
- Archiwum publiczne/common only. Nie czytano prywatnych tabel owner/user. Nie używano kursów historycznych, zatem nie liczono ROI ani zysku.

## Wyniki

### Development (220 prognoz)
Equal-weight Poisson 80:
- Accuracy 53.2%
- Brier 0.5859
- Log loss 0.9851
- ECE 0.0555

League-relative Poisson:
| Prior | Accuracy | Brier | Log loss | ECE |
|---:|---:|---:|---:|---:|
| 4 | 55.9% | 0.5798 | 0.9763 | 0.0640 |
| 8 | 56.8% | 0.5844 | 0.9828 | 0.0877 |
| 12 | 54.5% | 0.5898 | 0.9905 | 0.0850 |

Najlepszy Brier na development miał prior 4. To był wariant przeniesiony dalej; nie wolno oceniać go wyłącznie na danych rozwojowych.

### Validation (74 prognozy)
Equal-weight Poisson 80: accuracy 52.7%, Brier 0.5979, log loss 0.9966, ECE 0.1098.

Wybrany wariant prior 4: accuracy 52.7%, Brier 0.6130, log loss 1.0180, ECE 0.0851.
- Trafność bez zmiany.
- Brier pogorszył się o 0.0151.
- Log loss pogorszył się o 0.0214.
- ECE poprawił się, ale nie rekompensuje gorszej jakości prawdopodobieństw.

### Final holdout (73 prognozy)
Equal-weight Poisson 80:
- Accuracy 49.3%
- Brier 0.6192
- Log loss 1.0307
- ECE 0.0546

Wybrany na development wariant prior 4:
- Accuracy 49.3%
- Brier 0.6274
- Log loss 1.0406
- ECE 0.1042

Wynik final holdout potwierdza brak przewagi. Brier pogorszył się o 0.0082, log loss o 0.0099, a ECE o 0.0496. Pozostałe priory 8 i 12 również nie poprawiły Brier/log loss względem baseline na holdout:
- Prior 8: Brier 0.6253, log loss 1.0378.
- Prior 12: Brier 0.6242, log loss 1.0365.

### Decyzja
1. Odrzucić league-relative Poisson jako kandydat do live scan w obecnej postaci.
2. Nie włączać tej korekty do automatycznych prognoz ani kuponów.
3. Zachować narzędzie benchmarkowe i test regresyjny, aby móc sprawdzić poprawiony wariant w przyszłości.
4. Recency 365 dni pozostaje osobnym, obiecującym eksperymentem shadow/test-only, ale jego różnice w final holdout są niewielkie i wymagają kolejnych niezależnych okresów.
5. Dixon-Coles nadal nie ma stabilnej przewagi w testach.

## Weryfikacja kodu
- PR #309 — draft, zakres: opcjonalny engine support, evaluator, testy, SQL/runner benchmarku.
- GitHub CI run 50525924596 — SUCCESS.
- 68/68 test files PASS.
- 584/584 tests PASS.
- Deno Europe scope / Edge Function type-check: PASS.
- TypeScript: PASS.
- Build: PASS.
- Cron handler validation: PASS.
- Wrangler bindings dry-run: PASS.
- Produkcyjny read-only benchmark workflow run 50525916074 — SUCCESS.
- Nie wykonano D1 writes ani migracji.
- Benchmark nie zmienił działania live picków.

## Powtarzalność
- Repo: `damianwalus3-jpg/moneyball-global`
- Branch: `bench/league-strength-walk-forward-20261219`
- Testowana implementacja league rates: commit `f3d938af0e96a100601751f4ed793117fc91f954`
- CI zweryfikowane dla head PR: `3805d25b53a1b14978cec5c6d383ef8998377ecc`
- PR: #309
