# GLOBAL G3/G4/G6 — aktualizacja operacyjna 25.12.2026 16:36 CET

Repo: `damianwalus3-jpg/moneyball-global`  
Aktualny `main`: `9c61e08641f76028c6e846e77f2401dfea25eab2`  
To kontynuacja checkpointu `CP-GLOBAL-G3-G4-G6-SOURCE-AUDIT-2026-12-25.md`. Wyłącznie Moneyball Global.

## Co doszło od poprzedniego checkpointu

- PR #616 MERGED: diagnostyka near-match dla TipsAudit. Zachowano exact country + competition + ordered home/away + kickoff ±6h; dodatkowe liczniki nie zmieniają kryteriów importu.
- PR #617 MERGED: ręczny import CSV do owner-scoped G3 diagnostics; parser obsługuje Footiqo Egypt Premier League i Bet-Done Iran CSV, osobne/łączone nazwy drużyn, przecinek dziesiętny oraz preferowanie kolumn closing. Brak automatycznego scrapowania Footiqo — serwis wymaga ręcznego eksportu przez użytkownika. Timestamp ceny pozostaje NULL, jeśli źródło go nie udostępnia.
- PR #618 MERGED: automatyczne uruchomienie/odświeżanie GLOBAL po wybraniu GLOBAL w zalogowanej aplikacji, przy zapisanym lokalnie kluczu API-Football, z rytmem 3 h, zachowaniem kursora i blokad limitów.
- PR #619 MERGED: naprawiono zegar klienta, aby 3-godzinny cykl nadal działał po zakończeniu paginacji kursów.
- Main CI #3961 / run `51807885344`: SUCCESS.
- Cloudflare deploy #1854 / run `51807885294`: SUCCESS, commit `9c61e08641f76028c6e846e77f2401dfea25eab2`.
- Post-deploy G4 run #56 `51808152037` i G6 run #17 `51808151874`: oba workflow zakończyły się SUCCESS jako audyty, ale ich raporty operacyjne nadal są BLOCKED.

## Najnowsze wyniki bramek

### G3 — BLOCKED

Owner audit #22 / run `51803701627`:
- 2,371 owner history rows fetched, 950 shared archive history rows read, 1,207 eligible owner targets for market evidence.
- Model history split: development 154, validation 151, untouched holdout 177; temperature calibration remains shadow-only, not applied live.
- Market-implied comparison: sample 0, validation 0, holdout 0, complete bookmaker 1X2 triplets 0.
- TipsAudit #3 / run `51803701559`: 9,663 source rows, 9,594 valid, 69 rejected; exact candidates 0; ordered team pair candidates 0; within-six-hour ordered team pairs 0; reversed pair candidates 0. This means the public sample simply has no matching ordered team pairs among the current 1,207 owner targets; it is not a kickoff tolerance problem.
- G3 stays blocked until >=30 verified validation and >=30 untouched holdout market triplets exist, exact fixture matching, immutable pre-kickoff snapshot verification.

### G4 — BLOCKED

Production prematch audit #56 / run `51808152037`, generated 2026-12-25T15:36:46Z:
- 1,436 total quote rows; 1,264 global-scope quote rows in query; 21 distinct fixtures queried; 4 scheduled GLOBAL fixtures today.
- Fresh valid quote rows 0; fresh GLOBAL fixtures 0; complete 1X2 triplets 0.
- API-Football rows considered 237, accepted 0.
- All 237 rejected as stale capture, stale provider poll and stale price timestamps.
- Capture/poll age 24,683,163 ms (~6.86 h); price age median 34,593,619 ms (~9.61 h).
- Gate `BLOCKED_NO_FRESH_GLOBAL_PREMATCH_QUOTES`.
- The new 3-hour refresh is deployed but this audit ran before a new authenticated browser scan had generated a fresh capture. Do not edit timestamps or weaken the 6h quote policy.

### G6 — BLOCKED

