# MONEYBALL — audit integralności analizy i kaskada kursów

Data: 2026-12-21 (Europe/Brussels)

## Zakres

Audyt dotyczy wyłącznie repozytorium `damianwalus3-jpg/moneyball-global`, gałęzi `main` jako produkcyjnej bazy i gałęzi naprawczej `fix/match-analysis-integrity-audit-20261221`.

## Ustalenia dotyczące analizy

- Skaner przetwarza wszystkie nadchodzące, kwalifikujące się mecze w jednym przebiegu serwerowym.
- Aktywny model to Poisson z maksymalnie 80 wcześniejszymi, zweryfikowanymi wynikami na drużynę, bez przecieku po czasie rozpoczęcia meczu, z okresem półtrwania 730 dni.
- Progi pozostają bez zmian: minimum 4 wcześniejsze mecze na każdą drużynę, pokrycie co najmniej 55%, prawdopodobieństwo ściśle powyżej 65%, świeży kurs przedmeczowy i EV co najmniej +3%.
- Nieaktywowane eksperymenty Dixon–Coles, Elo, temperature scaling i korekta GOALS nie wykazały wymaganej przewagi na walidacji i nietkniętym holdoucie. Nie są włączane do produkcyjnego skanera.
- Aktywny skan nadal jawnie zapisuje niedostępność xG, strzałów, potwierdzonych składów i kontuzji. Brak tych danych nie jest zastępowany wymyślonymi wartościami.

## Dodatkowe kontrole modelu i historii
- Surowe prawdopodobieństwa są przechowywane z sześcioma miejscami po przecinku w punktach procentowych; ekran może je wyświetlać krócej. EV i progi decyzji korzystają z dokładniejszej wartości.
- Niepoprawne wyniki historyczne (brak, wartość ujemna, ułamek lub wartość niefinitywna) oraz rekordy, w których ta sama drużyna występuje jako gospodarz i gość, nie trafiają do średnich.
- Pole `confidence` nie jest już wyprowadzane z samej liczby meczów. Rozmiar próbki i pokrycie historii pozostają osobnymi danymi; nie pokazujemy „wysokiej pewności” bez kalibracji, która to potwierdza.
- Paginacja kursów wymaga jawnego potwierdzenia kompletności oraz zgodnych, całkowitych liczników; wartości tekstowe, ujemne, ułamkowe lub niespójne kończą się statusem niekompletnym.

## Zmiany na gałęzi naprawczej

1. **Izolacja wersji modelu.** Zablokowany kurs i pominięcie powtórnego odrzucenia bez kursu są teraz ograniczone do tej samej wersji modelu. Stara wersja nie może zatrzymać analizy nowej.
2. **Ponowne użycie odrzuconej prognozy bez kursu.** Gdy późniejszy skan znajdzie ważny kurs, oczekujący, niezweryfikowany rekord odrzucony wyłącznie z powodu braku kursu jest aktualizowany, zamiast tworzyć drugi rekord.
3. **Kompletność paginacji.** Brak jawnego potwierdzenia, niezgodne liczniki stron albo puste strony przy istniejących meczach nie są uznawane za kompletny skan. Niekompletne pobieranie nie może wywołać przedwczesnego odrzucenia braku kursu.
4. **Precyzja EV.** Próg +3% jest sprawdzany na surowej wartości, bez zaokrąglania, które mogłoby podnieść EV poniżej progu do wartości akceptowanej.
5. **Więcej prób API-Football.** Limit zapytań o kursy konkretnego meczu wzrósł z 5 do 15 na skan. Wykorzystanie nadal jest ograniczane aktualnym limitem dziennym i minutowym, zachowuje rezerwę zapytań, 3-godzinny cooldown i pomija ligę tylko wtedy, gdy dostawca jawnie zgłasza brak pokrycia. Nieznane pokrycie nie jest traktowane jako brak kursów.
6. **Kaskada OddsPapi dla wielu bukmacherów.** Zamiast filtrować wyłącznie `bwin.be`, kod odczytuje listę bukmacherów planu przez `/account` i pobiera wszystkie dostępne źródła dla pojedynczego meczu przez `/odds?fixtureId=...` bez filtra bukmachera. Dodatkowe zapytanie uruchamia się per mecz, gdy brakuje kursu dla dokładnego rynku/selekcji modelu albo żaden świeży kurs nie osiąga EV +3%.
7. **Budżet dostawcy.** Rezerwacje zapytań OddsPapi korzystają z rzeczywistego `request_limit` i `request_count` aktywnej subskrypcji, zachowując 10% rezerwy i atomowe ograniczenie w D1.
8. **Raport.** Diagnostyka pokazuje liczbę sprawdzonych meczów, meczów z kursami, bukmacherów z planu i z cenami, źródła, pominięcia limitami i liczbę zapytań. Nie nazywa wszystkich kursów „belgijskimi”.

