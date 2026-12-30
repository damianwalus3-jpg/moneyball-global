# EUROPA — darmowe archiwum wyników (CC BY 4.0)

## Źródło

- Zbiór: Football Results Dataset by ddevetak.
- Repozytorium: https://github.com/ddevetak/football-results-dataset
- Surowe pliki CSV: https://raw.githubusercontent.com/ddevetak/football-results-dataset/main/
- Licencja: Creative Commons Attribution 4.0 International (CC BY 4.0).
- Opis licencji: https://creativecommons.org/licenses/by/4.0/
- Format: liga, kraj, sezon, kickoff UTC, gospodarze, goście, wynik HT i FT.
- Zakres importu Moneyball: jawna lista lig seniorów w geograficznej Europie; tylko wyniki rozegrane od 2024-01-01 do chwili importu. Rekordy nieukończone, brakujące wyniki, drużyny żeńskie i pozaeuropejskie są odrzucane.

## Zasady bezpieczeństwa danych

1. Ta tabela służy wyłącznie do historii wyników i formy drużyn. Nie dostarcza kursów, xG, składów ani informacji o kontuzjach.
2. Nowe wyniki trafiają do oddzielnej tabeli `mb_european_public_results`; źródła GLOBAL nie są dołączane do historii EUROPA.
3. Każdy rekord przechowuje nazwę źródła, licencję, URL pliku i datę importu.
4. Zapytania historii respektują kraj, drużynę, chronologiczny cutoff przed rozpoczęciem meczu i limit liczby ostatnich spotkań.
5. Przy łączeniu z innymi archiwami Moneyball sprawdza duplikaty według kraju, kolejności drużyn i daty. Wynik ręcznie zweryfikowany ma pierwszeństwo.
6. Import jest porcjowany — maksymalnie jeden plik na zaplanowany cykl. Awaria zewnętrznego źródła nie przerywa oddzielnych zadań synchronizacji wyników i kursów.

## Ograniczenia

To archiwum rozszerza historię wyników, ale nie jest źródłem bieżącego terminarza ani kursów. Nie zastępuje dostawcy danych live. Nie wolno używać wyników z przyszłości względem analizowanego kickoffu. Pokrycie i liczbę zaimportowanych lig można odczytać z endpointu diagnostycznego `/api/d1/health` w polu `european_public_results_dataset`.
