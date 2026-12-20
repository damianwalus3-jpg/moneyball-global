# CP JACKPOT HIGH CONFIDENCE V2 — 2026-12-20

## Cel
Zmniejszyć ryzyko kuponu JACKPOT przez ostrzejsze filtrowanie każdej nogi, bez sztucznego zwiększania kursu i bez osłabiania weryfikacji świeżych kursów.

## Zmiana
- Każda noga JACKPOT musi mieć modelowe prawdopodobieństwo >= 75%.
- Każda noga JACKPOT musi przejść świeży, potwierdzony kurs prematch oraz EV >= +5%.
- Kupon nadal ma dokładnie 3 różne mecze i łączne AKO 2.80–3.00.
- Warunki są egzekwowane dwukrotnie: selektor UI i endpoint serwera.
- Odrzucona noga z P <75% jest wykluczana i generator próbuje kolejnego kandydata.
- Nowe kupony otrzymują notatkę strategii JACKPOT_HIGH_CONFIDENCE_V2.
- MAIN, MEGA i TADZIA pozostają bez zmian.

## Testy dodane
- Granica prawdopodobieństwa: 75% akceptowane, 74.99% odrzucane, wartości >100% i null odrzucane.
- Selekcja nie może zawierać nogi poniżej 75%, nawet jeśli jej historyczny kurs tworzyłby właściwe AKO.
- EV 5% jest testowane na granicy (P=75%, kurs 1.40 akceptowany; kurs 1.39 odrzucany).

## Interpretacja ryzyka
Przy trzech nogach kupon nadal wymaga trzech trafień. Nawet przy 75% na każdą nogę modelowa szansa trafienia wszystkich trzech wynosi ok. 42.2% przy założeniu niezależności. Oznacza to, że pojedyncze przegrane kupony nadal będą częste. Nie obiecujemy wzrostu skuteczności; wyniki trzeba ocenić na rozliczonych kuponach i kalibracji prawdopodobieństw.

## Status
Zmiana przygotowana na branch cp-jackpot-high-confidence-v2. Wymaga CI, review/merge i wdrożenia produkcyjnego.
