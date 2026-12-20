# CP JACKPOT VARIABLE LEGS — 2026-12-20

## Cel
Pozwolić automatycznemu JACKPOT dobierać więcej niż trzy zdarzenia, gdy jest to potrzebne do osiągnięcia dotychczasowego AKO, bez obniżania jakości pojedynczej nogi.

## Reguły zachowane
- JACKPOT: od 3 do 20 różnych zdarzeń.
- Łączne AKO: 2,80–3,00; cel 2,90.
- Każda noga: modelowe P >=75%.
- Każda noga: świeży, potwierdzony kurs prematch oraz EV >=+5%, sprawdzane przez serwer.
- Tylko europejskie mecze seniorów z dzisiejszym, przyszłym kickoffem w czasie Brussels.
- Bez duplikatów meczów w kuponie i między aktywnymi/dzisiejszymi kuponami.
- Stawka wirtualna pozostaje 5 EUR; aplikacja nie zawiera zakładów za prawdziwe pieniądze.
- MAIN i MEGA pozostają bez zmian.

## Implementacja na branch
- Optymalizator JACKPOT może dobrać 3–20 nóg w niezmienionym przedziale AKO.
- Preferuje kombinację z najwyższym iloczynem prawdopodobieństw; przy remisie bierze kombinację bliższą AKO 2,90, a następnie z mniejszą liczbą nóg.
- Jeśli historyczne, zamrożone kursy nie pozwalają znaleźć kombinacji, generator rozpoczyna od 3 najlepszych kandydatów i przy świeżym AKO <2,80 dodaje kolejny typ w każdym retry, maksymalnie do 20 nóg.
- Backend odrzuca JACKPOT poniżej 3 lub powyżej 20 nóg.
- Jeśli świeże AKO jest poniżej 2,80, retry zwiększa minimalną liczbę nóg zamiast usuwać nogę (usunięcie obniżyłoby AKO jeszcze bardziej).
- Jeśli świeże AKO przekracza 3,00, retry odrzuca nogę z najwyższym świeżym kursem i ponawia selekcję.
- Funkcje AKO i łącznego prawdopodobieństwa obsługują do 20 nóg; rozliczenie standardowych kuponów nadal wymaga 1 lub 3 nóg, a zmienny tryb JACKPOT jest jawnie włączany.
- Każda noga nadal przechodzi serwerowe sprawdzenie P>=75%, świeżego kursu oraz EV>=+5%.

## Testy dodane/zmienione
- Cztery nogi po kursie 1,30 dają AKO 2,8561 i powinny być możliwe do wyboru.
- Test selekcji nadal odrzuca nogi poniżej P=75%.
- Testy AKO, łącznego prawdopodobieństwa i rozliczenia dla kuponu czterozdarzeniowego.
- Fallback rozszerza kupon stopniowo o jedną nogę, gdy świeże AKO jest poniżej 2,80; serwer każdorazowo zatwierdza świeże kursy i EV.

## Ważne ograniczenie
Większa liczba nóg nie oznacza automatycznie większej skuteczności kuponu. Przy niezależności zdarzeń łączna szansa trafienia to iloczyn prawdopodobieństw nóg, więc każda dodatkowa noga obniża szansę pełnego trafienia. Celem zmiany jest dopasowanie AKO bez wymuszania dokładnie trzech nóg, a nie obietnica wygranej. Skuteczność oceniamy na rzeczywistych, rozliczonych kuponach.

## Status
Zmiany są na branch `feat/jackpot-variable-legs-ako-20261220`. Wymagają pełnego Moneyball CI, review/merge, Cloudflare deployment oraz odświeżenia i testu zalogowanej aplikacji na Androidzie. Do czasu potwierdzenia tych kroków nie są uznawane za produkcyjne.
