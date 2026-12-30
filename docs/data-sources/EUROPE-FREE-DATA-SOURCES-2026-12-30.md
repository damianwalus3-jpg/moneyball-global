# EUROPA — porównanie darmowych źródeł danych (30.12.2026)

## Wybrane źródła

### 1. Historia wyników: Football Results Dataset

- Repozytorium: https://github.com/ddevetak/football-results-dataset
- Surowe CSV: https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/
- Licencja: CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
- Publiczny opis źródła deklaruje 76 805 meczów z 92 lig w 42 krajach, dane sezonów 2023–2026, wyniki FT/HT, kickoff UTC i minuty bramek. Bez API key i bez rejestracji.
- Moneyball importuje 68 wybranych europejskich lig seniorów z tego zbioru. Import i modelowa historia zaczynają się od 2024-01-01. Rekordy żeńskie, spoza geograficznej Europy, bez końcowego wyniku i przyszłe są odrzucane.
- Dane są rozdzielone od GLOBAL i są czytane tylko przez EUROPA archive-history. Każdy rekord przechowuje nazwę źródła, licencję, URL CSV i czas importu.

**Ograniczenie:** źródło dostarcza wyniki/HT i metadane meczu, nie dostarcza bieżących kursów, xG, składów ani kontuzji. Te informacje muszą pochodzić z pozostałych, niezależnych źródeł.

### 2. Bieżące kursy: PropLine Free

- Soccer API: https://prop-line.com/soccer-odds-api
- Cennik: https://prop-line.com/pricing
- Dokumentacja: https://prop-line.com/developers
- Według aktualnych stron dostawcy plan Free ma 1 000 zapytań/dzień, bez karty płatniczej, i obejmuje feed kursów piłkarskich dla 49 lig/krajów rozgrywek. Dostawca deklaruje wiele źródeł bukmacherskich, w tym część europejskich; zestaw dostępnych bukmacherów zależy od ligi.
- Free służy tu wyłącznie do bieżących, prematchowych snapshotów. Nie używamy płatnych endpointów historii linii ani kursu historycznego jako aktualnej ceny.
- Polling EUROPA działa tylko dla allow-listy lig i meczów senior-men dziś/jutro: maksymalnie 6 lig na slot 30-minutowy (maks. 7 zapytań łącznie z katalogiem /sports, 336/dzień). Istniejący GLOBAL ma osobny limit 12 lig + katalog (624/dzień). Sekwencyjnie daje to limit 960/1 000 zapytań/dzień, pozostawiając 40 zapytań rezerwy.
- Jeżeli dostawca nie zwraca dokładnego, aktywnego rynku/selekcji, Moneyball zachowuje propozycję, a nie wymyśla kursu. Kurs jest akceptowany do aktywnego kuponu wyłącznie po niezależnej kontroli świeżości, statusu prematch i identyczności meczu/rynku/selekcji przez endpoint serwerowy.
- Ponieważ plan Free ma 49 lig piłkarskich, nie zapewnia cen dla wszystkich 68 historycznych lig ani wszystkich meczów. Dla nieobsługiwanej ligi lub rynku propozycja pozostaje w kolejce; panel diagnostyczny pokazuje obsługiwane i nieobsługiwane zakresy.

## Źródła sprawdzone, ale nie wybrane jako domyślne

### 11footy dataset

- https://github.com/fm-devlab/11footy-dataset
- Opisuje ok. 115 tys. meczów, historię od 2001 r. dla czołowych lig europejskich i pucharów UEFA, zdarzenia, strzały, xG, składy i statystyki.
- Licencja to CC BY-NC 4.0 (non-commercial). Nie dodajemy go do wspólnej aplikacji jako domyślnego źródła, dopóki przeznaczenie komercyjne / warunki użycia nie są formalnie rozstrzygnięte. „Darmowe pobranie” nie znaczy „dowolne użycie komercyjne”.

### OpenFootball Europe

- https://github.com/openfootball/europe
- Dane public domain / CC0 dla wielu europejskich rozgrywek, dobre jako dodatkowy fallback wyników i terminarzy.
- Zakres i kompletność sezonów różnią się między ligami; to nie zastępuje walidowanego archiwum wyników ani feedu kursów. Nie jest obecnie używane jako automatyczne źródło kursów.

### TheRundown Free

- https://therundown.io/api
- Darmowy limit opisany przez dostawcę obejmuje 20 000 data points/dzień, pięciominutowe opóźnienie i amerykańskich bukmacherów (DraftKings, FanDuel, BetMGM).
- Nie wybrano go jako podstawowego źródła dla EUROPA/Belgii, ponieważ jego publicznie opisany zestaw bukmacherów jest skoncentrowany na USA.

### API-Football Free

- https://www.api-football.com/pricing
- Publiczna strona cennika opisuje 100 zapytań/dzień w planie Free. To za mało na pełne, częste skanowanie europejskich rozgrywek i historii. Istniejący skonfigurowany plan płatny może nadal wspierać inne zadania, ale ta zmiana wybiera PropLine Free do dodatkowego odświeżania kursów.

## Polityka generatora

1. **Propozycja bez kursu:** tylko typ odrzucony z powodu braku świeżej ceny dokładnego rynku/selekcji; P po kalibracji >65%, historia min. 10/10 dla obu drużyn, pokrycie modelu 55–100%, aktywny model EUROPA, mecz przyszły i legalny rynek. Bez kursu/EV/stawki/wypłaty.
2. **Cena istnieje, lecz EV < +3%:** nie jest opisywana jako brak kursu i nie trafia do kolejki oczekujących na cenę. To odrębne odrzucenie wartości.
3. **Aktywny kupon:** wymaga świeżej potwierdzonej oferty. Kiedy rzeczywisty kupon zawiera wszystkie nogi zapisanej propozycji, propozycja dostaje status PROMOTED.
4. **Bankroll:** nie zmienia się przy zapisie i odświeżaniu propozycji. Wpis stawki powstaje wyłącznie przy atomowym zapisie aktywnego kuponu.
5. **Historia:** nie używa wyników po kickoff analizowanego meczu. Archiwum darmowe 2024+ ma jawny zakres i odrębne źródło/licencję. Nie przedstawia się go jako kompletnej historii wszystkich europejskich lig.
