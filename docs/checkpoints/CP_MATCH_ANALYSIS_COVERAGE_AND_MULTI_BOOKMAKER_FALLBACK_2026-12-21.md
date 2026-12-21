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

- Nie przyjmuje się kursów starszych niż 6 godzin, z przyszłym znacznikiem czasu, bez realnego bukmachera, w trakcie meczu albo zawieszonych.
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

- Zmiany zapisane na gałęzi naprawczej.
- CI, review PR i wdrożenie produkcyjne pozostają wymagane przed uznaniem tych zmian za aktywne w aplikacji.
- Sekret OddsPapi i uwierzytelniony test na telefonie są oddzielnymi warunkami akceptacji.
