export const D1_RESULT_PROVIDERS = [
  "API-Football",
  "FootyNomad",
  "ESPN",
  "FootballDataOrg",
  "Highlightly",
  "OpenLigaDB",
  "OpenMatchday",
  "SportScore",
] as const;

export const D1_PAUSED_RESULT_PROVIDERS = [
  {
    provider: "TheSportsDB",
    reason: "Free shared key repeatedly returned HTTP 429 from Cloudflare shared egress",
  },
] as const;
