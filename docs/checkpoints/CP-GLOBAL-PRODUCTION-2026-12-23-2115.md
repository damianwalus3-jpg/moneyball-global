# MONEYBALL GLOBAL — checkpoint produkcyjny
Data: 2026-12-23, 21:15 CET
Repozytorium: `damianwalus3-jpg/moneyball-global`
Gałąź produkcyjna: `main`
Ostatni potwierdzony commit main: `8bbb53033ec13f06817f37cc80cfe38cb43950a5`

## Cel i zakres
Doprowadzić niezależny tryb GLOBAL do bezpiecznego generowania kuponów na podstawie światowych lig. GLOBAL i EUROPA pozostają całkowicie odrębnymi trybami, z osobną historią, kursami, kuponami i rozliczeniami. Zakres GLOBAL: seniorskie ligi krajowe poziomu 1 i 2, zatwierdzone puchary krajowe oraz wybrane seniorskie rozgrywki kontynentalne. Bez kobiet, młodzieży, U-teamów, rezerw/B-teamów, sparingów i reprezentacji.

## Co wdrożono 23.12
### PR #529 — historia GLOBAL od 2024 i filtr lig
- Scalony do main.
- Merge commit: `c83b60ae402cf4f3353d6dd24c44c28e21554764`.
- GLOBAL shared D1 history i owner-verified history mają cutoff 2024-01-01.
- EUROPA pozostaje bez zmian: cutoff 2025-01-01.
- API-Football browser history GLOBAL ma cutoff 2024-01-01 i cache namespace v4, więc stary cache v3 nie jest ponownie używany.
- Limit GLOBAL historii: 17 ostatnich meczów na drużynę.
- Nie zmieniono minimalnych wymagań modelu: co najmniej 4 mecze na drużynę i 55% pokrycia.
- Naprawiono kwalifikację europejskich lig: Lowland/Highland League (w tym nazwa `Football League - Lowland League`) są odrzucane, ale Scottish Premiership i Championship pozostają dopuszczone.
- Zachowano reguły dokładnego kraju, zatwierdzonych rozgrywek, przeszłych wyników i senior scope.
- Dodano uruchamianie audytów G3/G4/xG, gdy zmienia się wspólny kod zakresu i historii.

### PR #530 — przeciążenie D1 przy odczycie zapisanych wyników
- Scalony do main.
- Merge commit / obecny main: `8bbb53033ec13f06817f37cc80cfe38cb43950a5`.
- Przyczyna: odczyt `match_results` używał `verified=1 AND match_id IN (...)` bez `owner_id`, nie ograniczając odczytu do pierwszej kolumny istniejącego indeksu złożonego `(owner_id, verified, match_id)`.
- Nowy builder dzieli identyfikatory według właściciela, dodaje `owner_id = ?`, zachowuje limit 40 meczów na batch i kluczuje wyniki przez parę owner+match ID.
- Dodano testy izolacji właścicieli, duplikatów ID i rozmiarów batchy.
- Nie zmieniono reguł zgodności dwóch niezależnych źródeł, zasad rozliczeń ani schematu bazy.

## Weryfikacja main / produkcji
- PR #529: Moneyball CI SUCCESS; Cloudflare Worker deploy SUCCESS.
- PR #530: testy, type-check, build, Wrangler dry run i Cloudflare Worker preview SUCCESS.
- Po merge PR #530:
  - Moneyball CI run `51427250695`: SUCCESS.
  - Cloudflare deploy run `51427250673`: SUCCESS.
- Produkcyjny endpoint `/api/d1/health`: `ok=true`.
- Wszystkie cztery bazy D1: `main`, `predictions_a`, `predictions_b`, `odds` — 18/18 migracji i `ready=true`.
- Nie ma potwierdzenia po wdrożeniu, że nowy odczyt rozwiązał przeciążenie: health nadal pokazuje ostatni sync z 20:00:57Z, który był PRZED wdrożeniem PR #530 i zakończył się `STORED_DUAL_SOURCE_RESULT_READ` / `D1 DB is overloaded`. Trzeba sprawdzić następny cykl po deployu. Nie deklarować naprawy produkcyjnej, dopóki świeży cykl nie przejdzie.
- Aktualny znacznik release w health: `GLOBAL_HISTORY_SCOPE_FIX_2026-12-23_R4`.