## Zasady bezpieczeństwa danych i decyzji

- API-Football i ręczne snapshoty muszą mieć świeże znaczniki pobrania/zmiany zgodnie z dotychczasową regułą sześciu godzin. Dla OddsPapi rozdzielone są dwa zegary: świeży czas aktualnego pobrania i pollingu (maksymalnie 6 godzin) oraz `changedAt`/`bookmakerChangedAt` jako czas ostatniej zmiany ceny. Stara, niezmieniona cena nie jest sama w sobie nieaktualna, gdy bukmacher, rynek i selekcja pozostają aktywne; przyszłe lub niepoprawne timestampy są odrzucane. Oryginalny czas zmiany jest zachowany w `price_timestamp` i `raw_quote` dla audytu.
- Każdy kurs jest dopasowany do właściwego meczu, uporządkowanych drużyn, kraju i godziny rozpoczęcia.
- Bwin pozostaje preferowanym źródłem, potem belgijskie alternatywy, a następnie inni nazwani bukmacherzy. Jeżeli inny kurs spełnia EV, może uratować rynek mimo braku Bwin.
- Nie obniżono wymagań prawdopodobieństwa, historii ani EV. Nie wygeneruje się kursu, którego dostawcy nie publikują.

## Konfiguracja wymagana po stronie wdrożenia

- Dodatkowa kaskada wielobukmacherska wymaga sekretu `ODDSPAPI_API_KEY` w Cloudflare Worker. Klucz nie może być wklejany do czatu ani repozytorium.
- API-Football pozostaje podstawowym źródłem i używa klucza zachowanego lokalnie w przeglądarce użytkownika.
- Samo zielone CI nie dowodzi, że dostawca zwróci kursy dla każdego meczu. Po wdrożeniu potrzebny jest jeden rzeczywisty skan z raportem pokrycia, bez wielokrotnego zużywania limitu API.

## Oficjalne opisy endpointów

- API-Football `/odds` umożliwia pobranie kursów konkretnego meczu, a pokrycie ligi nie gwarantuje danych dla każdego fixture: https://www.api-football.com/documentation-v3
- OddsPapi `/odds?fixtureId=...` zwraca kursy dla jednego meczu od wszystkich bukmacherów w planie, gdy parametr `bookmakers` jest pominięty: https://oddspapi.io/en/docs/get-odds
- OddsPapi `/account` pokazuje aktywne subskrypcje, bukmacherów, limit i użycie, nie zużywając request quota: https://oddspapi.io/en/docs/get-account
- OddsPapi `/fixtures` pozwala filtrować mecze po sporcie, przedziale UTC i statusie przed pobraniem kursów: https://oddspapi.io/en/docs/get-fixtures

## Status (stan z 2026-12-21 16:32 UTC)

- Zmiany zapisane na gałęzi `fix/match-analysis-integrity-audit-20261221`; PR #395 pozostaje otwarty i w trybie Draft.
- Najnowszy potwierdzony commit kodu: `7bd07c852014a2f3c631e475cb7671063a11cb6f`.
- Najnowszy pełny Moneyball CI: run [50846924342](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50846924342) — SUCCESS; 82 pliki testowe / 813 testów PASS; TypeScript, production build, Cron/scheduled handler i Wrangler Worker bindings dry-run PASS.
- Poprawki na tym PR nie są wdrożone do produkcyjnego Workera. Nie uruchomiono uwierzytelnionego live skanu Android E2E i nie zmieniono produkcyjnych kuponów, rozliczeń, historii ani bankrolla.
- Dodatkowa kaskada kursów OddsPapi wymaga sekretu `ODDSPAPI_API_KEY` w Cloudflare Worker. Nie umieszczać sekretu w repozytorium ani czacie.
- API-Football pozostaje podstawowym źródłem; jego klucz pozostaje zapisany lokalnie w przeglądarce użytkownika.

