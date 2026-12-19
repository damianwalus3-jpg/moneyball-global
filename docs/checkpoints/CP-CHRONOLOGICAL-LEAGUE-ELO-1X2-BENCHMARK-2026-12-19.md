# CP — Chronological league Elo 1X2 benchmark — 2026-12-19

## Cel
Sprawdzić model, który może zmienić sam kierunek 1/X/2, zamiast wyłącznie przeskalowywać prawdopodobieństwa Poissona.

## Implementacja eksperymentalna
- Dodano opcjonalne `elo_home_expectation` i `elo_blend_weight` do Poisson engine.
- Bez parametrów Elo domyślny silnik zachowuje produkcyjny baseline.
- Elo jest odtwarzany od początku publicznego archiwum osobno dla każdego targetu; wyłącznie mecze tego samego `league_id` i `country`, zakończone przed kickoffem.
- Ratings start 1500, K=20, home advantage 60 Elo points; minimum 3 wcześniejsze występy każdej drużyny w tej lidze.
- Elo oczekiwanie home (wygrana + połowa remisu) zachowuje draw probability Poissona i koryguje tylko podział reszty między 1 i 2.
- Testowane blend weights 0.10 / 0.20 / 0.30; wybór tylko na development przez najwyższą accuracy i Brier jako tie-break.
- Dodano testy ścisłego cutoffu kickoff, izolacji ligi, wykluczenia przyszłych spotkań, zachowania draw/GOALS oraz braku wpływu bez jawnego parametru.

## Dane
- Produkcyjny wspólny D1 archive odczytany read-only: 11,259 fixtures i 11,259 verified results.
- Pobrano 8,024 history rows.
- 736 stratified target fixtures z okresu 2025-04-26 do 2026-09-20.
- Chronologiczny podział: development 441, validation 147, final holdout 148.
- Wszystkie targety używają wyłącznie historii sprzed kickoffu; bez odczytu owner/user tables.
- W końcowym holdoucie 146 targetów miało prognozę baseline 80-meczowego Poissona, 143 targety miały Elo snapshot, a 142 były wspólne dla bezpośredniego porównania.

## Wyniki
### Development — wybór wagi
| Model | N | Accuracy | Brier | Log-loss | ECE |
|---|---:|---:|---:|---:|---:|
| Poisson 80 baseline | 441 | 52.2% | 0.6014 | 1.0062 | 0.0316 |
| Elo blend 0.10 | 441 | 52.6% | 0.6011 | 1.0060 | 0.0390 |
| Elo blend 0.20 | 441 | 52.6% | 0.6011 | 1.0061 | 0.0417 |
| Elo blend 0.30 | 441 | 52.8% | 0.6014 | 1.0066 | 0.0462 |

Wybrano wagę 0.30 na development ze względu na najwyższą accuracy (Brier nie rozstrzygał remisu).

### Validation
| Model | N | Accuracy | Brier | Log-loss | ECE |
|---|---:|---:|---:|---:|---:|
| Poisson 80 baseline | 147 | 52.4% | 0.5989 | 1.0007 | 0.1008 |
| Elo blend 0.30 | 147 | 55.1% | 0.5913 | 0.9906 | 0.0634 |

W walidacji wynik wyglądał obiecująco, ale walidacja nie decyduje o wdrożeniu.

### Final holdout — tylko parowane 142 prognozy
| Model | N | Accuracy | Brier | Log-loss | ECE |
|---|---:|---:|---:|---:|---:|
| Poisson 80 baseline (te same 142 targety) | 142 | 48.6% | 0.6082 | 1.0164 | 0.0685 |
| Elo blend 0.30 wybrany na development | 142 | 48.6% | 0.5984 | 1.0035 | 0.0616 |

- Accuracy bez zmiany: brak potwierdzonego wzrostu trafności typów 1/X/2 na końcowym holdoucie.
- Brier poprawił się o 0.0098, log-loss o 0.0129, ECE o 0.0069.
- Waga 0.20 miała 50.0% accuracy na holdout, ale nie została wybrana na development; nie wolno jej wybierać po obejrzeniu holdoutu (data snooping).
- Nie wyciągamy wniosku, że kupony będą trafniejsze, i nie aktywujemy Elo w live.

## Decyzja
1. Zachować chronologiczny Elo jako shadow/benchmark-only.
2. Nie przekazywać Elo do live scan ani automatycznego generatora kuponów.
3. Nie zmieniać progów: P>65%, EV>=+3%, świeży potwierdzony kurs, stawka 5 EUR, bez powtarzania meczów.
4. Następny krok: rozszerzyć walidację na kilka niezależnych chronologicznych okien / kolejne sezony, zanim ponownie rozważymy promocję. Szczególnie ważne jest zwiększenie końcowego holdoutu z aktualnych 142 sparowanych prognoz.
5. Oddzielnie poprawiać kompletność wyników i kursów; ten benchmark nie posiadał historycznych odds, dlatego ROI/yield kuponów nie były policzone.

## CI / workflow
- PR #311: https://github.com/damianwalus3-jpg/moneyball-global/pull/311
- Branch: `bench/chronological-elo-1x2-20261219`
- Feature commit used for benchmark: `7595f45f8f9d13c4e8373a3770eb3a613fe832cd`
- Benchmark run 50529234687: SUCCESS, read-only production D1 extraction and 60/20/20 evaluation.
- Corrected test commit: `375c68382416e709328c3808007631a7c9134f94`
- Moneyball CI run 50529445604: SUCCESS (all tests, TypeScript, build, Cron and Wrangler dry-run).
- Second benchmark for corrected branch head: run 50529439706 was queued/in progress at checkpoint creation; its results are required before closing the follow-up.
- No D1 writes or migrations; no live scanner changes.
