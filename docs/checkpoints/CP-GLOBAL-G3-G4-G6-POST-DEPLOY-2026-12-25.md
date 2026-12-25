# MONEYBALL GLOBAL — checkpoint po wdrożeniu G3/G4/G6
**Data:** 2026-12-25 (Europe/Brussels)  
**Repozytorium:** `damianwalus3-jpg/moneyball-global`  
**Main:** `1fc1804c692e80bd9957939f07578dc90e70d7d3`  
**Zakres:** tylko Moneyball Global. Nie dotyczy repozytorium Football Intelligence AI.

## 1. Wdrożenie i CI

- PR #614 — diagnostyka świeżości kursów G4 per provider: MERGED, main `6cb9d0e`.
- PR #616 — diagnostyka przybliżonych dopasowań TipsAudit bez luzowania exact-match: MERGED, main `020b647d`.
- PR #618 — automatyczny skan GLOBAL co 3 godziny podczas aktywnego korzystania z zakresu GLOBAL i przy kluczu API-Football zapisanym lokalnie: MERGED, main `5c0bc551`.
- PR #621 — importer publicznego archiwum Odds-API.io Premier League (CC BY 4.0), exact match + score verification, UI do uruchomienia/wznowienia: MERGED, main `d0e76da`.
- PR #622 — serwerowy scheduler importu Odds-API.io co 30 minut, jeden aktywny owner, 200 wierszy na krok: MERGED, main `1fc1804c`.
- Moneyball CI #3967: SUCCESS. 1351/1351 testów PASS, TypeScript PASS, build PASS, Cloudflare Cron validation PASS, Wrangler D1 dry-run PASS.
- Cloudflare deploy #1856: SUCCESS. Worker opublikowany, wszystkie kontrole po deployu PASS; wszystkie cztery produkcyjne D1 gotowe, 27/27 migracji.

## 2. Stan bramek — wynik operacyjny, nie wynik workflow

### G3 — BLOCKED / brak porównania rynkowego

Ostatni właścicielski audyt G3 #23 (uruchomiony przed uruchomieniem nowego harmonogramu archiwum) potwierdził:
- zweryfikowane mecze historii właściciela: 1 207;
- development: 154 ocenione mecze;
- validation: 151 ocenionych meczów;
- untouched holdout: 177 ocenionych meczów;
- market-implied sample: 0;
- validation market sample: 0;
- untouched holdout market sample: 0;
- kompletne triplet-y bukmacherskie 1/X/2: 0;
- gate: `BLOCKED_MARKET_COMPARISON_UNAVAILABLE`.

Model ma działającą próbę chronologiczną i baseline, ale bez dopasowanych kursów rynkowych nie przechodzi pełnej akceptacji G3.

### G4 — PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE

Audyt produkcyjny G4 #58 (2026-12-25 16:30:08Z):
- 1 458 surowych połączonych wierszy;
- 20 różnych meczów GLOBAL w zapytaniu;
- 2 zaplanowane mecze GLOBAL na bieżący dzień belgijski w oknie audytu;
- 150 świeżych poprawnych rekordów kursowych;
- 150/150 wierszy zaakceptowanych z API-Football;
- zero odrzuceń za nieaktualny/nieprawidłowy timestamp;
- capture/poll age około 12,9 min;
- price timestamp age około 3 h 59 min, czyli w limicie 6 godzin;
- 8 bukmacherów: 1xBet, Bet365, BetVictor, Betano, Betfair, Marathonbet, Pinnacle, William Hill;
- 14 kompletnych tripletów 1X2 na kombinację mecz/provider/bukmacher;
- tylko 2 mecze z pełnym triplet-em;
- gate: `PARTIAL_INSUFFICIENT_GLOBAL_FIXTURE_COVERAGE`.

Ważny postęp: problem starych kursów został usunięty dla tych dwóch meczów. Nadal brakuje pokrycia większej liczby zaplanowanych meczów GLOBAL. G4 ocenia dostępność kursów w danym momencie; nie jest dowodem rentowności.

### G6 — BLOCKED

Audyt produkcyjny G6 #19 (2026-12-25 16:30:22Z):
- oficjalne kupony GLOBAL: 0;
- kupony z potwierdzonym wynikiem z dwóch niezależnych źródeł: 0;
- oficjalne rozliczenia GLOBAL z ostatnich 24 h: 0;
- gate: `G6_BLOCKED`;
- przyczyny: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.

Zero rozbieżności finansowych przy zerowej aktywności nie oznacza PASS. Nie tworzono sztucznych kuponów, wyników ani rozliczeń.

## 3. Darmowe źródła i ograniczenia

### Wdrożone do G3: Odds-API.io public historical closing sample
Oficjalny zbiór: https://huggingface.co/datasets/odds-api-io/historical-closing-odds-sample  
Data dictionary: https://huggingface.co/datasets/odds-api-io/historical-closing-odds-sample/blob/main/DATA_DICTIONARY.md