## Dodatkowy audyt logiki decyzji i ponownej oceny — PR #395

### Dwa znalezione błędy
1. Oczekująca, odrzucona prognoza bez potwierdzonego zablokowanego kursu mogła być pomijana przy następnym skanie bez względu na przyczynę odrzucenia. Gdy historia lub prawdopodobieństwo się poprawiały, stary rekord blokował nową ocenę albo prowadził do duplikatów.
2. Odrzucony rynek z prawidłowym, pierwszym zablokowanym kursem przechodził w ścieżkę „reuse” i kończył się bez przeliczenia. Zmiana historii i prawdopodobieństwa nie mogła więc zmienić decyzji tego rynku.

### Naprawa
- Każdy nadal oczekujący, niezweryfikowany rekord **ODRZUCONY** (również starszy rekord z pustym polem verdict) może zostać przeliczony na podstawie aktualnej historii i wyniku modelu.
- Jeśli rekord nie ma ważnego zablokowanego kursu, skaner aktualizuje istniejący wpis w jego właściwym magazynie D1 zamiast zapisywać duplikat.
- Jeśli rekord ma prawidłowy pierwszy kurs, skaner zachowuje go bez zmian: kurs, bukmacher, źródło, identyfikator snapshotu, czasy pobrania/pollingu/zmiany ceny, URL ręcznego źródła i zapisany snapshot rynku. Ponownie ocenia wyłącznie model, EV i decyzję. Nowy kupon nadal wymaga osobnego aktualnego kursu w sześciogodzinnym oknie i przechodzi serwerowe bramki.
- Zatwierdzone, zweryfikowane i rozliczone rekordy pozostają niezmienne.
- Raport skanu pokazuje osobno liczbę odświeżonych odrzuceń bez zablokowanego kursu (refreshed_unpriced_predictions) i ponownie ocenionych odrzuceń z zachowanym kursem (refreshed_locked_rejections).
- Każda selekcja pozostaje decyzją niezależną. Odrzucenie 1X2 nie przerywa oceny Double Chance ani Goals dla tego samego meczu.

### Regresje i weryfikacja
- Dodano testy aktualizacji oczekujących odrzuceń z różnych wcześniejszych powodów, ochrony zatwierdzonych/zweryfikowanych/rozliczonych rekordów, obsługi starszego pustego verdict oraz odrębnych decyzji 1X2/DC/Goals.
- Najnowszy commit kodu: 0d0290c0d64d17a0c2158c402f07d186abb33463.
- Moneyball CI run 50839845023: SUCCESS.
- Testy: **81 plików / 803 testy PASS**.
- TypeScript: PASS; produkcyjny build: PASS; Deno/geographic/Edge checks: PASS; Cron/scheduled handler validation: PASS; Wrangler Worker bindings dry-run: PASS.
- Cloudflare Workers Build check: SUCCESS (156909240948).
- PR #395 nadal jest otwarty i w trybie draft. Zmiany nie zostały scalone ani wdrożone do produkcyjnego Workera. Nie uruchomiono live skanu i nie zmieniono kuponów, rozliczeń, historii ani bankrolla.
- Wymagany test po wdrożeniu: jeden uwierzytelniony skan na Androidzie z zachowaniem lokalnego klucza API-Football i kursowego kursora. Należy sprawdzić pełną/niepełną paginację, historię, liczniki odrzuceń, oba liczniki ponownej oceny, bieżące kursy oraz wygenerowane kupony.
- Brak dowodu na wzrost skuteczności kuponów lub ROI; potrzebne są późniejsze, rozliczone próbki forward. Progi P/EV, świeżość kursów, zasady bukmacherów i stała stawka wirtualna 5 EUR pozostają bez zmian.