## Ostatni skan użytkownika — 23.12, 20:38 CET
- GLOBAL: 59 spotkań; 10 przedmeczowych; 49 rozpoczętych/zakończonych/pominiętych jako przedmeczowe.
- Model: 42 rynki analizy; 14 prognoz utworzonych; 28 zaktualizowanych.
- Historia: tylko 3 mecze miały historię; 7 przedmeczowych bez wystarczającej historii.
- API-Football: 20/20 zapytań historii drużyn; limit dzienny 7370/7500; brak limitu minutowego (rate-limit minute unavailable); cooldown=0.
- Kursy: 603 kursy zaimportowane; 10/10 stron bukmacherów; 42 rynki modelowe; świeży kurs dla dokładnego rynku/selekcji 28/42; 14 bez świeżego kursu; 11 selekcji z EV >= +3%; 17 raw EV < +3%.
- 14 prognoz Beta utworzonych, 28 zaktualizowanych.
- Generator kuponów zablokowany do przejścia G3/G4/G6.
- Shared archive GLOBAL: kraje=17; wyszukane drużyny=520; wiersze D1 dodane=457; wykorzystane wyniki=9; spotkania z historią=3.
- Brakujące historie zgłoszone dla South Africa Premier Soccer League (Durban City / Chippa United) oraz Scotland Lowland League (Gala Fairydean Rovers / Tranent Juniors; Musselburgh Athletic / Berwick Rangers). Lowland League ma być od teraz wykluczona z zakresu, więc nie traktować jej braku jako problemu do naprawy. Dla South Africa sprawdzić pokrycie źródeł/aliasy i nie dopasowywać fuzzy.
- Odds ID matching: próby=3, odpowiedzi=2, puste=1, dopasowane mecze=47, dopasowane po ID=4, różnice kraju/l ligi=0, różnica godzin=0, rozpoczęte/zakończone kursy=39, bukmacherzy z zaakceptowanymi kursami=10, mapowane kursy=603.
- Ważne: skan ukończył się jako `completed`, ale nie oznacza to, że każdy mecz ma historię/kurs ani że GLOBAL może generować kupony.

## Global archive
- OpenFootball v4: expected files=140; complete seasons=134; running=0; failed=6; imported fixtures/results=27,912.
- Ostatnia ścieżka: `north-america/champions-league/2025_concacafcl.txt`.
- Import nadal aktywny; 6 nieudanych sezonów trzeba zdiagnozować (konkretne ścieżki i błędy z tabeli statusów/import logs), bez wyzerowania kursora i bez ponownego importowania całego archiwum.
- Health `last_import_at=2026-12-23T18:55:40.195Z`; cursor updated 20:10:40Z. Sprawdzić, czy cron nadal przesuwa import i czy failed seasons mają retry.

