# MONEYBALL GLOBAL — indeks historii projektu i decyzji

Ostatnia aktualizacja: 2026-12-21 (Europe/Brussels)

Ten plik jest krótkim indeksem ciągłości. Przed każdą sesją należy odczytać go razem z:
- `docs/PROJECT_STATE.md` — aktualna architektura, stan produkcji, dowody testów i zadania otwarte.
- `docs/PROJECT_MEMORY_AND_REGRESSION_LOG.md` — trwałe wymagania użytkownika, historia błędów, migracje, testy i wdrożenia.
- `README.md` — opis produktu i architektury.
- Historią commitów `main` — źródło prawdy o faktycznym kodzie.

Nie powtarzać audytów i napraw już oznaczonych jako wykonane; przed zmianą zawsze sprawdzić commit, migrację i stan produkcji.

## Znaczenie „oddzielnej / niezależnej aplikacji”

Użytkownik wielokrotnie i jednoznacznie wymagał, aby MONEYBALL GLOBAL:
- było własną, odrębną aplikacją z własnym kodem, interfejsem, adresem i wdrożeniem;
- działało bez Lovable i bez zależności od kreatora no-code;
- było utrzymywane w repozytorium `damianwalus3-jpg/moneyball-global`, branch `main`, i publikowane na istniejącym Cloudflare Worker `moneyball-global`;
- nie wracało do Vercel ani projektu TEST;
- nie wymagało od użytkownika otwierania Supabase do codziennego korzystania z aplikacji;
- korzystało z istniejącego Supabase `gzgeklcukrclgwbsmbsp` jako własnego backendu logowania i danych; nie tworzyć nowej bazy i nie przenosić historii;
- nie wymagało płatnych API ani nowych kluczy dostawców bez zgody; wykorzystywać publiczne źródła, a braki danych oznaczać jawnie.

„Niezależna aplikacja” oznacza samodzielny produkt webowy niezależny od Lovable/Vercel i innych builderów, a nie aplikację offline bez backendu. Cloudflare Worker jest hostem aplikacji, istniejący Supabase jest jej backendem. Użytkownik korzysta z jednego adresu aplikacji.

## Chronologia rozmów i decyzji — skrót

### 2026-09
- Wcześniejszy eksperyment Android/Bet Analyzer w Termux/Android był odrębnym, starszym wątkiem. Nie jest aktualnym targetem produkcyjnym MONEYBALL GLOBAL.

### 2026-11-10
- Użytkownik wymagał przebudowy bez Lovable, bez kupowania kredytów i bez płatnych API/kluczy.
- Zachować dane i bazę; nie tworzyć drugiego równoległego produktu ani nie wymagać korzystania z Supabase UI.
- Rozważono Cloudflare + GitHub + Supabase; później ustalono obecny Worker i istniejący projekt Supabase jako jedną aplikację.

### 2026-11-11–13
- Priorytet: stabilny dostęp/logowanie/reset hasła, przypisanie bukmachera do kursu, poprawne wypłaty i rozliczenia.
- Wcześniej istniała reguła stawki 5 EUR; została później zastąpiona bieżącą regułą 4 EUR dla nowych typów/kuponów. Nie przepisywać historycznych stawek.

### 2026-11-15
- Użytkownik jednoznacznie wskazał MAIN jako jedyną aplikację; TEST porzucić.
- Produkcja: Cloudflare Worker MAIN; nie wracać do Vercel.
- Ostatnie otwarte prace dotyczyły timeoutów sesji/zapytań, ograniczenia retry i polling.

### 2026-11-16
- Usuwanie timeoutów historii predykcji przez mniejsze strony keyset, indeksy i ograniczenie równoległości; nie wracać do pełnych zrzutów dużych tabel.
- Server-side pagination dla predykcji, wyników i historii oraz scoped reads; nadal trzeba przejrzeć wszystkie pozostałe ekrany pod kątem full-table reads.
- Poprawki idempotencji kuponów, ledgeru i automatycznego rozliczania; wcześniejszy test rozliczania przeszedł.
- Ustalono dzisiejszy zakres europejskich lig mężczyzn poziomu 1–2 i zachowanie historii poza zakresem.
- Aktualna stawka analityczna dla nowych typów i kuponów: 4 EUR; nie modyfikować wstecz starych stawek.

### 2026-11-17
- Naprawy importu FootyNomad/OpenMatchday, filtra lig, kursów ręcznych, walidacji URL i autoryzacji źródeł publicznych.
- Audyt produkcji ujawnił niewystarczające pokrycie lig, brak świeżych kursów, brak realnego xG dla dwóch kwalifikujących się meczów i brak potwierdzonych składów.
- Naprawiono zakres statystyk oraz kolejność hooków React.
- Wykryto rozjazd domyślnej stawki w bazie (5 EUR) względem aktualnej reguły 4 EUR; poprawiono default i ścieżki ręcznego zatwierdzania.
- MoviOdds bez klucza nie może wykonywać bezsensownych zapytań ani generować 500; dodano bezpieczny status skipped.

## Aktualne reguły i stan Moneyball — 2026-12-17

- Repozytorium produkcyjne: `damianwalus3-jpg/moneyball-global`, gałąź `main`; host aplikacji: Cloudflare Worker `https://moneyball-global.damianwalus3.workers.dev/`. Nie używać Vercel jako hostingu produkcyjnego.
- Cloudflare D1 jest rozwijanym backendem aplikacji (DB operacyjna, predictions A, predictions B, provider odds). Istniejący Supabase pozostaje zachowany jako źródło rollbacku do czasu pełnej walidacji danych, tras, logowania i Android E2E. Nie usuwać projektu, sekretów ani historii.
- Reguły kuponów: prawdopodobieństwo ściśle (>65\%), EV co najmniej (+3\%), świeży potwierdzony kurs przedmeczowy; pierwsza potwierdzona cena pozostaje niezmienna.
- Nowe kupony i nowe wybrane single używają wirtualnej stawki 5 EUR. Nie są wykonywane prawdziwe zakłady. Nie zmieniać historycznych stawek i zapisów bankrolla.
- MAIN: pojedynczy typ; MEGA: dokładnie trzy różne mecze; JACKPOT: istniejący optymalizator AKO 2,80–3,00. Nie powtarzać meczu w kuponach danej partii/dnia.
- Zakres skanowania: Europa geograficzna, seniorskie rozgrywki mężczyzn, data i godziny `Europe/Brussels`; wykluczać puchary/rozgrywki międzynarodowe, kobiety, młodzież i rezerwy zgodnie z kanonicznym filtrem.
- Nie fabrykować kursów, xG, składów, kontuzji ani wyników. Nie używać kursów historycznych jako świeżych.
- Nigdy nie prosić o klucz API-Football, hasło ani klucz odzyskiwania w rozmowie. Klucz API-Football jest przechowywany lokalnie w przeglądarce; nie trafia do D1 ani do POST Moneyball.
- Użytkownik pracuje z Androida. Nie wymagać komputera ani self-hosted runnera; preferować walidację i wdrożenia w chmurze.
- Nie uznawać migracji za zakończoną tylko na podstawie istnienia tabel D1. Health endpoint nadal raportuje `production_cutover=false` i `user_data_migrated=false`; wymagane są sprawdzone liczniki danych, brak naruszeń FK, pełny zakres tras, test logowania i E2E na Androidzie.
- Ostatni trwały stan importu tabeli `provider_odds`: **180 000 / 219 022 (82,18%)**, pozostało 39 022 rekordy. Batch przeszedł porównanie 80 grup identyfikatorów oraz `PRAGMA foreign_key_check` bez naruszeń; następny batch musi kontynuować zapisany kursor, bez równoległego uruchamiania drugiego importu.
- PR #207 został scalony do `main` jako `e1bf41439ed134e27acbae40bf1b9dbf3900fb05`: ekran Prognozy i ręczne CRUD prognoz korzystają z D1. Main CI i Cloudflare deploy dla tego commitu zakończyły się SUCCESS.

## Bieżące priorytety — 2026-12-17

1. Dokończyć PR #208: D1 eksport/import tabel, kopie JSON/CSV, diagnostyka D1 w Ustawieniach i przekierowanie starego `/setup` do logowania D1. PR pozostaje otwarty do pełnego CI i deploy.
2. Po PR #208 uruchomić dokładnie jedną kolejną partię `provider_odds` z zapisanego kursora i zweryfikować liczby źródła/docelowe oraz klucze obce; cel 219 022 rekordy.
3. Dokończyć przenoszenie wszystkich aktywnych ścieżek aplikacji z Supabase: sprawdzić wyniki/settlement, formularze i ręczne importy; odróżnić aktywne komponenty od martwych legacy.
4. Wykonać zalogowane Android E2E: logowanie hasłem D1, skan API-Football z lokalnym kluczem, import świeżych belgijskich kursów, automatyczne kupony MAIN/MEGA/JACKPOT, widok wyników i rozliczenia oraz backup/restore.
5. Dopiero po zgodnych licznikach, wszystkich trasach, testach i potwierdzonym rollbacku rozważyć finalny cutover. Do tego czasu Supabase pozostaje nienaruszone.