### Status produkcji i konfiguracji opcjonalnej
- Produkcyjny main pozostaje na wcześniejszym wydaniu; nie należy traktować gałęzi PR jako naprawy już działającej aplikacji.
- Opcjonalna kaskada OddsPapi wymaga sekretu ODDSPAPI_API_KEY w Cloudflare Worker. W checkpointach produkcyjnych z 21.12 sekret był nieustawiony; klucza nie należy umieszczać w repozytorium ani czacie.
- API-Football pozostaje podstawowym źródłem, a jego klucz zapisany lokalnie w przeglądarce użytkownika nie jest przenoszony ani ujawniany.


## Dodatkowy audyt dopasowania meczów i prezentacji P — PR #395

Data: 2026-12-21

### Zabezpieczenie łączenia fixtures z wielu źródeł
- Wykryto ryzyko w zapasowym dopasowaniu meczu: wcześniejszy fallback przy braku identycznego zewnętrznego ID mógł łączyć rekordy po nazwach gospodarzy/gości i czasie, bez wymogu zgodności kraju i rozgrywek.
- Dodano `findMatchingTeamFixtureInScope`: dopasowanie po nazwach i czasie jest wykonywane dopiero po ścisłej zgodności znormalizowanego kraju oraz nazwy rozgrywek; brak któregokolwiek pola oznacza brak dopasowania.
- Zachowano kolejność gospodarze/goście i tolerancję czasu 4 h. Nie zmieniono pierwszeństwa dokładnego identyfikatora źródła.
- Dodano regresyjne testy dla błędnego kraju, błędnej ligi, brakującego kraju oraz pozytywnego dopasowania w tej samej lidze.

### Spójność analizy na ekranie
- Karta meczu rozróżnia surowe prawdopodobieństwo Poissona od prawdopodobieństwa po konserwatywnej kalibracji rynku używanego przy doborze kuponu.
- Pokazuje liczebność wcześniejszej próby kalibracyjnej; poniżej 30 rozliczonych obserwacji informuje, że P pozostaje bez korekty.
- Kurs i EV są oznaczone jako zapisane/historyczne, a stopka wyjaśnia, że podczas tworzenia kuponu serwer sprawdza aktualny kurs dla tego samego rynku i ponownie liczy EV z P po korekcie.
- UI nie zmienia surowej prognozy w bazie ani zasad akceptacji kuponu.

### Weryfikacja
- PR #395, kodowy commit: `260967ac38a158a2fe26e39e62e3df8b7afeb33c`.
- GitHub Actions Moneyball CI: run [50842610325](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50842610325) — SUCCESS.
- Testy: 81 plików, 804 testy PASS.
- TypeScript: PASS; production build: PASS; walidacja Cloudflare Cron/scheduled handler: PASS; Wrangler Worker bindings dry-run: PASS.
- Zmiany pozostają w otwartym PR Draft #395. Nie wykonano merge, wdrożenia Worker ani uwierzytelnionego skanu Android E2E.
- Brak podstaw do stwierdzenia wzrostu skuteczności lub ROI. Potrzebny jest pomiar na przyszłych, rozliczonych prognozach z potwierdzonymi kursami.


## Audyt paginacji oraz świeżości ponownie ocenianych kursów — PR #395

Data: 2026-12-21

### Paginacja kursów API-Football
- Wykryto, że awaryjny fetch Worker traktował brak `paging.total` jak jedną stronę. Ścieżka przeglądarkowa miała analogiczny fallback, co mogło oznaczyć niepełny zbiór jako kompletny.
- Dodano wspólny walidator `src/lib/api-football-pagination.ts`, używany przez przeglądarkę oraz Worker.
- `paging.total` musi być jawne, numeryczne, całkowite i dodatnie. Numer żądanej strony nie może przekraczać total, a total musi pozostać stały przez całą paginację i jej wznowienie.
- Brakujące, ujemne, ułamkowe, tekstowe, nieskończone lub zmienne liczniki oznaczają błąd niekompletnej paginacji; nie tworzy się snapshotu „pełny skan”. Nieprawidłowa metadana czyści zapisany kursor przeglądarkowy, żeby nie utrwalać błędnego punktu wznowienia.
- Dodano testy dla braku total, wartości niepoprawnych, strony powyżej total oraz zmiany total między stronami.

