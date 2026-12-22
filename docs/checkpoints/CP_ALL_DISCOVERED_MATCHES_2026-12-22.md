# MONEYBALL — analiza wszystkich zapisanych meczów odkrytych przez aplikację

Data: 2026-12-22 (Europe/Brussels)

## Cel
Wszystkie kwalifikujące się mecze seniorów mężczyzn z dzisiejszego dnia, które MONEYBALL wykrył przez aktywne źródła lub wcześniej zapisał w tabeli `matches`, mają trafić do listy przechodzącej przez przedmeczową analizę modelu. Nie oznacza to obietnicy, że dostawcy mają kompletny terminarz całej Europy.

## Stan na bazie
- Aktualny `main` przy rozpoczęciu tej poprawki: `3206c12bf28a034dad1f6d80e4230619bf75a82b`.
- Poprzedni PR #428 został zamknięty jako nieaktualny: jego założenie o paginacji katalogu `/leagues` było sprzeczne z późniejszą weryfikacją API-Football. Nie należy go scalać.
- PR #431: https://github.com/damianwalus3-jpg/moneyball-global/pull/431
- Gałąź: `fix/analyze-all-persisted-discovered-matches-20261222`.
- Aktualny commit kodu i UI przed dopisaniem tej aktualizacji checkpointu: `a19831bc762bb773dfe7bcdc3ad2bb44e1594f1e`.

## Zmiany w PR #431
1. Zachowano działający na aktualnym `main` union dziennego API-Football + FootyNomad.
2. Dodano mapowanie dzisiejszego `moneyball_global_fixture_feed` (cache D1 z feedu FootyNomad/źródeł publicznych) oraz wcześniejszych rekordów `matches` z innych źródeł do dzisiejszej listy skanowania. Wcześniej rekordy z `matches` były używane tylko do dopasowywania duplikatów, a nie trafiały do `matches` analizowanych przez Poissona. Cache D1 jest odczytywany bezpośrednio; awaria tego dodatkowego źródła jest raportowana, ale nie zatrzymuje skanu podstawowego.
3. Kandydat musi mieć identyfikator/źródło, kraj i rozgrywki, obie drużyny, poprawny kickoff w dniu Europe/Brussels, jawny znacznik płci męskiej oraz przejść istniejące filtry rozgrywek seniorów, kobiet i drużyn młodzieżowych/rezerwowych.
4. Duplikaty są łączone tylko po identycznym źródłowym ID lub po zgodności kraju, rozgrywek, kolejności gospodarze/goście i czasie rozpoczęcia w oknie 4 godzin. Nie wolno scalać spotkań z innego kraju lub rozgrywek.
5. Statusy źródłowe są normalizowane przed decyzją, czy spotkanie jest zaplanowane, TBD, na żywo, zakończone, przełożone, anulowane lub porzucone. Spotkania TBD z północną godziną-placeholder pozostają w analizie, dopóki ich data lokalna nie minie.
6. Wynik skanu rozdziela: wszystkie wykryte/odkryte spotkania, przedmeczowo przeanalizowane, nieprzedmeczowe, kandydatów z cache D1 i wcześniejszych zapisanych źródeł, nowo dołączone i duplikaty.

## Zachowane zabezpieczenia
- Bez zmian progów prawdopodobieństwa, +3% EV, świeżości kursów, bukmacherów, stawki, generatora kuponów i rozliczeń.
- Brak kursu nie blokuje obliczenia modelowego, ale nie może tworzyć zatwierdzonego typu z fikcyjnym kursem.
- Live/zakończone/przełożone/anulowane/porzucone mecze nie dostają nowej prognozy przedmeczowej.
- Jawny znacznik `men` wymagany w przechowywanych rekordach; brak/nieznana płeć nie jest automatycznie uznawana za męską.
- Polityka geograficznej Europy UN M49 oraz osobne wyjątki jawnych rozgrywek UEFA pozostają bez zmian. Turcja, Cypr, Armenia, Azerbejdżan, Gruzja, Izrael i Kazachstan nie stają się automatycznie częścią krajowego zakresu tylko na podstawie przynależności do UEFA.
- Nie wykonano skanu produkcyjnego i nie zmieniono realnych kuponów, historii ani bankrolla.

## Weryfikacja
- GitHub Actions `validate` dla PR #431 zostało uruchomione; przy zapisie checkpointu status nadal był `in_progress`.
- Vercel status raportował limit wdrożeń (zewnętrzny limit, nie błąd testów/kompilacji).
- Cloudflare Worker build oraz produkcyjne wdrożenie tej poprawki muszą być potwierdzone oddzielnie. Nie uznawać zmiany za wydaną przed końcowym zielonym checkiem i weryfikacją deploy.
- Wymagany test po wdrożeniu: uwierzytelniony skan na Androidzie. Porównać liczbę kandydatów z API-Football, FootyNomad, zapisanych wcześniejszych źródeł oraz `fixture_coverage.discovered`, `fixture_coverage.analyzed` i `fixture_coverage.not_pre_match`, wraz z licznikami `daily_feed_*` i `persisted_*`. Każde rozróżnienie powinno mieć konkretną listę przykładowych spotkań przy brakach historii/kursów.

## Postęp Stage 3
Pozostaje ostatni potwierdzony wynik Stage 3: **90.0%**. Ten PR naprawia pokrycie analizy meczów, ale nie zamyka jeszcze bramek produkcyjnego rozliczenia kuponu, potwierdzonego przykładu wygranej produkcyjnej ani uwierzytelnionych testów E2E Androida. Nie podwyższać procentu bez dowodu.
