console.log("READ_ONLY_ESPN_ENDPOINT_AUDIT; no credentials; no writes");
const date = "20261217";
const probes = [
  ["catalog", "https://sports.core.api.espn.com/v2/sports/soccer/leagues?limit=1000"],
  ...["eng.1", "bel.1", "pol.1", "aze.1"].flatMap((league) => [
    ["site-api " + league, "https://site.api.espn.com/apis/site/v2/sports/soccer/" + league + "/scoreboard?dates=" + date],
    ["site-web-api " + league, "https://site.web.api.espn.com/apis/site/v2/sports/soccer/" + league + "/scoreboard?dates=" + date],
  ]),
];
for (const [label, url] of probes) {
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MoneyballESPNReadOnlyAudit/1.0)", "Accept": "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    const text = await response.text();
    console.log(JSON.stringify({ label, status: response.status, contentType: response.headers.get("content-type"), body: text.slice(0, 1000) }));
    if (label === "catalog" && response.ok) {
      try {
        const payload = JSON.parse(text);
        const refs = (payload.items ?? []).map((item) => item.$ref ?? "").filter(Boolean);
        console.log(JSON.stringify({ catalog_slugs: refs.map((ref) => ref.match(/\/leagues\/([^/?]+)/)?.[1]).filter(Boolean).filter((slug) => /^(bel|pol|aze|eng)\./.test(slug)) }));
      } catch (error) {
        console.log(JSON.stringify({ catalog_parse_error: String(error) }));
      }
    }
  } catch (error) {
    console.log(JSON.stringify({ label, error: String(error) }));
  }
}