### Rozdzielenie historycznego locka od ceny używanej do nowej decyzji
- Wykryto, że oczekująca odrzucona prognoza z dawnym, zablokowanym kursem mogła zostać ponownie oceniona tak, jakby pierwotna cena nadal była świeża.
- Pierwszy potwierdzony kurs pozostaje niezmienny jako dowód historyczny: cena, bukmacher, dostawca, timestampy, identyfikator oraz oryginalny snapshot nie są podmieniane.
- Nowa decyzja korzysta z pierwszego locka wyłącznie wtedy, gdy jego pierwotne pobranie/polling jest nadal świeże. Jeżeli lock jest starszy niż 6 godzin, skaner szuka nowego potwierdzonego kursu dla dokładnie tego samego meczu, rynku i selekcji.
- Jeśli nie ma świeżej ceny, rynek jest ponownie oceniony jako `NO_FRESH_QUOTE`; historyczny kurs nie zatwierdzi prognozy. Jeżeli świeża cena istnieje, EV i decyzja są liczone z tej ceny, ale pierwotne `predictions.odds` i historyczne pola `odds_*` pozostają bez zmian.
- Dla OddsPapi rozróżniane są: świeże potwierdzenie obecnej oferty przez capture/polling oraz czas ostatniej zmiany ceny. Stary czas zmiany nie dyskwalifikuje aktywnej oferty, jeżeli aktualne pobranie i polling są świeże. Ręczne kursy wymagają świeżego czasu zapisania oraz prawidłowego URL.
- UI pokazuje oddzielnie pierwszy kurs historyczny, kurs wykorzystany do bieżącej decyzji, EV z tego bieżącego kursu i potencjalny zwrot z 5 EUR. Gdy brak aktualnej ceny, wartości bieżącego kursu/EV/zwrotu są puste i wyświetlane jest ostrzeżenie.
- Generator kuponów i endpoint zapisu kuponów nadal samodzielnie sprawdzają świeżą cenę; nie opierają się na historycznym locku.

### Testy i potwierdzenie
- Dodano testy świeżości historycznego locka: kurs ważny w oknie 6 h, kurs starszy niż 6 h, świeżo pollowana oferta OddsPapi ze starszym `price_timestamp`, świeży i przeterminowany kurs ręczny.
- Kodowy commit: `7bd07c852014a2f3c631e475cb7671063a11cb6f`.
- Moneyball CI run [50846924342](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50846924342) — SUCCESS.
- Testy: **82 pliki / 813 testów PASS**.
- TypeScript: PASS; production build: PASS; Cloudflare Cron/scheduled handler: PASS; Wrangler Worker bindings dry-run: PASS.
- PR #395 nadal Draft; brak merge, wdrożenia Workera i uwierzytelnionego Android E2E.
- Brak podstaw do stwierdzenia wzrostu skuteczności kuponów lub ROI. Potwierdzą to dopiero chronologiczne wyniki future/forward po rozliczeniu i z wiarygodnymi kursami prematch.


## Spójność raportów po ponownej decyzji — PR #395

Data: 2026-12-21

### Co zostało doprecyzowane
- Skan zapisuje osobny pakiet metadanych ostatniego kursu decyzyjnego: dostawca, bukmacher, ID, kurs, capture, polling, timestamp ceny, faza, stan zawieszenia, EV, potencjalny zwrot oraz odpowiadający mu snapshot konsensusu rynku.
- Dodano `decision_quote_decided_at`, aby czas ostatniej decyzji był jawny i nie trzeba go odtwarzać z pola `created_at`. Pierwszy potwierdzony kurs historyczny i jego lock pozostają niezmienne.
- Raport MAIN VALUE wykorzystuje najnowszy kurs decyzyjny, gdy istnieje; nie łączy odświeżonego prawdopodobieństwa z dawną ceną. Przy `NO_FRESH_QUOTE` typ jest wykluczany z raportu.
- Weryfikacja świeżości respektuje różnicę źródeł: API-Football wymaga świeżego timestampu ceny, a OddsPapi może mieć starszy czas ostatniej zmiany tylko wtedy, gdy capture i polling były świeże przed kickoffem.
- Raport MEGA wykorzystuje aktualny kurs i snapshot rynku odpowiadające tej samej decyzji. Jeśli nowa decyzja nie ma kompletnego snapshotu, raport nie wraca do starego konsensusu. Kurs i snapshot muszą poprzedzać jawny czas decyzji i kickoff.
- Ekran Historii oraz szczegóły pojedynczego typu nazywają możliwy zwrot i zysk jako obliczone przy pierwszym kursie zapisanym, żeby nie sugerować, że to nadal aktualna cena.

