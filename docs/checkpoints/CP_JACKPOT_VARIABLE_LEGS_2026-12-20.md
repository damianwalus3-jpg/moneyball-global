# CP JACKPOT VARIABLE LEGS — 2026-12-20

## Cel
Pozwolić automatycznemu JACKPOT dobierać więcej niż trzy zdarzenia, gdy jest to potrzebne do osiągnięcia dotychczasowego AKO, bez obniżania jakości pojedynczej nogi.

## Reguły zachowane
- JACKPOT: od 3 do 20 różnych zdarzeń.
- Łączne AKO: 2,80–3,00; cel 2,90.
- Każda noga: modelowe P >=75%.
- Każda noga: świeży, potwierdzony kurs prematch oraz EV >=+5%, sprawdzane przez serwer.
- Tylko europejskie mecze seniorów z dzisiejszym, przyszłym kickoffem w czasie Brussels.
- Bez duplikatów meczów w kuponie i między aktywnymi/dzisiejszymi kuponami.
- Stawka wirtualna pozostaje 5 EUR; aplikacja nie zawiera zakładów za prawdziwe pieniądze.
- MAIN i MEGA pozostają bez zmian.

## Implementacja na branch
- Optymalizator JACKPOT może dobrać 3–20 nóg w niezmienionym przedziale AKO.
- Preferuje kombinację z najwyższym iloczynem prawdopodobieństw; przy remisie bierze kombinację bliższą AKO 2,90, a następnie z mniejszą liczbą nóg.
- Jeśli historyczne, zamrożone kursy nie pozwalają znaleźć kombinacji, generator rozpoczyna od 3 najlepszych kandydatów i przy świeżym AKO <2,80 dodaje kolejny typ w każdym retry, maksymalnie do 20 nóg.
- Backend odrzuca JACKPOT poniżej 3 lub powyżej 20 nóg.
- Jeśli świeże AKO jest poniżej 2,80, retry zwiększa minimalną liczbę nóg zamiast usuwać nogę (usunięcie obniżyłoby AKO jeszcze bardziej).
- Jeśli świeże AKO przekracza 3,00, retry odrzuca nogę z najwyższym świeżym kursem i ponawia selekcję.
- Funkcje AKO i łącznego prawdopodobieństwa obsługują do 20 nóg; rozliczenie standardowych kuponów nadal wymaga 1 lub 3 nóg, a zmienny tryb JACKPOT jest jawnie włączany.
- Każda noga nadal przechodzi serwerowe sprawdzenie P>=75%, świeżego kursu oraz EV>=+5%.

## Testy dodane/zmienione
- Cztery nogi po kursie 1,30 dają AKO 2,8561 i powinny być możliwe do wyboru.
- Test selekcji nadal odrzuca nogi poniżej P=75%.
- Testy AKO, łącznego prawdopodobieństwa i rozliczenia dla kuponu czterozdarzeniowego.
- Fallback rozszerza kupon stopniowo o jedną nogę, gdy świeże AKO jest poniżej 2,80; serwer każdorazowo zatwierdza świeże kursy i EV.

## Ważne ograniczenie
Większa liczba nóg nie oznacza automatycznie większej skuteczności kuponu. Przy niezależności zdarzeń łączna szansa trafienia to iloczyn prawdopodobieństw nóg, więc każda dodatkowa noga obniża szansę pełnego trafienia. Celem zmiany jest dopasowanie AKO bez wymuszania dokładnie trzech nóg, a nie obietnica wygranej. Skuteczność oceniamy na rzeczywistych, rozliczonych kuponach.

## Final merge and production release — 2026-12-20

- PR #370 merged to `main` as commit `2a00f5b4ac3d584fa71a0af9b1a21a8c232c2c19`.
- Final PR CI #50677331412: **SUCCESS**. Tests, TypeScript, build, Cron handler validation and Wrangler dry run passed.
- Post-merge Main CI #50677441822: **SUCCESS**.
- Cloudflare Deploy #50677441826: **SUCCESS**. Additive migrations, full tests, TypeScript, Cloudflare Worker build, deployment, read-only SQL smoke tests and four-D1 verification all passed.
- Production Worker version: `5b345be4-94ba-4d8e-8d83-9fdd2b14c52d`.
- Public production health endpoint returned `ok=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds each reported `ready=true`, 16/16 migrations and no missing tables. The public `/login` page loaded successfully.
- Production cutover remains `false`; this coupon release does not mark the staged Supabase-to-D1 cutover complete.

## Remaining authenticated verification
The public endpoint and deployment are verified, but a signed-in Android session was not available for a live coupon-generation E2E. After refreshing the app, run the daily scan while signed in and verify that JACKPOT can extend beyond three legs, uses the current fresh prices, remains in AKO 2.80–3.00, and saves only when every leg passes P >=75% and EV >=+5%. No hit-rate or profitability improvement is claimed before settled-coupon evidence.

The live health snapshot also reported automatic result synchronization as `partial` because of a shared API-Football cooldown-state issue and some external result-provider mapping/rate-limit errors. This is separate from the JACKPOT coupon-generation deployment.
