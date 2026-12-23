# CP-GLOBAL-COUPON-ODDS-REPAIR-2026-12-23

## Cel i aktualny stan

- Projekt: MONEYBALL GLOBAL
- Repozytorium: `damianwalus3-jpg/moneyball-global`
- Gałąź bazowa: `main`
- Stan bazowy przed tym checkpointem: `12e7076792b4d2d18d0302c1e217881e828a54e6`
- Data: 2026-12-23, Europe/Brussels
- Cel użytkownika: naprawić dokładne dopasowanie kursów do typów, przepływ analizy meczów oraz automatyczne generowanie kuponów; zachować checkpoint do kontynuacji w nowym czacie.
- WAŻNE: nie oznaczać całego zadania jako zakończone. Kod i deploy są wykonane, ale nadal oczekiwany jest nowy skan po PR #514 oraz niezależne przejście bramek G3/G4/G6.

## Dowód ze skanu Android 17:58

Użytkownik przesłał trzy screenshoty ze strony `/mecze` w trybie `Global · Beta`. Na urządzeniu lokalny klucz API-Football miał status `ZAPISANY`.

Raport skanu:
- status `completed`, tryb GLOBAL;
- 59 meczów API-Football, 19 przedmeczowych, 40 rozpoczętych/zakończonych/pominiętych;
- 98 rynków modelowych, 0 nowych prognoz, 98 zaktualizowanych;
- zaimportowano 1 435 wierszy kursów, paginacja 10/10;
- 90 fixtures dostawcy, 47 dopasowanych do kanonicznych meczów;
- 10 bukmacherów z zaakceptowanymi kursami;
- 1 435 zmapowanych wierszy;
- fallback dopasowania nazw w tym samym kraju/lidze: 0; rozbieżności kraju/ligi: 0; różnicy czasu: 0;
- osobna próba pobrania kursów po fixture ID: 1 próba, 0 odpowiedzi, 1 pusta. To nie unieważnia udanej paginacji zbiorczej 10/10;
- historia przeglądarkowa: 0/98 żądań, 98 oczekujących, `history_complete=false`, wcześniejszy komunikat `RATE_LIMIT`;
- wspólne archiwum historii GLOBAL: 375 wierszy dodanych, 116 użytych; 7/19 meczów miało wystarczającą historię, 12/19 nie.

Interpretacja:
- 1 435 to wiersze cen, a nie liczba gotowych selekcji do kuponu.
- Wymagany jest świeży kurs połączony z dokładnym kanonicznym meczem, rynkiem i selekcją, z fazą prematch, nazwanym bukmacherem, brakiem zawieszenia i wiarygodnymi znacznikami czasu.
- Surowy import 1 435 kursów nie potwierdza jeszcze, że każdy z 98 rynków modelowych ma świeżą cenę.
- Skan 17:58 został wykonany przed wdrożeniem PR #514 (deploy zakończył się około 18:20 czasu brukselskiego). Nie zawiera zatem nowych diagnostyk exact-market/selection z PR #514.

## Zmiana wdrożona — PR #514

PR: https://github.com/damianwalus3-jpg/moneyball-global/pull/514