### Regresje i CI
- Dodano testy dla późniejszej ponownej decyzji przy zachowanym historycznym locku, braku pierwotnego locka, kursu po czasie decyzji, decyzji po kickoffie, niekompletnego snapshotu oraz źródłowo zależnych timestampów OddsPapi/API-Football.
- Kodowy commit: `92d3c51ccc7a0899720a993515621174a05b3eb0`.
- Moneyball CI run [50854430628](https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/50854430628) — SUCCESS.
- Testy: **83 pliki / 824 testy PASS**.
- TypeScript: PASS; production build: PASS; trzy walidacje Cron/scheduled handler: PASS; Wrangler Cloudflare Worker bindings dry-run: PASS.
- Dodatkowy workflow migracyjny D1 został pominięty (SKIPPED); nie uruchomiono migracji ani nie zmieniono produkcyjnych baz.

### Status i ograniczenia
- PR #395 pozostaje otwarty i Draft. Nie wykonano merge ani wdrożenia Workera.
- Nie wykonano uwierzytelnionego live skanu Android E2E; aplikacja produkcyjna nadal wymaga testu po wdrożeniu.
- Żaden z tych testów nie dowodzi wzrostu trafności typów lub ROI. Do tego potrzebna jest chronologiczna próba forward z rozliczonymi prognozami i potwierdzonymi kursami.


## Stage 1 audit addendum — result availability and chronological integrity

- Confirmed a chronology gap: API-Football history synchronization stores the fixture kickoff in `match_results.finished_at`, so this field is not a reliable final-whistle/score-availability timestamp for those imported results.
- The model previously accepted any result with kickoff strictly before the target kickoff. A prior match could therefore still have been in progress when its recorded full-time score was used by a later target fixture.
- Added a conservative three-hour minimum result-availability delay in `summarizeTeamForm`. A historical result is usable only when its kickoff plus three hours is strictly earlier than the target kickoff. The guard applies to all source types because the live history interface does not consistently provide a trustworthy final-whistle timestamp.
- Added a regression case for a match starting 3h01m before kickoff (eligible) and a match starting exactly 3h before kickoff (excluded), in addition to the at/after-kickoff exclusions.
- This change reduces near-same-day history rather than guessing that a result was already known. It does not change model coefficients, market thresholds, odds rules, or coupon logic.
- The three-hour delay is a conservative availability proxy, not a provider-supplied final-whistle timestamp. Chronological benchmarks and CI must pass before this audit item is considered verified.


## Stage 2 audit addendum — distinct fixtures across the daily coupon package

- Found a mismatch between the intended daily package structure and the live automatic selector: MAIN singles and separate MEGA coupons could reuse one fixture through a different market selection. This contradicted the package-level 12-unique-fixture construction tested elsewhere and concentrated risk across correlated picks.
- Updated `buildSingleCouponBatchSeries` and `buildCouponBatchSeries` to reserve every accepted fixture across coupons in the same generated series. Each MAIN single now uses a different fixture, and two MEGA coupons use six distinct fixtures rather than reusing the same three through alternate markets.
- Updated the daily automatic generator to reserve the fixture after a coupon batch is successfully saved, and to seed fixture reservations from today's previously generated automatic coupons. This prevents a second partial-generation attempt later the same day from silently recycling a match in another market.
- Importantly, a prediction rejected by the server does **not** reserve its fixture. Its alternate 1X2 / Double Chance / Goals market remains available during the retry loop. Only after a valid market selection is saved is the entire fixture reserved for the remaining daily package.
- Partial supply behavior remains: MAIN writes as many eligible singles as exist; MEGA writes only complete three-leg coupons; JACKPOT writes only when at least three eligible distinct fixtures and all fresh-price / P / EV / total-odds rules pass. No weak or incomplete MEGA is manufactured.
- Added regression tests for three MAIN singles on distinct matches, disjoint MEGA fixture sets, a one-MEGA-only supply of exactly three fixtures, and preservation of an alternate market after a rejected prediction.
- This is a package-diversity/integrity correction. It does not claim improved prediction accuracy or profitability. Full CI is required before considering Stage 2 code verification complete.


