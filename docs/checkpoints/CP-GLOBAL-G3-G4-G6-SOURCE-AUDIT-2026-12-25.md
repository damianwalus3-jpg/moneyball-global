# GLOBAL G3 / G4 / G6 — audyt źródeł i checkpoint
**Data:** 2026-12-25 (Europe/Brussels)  
**Repozytorium:** `damianwalus3-jpg/moneyball-global`  
**Baza checkpointu:** `main` — `6cb9d0e12652a686647648aca93645c1a4d3b12f`  
**Zakres:** wyłącznie Moneyball Global. Nie dotyczy repozytorium Football Intelligence AI ani jego architektury.

## 1. Stan wdrożenia

- PR #614 — `feat(global): expose provider-specific G4 quote age diagnostics` — MERGED do `main` jako `6cb9d0e12652a686647648aca93645c1a4d3b12f`.
- Main Moneyball CI run #3943 / Actions run `51802189061`: SUCCESS.
- Cloudflare deploy run #1849 / Actions run `51802189033`: SUCCESS.
- Deploy wykonał testy, type-check, build i weryfikację D1. Wszystkie cztery produkcyjne bazy (`main`, `predictions_a`, `predictions_b`, `odds`) są READY, 27/27 migracji, brak brakujących tabel.
- `production_cutover=false` pozostaje bez zmian.
- PR #614 dodaje diagnostykę wieku kursów per provider: `captured_at`, `provider_polled_at`, `price_timestamp`; liczby odrzuceń i rozkłady wieku. Nie zmienia limitów świeżości, nie zapisuje kursów i nie wykonuje żądań do dostawców.

## 2. Najnowsze niezależne wyniki bramek

### G3 — BLOCKED

- Owner G3 read-only audit run #21, Actions run `51800741699`, uruchomiony 2026-12-25.
- Modelowy test chronologiczny ma próbki development 154, validation 151 i untouched holdout 177; wybrane temperature calibration pozostaje w trybie shadow i nie została zastosowana do live scan.
- Krytyczny warunek market-implied comparison nie ma danych: sample 0, validation sample 0, untouched holdout sample 0, complete bookmaker 1X2 triplets 0.
- Polityka pozostaje: cutoff historii 2024-01-01, past-only, dokładna krajowa i ligowa zgodność, minimum cztery wcześniejsze mecze na zespół, maksimum 17, minimum 30 próbek walidacyjnych i 30 holdout.
- Wniosek: uruchomienie workflow z wynikiem SUCCESS oznacza, że audyt poprawnie się wykonał; nie oznacza zaliczenia G3.

### Dodatkowy publiczny audyt historycznych kursów — brak dopasowań

- TipsAudit pre-match audit run #2, Actions run `51800741674`, raport wygenerowany 2026-12-25T14:36:48.970Z.
- Pobrano 9,663 wiersze z publicznego źródła CC-BY-4.0; 9,594 przeszły parser, 69 odrzucono.
- Dokładne dopasowanie do meczów owner G3 (kraj, rozgrywki, kolejność gospodarze/goście i czas rozpoczęcia) dało 0 kandydatów, w tym 0 validation i 0 untouched holdout.
- Nie wykonano importu kursów. Nie wolno ich przypisać do innych spotkań na podstawie samego podobieństwa nazw lub daty.
- Źródło: https://github.com/tipsaudit/track-record-public/tree/main/datasets

### G4 — BLOCKED

Najnowszy audyt po wdrożeniu diagnostyki: run #51, Actions run `51802384025`, 2026-12-25T14:50:19Z.

- Surowe połączone wiersze: 1,368.
- Mecze GLOBAL zaplanowane na bieżący dzień belgijski: 8.
- Rekordy kursów odczytane i ocenione od API-Football: 496.
- Świeże poprawne rekordy: 0; świeże mecze: 0; świeże 1X2 triplets: 0.
- Wszystkie 496 rekordów odrzucono ze względu na stare `captured_at`, `provider_polled_at` i `price_timestamp`.
- Wiek capture/poll: około 6.08 h.
- Mediana wieku ceny: około 8.84 h.
- Gate: `BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES`.