- Merge commit: `1023f521552198827d9b16ec11ab325124e954f6`
- CI post-merge: run `51392595704`, SUCCESS na dokładnym SHA main.
- Cloudflare deploy: run `51392595548`, SUCCESS na dokładnym SHA main.
- Worker version: `8f5a50ee-5d8c-4bb1-b163-839ed2d9f052`.
- Po deployu endpoint `/api/d1/health`: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`; bazy main, predictions_a, predictions_b i odds gotowe, każda 17/17 migracji, brak brakujących tabel.

Zmiany PR #514:
1. GLOBAL preflight nie blokuje próby generatora wyłącznie dlatego, że uzupełnianie opcjonalnej historii przeglądarkowej nie ukończyło się. Każda wybrana prognoza nadal musi samodzielnie przejść zapisane progi historii tego samego kraju.
2. EUROPA zachowuje dotychczasowe zasady kompletności historii.
3. Raport GLOBAL pokazuje osobno liczbę dokładnych świeżych kursów dla rynku/selekcji, liczbę rynków bez świeżego kursu oraz podział raw EV na >= +3% i < +3%. Nie myli tego z całkowitą liczbą zaimportowanych wierszy.
4. Parsowanie limitów API-Football bierze wartości z JSON `/status`, a w razie brakujących liczników korzysta z udokumentowanych nagłówków dziennych.
5. Brak danych o planie/limicie nie jest już błędnie nazywany potwierdzonym `RATE_LIMIT`; raportuje niezweryfikowany status jako `PROVIDER_ERROR`. `RATE_LIMIT` tylko przy potwierdzonym wyczerpaniu limitu, a nieaktywna subskrypcja jest `PLAN_ACCESS`.
6. Dodano testy regresji dla optional-history preflight i diagnostyki quota.

## Kontrola ścieżki kuponów — kod main

- `GLOBAL_COUPON_GENERATION_ENABLED=false` w `src/lib/domain.ts`; endpoint `server/routes/api/d1/coupons.post.ts` odrzuca zapis GLOBAL 409 `GLOBAL_MODEL_VALIDATION_GATE_CLOSED`.
- Flaga pozostaje zamknięta do czasu niezależnego przejścia G3 (owner-verified model history), G4 (świeże produkcyjne kursy) i G6 (zweryfikowane rozliczenie end-to-end). Nie zmieniać jej tylko po to, aby pojawił się kupon.
- Kandydat GLOBAL wymaga: właściwych markerów zakresu/modelu; dopuszczonego seniorskiego męskiego turnieju; co najmniej 4 zweryfikowanych meczów historii dla każdej drużyny; pokrycia historii >=55%; meczu zaplanowanego na przyszłość tego samego dnia w Brukseli; prawdopodobieństwa >65%; prawidłowej selekcji i dowodów modelu.
- Generator klienta używa dokładnego snapshotu kursu z decyzji skanu. Nie może używać starego `Prediction.odds` jako aktualnej ceny.
- Endpoint serwerowy ponownie sprawdza właściciela prognozy, brak mieszania EUROPA/GLOBAL, rynek/selekcję, świeżość kursu, brak zawieszenia, bukmachera, prawdopodobieństwo po kalibracji, EV i minimalne kursy.
- MAIN: EV >= +3%, kurs >=1.40. MEGA: EV >= +3%. JACKPOT/TADZIA: ostrzejsze EV >= +5%; JACKPOT wymaga P >=75%.
- Kupon nie powstanie, jeżeli dokładny snapshot kursu z bieżącego skanu nie jest zapisany dla rynku i selekcji; endpoint nie wyszukuje innego kursu po skanie.

## Bramki nadal otwarte

### G3 — owner-verified historia i benchmark
- Nadal NIEZALICZONE.
- Browser-history w starym skanie: 0 żądań; to jest sprzed PR #514.
- Publiczne OpenFootball/shared archive jest wyłącznie materiałem badawczym i nie zastępuje historii właściciela API-Football ani nie może zasilać rozliczeń.
- Po nowym skanie sprawdzić liczbę źródeł API-Football owner-verified, liczbę poprawnie zapisanych wyników oraz zgodność kraju/klubu.
- Zachować dotychczasowe progi modelu. Następnie wykonać źródłowo świadomy chronologiczny benchmark na owner-verified próbkach (walidacja/holdout); nie deklarować G3 na podstawie samego publicznego archiwum.

### G4 — produkcyjne kursy
- Nadal NIEPOTWIERDZONE dla skanu 17:58.
- Istnieje workflow read-only: `.github/workflows/global-prematch-odds-g4-audit.yml`; SQL: `scripts/d1/global-prematch-odds-audit.sql`; skrypt: `scripts/d1/global-prematch-odds-audit.ts`.
- Audyt wymaga co najmniej 3 świeżych GLOBAL fixtures i 3 kompletnych tripletów 1X2 dla tego samego meczu/dostawcy/bukmachera. Dodatkowo każdy kandydat potrzebuje exact-market/selection quote i EV >=+3%.
- Nie uruchomiono jeszcze nowego audytu po imporcie z Androida. Nie wyciągać wniosku z 1 435 wierszy.
- Poprzedni audyt przed tym importem był BLOCKED: 0 świeżych ofert dla 6 kwalifikujących się meczów. To historyczny snapshot, nie rezultat skanu z 17:58.
- Nie wykonano interaktywnego dispatch audytu z powodu zerowego salda TinyFish; nie ponawiać tej operacji przez TinyFish przed doładowaniem. Nie próbować omijać limitów.

### G6 — pełne rozliczenie
- Nadal NIEZALICZONE.
- Wymaga prawdziwego, dopuszczonego kuponu GLOBAL, późniejszego potwierdzonego wyniku przez zgodne źródła i prawidłowego rozliczenia kuponu oraz stanu portfela. Nie tworzyć kuponów testowych w produkcji.

## Następny przebieg — tylko po stronie Androida użytkownika

1. Otworzyć aktualną aplikację `https://moneyball-global.damianwalus3.workers.dev/mecze` i wybrać `Global · Beta`.
2. Zweryfikować status lokalnego klucza: `ZAPISANY`; nie wysyłać klucza, hasła ani danych logowania do czatu.
3. Uruchomić jeden skan po wdrożeniu PR #514, z zaznaczoną opcjonalną historią, jeżeli jej uzupełnienie jest potrzebne. Nie ponawiać skanu wielokrotnie i nie obchodzić API-Football cooldown/limitów.
4. Z raportu odczytać nowe pola: `fresh quote for exact market/selection`, `without fresh quote`, `raw EV >= +3%`, `raw EV < +3%`, historia gotowa/niegotowa, limit dzienny/minutowy, plan oraz faktycznie wysłane zapytania.
5. Przekazać screenshot/tekst raportu (nigdy klucz API). Na tej podstawie wykonać G4 read-only audit i zdiagnozować konkretny brak: fixture linkage, market mapping, freshness, timestamps albo EV.
6. G3 benchmark i G6 wykonać dopiero po uzyskaniu odpowiednich zweryfikowanych próbek. GLOBAL write flag pozostaje false do przejścia G3/G4/G6.

## Zasady kontynuacji dla nowego czatu

- Kontynuować od `main` i checkpointu, nie odtwarzać wcześniej zakończonych zadań.
- Najpierw sprawdzić aktualny SHA `main`, CI/deploy i live health.
- Nie zwiększać deklarowanego procentu projektu bez nowego, twardego dowodu; ten checkpoint nie ustanawia nowego procentu.
- Nie udostępniać ani nie żądać sekretów.
- EUROPA pozostaje osobnym trybem.
- Nie otwierać GLOBAL coupon writes, nie obniżać progów EV/P/historii/świeżości i nie używać danych publicznego archiwum do settlement.
- Status na koniec: PR #514 wdrożony i smoke health PASS; raport exact-market z nowego skanu po wdrożeniu jeszcze nieuzyskany; G3, G4 i G6 nadal otwarte; cała naprawa nie jest jeszcze zakończona.
