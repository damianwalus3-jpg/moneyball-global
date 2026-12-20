# MONEYBALL — rozszerzony test progu skuteczności MEGA
Data: 20.12.2026 (Europe/Brussels)

## Cel
Sprawdzić na pełnym archiwum produkcyjnym, czy ostrzejszy próg prawdopodobieństwa dla pojedynczej nogi poprawia wynik kuponu MEGA z trzema zdarzeniami.

## Zmiana benchmarku
- Rozszerzono wyłącznie domyślną siatkę testu z >65%, >70%, >75% do >65%, >70%, >75%, >80%, >85%, >90%.
- Dodano test regresyjny, że wysokie progi bez podaży co najmniej 9 różnych spotkań nie tworzą sztucznych kompletnych pakietów.
- Test pozostaje chronologiczny: development 60%, validation 20%, untouched holdout 20%.
- Workflow czyta wspólne archiwum D1 w trybie read-only.

## Niezmienione zasady produkcyjne
- Live nadal ma P >65%, EV >= +3%, świeży potwierdzony kurs prematch, blokadę ponownego użycia meczu, 3 MAIN, 2 MEGA po 3 zdarzenia i 1 JACKPOT.
- Nie zmieniono generatora, prognoz Poissona, kursów, kuponów, salda ani rozliczeń.
- Historyczne archiwum nie zawiera wiarygodnych kursów bukmacherskich. Wyniki to test modelowej jakości pakietów, a nie odtworzenie historycznego EV/ROI.

## Kryterium decyzji
Nie promować żadnego nowego progu na podstawie samego development ani wyniku łącznego. Kandydat musi poprawić trafność na validation i untouched holdout, zachować Brier nie gorszy o więcej niż 0,01 oraz utrzymać co najmniej 30 kompletnych porównywalnych pakietów w obu okresach. Jeśli wyższy próg ograniczy podaż poniżej tego poziomu, pozostaje wyłącznie diagnostyczny.

## Status
Oczekuje na CI i read-only production archive benchmark. Brak zmian live.