## Bramki G3/G4/G5/G6 — aktualny status
- G3 (chronologiczny benchmark GLOBAL): NIEZALICZONY / BLOKADA. Poprzedni benchmark API-Football owner-verified miał 0 kwalifikujących się historycznych fixture zamiast minimum 60. Public archive benchmark jest osobny i nie może udawać próbek API-Football owner history. Po poszerzeniu okna do 2024 trzeba uruchomić ponownie, ale tylko z poprawnie oznaczonym źródłem i chronologicznym podziałem. Wymagania: min. 60 prawdziwych historycznych fixture do budowy, min. 30 forecastów w walidacji i min. 30 w holdout, porównanie baseline/Poisson/rynkowych kursów, Brier, log loss, ECE i kalibracja.
- G4 (produkcyjne kursy): NIEZALICZONY. Audyt uruchomiony na merge PR #529 zakończył się SUCCESS jako workflow, ale nie było kwalifikujących się globalnych przedmeczowych spotkań do oceny (0 eligible target). To oznacza brak próbki, nie zaliczenie G4. Ostatni skan pokazał 28/42 świeżych dokładnych kursów; trzeba wykonać audyt na przyszłych, kwalifikujących się spotkaniach, z kompletnymi tripletami 1X2 na konkretnym bookmakerze/providerze, świeżością, timestampem i audytem immutable quote.
- G5 (oddzielny generator kuponów GLOBAL): implementacja PR #475 pozostaje nie scalona/za bramką; `GLOBAL_COUPON_GENERATION_ENABLED` pozostaje false. Nie odblokowywać ręcznie.
- G6 (rozliczenia, Android E2E, izolacja użytkownika, rollback): NIEZALICZONY. Dodatkowo wymaga potwierdzenia, że sync wyników działa po poprawce PR #530, zgodności dwóch źródeł, rozliczeń i testów w zalogowanej aplikacji Android.
- Nie generować ani nie mieszać kuponów GLOBAL i EUROPA, nie zmieniać bankrolla, nie omijać progów EV/kursów.

## Następne kroki w nowym czacie — kolejność
1. Odczytać ten checkpoint i sprawdzić aktualny SHA `main`, CI i deploy.
2. Odczytać `/api/d1/health` po PR #530 i sprawdzić świeży cykl automatycznego syncu wyników. Ostatni znany status `STORED_DUAL_SOURCE_RESULT_READ` jest sprzed wdrożenia; nie zakładać, że problem naprawiony.
3. Jeżeli nadal D1 overload: zebrać świeże logi i etap, sprawdzić obciążenie D1, zapytania i indeksy; nie usuwać owner scoping ani source agreement. Wprowadzać małą poprawkę z testami i PR.
4. Sprawdzić 6 failed OpenFootball archive seasons, odczytując szczegółowe statusy błędów i retry; nie kasować 134 poprawnie zakończonych importów.
5. Uruchomić ponownie G3 po poszerzeniu okna historii GLOBAL do 2024. Wyraźnie rozdzielić API-Football owner-verified, OpenFootball public archive i OpenMatchday (licencja personal/non-commercial, attribution) — nie łączyć źródeł bez provenance.
6. Diagnozować brak xG i pokrycie dla lig/zespołów, bez dopasowania fuzzy i bez obniżania wymogów.
7. Uruchomić G4 na przyszłych meczach przedmeczowych, sprawdzić kompletne świeże kursy i audyt quote.
8. Dopiero po G3+G4 przejść do oddzielnego G5, a po G6 Android E2E/settlement rozważyć włączenie kuponów GLOBAL.

## Zasady pracy
- Użytkownik pracuje wyłącznie na telefonie Android. Nie proponować lokalnego PC/self-hosted runnera.
- Nie prosić o API key i nie ujawniać go; klucz API-Football jest skonfigurowany w środowisku użytkownika/produkcji.
- Nie twierdzić, że skan został uruchomiony w zalogowanej sesji Android. Użytkownik musi uruchomić go z aplikacji, jeśli wymaga autoryzacji.
- Nie podnosić procentu postępu bez dokładnego, udokumentowanego przeliczenia.
- Nie twierdzić, że kupony GLOBAL są gotowe. Bezpieczeństwo i niezależność EUROPA/GLOBAL mają pierwszeństwo.
- Zmiany tylko przez gałąź, PR, pełne testy, preview, merge, CI i deploy.


