# Bwin Belgium odds provider cutover — 2026-12-17

## Confirmed diagnosis from the Android production screenshots

- API-Football subscription is Pro and active.
- Daily request counter is 24/7500, with 7,476 remaining.
- The API-Football bookmaker catalogue contains Bwin (ID 6), Unibet (ID 16) and Ladbrokes (ID 10).
- The actual event-level odds queries for all three operators returned zero events (one page each).
- The scan had four European fixtures and zero fresh target-bookmaker quotes.
- This is provider event coverage, not an exhausted API-Football quota and not the 40k/219k historical archive import.

## Provider choice

OddsPapi publicly lists the exact bookmaker slug `bwin.be` and documents access to Bwin Belgium odds through its v4 API:
- https://oddspapi.io/sportsbooks/bwin-be
- https://oddspapi.io/us/docs

The existing MONEYBALL repository already had an OddsPapi adapter in a Supabase Edge Function. The live Supabase function endpoint returned HTTP 402 on 2026-12-17, so this adapter was not usable from the current D1 scan. The D1 scan also did not call that old adapter; it continued to rely on API-Football odds.

The new D1 scan calls OddsPapi directly from the existing Cloudflare Worker. It uses:
1. `GET /v4/tournaments?sportId=10&language=en`
2. `GET /v4/markets?language=en`
3. `GET /v4/odds-by-tournaments?bookmaker=bwin.be&tournamentIds=...`

Important: the detailed OddsPapi v4 endpoint documentation for `/odds-by-tournaments` specifies the plural `bookmakers` parameter. The Cloudflare and Supabase adapters use `bookmakers=bwin.be`.

## Cloudflare secret setup required after merge

The API key must be stored as a Worker secret, not committed to GitHub and not pasted into ChatGPT.

1. Sign in to the Cloudflare dashboard.
2. Open **Workers & Pages** → **moneyball-global**.
3. Open **Settings** → **Variables and Secrets**.
4. Add a variable with type **Secret**:
   - Name: `ODDSPAPI_API_KEY`
   - Value: the API key created in the user's OddsPapi account.
5. Save/deploy the Worker if Cloudflare prompts for deployment.

OddsPapi currently advertises a free pre-match REST tier with 250 requests/month and Bwin BE coverage. This implementation uses three calls per scan. Two scans daily consume about 180 calls in a 30-day month, leaving a small buffer. Do not enable more frequent automatic polling until the real quota and provider response are verified.

## Quote safety

- Only exact `bwin.be` provider data is labeled **Bwin Belgium**.
- Fixtures must match home/away names, country and kickoff within four hours.
- Only future pre-match events are eligible.
- Bookmaker and market must be active; suspended markets and inactive outcomes are discarded.
- A real provider timestamp is mandatory and must be no older than six hours and not in the future.
- Supported mappings are 1X2, Double Chance, BTTS and Over/Under 1.5, 2.5 and 3.5.
- Unsupported markets are ignored; no synthetic, stale or manually inferred prices are created.
- The first confirmed quote is still frozen by the existing prediction lock. Later prices do not rewrite a locked prediction.

## Configuration diagnostics added — 2026-12-17

The follow-up diagnostic change exposes only the boolean `oddspapi_key_configured` from the public read-only Worker health endpoint; the secret itself is never returned. The authenticated `/mecze` scan reports `no_key` with `ODDSPAPI_KEY_NOT_CONFIGURED` and a Polish setup instruction when the Worker secret is absent. It distinguishes missing configuration from a configured provider returning no fresh quotes. This is diagnostic only and does not fabricate prices.

## Verification still required

After the Cloudflare secret is installed, run exactly one scan from the authenticated MONEYBALL phone app. The report must show:
- `odds_provider=OddsPapi`
- `odds_provider_status=imported` or an explicit provider diagnostic
- the provider fixture count and match count
- the count of fresh Bwin BE quotes saved
- the actual saved Bwin Belgium quote rows in the odds report

A green build or healthy D1 database is not proof that Bwin prices are available. Do not mark the odds integration complete until the authenticated production scan confirms actual fresh quotes.