- Licencja CC BY 4.0; wersja 1.1.0.
- 2 123 mecze w całym zbiorze (Premier League, NBA, NHL); część piłkarska to 231 meczów angielskiej Premier League, 2025/26, od 8 grudnia 2025 do 24 maja 2026.
- 10 bukmacherów w całym zbiorze; ceny ML (1X2) dla Premier League.
- Closing price to ostatnia cena bukmachera przed rozpoczęciem meczu. Nie jest to świeża cena do kuponu.
- PR #621 dodaje importer po filtrowanym publicznym viewerze. Importuje wyłącznie mecze w owner validation + untouched holdout z 2026 r., z dokładnym krajem/ligą, kolejnością drużyn, kickoff w granicy 6 godzin i identycznym zweryfikowanym wynikiem FT.
- Kursy dostają jawne metadane źródła/licencji i nie otrzymują sztucznego timestampu. W G3 są dopuszczane tylko z dokładnego whitelista tego archiwum.
- Ten zbiór nie daje globalnego pokrycia; jest tylko źródłem częściowym dla Premier League.

### Automatyczne pobieranie G3
PR #622 dodaje do Cloudflare schedule:
- sloty G3 co 30 minut (00 i 30 UTC);
- dokładnie jeden aktywny owner; 0 albo więcej niż 1 owner = SKIP;
- jeden bounded krok na slot (maks. 200 rekordów);
- cursor oraz idempotentne klucze źródłowe;
- tylko niezmienne kursy historyczne do G3, bez świeżych kursów, predykcji, kuponów, rozliczeń i zmian portfela;
- osobny, odseparowany status postępu, bez kluczy i danych identyfikujących właściciela.

Wdrożenie schedulera jest potwierdzone. Pierwszy zapis postępu po jego uruchomieniu nie był jeszcze potwierdzony w audycie G3 #23; nie wpisywać żadnej liczby zaimportowanych kursów, dopóki produkcyjny status/raport tego nie pokaże.

### Inne źródła
- TipsAudit public Pinnacle CC BY 4.0: 9 663 pobrane rekordy, 9 594 poprawne składniowo, ale exact ordered team-pair overlap z aktualną próbą GLOBAL = 0. Nie zasila G3.
- Kaggle Football Odds Movements 2018–2026 deklaruje MIT, 63 597 meczów, około 37 mln zmian kursów, 4 bukmacherów i 30 lig/pucharów. Nie został jeszcze zaimportowany ani zweryfikowany pod kątem dokładnego pokrycia meczów Moneyball; nie traktować go jako źródła produkcyjnego.
- API-Football pozostaje podstawowym źródłem aktualnych kursów; klucz użytkownika jest przechowywany lokalnie w przeglądarce. Nie prosić o wklejenie klucza do czatu ani repo.

## 4. GLOBAL generator / bezpieczeństwo

- `GLOBAL_COUPON_GENERATION_ENABLED=false` pozostaje bez zmian.
- Próg probability >65% i konserwatywne EV minimum +3% pozostają niezmienione.
- G4 partial nie upoważnia do tworzenia kuponu bez konkretnego świeżego kursu dla dokładnego rynku/wyboru.
- G6 wymaga rzeczywistego cyklu oficjalnego kuponu, potwierdzenia wyniku z dwóch źródeł i zgodnego rozliczenia z pojedynczą zmianą portfela. Obecna zależność G6 od kuponu, gdy zapis GLOBAL jest zablokowany przed G6, wymaga bezpiecznej ścieżki canary/staging po zaliczeniu G3 i G4. Nie obchodź tej blokady.
- EUROPA pozostaje nietknięta.

## 5. Następne kroki

1. Po uruchomieniu cron sprawdzić progres `global_g3_oddsapiio_scheduler_v1` i ponowić owner G3 read-only audit. Dopiero raport z niezerową próbą market-implied będzie dowodem postępu G3.
2. Kontynuować automatyczne skany GLOBAL co 3 godziny w aktywnej karcie, aby utrzymać świeże ceny; poprawić pokrycie meczów poza dwoma obecnie obsłużonymi.
3. Po PASS G3 i PASS G4 przygotować kontrolowany, wirtualny canary do pełnej ścieżki G6, bez omijania oficjalnego gate.
4. Dopiero po niezależnym PASS G3, G4 i G6 włączyć generator GLOBAL.

## 6. Linki do wdrożeń i audytów

- PR #618 — odświeżanie GLOBAL co 3 godziny: https://github.com/damianwalus3-jpg/moneyball-global/pull/618
- PR #621 — importer Odds-API.io G3: https://github.com/damianwalus3-jpg/moneyball-global/pull/621
- PR #622 — cron scheduler importu G3: https://github.com/damianwalus3-jpg/moneyball-global/pull/622
- Main commit: https://github.com/damianwalus3-jpg/moneyball-global/commit/1fc1804c692e80bd9957939f07578dc90e70d7d3
- CI #3967: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51814543741
- Cloudflare deploy #1856: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51814543709
- G3 audit #23: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51813527652
- G4 audit #58: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51814756123
- G6 audit #19: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51814756163

**Końcowy stan checkpointu:** automatyczne odświeżanie GLOBAL, importer Odds-API.io i jego serwerowy scheduler są na produkcji. G4 poprawił świeżość kursów, lecz ma niepełne pokrycie. G3 wciąż czeka na rzeczywisty niezerowy market benchmark. G6 pozostaje zablokowana z powodu braku oficjalnego kuponu i cyklu rozliczenia. Generator GLOBAL nadal wyłączony.