Live settlement audit #17 / run `51808151874`, generated 2026-12-25T15:36:33Z:
- Official GLOBAL coupons 0; dual-source verified coupon results 0; official GLOBAL settlements in last 24h 0.
- Duplicate returns, stake/return errors and wallet mismatches are 0 only because there are no GLOBAL coupon/settlement rows.
- Gate `G6_BLOCKED`: `NO_GLOBAL_COUPON`, `NO_VERIFIED_DUAL_SOURCE_GLOBAL_RESULT`, `NO_GLOBAL_SETTLEMENT_IN_LAST_24H`.
- Do not create fake production coupons or settlements to satisfy G6.

## Darmowe archiwa / praktyczna ścieżka importu

- TipsAudit CC-BY-4.0: publiczne archiwum ma 9,663 rekordy Pinnacle 1X2 (2026-06-11–2026-11-30), ale 0 ordered team-pair overlap with current targets. Nie pomaga w tym zestawie.
- OpenFootball CC0: wyniki i terminarze, nie kursy. Pozostaje źródłem historii wyników, nie market odds.
- Footiqo Egypt Premier League: manual export przez stronę bazy/zakładkę Odds; PR #617 dodał prefilled importer. Nie automatyzować scrapowania/CSV pobierania. Potencjalny zakres: 102 targety Egypt PL, lecz tylko rekordy dokładnie dopasowane mogą być importowane.
- Bet-Done Iran Azadegan League: manual CSV może być parsowany (PR #617), ale zakres jest tylko Azadegan, nie Persian Gulf Pro League; nie zakładać pokrycia 119 irańskich targetów bez exact matches.
- API-Football Pro: źródło bieżących kursów. Aplikacja automatycznie odświeża GLOBAL co 3 h tylko gdy użytkownik ma wybrany GLOBAL, zapisany klucz lokalny i otwartą aplikację. Klucz nie jest wysyłany do repo ani czatu.
- Nie znaleziono potwierdzonego darmowego, globalnego archiwum 2024+ z pełnymi 1X2 snapshots, prawidłowymi timestampami i licencją dopuszczającą automatyczne wykorzystanie.

## Wymagany krok po stronie użytkownika (Android)

1. Otwórz Moneyball Global → `/mecze`.
2. Wybierz zakres GLOBAL (nie EUROPA), upewnij się, że lokalny klucz API-Football jest zapisany, i uruchom skan/pozostaw ekran otwarty do zakończenia paginacji.
3. Dla G3: jeśli masz dostęp do Footiqo, ręcznie wyeksportuj CSV Egypt Premier League (sezony, które obejmują targety) i zaimportuj w sekcji manual G3 archive CSV. Nie kopiuj API key do czatu. Dla Iran Azadegan można użyć Bet-Done CSV, ale to tylko ta liga.
4. Po skanie powtórzyć G4. Oczekujemy nowych rekordów z aktualnymi source timestamps, a nie zmienionych starych timestampów.
5. G6 może przejść dopiero po dozwolonym, izolowanym wirtualnym cyklu kupon → dwa niezależne wyniki → dokładnie jedno rozliczenie → zgodny wallet. Produkcyjny generator pozostaje wyłączony do czasu spełnienia warunków.

## Linki

- Main commit: https://github.com/damianwalus3-jpg/moneyball-global/commit/9c61e08641f76028c6e846e77f2401dfea25eab2
- PR #616: https://github.com/damianwalus3-jpg/moneyball-global/pull/616
- PR #617: https://github.com/damianwalus3-jpg/moneyball-global/pull/617
- PR #618: https://github.com/damianwalus3-jpg/moneyball-global/pull/618
- PR #619: https://github.com/damianwalus3-jpg/moneyball-global/pull/619
- CI #3961: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51807885344
- Deploy #1854: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51807885294
- G3 #22: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51803701627
- TipsAudit #3: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51803701559
- G4 #56: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51808152037
- G6 #17: https://github.com/damianwalus3-jpg/moneyball-global/actions/runs/51808151874

**Status:** PR #616–#619 są już w main i wdrożone. G3, G4, G6 nadal BLOCKED; generator GLOBAL pozostaje bezpiecznie wyłączony. Nie ma podstaw do podniesienia procentu projektu ani deklarowania działającego generatora kuponów.
