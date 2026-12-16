export interface ApiFootballTransportEnv {
  API_FOOTBALL_KEY?: string;
  API_FOOTBALL_EGRESS_URL?: string;
  API_FOOTBALL_EGRESS_TOKEN?: string;
}

export type ApiFootballTransportMode = "direct" | "dedicated_egress" | "not_configured" | "misconfigured";

export interface ApiFootballRequest {
  url: string;
  headers: Record<string, string>;
}

export function apiFootballTransportMode(env: ApiFootballTransportEnv): ApiFootballTransportMode {
  const rawUrl = env.API_FOOTBALL_EGRESS_URL?.trim() ?? "";
  const hasUrl = Boolean(rawUrl);
  const hasToken = Boolean(env.API_FOOTBALL_EGRESS_TOKEN?.trim());
  if (hasUrl || hasToken) {
    if (!hasUrl || !hasToken) return "misconfigured";
    try {
      const url = new URL(rawUrl);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return "misconfigured";
    } catch {
      return "misconfigured";
    }
    return "dedicated_egress";
  }
  return env.API_FOOTBALL_KEY?.trim() ? "direct" : "not_configured";
}

export function isApiFootballConfigured(env: ApiFootballTransportEnv): boolean {
  const mode = apiFootballTransportMode(env);
  return mode === "direct" || mode === "dedicated_egress";
}

/**
 * Builds a tightly scoped API request. When dedicated egress is configured,
 * the API key remains on the relay and is never sent by the Worker.
 */
export function buildApiFootballRequest(
  env: ApiFootballTransportEnv,
  apiPath: string,
): ApiFootballRequest | null {
  const mode = apiFootballTransportMode(env);
  if (mode === "direct") {
    return {
      url: "https://v3.football.api-sports.io" + apiPath,
      headers: { "x-apisports-key": env.API_FOOTBALL_KEY!.trim() },
    };
  }
  if (mode !== "dedicated_egress") return null;

  let base: URL;
  try {
    base = new URL(env.API_FOOTBALL_EGRESS_URL!.trim());
  } catch {
    return null;
  }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
    return null;
  }
  if (!apiPath.startsWith("/") || apiPath.startsWith("//")) return null;
  const upstreamPath = apiPath === "/status" || apiPath.startsWith("/odds?")
    ? apiPath
    : null;
  if (!upstreamPath) return null;
  return {
    url: base.origin + "/v1" + upstreamPath,
    headers: { authorization: "Bearer " + env.API_FOOTBALL_EGRESS_TOKEN!.trim() },
  };
}