## Jak utrzymywać ciągłość
- Przed rozpoczęciem sesji: odczytaj ten indeks, końcówkę `PROJECT_STATE.md`, końcówkę `PROJECT_MEMORY_AND_REGRESSION_LOG.md`, ostatnie commity `main`, aktywne wersje Edge Functions i aktualny status Cloudflare.
- Po każdym potwierdzonym fixie: zapisz commit, migrację, test, wdrożenie, wynik runtime i nierozwiązane ryzyka w obu dokumentach.
- Jeśli test lub deploy jest w toku, oznacz go jako pending/in progress; nigdy nie wpisuj SUCCESS przed wynikiem.
- W razie sprzeczności historii i stanu live, prawdą jest aktualny kod + baza + logi produkcyjne; historię zachowaj jako kontekst, nie jako dowód obecnego działania.


## Continuity automation — 2026-11-17
The existing daily 08:15 Brussels audit automation (`6afbeb034e4c81919dd6ad7d554497e0`) now explicitly reads this index, PROJECT_STATE, PROJECT_MEMORY_AND_REGRESSION_LOG and README before work, checks prior project conversations when available, and avoids repeating verified work. Keep its schedule unchanged.


## Free fixture-source research — 2026-11-17
OpenFootball's current 2026/27 mirror has limited league coverage and no 17 Nov fixtures in the checked files; TheSportsDB free day endpoint caps at 3 and returned only UEFA Nations League; OpenMatchday checked eligible folders returned no domestic fixture for that date. FootyNomad's two domestic fixtures may therefore be a genuinely sparse international-window day, not a proven import failure. Do not force extra out-of-scope matches into the app. Full source notes and URLs are in PROJECT_STATE.


## Coupon finance and single-pick repair — 2026-11-17
- Fixed the single-pick path end-to-end: saveCouponBatch accepts exactly 1 or 3 legs; MAIN single saves stake EUR 4 and records the bankroll stake immediately; database trigger allows target_legs=1 only for MAIN.
- Added coupon_legs.match_id NOT NULL and unique (coupon_id, match_id) index to enforce one match per coupon.
- Rollback-only production SQL integration tests passed for single and 3-leg settlement, one stake/one return, and duplicate-match rejection. No test rows persisted.
- Coupon ledger verified: 9 transactions, balance EUR 84.28, 0 balance_after mismatches. First inflated aggregate was a SQL join fan-out false positive, not duplicate data.
- Full technical details and commits are in PROJECT_STATE and PROJECT_MEMORY_AND_REGRESSION_LOG.


## Final single-pick guard and daily audit update — 2026-11-17
- Final frontend guard requires target_legs=1 to use coupon_type MAIN. The first attempt's TypeScript scope error was caught by CI and fixed; final commit a5eb5db passed all checks and production smoke.
- Daily 08:15 audit now explicitly verifies separate MAIN single (one leg, EUR 4, immediate stake transaction) and 3-leg AKO (three distinct matches, EUR 4), one stake/one return, unique match constraint and pre-aggregated ledger checks.


## Results-sync v72 monitoring — 2026-11-17
Fourth production sample: HTTP 200 in 3.249s, no errors, 7 coupon reconciliations with 0 failures. 3 alternate result observations persisted, no current due result settled. Continue 24h p50/p95 monitoring.

## Bieżące priorytety — 2026-11-17 (aktualizacja 10:01 Europe/Brussels)
1. Zweryfikować skan 15:00 Europe/Brussels na Edge Functions footynomad-sync v87, moneyball-free-feed v43 i moneyball-public-sources v63: źródła, eligible matches, predictions, duplikaty, wyniki i brak 5xx.
2. Dokończyć issue #77: 25/55 federacji UEFA nie ma obecnie potwierdzonego źródła lig krajowych tier 1/2. Zbudować katalog per kraj i znaleźć wyłącznie legalne, aktualne, bezkluczowe feedy; nie dopisywać fikcyjnych aliasów.
3. Zalogowane E2E w istniejącej sesji MAIN: scan → prediction → kupon 4 EUR → wynik → ledger → statystyki. Nie prosić o hasło ani nie symulować tożsamości.
4. Brak świeżych kursów belgijskich pozostaje blokadą: MAIN/MEGA/EXTRA nie mogą korzystać ze starych/fair/syntetycznych cen.
5. Monitorować nowe owner-scoped finance RPC po pierwszym rzeczywistym rozliczeniu. Rollback test 10:00 potwierdził stake 4 EUR, odds 3.72, payout 14.88, idempotencję, cancel refund 4 EUR i rollback bez rekordów testowych.
6. Pozostałe full-table reads ograniczyć do Bankroll i saveCouponBatch; obecnie 9 transakcji, 9 kuponów, saldo 84.28 EUR. Nie zmieniać bez potrzeby.
7. Zachować historyczny 5 EUR TEST kupon jako incomplete bez kursów; nie wymyślać wypłaty.
8. Nie zamykać #77 i nie deklarować całego projektu jako ukończonego. Bez Vercel/TEST.
## Naprawy po audycie 08:15 — 2026-11-17
Auth 401 źródeł publicznych naprawiony (moneyball-predict v245); ręczna paginacja po eligibility naprawiona (v246 + owner-scoped RPC); shared eligibility odrzuca nazwane hiszpańskie rezerwy i NB III+; finanse nie liczą kuponów ze stawką 0 jako niekompletnych. Szczegóły, migracje, commit SHAs, testy i metryki są w PROJECT_STATE oraz PROJECT_MEMORY_AND_REGRESSION_LOG. Najnowszy CI/deploy commit e82719ed — oba SUCCESS. Panel zalogowany nadal wymaga testu w sesji użytkownika.

## Statistics RPC deployed — 2026-11-17 08:38 UTC
Statystyki korzystają z jednego owner-scoped RPC moneyball_statistics_page_data(). Finalny payload testowy: 374 mecze kwalifikowane, 1,321 aktywnych prognoz, 1 kupon/3 nogi, 798,520 B. Zwraca stored stake/P&L, rationale i zweryfikowane wyniki; pomija duże notes/data_coverage. CI 44048281991 i Cloudflare 44048281920 SUCCESS. Pozostałe ryzyka: brak świeżych kursów, otwarty #77, brak zalogowanego E2E, jedna historyczna wygrana 5 EUR bez kursów.

## Financial RPC and odds-source audit — 2026-11-17 08:52 UTC
Settlement and cancellation now use owner-scoped atomic RPCs; rollback tests passed for pending→won, idempotent stake/return, cancellation refund and ledger rebuild. Exact 3-leg example 1.100×1.182×1.167 gives combined odds 1.517 and 4 EUR payout 6.07. Latest CI/deploy ee8e6eb1 success. Balance 84.28 EUR. TipsAudit public API was tested (HTTP 200) but provides only partial fair 1X2 references and no eligible domestic tier 1/2 fixtures today; not a usable Belgian bookmaker feed. No compliant no-key/free odds source found; keep real-money coupon categories blocked until fresh odds exist.


## Source coverage and scope regression — 2026-11-17 10:01 UTC
New audit: docs/EUROPEAN_LEAGUE_SOURCE_COVERAGE_2026-11-17.md. Current public catalogues provide at least one tier 1/2 source for 30/55 UEFA associations (28 tier 1, 19 tier 2, 17 both); 25 associations have no verified source. FootyNomad browse/day page is inconsistent. Production SQL accepted 3 false positives in 634 labels (Serie D Championship Round, Damallsvenskan, Premier League Summer Series); code + SQL filters fixed and 12/12 regression cases pass. Supabase Edge Functions v87/v43/v63 deployed; CI 44051320905 and Cloudflare 44051320954 SUCCESS. Next scheduled 15:00 scan and authenticated MAIN UI E2E remain pending. Project not complete.

## Football Charts fallback and remaining source gap — 2026-11-17 10:20 UTC
New provider audit in docs/EUROPEAN_LEAGUE_SOURCE_COVERAGE_2026-11-17.md and docs/FOOTBALL_CHARTS_SOURCE_EVALUATION_2026-11-17.md. Football Charts: 98 leagues / 44 countries, 31 UEFA associations; adds seven countries to previous 30/55 coverage, now at least 37/55; 18 associations remain uncovered. Implemented owner-only no-key eight-league fixture fallback in authenticated footynomad-sync; UTC to Europe/Brussels date filter, attribution, provider model discarded; owner UUID gate for personal-use terms. SQL aliases for efbet League and TOPLYGA; 15/15 SQL tests. CI 44053372684 and Cloudflare MAIN deploy 44053372690 SUCCESS; Supabase footynomad-sync v88. Authenticated import still needs verification at 15:00. FotMob/SofaScore rejected due automated extraction restrictions; TheSportsDB adds no coverage; OpenFootball old files are historical only.


## FootyNomad day-page vs DB reconciliation — 2026-11-17 10:24 Europe/Brussels

