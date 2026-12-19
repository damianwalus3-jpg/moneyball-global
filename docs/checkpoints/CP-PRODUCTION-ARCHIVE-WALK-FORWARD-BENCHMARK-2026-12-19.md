# CP — Production European archive walk-forward benchmark — 2026-12-19

## Cel
Ocenić historyczną jakość modelu Poissona na rzeczywistych, wspólnych danych archiwum produkcyjnego D1, bez dostępu do prywatnej historii ownera i bez zmiany prognoz live.

## Dane i metoda
- Production D1: 11,259 archiwalnych meczów i 11,259 kompletnych wyników.
- 8,024 historyczne rekordy z zakresu 2025+ pobrano tylko do odczytu.
- Zbudowano chronologicznie rozłożoną próbę 368 target fixtures (limit zapytania 400, maks. 8 targetów na league-season), od 2025-05-03 do 2026-09-20.
- 367 z 368 targetów otrzymało prawidłowe prognozy w modelu.
- Każdy mecz był prognozowany na podstawie wyłącznie wyników z kickoffem wcześniejszym niż kickoff targetu; bez look-ahead.
- Podział czasowy: development 220 targetów (60%), validation 74 (20%), final holdout 74 targety / 73 prognozy (20%). Brak losowego mieszania meczów.
- Wariant recency wybrano wyłącznie na najwcześniejszej części development; validation i final holdout pozostały późniejsze.
- Archiwum publiczne/common only. Nie odczytywano tabel owner/user. Bez historycznych kursów nie wyliczano ROI, zysku ani trafności EV.

## Najważniejsze wyniki

### Równa waga: 10 vs 80 wcześniejszych meczów
Final holdout (73 prognozy):
| Model | Trafność 1X2 | Brier | Log loss | ECE |
|---|---:|---:|---:|---:|
| Historia 10 | 46.6% | 0.6343 | 1.0591 | 0.0683 |
| Historia 80 | 49.3% | 0.6192 | 1.0307 | 0.0546 |

Rozszerzenie historii z 10 do 80 meczów poprawiło trafność o 2.7 pp i obniżyło Brier, log loss oraz ECE w final holdout. To potwierdza sens używania dłuższej historii 2025+ zamiast ograniczania prognozy do 10 ostatnich spotkań.

### Wariant wybrany na development: recency half-life 365 dni
| Okres | Model | N | Trafność | Brier | Log loss | ECE |
|---|---|---:|---:|---:|---:|---:|
| Development | Equal-weight 80 | 220 | 53.2% | 0.5859 | 0.9851 | 0.0555 |
| Development | Recency 365d | 220 | 55.5% | 0.5843 | 0.9831 | 0.0935 |
| Validation | Equal-weight 80 | 74 | 52.7% | 0.5979 | 0.9966 | 0.1098 |
| Validation | Recency 365d | 74 | 52.7% | 0.5930 | 0.9908 | 0.0927 |
| Final holdout | Equal-weight 80 | 73 | 49.3% | 0.6192 | 1.0307 | 0.0546 |
| Final holdout | Recency 365d | 73 | 49.3% | 0.6186 | 1.0305 | 0.0348 |

Interpretacja:
- Wariant 365 dni został wybrany po development jako najlepszy Brier spośród 180/365/730 dni (z remisem po zaokrągleniu z 730).
- W validation i final holdout obniżył Brier i log loss; w final holdout trafność pozostała taka sama, 49.3%.
- ECE poprawił się w validation i holdout, ale pogorszył w development. To wskazuje, że potrzebna jest dalsza obserwacja i kalibracja.
- Różnice na final holdout są małe: Brier poprawił się o ok. 0.0006, log loss o ok. 0.0002. Nie stanowi to samodzielnego dowodu wystarczającego do przełączenia automatycznych kuponów.

### Dixon-Coles
- Cztery rho: -0.03, -0.06, -0.09, -0.12.
- W development i validation warianty Dixon-Coles konsekwentnie pogarszały Brier/log loss względem niezależnego Poissona.
- W final holdout pojawiły się niewielkie różnice na korzyść niektórych rho w Brier/log loss, lecz bez stabilnej poprawy trafności i bez potwierdzenia na wcześniejszych okresach.
- Dixon-Coles pozostaje eksperymentalny i nie jest kandydatem do wdrożenia live w tym momencie.

## Decyzja
1. Zachować obecny produkcyjny live scan bez zmian.
2. Nie włączać Dixon-Coles do automatycznego typowania.
3. Recency 365 dni pozostawić jako obiecujący wariant shadow/testowy; potrzebne są kolejne niezależne okresy/większa próba oraz kontrola kalibracji przed wdrożeniem.
4. Dalsza praca powinna skupić się na kalibracji prawdopodobieństw oraz uwzględnieniu siły przeciwników/siły ligi, zamiast zwiększania złożoności Dixon-Coles bez dowodów.

## Powtarzalność
- GitHub Actions run: 50524484500 — SUCCESS.
- Branch z narzędziem testowym: `bench/production-archive-dixon-coles-20261219`.
- Head skryptu 60/20/20: `895b5868cee36d26edd0842cf51c66e613f8cc0f`.
- Workflow pobiera wyłącznie wspólne tabele archiwum produkcyjnego przez read-only Wrangler D1 query.
- Wyniki pozostają poza danymi użytkownika; nie wykonywano D1 writes ani migracji.