## Aktualizacja weryfikacji — 23.12.2026 22:50 CET
- Najnowszy sprawdzony main: `aa65bdb5028216da795e00b0d1f824645dee40cf`.
- Moneyball CI dla tego SHA: SUCCESS.
- Cloudflare deploy dla tego SHA: SUCCESS.
- Publiczny chronologiczny benchmark G3 workflow run `51445808923`: SUCCESS; raport `gate=PASS`, `model_validation_gate=PUBLIC_ARCHIVE_MODEL_VALIDATION_PASS_ONLY`, `coupon_activation_gate=BLOCKED_G4_G6`.
- G3 public archive: cutoff 2024-01-01, 8,777 unikalnych fixture, 8,777 chronologicznych targetów; 60/20/20 split. To zalicza tylko benchmark modelu na archiwum OpenFootball. Dane nie są owner-verified, nie są dual-source settlement eligible i nie zastępują G3 owner-verified/API-Football.
- G4 audit workflow run `51436446024`: workflow SUCCESS, ale raport `BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES`: 0 kwalifikujących się światowych meczów dzisiejszych, 0 świeżych spotkań i 0 kompletnych tripletów 1X2. Workflow sukces nie oznacza zaliczenia bramki.
- API-Football xG benchmark run `51436445865`: workflow SUCCESS, lecz `BLOCKED_INSUFFICIENT_API_FOOTBALL_ARCHIVE_HISTORY`, 0 unikalnych global fixtures i 0 kompletnych xG fixture.
- Po PR #530 produkcyjny sync wyników jest `ok=true`; 137 zapisanych/potwierdzonych wyników i 137 odtworzonych z zapisanych dual-source results; brak D1 overload. Ostatni sync ma status partial z powodu API-Football RATE_LIMIT i braku mapowania ESPN dla Malta FA Trophy. Nie było wtedy global_due_matches (0), więc nie stanowi to testu bieżącego global settlement.
- OpenFootball archive nadal 134/140 kompletnych sezonów, 6 failed, 27,912 wyników; cursor przesunął się do 21:40:40Z, ale last_import_at pozostał 18:55:40Z — sprawdzić szczegółowe failed states i czy kolejne pliki są faktycznie importowane.
- PR #475 (G5 generator) i PR #476 (owner/API-Football G3) nadal open, unmerged.
- Wniosek: publiczny benchmark G3 PASS; G4 i G6 NIEZALICZONE; API-Football owner G3 i xG nadal niewystarczające. Kupony GLOBAL nadal NIE mogą być włączone. Nie ustawiać flagi generatora na true.


## Aktualizacja — PR #538 / Global siedmiodniowy skan i kupony (23.12.2026 22:39 CET)

### Zmiana wdrożona
- PR #538 scalony do `main`; merge SHA `14f8c317217716a2c5f1b74bd90be758c6b2a598`.
- Branch implementacyjny: `feat/global-7day-worldwide-coupon-window-20261223`.
- GLOBAL pobiera terminarz API-Football przez `/fixtures?from=YYYY-MM-DD&to=YYYY-MM-DD&timezone=Europe/Brussels` dla siedmiu kolejnych dat belgijskich. EUROPA nadal używa `/fixtures?date=YYYY-MM-DD`.
- Fallback FootyNomad pobiera siedem dat i ogranicza spotkania do tego samego okna.
- Server mapuje i zapisuje fixture IDs w siedmiodniowym zakresie; istniejące matches i `moneyball_global_fixture_feed` są odczytywane w tym oknie. Nie wracają stare, przyszłe spotkania spoza tego zakresu.
- Global candidate selection i server coupon validation używają tego samego przyszłego okna 7 dni; Europe pozostaje tego samego dnia.
- GLOBAL nadal jest poza geograficzną Europą i poza krajami/rozgrywkami oddzielnymi dla EUROPA (w tym UEFA). Kobiety, młodzież, rezerwy, niższe poziomy poza zatwierdzonym katalogiem oraz rozgrywki reprezentacyjne są wykluczone.
- Browser odds: osobny GLOBAL cursor, limitowane zapytania `/odds?fixture=ID` dla przyszłych spotkań i kwotowanie z zachowaniem limitów API, cooldown, timestampów i dokładnego dopasowania.
- Server odzwierciedla matches do osobnej bazy ODDS przed zapisaniem kursów, a już wdrożony importer może używać API-Football / OddsPapi zgodnie z konfiguracją. Nie łączy cen z różnych fixture/provider/bookmaker i nie pozwala zastąpić ceny starym snapshotem.

