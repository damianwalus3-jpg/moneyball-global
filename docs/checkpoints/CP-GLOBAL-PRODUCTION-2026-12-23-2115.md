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