Nie wolno odświeżać starych timestampów przy imporcie, wstecznie oznaczać starych kursów jako świeże ani obniżać sześciogodzinnego progu. Potrzebny jest nowy rzeczywisty skan źródła.

### G6 — BLOCKED

Najnowszy raport po deployu: run #12, Actions run `51802383958`, wygenerowany 2026-12-25T14:50:15.683Z.

- Oficjalne kupony GLOBAL: 0.
- Kupony z wynikami potwierdzonymi przez dwa niezależne źródła: 0.
- Oficjalne rozliczenia GLOBAL z ostatnich 24 h: 0.
- Duplikaty wypłat, błędy stake/return i rozbieżności salda: 0.

Zero niezgodności przy zerowej aktywności nie oznacza PASS. Gate jest `G6_BLOCKED` z powodów: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.

## 3. Ocena darmowych źródeł — zastosowanie i ograniczenia

| Źródło | Darmowy zakres / wartość | Decyzja dla Moneyball Global |
|---|---|---|
| API-Football | Istniejący plan użytkownika; live/aktualne kursy i wyniki; historia kursów jest ograniczona do 7 dni, aktualizacje przedmeczowe około co 3 h. | Główne źródło bieżących kursów. Dane należy pobierać regularnie i zachowywać w chwili pobrania. Klucz pozostaje lokalnie w Androidzie/przeglądarce — nie przenosić do repo ani czatu. |
| TipsAudit | Publiczne dane Pinnacle 1X2, CC-BY-4.0, jawne snapshoty i rekordy historyczne. | Dodatkowe źródło badawcze / market benchmark tylko po exact fixture + pre-kickoff snapshot verification. W audycie z 25.12 dopasowania = 0; aktualnie nie zasila G3. |
| OpenFootball | Darmowe, CC0, szeroki zbiór wyników i terminarzy krajowych rozgrywek. | Dobre do historii wyników i pokrycia meczów. Nie zawiera cen bukmacherskich; nie zastępuje G4 ani historycznego market benchmark. |
| StatsBomb Open Data | Darmowe zdarzenia, lineups i wybrane rozgrywki; ograniczone pokrycie geograficzne. | Wzbogacenie analityczne / wybrane xG i zdarzenia, nie globalne źródło kursów. Zachować warunki atrybucji/licencji. |
| Betfair Historical | Oficjalnie bezpłatne do pobrania są pełne pakiety z okresu maj 2015–kwiecień 2016 oraz próbki BASIC/ADVANCED/PRO; pozostałe okresy są objęte cennikiem lub ograniczonymi promocjami. Wymagane konto Betfair.com. | Nie pokrywa bezpłatnie wymaganej historii 2024+. Dane są giełdowe (BASIC: 1-minutowe last-traded prices), nie są kursem bukmachera ani gwarantowaną ceną back/lay. Warunki Betfair ograniczają dane do osobistego, wewnętrznego, niekomercyjnego użytku. Nie wdrażać jako źródła produkcyjnego bez odrębnej licencji. |
| The Odds API | Historyczne snapshoty dostępne w płatnych planach; darmowe użycie nie daje pełnej historii. | Nie jest bezpłatnym rozwiązaniem do masowego G3. |
| TheStatsAPI | Ograniczony darmowy okres próbny, potem płatny plan. | Nie wdrażać bez wyraźnej zgody na koszt i klucz. |
| Football-Data.co.uk | Dużo darmowych plików wyników/kursów, lecz warunki ograniczają wykorzystanie komercyjne i automatyczne/AI. | Wykluczone z automatycznego Moneyball Global. Nie obchodzić warunków licencji. |

