# CP — Probability temperature calibration benchmark — 2026-12-19

## Cel
Sprawdzić, czy skalowanie temperaturą prawdopodobieństw 1X2 poprawia Brier, log-loss i kalibrację w Moneyball. Eksperyment jest opcjonalny i nie jest włączony do live scan.

## Dane i metoda
- Produkcyjne wspólne archiwum D1 odczytane w trybie read-only: 11,259 fixtures i 11,259 kompletnych wyników.
- Target sample: 736 zakończonych spotkań, chronologicznie rozłożonych w okresie 2025-04-26 — 2026-09-20.
- Załadowano 8,024 historyczne rekordy; każdy target korzystał tylko z wyników sprzed swojego kickoffu.
- Próbę rozszerzono do maksymalnie 16 targetów na league-season i maksymalnie 800 rekordów.
- Podział chronologiczny: development 441 (60%), validation 147 (20%), final holdout 148 (20%). Prognozy z modelu bazowego: 441 / 147 / 146; dwa targety holdout nie miały kompletnej prognozy i zostały pominięte w porównaniu parowanym.
- Zbiór kandydatów temperatury ustalony przed holdoutem: 0.7, 0.8, 0.9, 1.0, 1.1, 1.2, 1.35, 1.5, 1.75, 2.0.
- Temperature T>1 spłaszcza, T<1 wyostrza prawdopodobieństwa 1X2. Argmax (wybrany kierunek 1/X/2) pozostaje taki sam. Double Chance jest przeliczane z nowego 1X2; rynki GOALS pozostają niezmienione.
- Kandydat wybierany wyłącznie na najwcześniejszym development, przez minimalny log-loss, a Brier jest kryterium rozstrzygającym remis. Validation i final holdout są późniejsze i nie służą do strojenia.
- Nie użyto kursów historycznych, więc nie wyliczano ROI, yield ani zyskowności kuponów.

## Wyniki
Metryki: accuracy %, multiclass Brier, log-loss, ECE.

| Okres | Model | N | Accuracy | Brier | Log-loss | ECE |
|---|---|---:|---:|---:|---:|---:|
| Development | Poisson 80, T=1.0 | 441 | 52.2% | 0.6014 | 1.0062 | 0.0316 |
| Development | T=0.9 (wybrany) | 441 | 52.2% | 0.6002 | 1.0046 | 0.0228 |
| Validation | Poisson 80, T=1.0 | 147 | 52.4% | 0.5989 | 1.0007 | 0.1008 |
| Validation | T=0.9 (wybrany) | 147 | 52.4% | 0.5972 | 0.9981 | 0.0589 |
| Final holdout | Poisson 80, T=1.0 | 146 | 49.3% | 0.6059 | 1.0133 | 0.0678 |
| Final holdout | T=0.9 (wybrany na development) | 146 | 49.3% | 0.6044 | 1.0112 | 0.0775 |

### Interpretacja holdout
- Accuracy: bez zmiany (49.3%).
- Brier: poprawa o 0.0015.
- Log-loss: poprawa o 0.0021.
- ECE: pogorszenie o 0.0097.
- Poprawa Brier/log-loss jest niewielka, a ECE wskazuje gorszą kalibrację na końcowym okresie. Wynik nie dowodzi stabilnej poprawy.

### Kontrola nadmiernego dopasowania
Na holdout T=0.7 miało ECE 0.0531, lepsze niż baseline 0.0678, ale nie było parametrem wybranym na development. Nie wolno wybierać temperatury po obejrzeniu holdoutu ani przedstawiać tego wyniku jako potwierdzonego kandydata. T=0.7 miało Brier 0.6056 i log-loss 1.0133, czyli w tych metrykach praktycznie nie poprawiło baseline'u. T=0.8 i T=0.9 polepszyły nieco Brier/log-loss, ale miały gorszy ECE na holdout.

## Decyzja
1. Nie aktywować temperature scaling w live scan ani w automatycznych kuponach.
2. Zachować opcjonalny kod i test benchmarkowy jako eksperyment shadow; domyślne wywołanie bez opcji zachowuje baseline dokładnie.
3. Nie deklarować poprawy trafności kuponów na podstawie tego eksperymentu: argmax accuracy pozostało takie samo, a ROI nie był mierzony.
4. Kontynuować poszukiwanie poprawy modelu kierunkowego, która może zmienić ranking 1/X/2 (np. dobrze uzasadniony rating drużyny), ale używać wyłącznie danych as-of-kickoff w backteście.
5. Oddzielnie poprawiać kompletność wyników i kursów; aktualny wynik synchronizacji zewnętrznych dostawców bywa częściowy.

## Weryfikacja
- PR #310: `https://github.com/damianwalus3-jpg/moneyball-global/pull/310`
- Branch: `bench/probability-temperature-calibration-20261219`
- Feature commit: `6b8142d50d560f034a879046ddc19a1902db9b01`
- CI run 50527344365: SUCCESS; 68/68 test files, 585/585 tests; TypeScript, build, Cron validation and Wrangler dry-run PASS.
- Production archive-only benchmark run 50527275649: SUCCESS; read-only production D1 extraction and chronological benchmark completed.
- No D1 writes, migrations, production deploy, or live scanner changes.