- Full FootyNomad page for 17 Nov reports 173 matches across 20 countries: https://footynomad.com/fixtures/2026-11-17
- Owner DB contains 99 FootyNomad rows for the Brussels-local day. Grouped DB counts: 41 European domestic-category rows, 57 UEFA/World competition rows (senior Nations League and U17/U19/U21/U20 competitions), plus one Ukraine Persha Liga row involving Polissya II.
- The page's European domestic categories are exactly France National 2 (1), Czech 3. liga (1), England domestic lower tiers/cups (28), Northern Ireland Championship (2), Portugal U23 (1), Scotland Lowland League (8) = 41; all 41 are present in the DB. No European domestic day-page fixture omission was found in this comparison.
- Exactly 2/41 European domestic rows qualify: Northern Ireland Championship matches Rathfriland–Moyola Park and Warrenpoint–Glenavon. The remaining 39 are correctly out of scope: France National 2 (tier 4), Czech 3. liga (tier 3), England EFL Trophy/cups and National League North/South + Non-League Premier (lower tiers), Portugal Liga Revelação U23, Scotland Lowland League (below tier 2).
- Ukraine Persha Liga is not a reserve-tier alias issue: one side is Polissya II, so the B-team exclusion correctly rejects it.
- The 173 page total is global, not Europe-only: it includes AFC U17, AFCON qualifiers, friendlies and non-European domestic fixtures. Do not compare 173 directly with the 99 Europe-filtered stored rows or treat the difference as an importer failure.
- This reconciliation confirms the day-specific European filter and importer coverage for the visible European domestic categories. It does not prove every country has a source on every date; the separate 18-country source gap remains.
## OpenLigaDB / FixtureDownload checks and remaining provider deploy — 2026-11-17 10:27 Europe/Brussels

- OpenLigaDB directory returned 849 historical/current-season rows. Filtering 2025+ showed the current 2026 season is concentrated in Germany plus selected already-covered countries (Austria, England, Netherlands, Spain) and international tournaments. It adds no new association among the remaining 18. The Spanish LaLiga 2026 endpoint returned 380 records with valid matchDateTime; Eredivisie returned 306 but matchDateTime was null and matchDateTimeUTC was the invalid 1970-01-01 sentinel; Austria shortcuts tested returned zero. Do not import the broken ERE time values.
- FixtureDownload's current football catalogue exposes UEFA tournaments and some major domestic leagues, but no verified domestic tier-1/tier-2 feed for the remaining 18 associations. No new integration added.
- Important deployment follow-through: moneyball-free-feed was updated in code with efbet League and TOPLYGA aliases but was still deployed at v43. It is now deployed as v44, verify_jwt=true, preserving JWT protection. footynomad-sync remains v88, verify_jwt=true. This closes the code-vs-edge version mismatch for the new aliases.
- No authenticated user scan was run from this audit; the next 15:00 MAIN scan remains the end-to-end check.

## OpenLigaDB / FixtureDownload audit and edge sync — 2026-11-17 10:27 UTC
OpenLigaDB current 2026 season and FixtureDownload catalogue were checked; neither adds verified current domestic coverage among the 18 remaining UEFA associations. OpenLigaDB LaLiga 2026 has valid timestamps; Eredivisie 2026 has null matchDateTime and a 1970 UTC sentinel, do not import; Austrian shortcuts tested empty. Deployed moneyball-free-feed v44 (verify_jwt=true) to apply efbet League/TOPLYGA aliases; footynomad-sync v88 remains active. Authenticated 15:00 scan still pending.

## Correction: FootyNomad upcoming day pages expand verified coverage — 2026-11-17 10:35 Europe/Brussels

The previous 18-country gap was overstated because it relied too heavily on the FootyNomad /browse directory, which lists only 13 countries and is not a complete catalogue. Current day fixture pages expose more country/league sections.

### Day-page observations
- 20 Nov 2026: 342 fixtures / 72 countries. Additional senior domestic top-two labels included Bulgaria First/Second League, Cyprus 2. Division, Armenia Premier League, Azerbaijan Premyer Liqa/Birinci Dasta, Georgia Erovnuli Liga, Gibraltar Premier Division, Kosovo Superliga, Macedonia First League and Malta Premier League.
- 21 Nov 2026: 1,269 fixtures / 103 countries. Additional labels included Andorra 1a Divisió, Armenia First League/Premier League, Belarus Premier League/1. Division, Bosnia Premijer Liga and 1st League FBiH/RS, Georgia Erovnuli Liga 2, Gibraltar Premier Division, Kosovo Superliga, Macedonia First/Second League, Montenegro First/Second League and San Marino Campionato.
- 22 Nov 2026: 908 fixtures / 95 countries. New senior domestic top-two labels include Albania Superliga/1st Division and Luxembourg National Division; the page also confirms Andorra, Armenia, Azerbaijan, Bosnia, Gibraltar, Kosovo, Macedonia, Malta and San Marino.
- 23 Nov 2026: 113 fixtures / 42 countries; no new previously-unobserved UEFA domestic league source was identified in the page's section headings.
- This adds 13 previously unobserved UEFA associations to the prior 37/55 catalogue evidence: Andorra, Armenia, Belarus, Bosnia and Herzegovina, Georgia, Gibraltar, Kosovo, Malta, Montenegro, North Macedonia, San Marino, Albania and Luxembourg. Current observed source coverage is therefore at least 50/55, not 37/55.
- Five associations remain unverified in this sample: Faroe Islands, Iceland, Israel, Liechtenstein and Moldova. Liechtenstein has no independent national league; its clubs play in the Swiss league system. Faroe Islands and Iceland use calendar-year seasons and may be between seasons in November. Israel has no fixture section in the 20–23 Nov sample. Moldova appears as a country heading with a match count but no competition heading or fixture-card details; do not infer a competition.

### Filter and parser validation
- Production SQL regression across 43 labels from the 20–21 Nov FootyNomad day pages passed 43/43. Controls include Andorra, Armenia, Azerbaijan, Belarus, Bosnia, Bulgaria, Cyprus, Georgia, Gibraltar, Kosovo, Macedonia, Malta, Moldova named leagues, Montenegro, San Marino, Northern Ireland, Romania and Croatia; lower-tier controls (Bulgaria Third League, Georgia Liga 3, Poland II Liga, England National League/League One, France Ligue 3, Italy Serie C, Spain Primera RFEF, Portugal Liga 3, Belgium First Amateur, Scotland Highland League, Switzerland 1. Liga Promotion) all reject.
- Additional 22 Nov SQL regression passed 12/12 for Albania, Luxembourg, Faroe Islands, Iceland, Israel, named Moldova leagues and empty Moldova competition. Empty competition correctly rejects; do not infer a league from country alone.
- The importer parser previously found the nearest league-group before checking the country heading. If a country section had no league heading, this could inherit a league from the previous country. Commit 243de2f00c8c86875c6a7335996e3a9abd41ce12 reverses the order and requires the league group to be after the current country heading (gs > cs). A regression test confirms blank competition remains rejected.
- Supabase footynomad-sync v89 deployed with verify_jwt=true. GitHub CI 44055361844 SUCCESS. Cloudflare MAIN deploy run 44055361947 was initiated for commit 243de2f; verify final status. The parser correction is not yet proven by a live authenticated import; verify at the next 15:00 scan.

### Current coverage statement
- At least 50/55 UEFA associations have a verified current tier-1/tier-2 fixture source in the combined catalogue/day-page evidence. This is source/season evidence, not a guarantee that every country has fixtures every day.
- The remaining five are not all true gaps: Liechtenstein has no domestic league; Faroe Islands and Iceland are out of season in November; Israel and Moldova need further official source/fixture verification.
- The FootyNomad /browse page is not an authoritative complete league directory. Use actual dated /fixtures/YYYY-MM-DD pages for source discovery and compare their competition sections against importer output. Do not count every global match as an eligible European match.
- The 17 Nov reconciliation remains unchanged: 41 European domestic-category rows in the page/DB; only two Northern Ireland Championship fixtures meet tier-1/2 senior-men scope.

## Shared FootyNomad parser and view-scope fixes — 2026-11-17
Commit 269e85f78b0d7a608fd6d1a1c4c339d646c663a7 adds shared country-safe parser helper used by both automatic moneyball-free-feed and authenticated footynomad-sync; tests cover missing current league group and no cross-country inheritance. Deployed Supabase v45/v90; auto feed HTTP 200 returned two correct Northern Ireland Championship fixtures, updated 2. Commit 6ec923fc adds SQL migration filtering prediction/results read RPCs to canonical European senior-men tier 1/2 scope without deleting legacy data; production RPC tests show zero ineligible rows. CI and Cloudflare MAIN deploys passed. 17 Nov DB snapshot 99 FootyNomad rows, exactly 2 eligible. Authenticated v90 sync still requires end-to-end run from user's session; issue #77 remains open.


## Settlement-history scope fix — 2026-11-17
Migration `20261117111000_filter_history_page_to_european_top_two.sql` applied; `moneyball_history_page` now filters to European senior-men domestic tier 1/2, preserving all underlying records. Auth-context regression: 0 ineligible rows, 80 done eligible history records, 0 pending settlement queue. This aligns history with the already filtered prediction/results/dashboard/statistics/match views.