### Testy i wdrożenie
- PR #538 pełny Moneyball CI: SUCCESS (run `51454603360` dla exact head `901f2aebacc3cdaf0d56d8b146fee97e9112c2ce`).
- Testy: 1221/1221 PASS; 99/99 plików testowych; TypeScript PASS; Build PASS; Cron handler PASS; Wrangler D1 dry-run PASS.
- Cloudflare Workers preview: SUCCESS dla exact PR head.
- PR #538 merge: `14f8c317217716a2c5f1b74bd90be758c6b2a598`.
- Main CI po merge: run `51455045238` SUCCESS.
- Deploy Cloudflare po merge: run `51455045157` SUCCESS.
- Worker version: `da17db21-3268-4f45-a9f1-26d5fae3ff4b`.
- Read-only production SQL smoke: wszystkie bazy `main`, `predictions_a`, `predictions_b`, `odds` gotowe, 18/18 migracji i brak brakujących tabel.
- Production health: `ok=true`.

### G4 po wdrożeniu siedmiodniowego skanu
- G4 workflow run `51455045107`: workflow SUCCESS, lecz gate `BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES`.
- Produkcyjny audyt kursów: 7 unikalnych meczów w dotychczasowym zbiorze, 0 spotkań kwalifikujących się jako przedmeczowe w oknie 7 dni, 0 świeżych wierszy kursowych i 0 kompletnych tripletów 1X2.
- 2,533 wiersze z ODDS zostały policzone jako nieglobalne lub poza oknem. To oznacza, że w ODDS D1 nie ma jeszcze przyszłych spotkań po nowej implementacji — wymagany jest nowy uwierzytelniony skan aplikacji. Nie interpretować zielonego workflow jako G4 PASS.
- Raport: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51455045107

### Co nadal blokuje produkcyjne kupony
- G3 owner: wymaga nowej próby uwierzytelnionych, właścicielskich wyników API-Football GLOBAL i chronologicznego benchmarku. Publiczny OpenFootball G3 PASS jest wyłącznie badawczy.
- G4: niezaliczony, bo w ODDS D1 nadal brak świeżych cen dla przyszłych Global fixture.
- G6: niezaliczony; brak Android E2E i realnego rozliczenia globalnego meczu po dwustronnym potwierdzeniu. Poprawka D1 z PR #530 działa, ale najnowsza synchronizacja ma `global_due_matches=0`, więc nie dowodzi jeszcze globalnego settlement.
- `GLOBAL_COUPON_GENERATION_ENABLED=false` pozostaje bez zmian. Nie otwierać flagi ani nie omijać G3/G4/G6.
- Aktualny provider API-Football cooldown w health: do `2026-12-24T03:30:46.000Z` (04:30:46 czasu Europe/Brussels). Po tym czasie najpierw sprawdzić quota/plan i wykonać tylko jeden skan.

### Następny krok użytkownika — niezbędny
Po 04:30:46 CET (lub po tym, jak panel API-Football pokaże brak cooldownu i dostępną kwotę) w zalogowanej aplikacji Android:
1. Otworzyć Mecze → GLOBAL · Beta.
2. Upewnić się, że lokalny klucz API-Football jest zapisany, ale nie wysyłać go w czacie.
3. Uruchomić jeden skan GLOBAL z uzupełnianiem historii drużyn.
4. Przesłać raport skanu; następnie odczytać w tej samej zalogowanej przeglądarce `/api/d1/scan/global-model-validation`.
5. Powtórzyć G4 po zapisaniu kursów. Dopiero jeśli G3, G4, G6 przejdą niezależnie, rozważyć kontrolowane otwarcie generatora i test MAIN/MEGA/JACKPOT.

### Zasada
Skan GLOBAL jest teraz siedmiodniowy w całym łańcuchu, ale produkcyjne kupony nie są jeszcze dopuszczone, ponieważ aktualna baza ODDS nie ma przyszłych świeżych cen, a G3/G6 nie mają pełnego dowodu. Nie deklarować ukończenia kuponów przed ich rzeczywistym pojawieniem się i poprawnym rozliczeniem w aplikacji.
