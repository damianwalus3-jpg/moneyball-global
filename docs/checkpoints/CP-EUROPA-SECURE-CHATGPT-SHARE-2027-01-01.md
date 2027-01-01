# Checkpoint — secure temporary EUROPA report sharing with ChatGPT — 2027-01-01

## Delivery

- PR #906: https://github.com/damianwalus3-jpg/moneyball-global/pull/906
- PR merged to `main` as `9088e48086bd55c2c6ce2273a697cd82c26751d3`.
- PR CI run `53211334783`: SUCCESS. Test suite completed; all Deno, TypeScript, build, scheduled-handler, and Wrangler Worker checks passed.
- Post-merge Moneyball CI run `53211610161`: SUCCESS.
- Cloudflare production deploy run `53211610174`: SUCCESS.
- Deployed production Worker version: `6d2f5c14-6bf0-47ee-af83-846432f4162e`.
- No migration was required; existing `moneyball_import_state` is reused with the dedicated `assistant_share_v1:` namespace.
- Vercel preview remains subject to the free daily deployment cap; it is not the production target and did not block Cloudflare deployment.

## User flow

1. Open MONEYBALL on the Android phone and sign in as usual.
2. Open **Mecze → Europa → Dzisiaj**. The report button is shown in the page header as **Udostępnij raport ChatGPT**.
3. Tap once. The authenticated Worker creates a sanitized, read-only report link and the app copies it to the clipboard. If clipboard access is unavailable, the app opens a copy prompt.
4. Paste the link into the ChatGPT conversation that is reviewing MONEYBALL.
5. The assistant can read the report directly without needing the user's Moneyball login or browser-local API-Football key.

The link expires after 15 minutes. Treat it as a private bearer link: paste it only into the intended ChatGPT conversation; do not post or forward it elsewhere. The endpoint does not expose a mutation path.

## Privacy and security

- Creation route `POST /api/d1/assistant-share` requires the existing HttpOnly Moneyball session and validates same-origin requests.
- Only current-day EUROPA scan rows are eligible; GLOBAL scope and dates other than today are rejected.
- The report builder uses an explicit allowlist; it does not spread raw D1 records or arbitrary `data_coverage` keys.
- Allowed report data: fixture IDs/names/country/competition/kickoff/status, model version/market/selection/probability/verdict/rationale/rejection reason, and exact bookmaker quote evidence (provider/bookmaker, odds, market/selection, quote IDs, phase/suspension and capture/provider-poll/price timestamps).
- Explicitly excluded: API-Football key, browser localStorage, session cookie, user email/owner ID, coupons, coupon legs, bankroll, transactions and all arbitrary D1 fields.
- Public read route `GET /api/d1/assistant-share/:id?token=...` checks a high-entropy random token using its stored SHA-256 hash and constant-time comparison. It is read-only and does not issue a Moneyball session.
- Lifetime: 15 minutes. Create rate limit: 5 links per owner per 10 minutes. Expired records are cleaned after 24 hours or removed when an expired token is used.
- Responses use no-store/private cache control, no-referrer and noindex headers.
- Payload is limited to 200 KB, below Cloudflare D1's 2 MB maximum row size. The report marks when fixture/prediction lists or quote option lists are truncated.
- Regression tests assert that test API keys, session/cookie fields, email, bankroll amounts and coupon metadata do not leak into the report.

## Acceptance still required

- User must tap the new button in their authenticated Android browser and paste the resulting temporary link into the chat.
- This environment could not resolve/reach the custom `workers.dev` hostname for an unauthenticated synthetic URL probe, so an external live read of the public share endpoint is not claimed. Deployment and CI are confirmed; an actual generated link has not yet been issued.
- After the user shares a link, inspect its exact bookmaker names/timestamps, scan date/status, fixture/prediction coverage, and any omitted or truncated quote evidence. Do not request or accept the API key or session cookie.
- Whole-project completion percentage is unchanged.