## Official European source audit — 2026-11-17
Source-discovery coverage now 53/55 UEFA associations after verifying current official 2026/27 fixture/competition sources for 16 additional associations. Detailed sources, limitations and alias coverage: docs/EUROPEAN_SOURCE_AUDIT_2026-11-17.md. Belarus remains the only association with a domestic league lacking a verified current public fixture source; Liechtenstein has no national league. MONEYBALL aliases updated across domain, both Edge Functions and SQL. Supabase Edge Functions v50/v97. 53/55 is not a claim of automated importer coverage; no official-site scraping adapters are enabled yet.


## Belarus correction — 2026-11-17
FootyNomad's 21 Nov 2026 page contains Belarus Premier League (8) and 1. Division (9 raw). Production footynomad-sync v97 returned 8 + 6 after reserve exclusion. Live GET returned 301 fixtures / 43 countries; all 301 pass SQL eligibility. Coverage corrected to 54/55; Liechtenstein has no national league. Authenticated DB import still pending.


## 2026-11-18 — Production MAIN audit continuation

- Repository/branch: `damianwalus3-jpg/moneyball-global`, `main` only. Latest audited HEAD: `18b6df92900c466b716d0be96eda1735528656ff` (`security: revoke client RPC access to coupon leg trigger`).
- Production app remains the single Cloudflare Worker: https://moneyball-global.damianwalus3.workers.dev/. No TEST deployment, Vercel, or Lovable was used.
- GitHub Moneyball CI run `44291149679`: SUCCESS. Cloudflare deploy run `44291149555`: SUCCESS. The preceding full CI run recorded 99/99 tests passing, Deno Edge checks, TypeScript and production build passing.
- Worker smoke: root page/title loads and exposes `league-scope-version=europe-m49-men-domestic-tier1-2-2026-11-18`; `/login` renders the login form; unauthenticated `/panel` returns `login_required`.
- Applied production Supabase migrations (database-assigned versions): `20261118105302 expand_european_scan_scope_to_women_reserves_and_uefa_nations_league`, immediately followed by `20261118105631 restore_strict_m49_mens_tier12_scope`; then `20261118105640 fix_provider_cache_rls_and_manual_scan_scope`; then `20261118110428 revoke_coupon_leg_guard_rpc_access`. The first scope-expansion migration was applied only to preserve the ordered migration chain and was immediately superseded by the strict M49 men's tier 1/2 migration; no scan or candidate generation was run between them, and no historical rows were deleted.
- Active MAIN Edge Functions: `moneyball-predict v251`, `moneyball-public-sources v66`, `moneyball-results-sync v73`, `moneyball-movi-odds-sync v7`, `footynomad-sync v107`.
- 18 Nov 08:00 scheduled import ran on predictor v250/public-sources v66: `ok=true`, `feed_rows=30`, `public_rows=0`, `eligible_rows=30` (old pre-v251 import filter), `inserted=8`, `skipped_existing=22`, `deduplicated_candidates=0`, `source_counts={FootyNomad:30}`, `feed_error=null`, `public_source_error=null`. Scan state completed with no lease/error, 30 fixtures processed, next scheduled scan at 14:00 UTC / 15:00 Brussels. Do not run a manual scan or bypass cooldown.
- Strict post-migration data audit for 18 Nov Brussels date: raw fixture feed 31, eligible 1; raw `matches` 114, eligible 1, duplicate Brussels-date/team pairs 0. Latest global feed-cache run reported 30 raw fixtures, of which only 1 is in the strict application scope. The separate legacy `scan_runs` record is PARTIAL with 55 raw matches, only 1 eligible; its all-tier/women/reserve/UEFA output and 0 EUR TEST paper coupon are historical/out-of-scope, preserved and not used as candidates.
- The one eligible fixture is Bosnia 1st League RS, FK Romanija Pale vs Kozara Gradiška (18 Nov, 13:00 Brussels). It has 12 separate predictions: 1 1X2, 3 Double Chance and 8 GOALS. All are ODRZUCONY; model source is PARTIAL_VERIFIED_HISTORY, coverage 75, ten historical matches for each team, no market odds, no real xG, and no fresh bookmaker quote. No baseline-only prediction was qualified and no pick was selected.
- 18 Nov provider odds rows: 0; manual odds snapshots: 0. MoviOdds health reports `key_configured=false`; the deployed v7 code returns skipped before any provider request when the key is absent. No POST/provider request was triggered by this audit.
- Coupon/finance snapshot: 10 historical coupons, 25 legs, 9 bankroll transactions. Preserve all historical TEST and EUR 5 records. Current ledger: deposit EUR 91.60, stakes EUR 23.00, returns EUR 15.68, balance EUR 84.28; 0 balance-after mismatches and 0 duplicate stake/return groups. `coupon_legs.match_id` is NOT NULL and unique on `(coupon_id,match_id)`; zero null match IDs, duplicate coupon/match groups or duplicate leg numbers.
- UI changes: the 3-leg coupon generator offers MEGA/EXTRA only; MAIN single remains a separate one-leg flow; new TEST creation is blocked in UI, save helper and database. Added per-coupon Szczegóły dialog with model rationale, source, team form, coverage, odds source/bookmaker/time/URL, xG flags, result and finance details.
- Security: revoked EXECUTE on trigger-only `moneyball_guard_coupon_leg_scope()` from PUBLIC/anon/authenticated; service_role retains execute. The trigger remains attached and the rollback-only privilege regression passed. Provider-cache RLS policies now use scalar `(select auth.uid())`; the previous auth_rls_initplan performance warning disappeared.
- Remaining: verify the 18 Nov 15:00 scheduled predictor run uses v251/v66 with `public_source_error=null` and no HTTP 401; authenticated browser E2E for saving/settling MAIN single and 3-leg AKO remains outstanding. Do not mark the entire project complete.

