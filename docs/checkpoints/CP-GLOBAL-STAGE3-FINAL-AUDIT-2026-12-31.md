# MONEYBALL GLOBAL — checkpoint etapu 3 — 2026-12-31

## Decyzja i status

**Etap 3: prace techniczne wykonane i wdrożone; akceptacja biznesowa nadal BLOCKED.**

Nie wolno oznaczać całego etapu 3 jako PASS, ponieważ owner G3 nie spełnia wymagań porównania z rynkiem, a G6 nie ma rzeczywistego oficjalnego cyklu kuponowego do audytu. Generator kuponów GLOBAL pozostaje zablokowany. Żaden próg, zasada kursowa, EV, stawka, reguła rozliczania ani write guard nie został poluzowany.

## Potwierdzone wcześniejsze etapy

- Stage 1 — PR #814, fixture-source union (API-Football primary, FootyNomad supplement).
- Stage 2 — PR #815, produkcyjny wymóg co najmniej 10 kwalifikujących się wyników historycznych na każdą drużynę i minimum 55% pokrycia modelu.
- Stage 2 deployment/continuation — PR #816 i #817.
- G3 diagnostic minimum 4 wcześniejszych meczów jest oddzielne od produkcyjnego live gate 10/10; nie należy ich utożsamiać.

## Zmiany etapu 3 scalone na main

- PR #818 — wyjaśnienie rozdziału diagnostycznego G3 od produkcyjnego 10/10.
- PR #820 — rozszerzenie OddsPapi history import plan na development od 2026-01-01; źródłowo-specyficzna walidacja exact fixture/result/kickoff/price timestamp; wersjonowanie importu i wierszy kursowych.
- PR #821 — mniejsze transakcje i ograniczone retry dla przejściowych odczytów D1 archiwum.
- PR #822 — wyzwalanie owner-G3 po zmianach wspólnego czytnika archiwum.
- PR #823 — 15-kandydatowy shadow recency/venue-shrinkage, wybór wyłącznie na development, brak wpływu na live scanner.
- PR #824 — dołączenie recency shadow do bezpiecznego artefaktu audytu.
- PR #826 — zawężenie zapytań GLOBAL history do dokładnych rozgrywek; zachowanie dotychczasowej historii cross-competition dla EUROPA.

**Ostatni commit main:** `167b8721739162562f04c9b538ade63c2665a460`.

## Weryfikacja kodu i produkcji

Na commicie powyżej:
- Moneyball CI run `52943748869`: SUCCESS.
- Cloudflare deploy run `52943748879`: SUCCESS.
- Owner G3 read-only audit run `52943748953`: SUCCESS (sukces wykonania audytu, a nie PASS bramki G3).
- Public archive chronological benchmark run `52943748980`: SUCCESS.
- API-Football archive xG benchmark run `52943748866`: SUCCESS.
- G4 audit run `52944221405`: workflow SUCCESS, business gate PASS.
- G6 audit run `52944221580`: workflow SUCCESS, business gate BLOCKED.

D1 wspólna historia w ostatnim owner-G3: **1,187 rekordów**, `shared_archive_history_read_status=COMPLETE`, bez błędu. Wcześniejszy stan `D1_QUERY_FAILED` został ograniczony przez retry i exact-competition query scoping. Najnowszy audyt zakończył się w czasie ok. 3 min 32 s od startu do końca.

## Owner G3 — aktualny wynik i przyczyna blokady

Raport: run `52943748953`, wygenerowany `2026-12-31T09:57:28Z`.

- Owner-verified history fixtures: 1,803.
- Chronologiczny podział targetów: development 1,081; validation 361; untouched holdout 361.
- Forecasts evaluated: development 364; validation 304; holdout 317.
- Rynek: 169 fixture comparisons; validation 52; holdout 117; 995 complete bookmaker triplets. Minimalne 30/30 na validation/holdout jest spełnione.
- Development targets with historical market quotes: **0**.

| Próbka | Model Brier | Rynek Brier | Model log-loss | Rynek log-loss |
|---|---:|---:|---:|---:|
| Validation | 0.621687 | 0.583911 | 1.039328 | 0.986851 |
| Untouched holdout | 0.625127 | 0.589412 | 1.038167 | 0.984795 |

Model jest gorszy od rynku o:
- Validation: Brier +0.037776 (tolerancja +0.01), log-loss +0.052477 (tolerancja +0.02).
- Untouched holdout: Brier +0.035716 (tolerancja +0.01), log-loss +0.053372 (tolerancja +0.02).

ECE spełnia tolerancję na obu próbkach, ale Brier i log-loss nie. Bramka: `BLOCKED_MODEL_OR_SAMPLE`.

Model wygrywa z historycznym baseline'em w obu późniejszych próbkach, ale to nie zastępuje wymaganego porównania rynkowego.

### Recency/venue shadow

15 kombinacji zostało porównanych wyłącznie na development. Wybrany zestaw:
- recency half-life: 180 dni;
- venue shrinkage: 8.

Wyniki wybranego shadow:
- development: Brier 0.638794, log-loss 1.061508;
- validation: Brier 0.617654, log-loss 1.032380;
- holdout: Brier 0.627247, log-loss 1.042423.

Ten zestaw nie spełnia bramki rynkowej, a Brier na holdout jest nieco gorszy niż bazowy model (0.625127). Shadow **nie został i nie może zostać włączony do live** na podstawie tych wyników.

## Publiczny benchmark archiwum — PASS model-vs-baseline, bez prawa aktywacji kuponów

