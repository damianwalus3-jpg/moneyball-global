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

## Status

- Zmiany zapisane na gałęzi naprawczej `fix/match-analysis-integrity-audit-20261221`; PR #395 pozostaje otwarty i w trybie draft.
- Ostatni potwierdzony pełny Moneyball CI przed ostatnimi korektami timestampów: run `50828947123`, commit `efa4038a2aab24d55d1d95a1798eb17ec5f490d3` — SUCCESS (81 plików testowych, 801 testów, TypeScript, build, Cron i Wrangler dry-run).
- Po zmianach rozdzielających `price_timestamp` od czasu pobrania oraz dodaniu testu walidacji tych zegarów CI musi zostać ponowiony na najnowszym commicie; ten stan nie jest jeszcze potwierdzony.
- Nic z tej gałęzi nie jest jeszcze wdrożone do produkcji. Nie uruchomiono live skanu i nie zmieniono kuponów, rozliczeń ani bankrolla.
- Sekret OddsPapi `ODDSPAPI_API_KEY` i uwierzytelniony test na telefonie są oddzielnymi warunkami akceptacji.