## Stage 2 audit addendum — allocation priority for strict JACKPOT

- Identified an allocation-order defect: the live generator previously filled two standard MEGA coupons before attempting JACKPOT. MEGA accepts calibrated P>65% / EV>=+3%, while JACKPOT requires calibrated P>=75% / EV>=+5% and AKO 2.80–3.00. With limited daily fixture supply, MEGA could reserve the strongest fixtures first and leave too few high-confidence fixtures for JACKPOT.
- Added a shared, unit-tested daily group ordering helper: MAIN → JACKPOT → MEGA → TADZIA. MAIN remains first; JACKPOT now gets first access to the strictest candidate pool; MEGA then uses only fixtures not consumed by a successfully saved Jackpot. If Jackpot cannot be completed, its failed candidates are not fixture-reserved and MEGA still proceeds.
- This is a risk-allocation/priority correction, not a claim that more Jackpot coupons or higher hit rate are guaranteed. Server validation, P/EV thresholds, fresh quote checks, AKO band and fixed €5 virtual stake remain unchanged.
- Added tests for normal and partial group order. Full Moneyball CI required before verification is complete.


## Stage 2 audit addendum — calibration decision precision

- Found a threshold-boundary defect: calibrated probabilities and the empirical overconfidence gap were rounded to one decimal before the coupon writer checked P and EV. This could promote a raw 74.96% JACKPOT leg to 75.0%, or turn an EV just below +3%/+5% into a rounded pass.
- Calibration now retains full precision for the effective probability, haircut and raw empirical overconfidence gap used by decision code. Existing human-readable profile metrics remain rounded for display. No threshold was changed.
- Added regression tests for P=74.96% remaining below the JACKPOT 75% floor, P=69.55% at odds 1.48 remaining below +3% EV, and exact unrounded haircut application at the 30-observation minimum.
- This is a conservative false-positive prevention fix; it may reject borderline candidates that previously passed only due to rounding. Full CI is required to verify.


## Stage 2 audit addendum — display the exact saved calibrated coupon probability

- Found that the coupon-page refresh helper recomputed `combined_probability` from the linked prediction rows. Those rows retain raw model P, while each saved `coupon_legs.probability` contains the calibrated probability actually used by the coupon writer and saved at acceptance.
- The coupon page now prefers each immutable coupon-leg probability snapshot and falls back to the linked prediction only for older legs without a saved value. This also supports standalone coupon-leg snapshots when the linked prediction record is no longer available.
- Added regression coverage showing a MEGA coupon with raw model P=82% but accepted calibrated leg probabilities 70%, 71%, 72% displays a combined probability of 35.78%, not the inflated raw-model product. Added a check for archived linked-prediction absence.
- This corrects the reported combined probability; it does not change the coupon's acceptance, prices, odds, stake, or settlement.


## Stage 3 — history and ledger-based coupon finance (2026-12-21)

- The History view now includes cancelled coupons and uses actual coupon-linked bankroll return transactions for payout/profit. It never substitutes `potential_return` when the ledger return is missing.
- Coupon statistics now calculate total returned, gross winnings, refunds, lost stakes, net profit and ROI from actual ledger entries. Won/lost hit rate stays separate from void/cancelled returns. Missing or duplicate ledger transactions cause an incomplete financial result rather than an estimate.
- PAPER source labels are normalized case-insensitively and excluded from official finance.
- Regression tests cover actual return differing from `potential_return`, missing and duplicate return rows, and refunds included in both cash-flow totals and ROI.
- Further stage 3 checks (automatic reconciliation, lost-coupon unresolved legs and JACKPOT structure) are committed separately in the same Draft PR.


## Stage 3 — source-of-truth finance endpoint (2026-12-21)

- The legacy coupon-finance API now reads the owner-scoped, coupon-linked return transaction and transaction count from the bankroll ledger.
- It no longer reconstructs cash payout from odds × stake. Odds remain informational; missing/duplicate/unexpected return rows return an incomplete payout instead of an estimate.
- Cancelled coupons are included as refunds in this finance view while they remain outside the won/lost hit-rate denominator.
- PAPER rows are excluded using case-insensitive, whitespace-normalized source classification.