## D1 password authentication — merged and deployed 2026-12-16
`docs/D1_PASSWORD_AUTH_CHECKPOINT_2026-12-16.md` records the PBKDF2-SHA256 password login release (PR #99, main commit `cc6b2a7`). Main CI `49846790755` and Cloudflare deploy `49846790903` passed; live health confirms all four D1 databases ready and migrations 7/7. Android first-activation/password-only sign-in smoke test is still pending. Production D1 health also reports `API_FOOTBALL_KEY` not configured and `production_cutover=false` / `user_data_migrated=false`.


## D1 coupon save idempotency — merged and deployed 2026-12-16
PR #100 merged to main as `ef7a7e7e772dd773e24bb74efeef060c3edbd4b7`. The client now keeps one stable idempotency key per generated coupon preview, reusing it for retries after ambiguous network failures so one click/operation cannot create duplicate coupon and EUR 5 bankroll stake entries. Regression test added. PR CI `49864879727`, main CI `49865117465` and Cloudflare deploy `49865117450` all SUCCESS. Deployed Worker version `41936eb3-0295-4eb9-9b6e-903470a8a731`; live health confirms all 4 D1 DBs ready, 7/7 migrations, no missing tables. The API-Football key remains unconfigured, and D1 production cutover/data migration and Android authenticated end-to-end verification remain incomplete. See `docs/D1_BACKEND_RESCUE_CHECKPOINT_2026-12-16.md`.

## API-Football odds import integration fix — 2026-12-16
See `docs/API_FOOTBALL_IMPORT_FIX_CHECKPOINT_2026-12-16.md` before further API-Football work. Scan 16 Dec showed `provider_error` and zero fresh Belgian quotes. User confirmed the paid `API_FOOTBALL_KEY` production secret is configured. Source review found an explicit unsupported `Accept: application/json` header; API-Football docs specify only `x-apisports-key` is accepted. A fix removes the extra header, probes `/status` for plan and quota (without exposing account identity), classifies provider errors, and reports odds matching/bookmaker diagnostics. Current branch: `fix/api-football-header-and-diagnostics-20261216`. Tests/CI/deploy are pending until their actual results are confirmed. Do not retry the paid scan before deployment. No D1 migrations/data changes.

## Final deployment verification — 2026-12-16 18:12 Europe/Brussels

- PR #101 was merged into `main` using squash merge.
- Final production commit: `2c8c166575248c4b91583e187cecdf522610d261`.
- Moneyball CI push run `49868269920`: SUCCESS (tests, TypeScript, build and Wrangler dry-run).
- Cloudflare deploy run `49868269789`: SUCCESS. The Cloudflare deploy job completed both `Deploy to Cloudflare Workers` and `Verify all four production D1 databases and seven migrations` successfully.
- Live production health endpoint rechecked after deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds databases all ready, each 7/7 migrations, no missing tables.
- No D1 migrations or user-data changes were part of this fix.
- The new API-Football diagnostics are deployed. **Authenticated end-to-end odds import is still not verified** because the scan endpoint requires the user's existing signed-in session and cannot be safely called anonymously. Do not ask for password or API key. The next step is exactly one user-initiated scan from the authenticated `/mecze` screen; the new report will show API status, plan, subscription and quota fields, provider fixture counts, matched fixtures, bookmaker counts, imported mapped quotes and a safe diagnostic code.
- Do not claim that the original `provider_error` is resolved at provider runtime until this authenticated scan returns `checked`/a diagnostic and fresh Belgian quote count is inspected. If the code is `RATE_LIMIT` and mentions firewall/shared IP, investigate fixed egress/provider relay; do not loop paid scans.

## Follow-up quota-header correction — 2026-12-16

- PR #102 merged to `main`; commit: `6915714e287bb4c8e8f1fd9e00511c9fafe0d3a2`.
- Corrected the per-minute remaining quota header reader to use API-FOOTBALL's documented `X-RateLimit-Remaining` response header; added unit coverage for numeric, zero, absent and invalid values.
- Moneyball CI run `49870324221`: SUCCESS. Tests, TypeScript, build and Wrangler dry-run all passed.
- Cloudflare deploy workflow run `49870324259`: SUCCESS, including deploy and all-four-D1/seven-migration health verification.
- Fresh live health after this deployment: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `schema_ready=true`; main, predictions_a, predictions_b and odds all ready, 7/7 migrations, zero missing tables.
- GitHub also received a separate failed `Workers Builds: moneyball-global` check (Cloudflare build ID `898fc6c0-5390-412a-8643-a7ec70b222b9`). Its GitHub summary contains only the dashboard link, no reason or annotations. This is distinct from the successful Nitro/Wrangler deploy workflow and the live health endpoint, both of which succeeded. Investigate the Cloudflare dashboard build separately when authenticated access is available; do not describe the live Worker as unavailable.
- Still pending: one authenticated user-initiated scan from `/mecze` to validate API-Football at runtime. Inspect its new diagnostic code, account/plan and quota, provider fixture counts, matched fixtures, bookmakers and mapped quotes. Never request the API key or password in chat. Do not retry repeatedly.
- Provider documentation warns that shared serverless outbound IPs, including Cloudflare Workers, can trigger IP/firewall throttling even when the API key still has quota. If the scan diagnoses `RATE_LIMIT`/firewall, assess a fixed-egress relay rather than repeatedly retrying from Workers.

## Authenticated production scan diagnosis and dedicated-egress relay — 2026-12-16 19:24 Europe/Brussels

- User ran exactly one authenticated production scan and shared the UI report.
- Result: 2 fixtures, 6 predictions, 0 approved, 6 rejected, 0 fresh odds; API-Football diagnostic `RATE_LIMIT`.
- API-Football account diagnostic from the same scan: plan `Pro`, subscription active `true`, daily requests remaining `7497`. This confirms the daily key quota was not exhausted; provider firewall/per-minute/shared-source-IP protection is the likely issue.
- API-SPORTS official guidance says network protection also considers the outbound IP and explicitly warns that shared serverless egress (including Cloudflare Workers) can trigger firewall/rate-limit responses despite remaining per-key daily quota. A dedicated static egress IP is the appropriate next path. Sources: https://www.api-football.com/news/post/how-ratelimit-works and https://www.api-football.com/news/post/avoid-rate-limit-and-suspension-issues-with-shared-ips
- PR #105 merged to main as `1e872eba23950e7cb5d5afedb93c856304ba81a7`. It adds optional Worker transport via `API_FOOTBALL_PROXY_URL` + `API_FOOTBALL_PROXY_TOKEN`, a restricted Node relay at `services/api-football-egress`, tests, Dockerfile and Cloud Run/VPC/Cloud NAT deployment guide. In proxy mode the API key is stored on the relay as Secret Manager secret `API_FOOTBALL_KEY`; relay bearer secret is `MONEYBALL_EGRESS_TOKEN`. The Worker key remains in place for direct-mode rollback.
- Relay endpoints are only GET `/v1/status` and GET `/v1/odds`, strict query allowlist, bearer auth, constant-time comparison, bounded request rate, no credential/header/query logging, and only documented quota headers forwarded.
- PR CI run `49873737778`: SUCCESS; 168 tests passed, relay Node syntax check, TypeScript, build and Wrangler dry-run all passed.
- Main CI run `49873981004`: SUCCESS. Production deploy run `49873981148`: SUCCESS, including verification of all four D1 databases and seven migrations.
- Live production health after deploy: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, `api_football_transport=direct`, all four D1 DBs ready 7/7 migrations, no missing tables. The relay is intentionally **not activated** until a static-egress host is provisioned and the user accepts its ongoing cost.
- Do not trigger another odds scan in direct mode; it is expected to encounter the same RATE_LIMIT diagnosis. Next step is to provision the relay on a dedicated static egress IP. Google Cloud Run with Direct VPC egress + Cloud NAT is documented. Public NAT + one in-use external IPv4 has a published baseline of `$0.0014/hour per assigned instance + $0.005/hour per external IP + $0.045/GiB processed`, before Cloud Run compute and internet egress; actual bill depends on instances and traffic. Source: https://cloud.google.com/nat/pricing. Obtain explicit budget approval before creating billable resources.
- Once provisioned, set Worker production secrets `API_FOOTBALL_PROXY_URL` (HTTPS Cloud Run origin) and `API_FOOTBALL_PROXY_TOKEN` (same value as relay `MONEYBALL_EGRESS_TOKEN`). Then run one authenticated scan and confirm API response and fresh Belgian quote counts.

## Zero-cost browser-direct API-Football transport — 2026-12-16

- User requires an easy/free solution: no Termux, no CLI commands, no extra paid hosting, no new app/tunnel/VM.
- Root diagnosis remains: 16 Dec scan on Cloudflare Worker saw `RATE_LIMIT` with API-Football Pro active and 7,497 daily requests remaining. API-SPORTS says shared serverless egress IPs (explicitly including Cloudflare Workers, Render, Railway, Vercel, etc.) can trigger network/firewall protection independently of the per-key daily quota. Official guidance: https://www.api-football.com/news/post/avoid-rate-limit-and-suspension-issues-with-shared-ips and https://www.api-football.com/news/post/how-ratelimit-works
- Simpler zero-infrastructure approach implemented in PR #107: make the API-Football `/odds` request directly from the signed-in user's browser (Android Chrome) using the user's own home/mobile ISP connection; then POST only the returned odds data to the existing authenticated D1 scan endpoint. API-Football has been tested by cors.dev in Oct 2026 with browser CORS enabled for requests carrying `x-apisports-key`: https://cors.dev/guides/free-football-api
- The API key is stored in this browser's origin-scoped localStorage under `moneyball.apiFootball.browserKey.v1`; it is never included in the POST body to Moneyball, is never stored in D1, and is never logged. The UI provides a password input and save/remove buttons. User needs to paste their existing Pro key once into this field on their own phone; do not ask them to share the key in chat. Warn users not to save on a shared/public device because localStorage is accessible to scripts running on the same origin.
- Browser scan performs one `GET /odds?date=...&timezone=Europe/Brussels&page=1` and follows provider pagination up to 10 pages, with only `x-apisports-key` header, CORS mode, no cookies. It sends filtered API response fixture data to D1; the secret itself is not sent to Moneyball. No `/status` request is made during scan to minimize provider calls; status is inferred by success of the odds endpoint.
- The existing backend continues to enforce fixture name/kickoff matching, six-hour freshness, Belgian bookmakers (Bwin/Unibet/Ladbrokes/Circus/betFIRST), supported markets, model coverage, probability threshold, EV +3%, and €5 stake. No D1 migrations or production secret changes.
- PR #107 merged; production commit `58a8a2075dc5c2b32f61e34eee97cc1b05de799c`. CI run `49879754851`: SUCCESS; 175 tests passed, TypeScript, build, Wrangler dry-run all passed. Cloudflare deploy job in same run succeeded and verified four D1 databases, each 7/7 migrations, no missing tables. The separate Cloudflare Workers Builds check may still independently report pending/failure; Wrangler production deploy succeeded.
- Live production health after deploy: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, schema ready, all four D1 DBs 7/7 migrations, no missing tables. The backend still reports Worker fallback transport `direct`; scan result now reports `api_football_transport=browser` when using the new default.
- **Not yet proven end-to-end:** user has not yet saved the API key in the new browser-local field and run one scan after deployment. The next user action is open `/mecze`, paste the existing API-Football Pro key into the local key field, save it, and run exactly one scan. Do not retry repeatedly. If provider responds with RATE_LIMIT from the user's ISP/mobile IP too, inspect the diagnostic; only then consider Oracle Always Free relay as fallback. No Termux/commands are required for the browser-direct path.

## Provider fixture matching repair — 2026-12-16 20:xx Europe/Brussels

### User evidence
- User shared the scan report: API-Football browser request succeeded and returned 100 odds fixture records, but 0 matched FootyNomad's 3 matches. Fresh odds remained 0, 9 predictions were rejected. Example FootyNomad fixture shown: `Loznica — Metalac GM` (already finished at 17:00).
- This confirmed the browser-direct transport itself was working; remaining issue was fixture crosswalk and the scan including started/finished matches.

### Repair deployed
- PR #108 merged; production commit `61f9df2d2841843a543a3498df24c8c8050ef137`.
- Added `server/utils/api-football-team-matching.ts` with conservative cross-provider team matching:
  - normalize accents/diacritics;
  - strip club prefixes FK/OFK/NK/FC/CF/SC/AC/AFC/Club;
  - transliterate Serbian Cyrillic to Latin;
  - handle initials such as `Metalac GM` ↔ `Metalac Gornji Milanovac`;
  - avoid generic-only false matches such as Manchester City vs Leicester City and United vs Manchester United;
  - require ordered home+away pair, within the existing 4-hour kickoff tolerance; choose nearest kickoff.
- Odds matching now counts teams independently of kickoff and separates team-name matches from kickoff-time mismatches. If still unmatched, report lists up to five sample provider team pairs. Scan diagnostics include team-name count, time mismatch count, started/finished fixture count, provider count, matched count, bookmaker count and mapped quote count.
- FootyNomad scan now creates new predictions only for future fixtures whose status is `scheduled`; live, finished, postponed and cancelled matches are not given new pre-match predictions. Existing rows/history are not deleted.
- CI Deno check reliability repaired: because the repo uses Bun's frozen lockfile, CI now uses Deno `--node-modules-dir=manual` and installs pinned `openai@4.52.5` with `bun add --no-save` to satisfy Supabase Edge Runtime type declarations without modifying package.json or bun.lock.
- Fixed a pre-existing TS error in `wyniki.tsx` by passing an empty variables object to the zero-input `useAction` mutation.

### Verification
- PR #108: merged.
- Validate CI run `49884578156`: SUCCESS; 182/182 Vitest tests passed, Supabase Edge function Deno type-check passed, TypeScript passed, build passed, Wrangler dry-run passed.
- Cloudflare deploy run `49884968752`: SUCCESS, including deploy and all four production D1 database checks (7/7 migrations each, no missing tables).
- Fresh live `/api/d1/health`: `ok=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`, schema ready, all four D1 databases ready with 7/7 migrations. No migration or existing data change was involved in this repair.

### Still pending — real provider scan
- Browser API success is already evidenced by user's 100 returned positions. However a post-fix scan has **not** yet been run; do not claim new quotes imported.
- User should not scan again if no upcoming games remain today. At next available day with future European fixtures, use the saved device-local key and run exactly one scan. Do not repeatedly consume the paid API quota.
- Success criteria: `matched_fixtures > 0`, `fresh_belgian_quotes > 0`, and inspect bookmaker + market coverage. If no fixture match remains, the report now exposes sample API team pairs and distinguishes team-name vs kickoff mismatch.
- Existing approval gates remain untouched: fresh confirmed Belgian quotes, Poisson coverage/probability, +3% EV, and fixed €5 coupon stake. No odds are fabricated and no gates are bypassed.


## 2026-12-16 — All-European scan and immutable odds deployed

- Current production main commit: 314f78e10f19eb9adbe418fadc376d4514b823a1.
- The feature now scans all eligible geographic-European domestic senior men's league tiers via direct browser API-Football fixtures, then retrieves paginated odds and matches them by provider fixture ID; safe team-name/kickoff matching is fallback only.
- Spain / Tercera Federación is recognized by the shared domestic-league predicate. The regression test is present.
- First confirmed, unsuspended prematch quote from Bwin, Unibet, Ladbrokes, Circus or betFIRST is frozen per match/market/selection; later scans reuse the same price. €5 fixed virtual stake; evidence/history, probability and EV +3% gates remain in force.
- API key remains in browser localStorage and never enters Moneyball POST payload or D1. Auto-scan runs on app opening once per Brussels day, not in the background.
- Moneyball CI run 49894746827: SUCCESS; 196/196 Vitest tests passed (28/28 files), geographic and all-tier scope tests, Deno Edge function type-check, TypeScript, build and Wrangler dry-run all passed.
- Cloudflare deploy run 49894746971: SUCCESS. Worker URL: https://moneyball-global.damianwalus3.workers.dev. Version ID: 7b538bfc-71e0-424a-9e04-f6810f241bfa. Post-deploy health: ok=true, auth_crypto_ready=true, api_football_key_configured=true, schema_ready=true. All four D1 databases ready with 7/7 migrations and no missing tables.
- This proves the Worker release and schema health, not an authenticated end-to-end bookmaker import. API health reports transport=direct as its server fallback; the actual scan should report browser transport when initiated from /mecze.
- D1 production cutover and user-data migration are still false. Do not claim that Supabase user data has been migrated or that D1 is the only source of truth.
- A follow-up audit found that the first implementation loaded existing matches only from today's date. A postponed API-Football match could therefore create a second internal match row after a date change, splitting its prediction history and odds lock. The follow-up branch fix/rescheduled-fixture-stable-id-20261216 widens lookup to existing API-Football match identities across dates and preserves the stable provider ID.
- The next acceptance check is one user-initiated scan from the authenticated Android /mecze screen on a day with upcoming eligible fixtures; inspect matched fixtures, exact ID matches, approved Belgian bookmakers, mapped quotes and fresh confirmed prices. Never ask the user to paste the key into chat or repeat the paid scan unnecessarily.

## Final follow-up — PR #113 merged and deployed (2026-12-16)

- Follow-up PR #113 is merged as `42845f91a095c629ac0748de4ae23a0234e9feec`. The API-Football match lookup now finds the same source + stable fixture ID across Brussels calendar dates, so rescheduled fixtures update the prior row and retain their predictions/locked price.
- Latest production main docs checkpoint commit: `84ae31154487f66dcedfd5b340a2855e5fedb434`; detailed current checkpoint: `docs/MONEYBALL_EUROPEAN_SCAN_ODDS_LOCK_CHECKPOINT_2026-12-16.md`.
- Post-merge Moneyball CI run `49895636725`: SUCCESS; 199/199 tests across 29/29 Vitest files; Deno scope/type checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge Cloudflare deploy run `49895636305`: SUCCESS; production Worker version `17953b73-840c-40b6-8179-707045f8834a` live at https://moneyball-global.damianwalus3.workers.dev.
- Deployment health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, API-Football key configured. Main, predictions_a, predictions_b and odds D1 databases each ready with 7/7 migrations and no missing tables.
- This does not prove a live user-authenticated bookmaker scan. `production_cutover=false` and `user_data_migrated=false` remain unchanged. Next operational proof is one scan from the authenticated Android `/mecze` page using the API key already saved locally; record exact fixture matches and confirmed Belgian quotes. Never request the key in chat.

## Final deployment update — 2026-12-16 20:22 Europe/Brussels

- Current production main commit: 42845f91a095c629ac0748de4ae23a0234e9feec.
- PR #110 (full European daily scan + first-confirmed odds lock) merged as 314f78e10f19eb9adbe418fadc376d4514b823a1; its CI completed with all 196 tests, Deno shared-scope/Edge Function checks, TypeScript, build and Wrangler dry-run passing. Deploy run 49894746971 succeeded.
- PR #114 merged as 7edef6b6ed91980f973ca162f86a1ac751830c60. It fixes the same-day auto-scan version gate: when today's existing record is still from legacy FootyNomad + D1 Poisson, opening /mecze triggers the new API-Football Europe + D1 Poisson scan once. The new source is then recognized and not automatically repeated again that day. It has passing CI (run 49895403173).
- Follow-up commit 42845f91a095c629ac0748de4ae23a0234e9feec widens the existing match lookup so API-Football fixture rows are considered even when their previous Brussels kickoff_date is different. A postponed/rescheduled fixture with the same stable API fixture ID therefore updates its original row rather than creating a duplicate and splitting history/locked odds. It also updates README and the European scan checkpoint.
- Latest main CI run 49895636725: SUCCESS. Latest Cloudflare deployment run 49895636305: SUCCESS, including verification of all four production D1 databases, each 7/7 migrations, no missing tables.
- Live production /api/d1/health: ok=true, auth_crypto_ready=true, api_football_key_configured=true, schema ready, all four databases ready 7/7 migrations, no missing tables. The API key remains in browser localStorage and is not sent to Moneyball/D1. Health reports api_football_transport=direct only for Worker fallback; the actual scan initiated in Android browser reports browser.
- No D1 migrations, destructive data changes, paid services or new infrastructure were introduced. D1 still reports production_cutover=false and user_data_migrated=false.
- Production acceptance is still pending: the user has not yet run the new full-European scan after this release. The previous same-day scan was legacy FootyNomad, so after reloading the authenticated /mecze page with the already-saved local key, the version gate now triggers one new full API-Football scan for the Brussels day. Verify api_football_fixture_source=API-Football, api_football_transport=browser, eligible fixture count, odds pages, exact ID matches, Belgian bookmaker coverage and fresh quotes. Do not claim bookmaker end-to-end success until fresh confirmed quotes are actually imported.


## 2026-12-16 — PR #115: fixture coverage and coupon display

- PR #115: https://github.com/damianwalus3-jpg/moneyball-global/pull/115 — merged as `0e775a9e9ffb56bde06ca702d8e954139cd3a2f9`.
- Why the user saw only 4 matches: API-Football already identifies a competition's format via `league.type`, but the app also required a hand-maintained keyword in the local competition name. That second allowlist could reject legitimate lower-tier senior men's leagues with less familiar/local names. The new API-specific gate accepts `league.type=League` within the established geographic UN M49 Europe country set, while keeping explicit exclusions for cups, international/friendly competitions, women's, youth, reserve/B teams and non-European countries. The stricter name-based helper remains for non-API sources; OpenMatchday tiers remain separately constrained.
- The scan report now separates raw provider fixture count (`api_football_fixtures_total`), the number that pass the European league filter (`api_football_fixtures_eligible`), and the derived excluded count. This is the diagnostic needed to determine whether a future low fixture count comes from the API response or from our filter. Do not promise a specific match count without a real scan.
- Coupon preview and history now render each event separately, with match, selected outcome, model probability, leg odds, and a locked-price/bookmaker label when recorded. Summary shows €5 stake, combined odds and gross return; net profit is shown when calculable.
- Coupon display uses immutable stored coupon odds/return first. If those are unavailable it derives totals only from a complete set of real leg prices. Missing prices remain unavailable (`—`) and are not represented as artificial `0.00` values. Historical zero stake remains as stored and is not rewritten.
- Added `src/lib/coupon-display.ts` and regression tests for missing prices, full three-leg calculations, stored immutable odds and incomplete legs.
- PR #115 exact-head CI run `49901116742`: SUCCESS. Vitest: 203/203 tests across 30/30 files. Deno geographic/all-tier scope and Edge Function checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge main CI run `49901346354`: SUCCESS. Vitest 203/203, 30/30 files; Deno tests/checks, TypeScript, build and Wrangler dry-run all passed.
- Post-merge Cloudflare deployment run `49901346405`: SUCCESS. Worker version `e9f97cac-1a8c-41ae-8764-d806c74c8215` is live at https://moneyball-global.damianwalus3.workers.dev. Health returned `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, `api_football_key_configured=true`; all four D1 databases were ready with 7/7 migrations and no missing tables.
- The unrelated Vercel free-deployment-cap failure is not a production failure; the product deploys on Cloudflare. Do not use Vercel as a production target.
- Remaining operational proof: the user still needs one fresh manual scan from Android `/mecze` after reloading the newly deployed app. The report should show raw API fixtures, accepted Europe fixtures, excluded fixtures, odds page coverage, exact fixture-ID matches, Belgian bookmaker coverage and fresh quotes. Do not ask for the API key in chat. The saved browser-local key remains on the device. If a scan cooldown is active, wait for the cooldown rather than repeatedly consuming API quota.
- Production commit: `0e775a9e9ffb56bde06ca702d8e954139cd3a2f9`; Worker version: `e9f97cac-1a8c-41ae-8764-d806c74c8215`.

## Current verified status — 2026-12-17 22:28 Europe/Brussels

This section supersedes older progress statements and checkpoint numbers earlier in this file.

- Current main at checkpoint: `e4cff0c5565b1ade2783c9dde0a6686f419f3bf3`; current CI `50172902117` and Cloudflare deploy `50172902090` are running for this head. Do not treat deployment as finished until both reach SUCCESS.
- PR #207 merged and deployed: `e1bf41439ed134e27acbae40bf1b9dbf3900fb05`. Predictions live view and manual prediction CRUD now use D1.
- PR #209 merged and deployed: `60f9f5e28beff38ee66c5fbd812e540bc6eee93a`. Settings, D1 health, JSON backup/restore and CSV import/export now use D1; legacy `/setup` redirects to D1 login.
- PR #210 merged as `507aced1c4f03a8f375d81aa68973f25c250ab1d`. It matches D1 export pagination to SQLite binary ID order and clarifies health/cutover status. CI is green on the PR head; post-merge deployment is superseded by current `e4cff0c` run.
- Provider-odds archive migration: **219,022 / 219,022 (100%)**, run `50171981672` SUCCESS. Final batch imported exactly 19,022 remaining records; all 77 ID groups matched source, `PRAGMA foreign_key_check` returned zero violations, status marker `provider_status=complete`, final cursor `fffff8c7-9dd7-415f-8479-abea1b93e7bd`. Do not rerun this import.
- Four production D1 databases were last independently verified on deploy `50172098874`: all ready, 9/9 migrations, no missing tables. The current `e4cff0c` deploy must finish before calling that commit the latest deployed version.
- Critical boundary remains: D1 health explicitly returns `production_cutover=false` and `user_data_migrated=false`. Provider odds archive is complete, but this does not prove complete owner-scoped operational data cutover or final app acceptance. Supabase remains intact as rollback.
- Current betting rules: probability strictly above 65%, EV at least +3%, fresh confirmed pre-match odds, and virtual €5 stake for new selected singles and generated coupons. MAIN one leg, MEGA three distinct matches, JACKPOT existing 2.80–3.00 optimizer. Never change historical stake/ledger entries.
- Remaining: wait for current CI/deploy, audit the last active-vs-dead Supabase imports, split browser UI preferences from old Supabase config module, perform signed-in Android E2E for D1 auth, browser API-Football scan, fresh Belgian bookmaker quotes, auto coupons, results/settlement, backup/restore, owner isolation, and rollback. Do not disable/delete Supabase until all these gates are verified.
- Exact detailed checkpoint: `docs/checkpoints/CP-D1-CUTOVER-2026-12-17-2227.md`.


## Kupony Tadzia — implementation checkpoint 2026-12-20
- New D1-only coupon type: `TADZIA`, displayed as **Kupony Tadzia**, with a dedicated daily idempotency namespace. It is separate in coupon history, dashboard and statistics; it is not folded into MAIN/MEGA/JACKPOT analytics.
- Strategy: at most one extra coupon per Europe/Brussels day, exactly three different fixtures, selected from the highest-probability eligible model picks after the normal MAIN/MEGA/JACKPOT groups reserve their matches. Each leg must remain a selected, evidence-backed forecast with P >65%, a fresh confirmed pre-match quote (maximum six hours old), and individual EV >= +5%. The D1 server enforces the stricter +5% requirement for every leg; the default +3% rule remains unchanged for existing coupon types.
- A TADZIA coupon is skipped when three additional unique fixtures are not available or any leg fails the server quote/EV checks. No forced fill, stale price, or weakened fallback. Fixed virtual stake EUR 5; no real-money betting.
- D1 write path is used. The legacy Supabase helper is explicitly guarded against writing TADZIA because the Supabase legacy coupon-leg trigger does not include that new type. No Supabase migration, D1 schema migration, historical-row rewrite or production DB write is part of this feature.
- Implementation branch: `feat/kupony-tadzia-daily-20261220`; PR #360 merged to main as `45ecae110afc0f48aa06f4c5bec3d0f24103a16f`. PR CI #2787 and post-merge CI #2788 passed. Cloudflare production deploy #1547 succeeded; Worker version `7975e5ab-23f4-4c40-a728-fefb9447e2f2` is live. Production health `ok=true`; all four D1 databases are ready with 16/16 migrations. Vercel free-quota failure is non-production and does not affect the Cloudflare release.
- Operational acceptance remains pending: user-authenticated Android `/mecze` check to confirm one generated TADZIA coupon if three extra eligible fixtures with fresh quotes and per-leg EV >=+5% exist; verify exactly 3 unique fixtures, €5 virtual stake, and separate Kupony/Dashboard/Statistics display. The app can reuse an existing completed same-day scan; no repeat paid scan should be run unnecessarily. Do not claim a TADZIA coupon exists or has improved hit rate until authenticated verification and settled results are observed.
- Evaluation: keep TADZIA hit rate, Brier, ROI and sample size separate. No claim of improved accuracy until a meaningful settled sample demonstrates it; this experimental strategy is not a guarantee of winning.


## D1 scan resource-window overload recovery — 2026-12-20
- Android scan error at 22:03: D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window; odds cursor showed 34/49. The exact error is a D1 CPU/memory resource-window rate limit. The repair addresses repeated scanner DML and non-indexed read hot paths; a single offending SQL statement was not isolated.
- PR #374 merged as 7e2305184c96979abe2c3337cad8ffc06fc2ac21; migration 0017 adds scan/query indexes, scanner writes are paced/batched, unchanged fixture updates are skipped, and archive/fresh-quote/current-match lookup paths are index-aware. Coupon/probability/EV/odds gates were not changed.
- Production CI run 50680809374 and deploy run 50680809370 SUCCESS. Worker version after PR #374: abf8abbc-3af1-4bab-a7c8-a4b1589c2772. Post-PR #375 main CI #50681126177 and deploy #50681126195 SUCCESS; latest Worker version c5c87cf7-8e21-406a-8703-a80438957cdf. All four D1 databases 17/17, no missing tables; live health ok=true, schema_ready=true; production archive EXPLAIN smoke passed.
- PR #375 merged as 945520fa9e5d3a6e508938986c0fabb96700c453; the D1 rescue workflow is now manual-only and serialized with production deploy. PR CI run 50680987822 SUCCESS. Post-merge main CI #50681126177 and deploy #50681126195 SUCCESS. An earlier diagnostic run failed only because it queried the old 16/16 Worker health just before deployment; the deployed Worker subsequently reported 17/17.
- Authenticated Android /mecze acceptance remains pending. Preserve local browser storage/key, reload the page, press Continue once, and inspect the new result. Previous cursor was 34/49. No claim that the overload is fully resolved until runtime scan succeeds.
- Automatic results sync partial / Highlightly blocked are separate provider/result issues; D1 production_cutover=false remains. No hit-rate or profitability improvement is claimed.
- Detailed checkpoint: docs/checkpoints/CP_D1_SCAN_RESOURCE_BUDGET_2026-12-20.md.


## D1 scanner overload — current production state (2026-12-21)

- PR #374 (paced D1 batches + hot-path indexes, migration 0017) and PR #375 (serialize rescue diagnostics) are merged.
- Latest main commit checked: `4c73fad5ff6cee05920b1558e82bc4e8e3ade6db`; CI #50796758530 SUCCESS; Cloudflare deploy #50796758489 SUCCESS; Worker `baf1b985-d995-43df-8375-4669131e4819`.
- Live health: all four D1 databases 17/17, no missing tables. `production_cutover=false` remains.
- Runtime acceptance is pending: user has not yet provided an authenticated Android `/mecze` continuation result after the D1 fix. Previous cursor was 34/49. Preserve browser storage/key and press Continue once only; inspect the returned status before any retry.
- Detailed record: `docs/checkpoints/CP_D1_SCAN_RESOURCE_BUDGET_2026-12-20.md`.


## API-Football fixture-ID odds fallback — current release (2026-12-21)

- PR #388 merged as da7b5e8f81b317fbf578dff3fbcd6d469464ae1f; PR CI #50810777254, main CI #50811169391 and Cloudflare deploy #50811169272 all SUCCESS.
- Production Worker version 393fb220-ec99-4727-a4d5-547ec87cf2f6; live health 17/17 across main, predictions_a, predictions_b and odds, zero missing tables.
- New fallback probes eligible missing/stale fixture IDs after full date pagination, max five per scan, three-hour cooldown, quota headroom; six-hour quote freshness unchanged.
- User's first post-D1-fix Android scan completed without D1 overload but returned zero fresh bookmaker prices. Targeted lookup added by PR #388 has not yet been verified by a subsequent Android scan.
- Detailed release checkpoint: docs/checkpoints/CP_API_FOOTBALL_FIXTURE_ODDS_FALLBACK_2026-12-21.md.


## 2026-12-21 — pełny przebieg dziennej analizy meczów (single-pass)

- PR #390 scalony do `main` jako `31cfc64d763c873b7370f3a5482174749f6c1328`.
- Zmieniono limit stron kursów na jedno uruchomienie z 5 do istniejącego bezpiecznego maksimum 100. Skan wykonuje strony sekwencyjnie; nadal ogranicza liczbę wywołań do potwierdzonego limitu dziennego i minutowego API-Football oraz zachowuje odstęp 220 ms.
- Gdy limit jest niewystarczający albo wystąpi błąd dostawcy/połączenia, pozostaje kursor ostatniej poprawnie pobranej strony. Skan i generator kuponów nie mogą wtedy udawać kompletności.
- Backendowy procesor nadal analizuje wszystkie kanoniczne mecze z wystarczającą historią w jednym przebiegu, używając danych zweryfikowanych i archiwum europejskiego. Brak danych, historii lub świeżego kursu nie jest uzupełniany wartościami sztucznymi.
- Test regresyjny sprawdza pobranie wszystkich 7 stron przy wystarczającym limicie w jednym uruchomieniu, kolejność stron i usunięcie kursora po zakończeniu. Zachowano test limitowanego przebiegu i bezpiecznego wznowienia.
- PR CI #50812672773 i post-merge Moneyball CI #50813024725: SUCCESS. Pełny pakiet: 742 testy w 78 plikach, Deno checks, TypeScript, build, Cron handler i Wrangler dry-run.
- Cloudflare deploy #50813024712: SUCCESS. Worker version `d49f590f-acbd-45e0-99cf-163eeb6ef8e7` live at https://moneyball-global.damianwalus3.workers.dev.
- Produkcyjne health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, klucz API-Football skonfigurowany. Cztery bazy D1: main, predictions_a, predictions_b, odds — każda 17/17 migracji, brak brakujących tabel. Pipeline potwierdził też brak migracji do zastosowania.
- `production_cutover=false` pozostaje bez zmian; ten release nie kończy cutoveru Supabase i nie potwierdza pełnego uwierzytelnionego E2E na Androidzie.
- Nadal wymagany jest jeden skan Android /mecze po wdrożeniu, z zachowaniem lokalnego klucza i kursora. Należy potwierdzić liczbę stron, kompletność historii, dostępność świeżych kursów i wynik automatycznej generacji. Nie wykonano skanu użytkownika ani dodatkowego płatnego wywołania API w ramach tego wdrożenia.
- Nie zmieniono modelu Poissona, kalibracji, progów P/EV, świeżości kursów, zasad bukmacherów, struktur kuponów MAIN/MEGA/JACKPOT/TADZIA, stawek, bankrolla ani istniejących zapisów.
- Nie deklaruje się wzrostu skuteczności kuponów — potrzebna jest późniejsza walidacja na rozliczonych kuponach.



## 2026-12-21 — complete single-pass scan + detailed match cards deployed

- **Single-pass scan:** PR #390 merged to main as `31cfc64d763c873b7370f3a5482174749f6c1328`. Replaced the artificial five-page odds limit with the existing hard ceiling of 100 pages per user-triggered scan. All available pages are now fetched sequentially in one invocation when confirmed API-Football per-minute/daily quota allows it; 220 ms pacing remains. Real provider limit/errors preserve the cursor and mark the scan partial; no false complete state.
- **Detailed analysis cards:** PR #391 merged to main as `b79faabceb21f8c0b0cd6a9e7b775c6cae53f668`. Each fixture card now presents a single home/away team-analysis panel with form over up to 10 previous matches, total/home/away history counts, average goals for/against, and an expandable list of the exact last five results with date, opponent, venue and team-perspective score. xG is shown only when the saved historic row contains valid xG; missing xG remains n/d. The summary appears once per match card rather than repeating for each market.
- The recent-five display reads the existing pre-kickoff `home_form.last5` / `away_form.last5` snapshot. It makes no new provider calls and does not change model calculations or input history. Invalid or incomplete rows are omitted; W/D/L is derived from the verified score.
- PR #391 CI #50814141812: SUCCESS; **745 tests across 79 files**; Deno checks, TypeScript, build, generated scheduled-handler validation and Wrangler Worker dry-run all passed.
- Post-merge main CI #50814385918: SUCCESS. Cloudflare production deploy #50814386198: SUCCESS. Live Worker version: `9b17be29-760b-4686-adb2-b939ef2de054` at https://moneyball-global.damianwalus3.workers.dev.
- Production health: `ok=true`, `schema_ready=true`, `auth_crypto_ready=true`, API-Football key configured. All four D1 databases (main, predictions_a, predictions_b, odds) ready at 17/17 migrations with no missing tables. The release needed no new D1 migrations.
- The first post-release authenticated Android `/mecze` scan remains required to validate the actual daily response, final odds page count, complete history status, fresh bookmaker quotes and generated coupon report. The API key remains on the user's device; this deployment did not trigger a user scan or additional paid API calls.
- `production_cutover=false` remains. Supabase is still preserved as rollback; this release does not claim decommission/cutover.
- No changes to Poisson parameters, model probabilities, market calibration, P/EV thresholds, odds freshness, bookmaker locking, coupon structures, stakes, bankroll or historical records. No hit-rate or profitability improvement is claimed until future coupons settle and are measured.


## 2026-12-21 — complete single-pass match analysis report deployed

- Canonical release checkpoint: `docs/checkpoints/CP_COMPLETE_SINGLE_PASS_MATCH_ANALYSIS_2026-12-21.md`.
- PR #392 merged to `main` as `1118bd52057f3bbc5f1477462d8ec900f3f40463`.
- The release combines full quota-aware odds pagination in one user-triggered scan (from PR #390), one consolidated match card with exact last-five history (from PR #391), and a first-failed-gate rejection breakdown plus extended pre-kickoff team/model metrics.
- A match card shows expected goals, model method/coverage, team form, total/home/away averages, history source counts, valid xG sample only when available, and exact last five prior results.
- New market rejection breakdown distinguishes model not calculated, insufficient history, P <=65%, no fresh confirmed quote, and EV < +3%. Missing odds are not presented as model failure.
- Main CI run #50819237880 SUCCESS; 759 tests / 80 test files; Deno/Edge checks, TypeScript, production build, scheduled handler, Wrangler dry-run all passed.
- Cloudflare deploy #50819237951 SUCCESS; Worker version `d9a7d5e4-fe9f-49c9-9a4f-55efdb8c61a0`. Production health `ok=true`, schema/auth readiness true; main, predictions_a, predictions_b and odds each ready at 17/17 migrations, no missing tables.
- No new D1 migration, no extra API-Football scan/provider calls, and no match, coupon, settlement or bankroll records were changed by this release.
- The engine, 730-day Poisson, model probabilities/calibration, P/EV thresholds, quote freshness/locking, coupon structures, €5 virtual stake and historical finance remain unchanged. No hit-rate or profitability improvement is claimed.
- One authenticated Android `/mecze` scan after reload remains required for runtime acceptance of the full odds/history diagnostics and generated coupon report. Preserve the device-local API-Football key; do not request it in chat or repeat scans unnecessarily.
- `production_cutover=false` remains; Supabase is still retained as rollback source.
