# CP-EUROPA-PROPOSALS-FREE-ODDS-2026-12-30

## Cel

Nie usuwać dobrych prognoz z generatora tylko dlatego, że dostawca nie zwrócił aktualnego kursu. Zachować bezpieczeństwo: bez potwierdzonego kursu nie tworzyć finansowo aktywnego kuponu, nie liczyć EV/AKO/zwrotu i nie zmieniać bankrolla.

## Zmiany w tej gałęzi

- `cloudflare/migrations/0036_european_coupon_proposals_and_public_results.sql`: osobne tabele propozycji EUROPA i darmowych wyników europejskich.
- `server/utils/d1-european-public-results-dataset.ts`: importer wyników CC BY 4.0 od 1.01.2024, allow-lista 68 europejskich lig seniorów z wybranego zbioru, kraj i cutoff daty, źródło/licencja w każdym rekordzie, porcjowanie i stan importu.
- `server/utils/d1-european-archive-history.ts`: dołącza nową tabelę wyłącznie do `EUROPEAN_ARCHIVE`; ścieżka główna i fallback zachowują cutoff przedmeczowy i limit historii.
- `server/utils/d1-european-propline-scheduler.ts`: osobny scheduler kursów EUROPA z PropLine Free. Polling wyłącznie dla jawnej allow-listy lig i meczów senior-men dziś/jutro; limit sześciu lig na slot 30-minutowy.
- `server/plugins/d1-results-scheduled.ts`: Global i Europe PropLine polling działa sekwencyjnie, aby nie przekroczyć tempa requestów dostawcy.
- `server/routes/api/d1/coupon-proposals.post.ts`: owner-scoped, walidowany zapis propozycji bez cen i pól finansowych.
- `src/lib/coupon-proposal-policy.ts`: buduje propozycje tylko z P po kalibracji, bez wejściowych kursów; kolejka czeka wyłącznie na rzeczywisty brak świeżej ceny, a nie na EV poniżej +3%.
- `server/routes/api/d1/coupons.post.ts`: oznacza propozycję jako PROMOTED dopiero wtedy, gdy jeden atomowo zapisany aktywny kupon zawiera wszystkie jej nogi.
- `docs/data-sources/EUROPE-FREE-DATA-SOURCES-2026-12-30.md`: porównanie bezpłatnych źródeł, zakresów licencji i ograniczeń 49 lig kursowych vs 68 lig historycznych.
- `src/routes/_authenticated/mecze.tsx` i `src/routes/_authenticated/kupony.tsx`: automatyczny zapis oraz oddzielny widok propozycji oczekujących na kurs.
- `server/routes/api/d1/health.get.ts`: status importu archiwum i status harmonogramu EUROPA PropLine.
- `deploy-cloudflare.yml`: health gate oczekuje 36 migracji na czterech bazach.

## Reguły kuponów

**Propozycja analityczna:** P po kalibracji >65%, historia obu drużyn minimum 10/10, pokrycie modelu minimum 55%, prawidłowy rynek/selekcja, mecz przyszły i w dzisiejszym/jutrzejszym oknie belgijskim. Nie zawiera kursu, EV, stawki ani wypłaty.

**Aktywny kupon:** nadal wymaga prawdziwego, świeżego, potwierdzonego kursu dla dokładnego meczu/rynku/selekcji i niezależnej kontroli EV przez serwer. Brak kursu nie kasuje propozycji, ale nie jest podstawą do wymyślania ceny ani tworzenia rozliczenia finansowego.

## Darmowe źródła

- Historia: Football Results Dataset, CC BY 4.0 — https://github.com/ddevetak/football-results-dataset
- Kursy bieżące: PropLine Free — https://prop-line.com/soccer-odds-api i https://prop-line.com/pricing
- Bieżące wartości oficjalnego planu PropLine: 1 000 requestów dziennie w planie Free; 49 lig piłkarskich na stronie Soccer Odds API. Harmonogram Moneyball limituje GLOBAL do maksymalnie 624 requestów/dzień i EUROPA do maksymalnie 336, łącznie 960/1 000 przy pełnym wykorzystaniu obu harmonogramów. Oba importy są sekwencyjne i zachowują tempo poniżej 5 requestów/s.

## Co nadal trzeba potwierdzić

- Testy CI/TypeScript/build dla całej gałęzi.
- Migracje 36/36 na wszystkich czterech produkcyjnych bazach.
- Status faktycznego importu źródeł i polling kursów z `/api/d1/health`.
- Android E2E: pełny skan EUROPA, propozycje bez kursu, odświeżenie świeżych kursów, prawdziwe kupony tylko dla cen przechodzących bramki.

Do czasu tych kontroli zmiany są na gałęzi roboczej; nie deklarować ich jako aktywnych na produkcji.