**Wniosek źródłowy:** nie potwierdzono trwałego, całkowicie darmowego i licencyjnie bezpiecznego API, które pokrywa jednocześnie aktualne kursy bukmacherskie oraz szeroką, kompletną historię kursów dla wszystkich lig Global. Obecny układ powinien pozostać hybrydowy: API-Football dla bieżących kursów, OpenFootball dla wyników/terminarzy, TipsAudit jako osobno oznaczone źródło badawcze po dokładnym dopasowaniu; Betfair nie rozwiązuje problemu darmowej historii 2024+ i ma ograniczenia do użytku osobistego.

## 4. Generator GLOBAL — stan bezpieczeństwa

- `src/lib/domain.ts`: `GLOBAL_COUPON_GENERATION_ENABLED = false`.
- `server/routes/api/d1/coupons.post.ts`: zapis GLOBAL zwraca HTTP 409 / `GLOBAL_MODEL_VALIDATION_GATE_CLOSED`, kiedy flaga pozostaje false.
- Zasady bazowe pozostają niezmienione: probability >65%, EV minimum +3%, świeży potwierdzony kurs dla dokładnej selekcji, immutable first-confirmed quote, stake wirtualny €5, oddzielność GLOBAL i EUROPA.
- Nie włączać generatora ręcznie przed niezależnym zaliczeniem G3 i G4 oraz bezpiecznym dowodem G6.
- Obecne G6 ma zależność rozruchową: wymaga prawdziwego kuponu GLOBAL i rozliczenia, podczas gdy normalny zapis GLOBAL jest zamknięty do przejścia G6. Nie tworzyć sztucznych rekordów w produkcji. Rozwiązać przez osobny izolowany staging/E2E lub ściśle kontrolowany etap canary po przejściu G3 i G4, z realnym, wirtualnym cyklem kuponu i prawdziwym potwierdzeniem wyniku przez dwa niezależne źródła.

## 5. Następne wymagane kroki

1. Wykonać świeży skan GLOBAL w zalogowanej aplikacji Android/przeglądarce, używając już skonfigurowanego lokalnego klucza API-Football. Nie wklejać klucza do czatu ani repozytorium. Skan musi rzeczywiście pobrać świeże kursy i zachować oryginalne timestampy.
2. Po skanie powtórzyć G4. W raporcie musi być świeży kurs dla dokładnego rynku i selekcji każdego kandydata kuponu; ogólny feed 1X2 nie wystarczy do EV.
3. Kontynuować prospektywne zbieranie owner-linked 1X2 snapshots, aż G3 będzie miał minimum 30 zweryfikowanych próbek w validation i minimum 30 w untouched holdout, z prawidłowym timestampem przed kickoff i pełnymi tripletami dla tego samego providera/bookmakera.
4. Przeprowadzić G6 na izolowanej ścieżce staging/E2E, a po zatwierdzonym uruchomieniu wirtualnych kuponów potwierdzić realne wyniki z dwóch niezależnych źródeł, terminalne nogi, dokładnie jedną transakcję stake/return i zgodność salda. EUROPA musi pozostać nietknięta.
5. Dopiero po PASS G3, PASS G4 i dowodzie G6 rozważyć otwarcie generatora GLOBAL.

## 6. Linki do audytów i kodu

- PR #614: https://github.com/damianwalus3-jpg/moneyball-global/pull/614
- Main commit: https://github.com/damianwalus3-jpg/moneyball-global/commit/6cb9d0e12652a686647648aca93645c1a4d3b12f
- Main CI run #3943: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51802189061
- Cloudflare deploy run #1849: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51802189033
- G3 owner report run #21: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51800741699
- TipsAudit evidence run #2: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51800741674
- G4 production report run #51: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51802384025
- G6 production report run #12: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51802383958

**Stan końcowy checkpointu:** kod diagnostyczny G4 jest wdrożony i działający; wszystkie trzy bramki operacyjne nadal są BLOCKED. Generator GLOBAL pozostaje bezpiecznie wyłączony. Brak danych z lokalnego skanu Android i brak prawdziwego cyklu kuponu/rozliczenia są jawnie zapisanymi zależnościami, a nie zaliczonymi testami.