Raport: run `52943748980`.
- OpenFootball public archive: 10,197 unikalnych historycznych spotkań od 2024-01-01.
- Split 60/20/20: development 6,118 targets / 3,431 evaluated; validation 2,039 / 1,473; holdout 2,040 / 1,959.
- Model vs baseline:
  - Validation Brier 0.611981 vs 0.623365; log-loss 1.016816 vs 1.034784; ECE 0.018410 vs 0.024317.
  - Holdout Brier 0.601255 vs 0.619875; log-loss 1.003508 vs 1.033450; ECE 0.041860 vs 0.014767.
- Gate: `PUBLIC_ARCHIVE_MODEL_VALIDATION_PASS_ONLY`.

Ograniczenia: publiczne wyniki nie są owner-verified ani dual-source settlement results; brak dokładnie dopasowanych historycznych snapshotów kursowych w rozdzielonych próbkach (market sample 0). Benchmark potwierdza model-vs-baseline, **nie** model-vs-market i nie może zatwierdzać kuponów ani rozliczeń.

## G4 — PASS

Raport: run `52944221405`, wygenerowany `2026-12-31T10:01:05Z`.
- 6,439 GLOBAL quote rows in query.
- 9 fixtures with fresh valid quotes; 67 named bookmakers.
- 5,120 świeżych poprawnych rekordów kursowych.
- 9 fixtures z pełnym 1X2.
- 324 kompletne trójki fixture-provider-bookmaker.
- G4 PASS potwierdza operacyjną dostępność kursów, nie rentowność. Każdy kandydat nadal wymaga dokładnego świeżego kursu dla swojego rynku i selekcji oraz EV >= +3%.

## G6 — BLOCKED

Raport: run `52944221580`.
- Oficjalne kupony GLOBAL: 0.
- Aktywne/terminalne kupony: 0.
- Wyniki potwierdzone dwoma źródłami: 0.
- Rozliczenia oficjalne w ostatnich 24 h: 0.

Zero niezgodności finansowych przy zerowej liczbie rozliczeń nie jest PASS. G6 wymaga rzeczywistego, prawidłowo utworzonego kuponu, dwóch niezależnych źródeł wyniku i poprawnego exactly-once stake/return/refund ledger. Nie wolno tworzyć syntetycznych kuponów, rezultatów ani zapisów bankrolla dla wymuszenia PASS.

## Dane historycznych kursów — kolejny zależny krok

- OddsRelay plan jest kompletny: 525 targetów z archiwum 2026-11-16—2026-12-28; 209 zmapowanych sport keys, 316 niezmapowanych; 5,412 zapisanych quote rows, 902 triplets, 5,400 tokenów zużytych, 44,600 pozostałych.
- Non-UK OddsRelay archive startuje 2026-11-16 i nie obejmuje development (development kończy się 2026-10-27). Nie należy ponownie pobierać lokalnych stron bez potwierdzenia, że replay ma sens i nie spowoduje niepotrzebnego zużycia limitu.
- OddsPapi historical import jest przygotowany, lecz scheduler odroczył inicjalizację z powodu wykorzystania limitu. Raportuje `resume_at=2027-01-01T00:00:00Z` (01:00 czasu Europe/Brussels). Stan na checkpoint: `not_started`, 0 targetów i 0 kursów zaimportowanych.
- Gdy dozwolony limit zostanie odnowiony i importer uruchomi się, trzeba sprawdzić exact fixture coverage w development, rzeczywiste timestampy kursów pre-kickoff, kompletne 1X2 oraz liczbę **unikalnych meczów**. Dopiero wtedy ponownie przeprowadzić chronologiczny G3; nie używać validation/holdout do strojenia.
- TipsAudit: 9,663 wierszy źródłowych, 9,594 poprawnych, zero exact fixture candidates; nic nie zostało zaimportowane.

## Kryteria zakończenia akceptacji etapu 3

1. Fresh owner G3 na aktualnym `main`, bez błędu odczytu wspólnej historii i z zachowanym rozdziałem development/validation/untouched-holdout.
2. Co najmniej 30 unikalnych meczów z kompletnym historycznym 1X2 w development, osobno co najmniej 30 w validation i 30 w untouched holdout, z timestampami źródłowymi przed kickoffem i exact fixture identity.
3. Model stroi się wyłącznie na development i spełnia ustalone limity Brier/log-loss/ECE wobec baseline oraz rynku w validation i untouched holdout.
4. G4 pozostaje PASS i każdy kandydat spełnia dokładny kurs/EV >= +3%.
5. G6 przechodzi na rzeczywistym, oficjalnym cyklu kuponowym, dwóch niezależnych wynikach i spójnym exactly-once ledger.
6. Dopiero po niezależnym PASS G3, G4 i G6 można rozważyć odblokowanie generatora GLOBAL.

## Bezpieczeństwo / decyzja operacyjna

- Produkcyjny model pozostaje na dotychczasowym ustawieniu 730 dni; wybrany shadow 180/8 nie jest stosowany live.
- Generator kuponów GLOBAL pozostaje zablokowany do czasu PASS G3 + G4 + G6.
- Brak zmian stawek, progów prawdopodobieństwa, EV >= +3%, bookmaker policy, świeżości kursów, settlement rules lub bankroll.
- Brak syntetycznych wyników, kursów, kuponów, settlement rows i wallet entries.
- Nie oznacza się etapu 3 jako biznesowo zakończonego, dopóki kryteria powyżej nie są spełnione.
