import { defineHandler } from "nitro";
import {
  constantTimeEqual,
  getD1Environment,
  jsonResponse,
  sha256,
} from "../../../../../utils/d1-auth";

const SHARE_DATASET_PREFIX = "assistant_share_v1:";
const PRIVATE_HEADERS = {
  "Cache-Control": "no-store, private, max-age=0",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
};

function objectValue(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export default defineHandler(async (event) => {
  const request = event.req as unknown as Request;
  const url = new URL(request.url);
  const shareId = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const token = url.searchParams.get("token") ?? "";

  // A share URL is a short-lived bearer capability, not a Moneyball login.
  // Never log its path/query or the token.
  if (!/^[A-Za-z0-9_-]{20,30}$/.test(shareId) || token.length < 40 || token.length > 64) {
    return jsonResponse({ ok: false, error: "SHARE_NOT_FOUND" }, 404, PRIVATE_HEADERS);
  }

  const db = getD1Environment(request)?.DB;
  if (!db) return jsonResponse({ ok: false, error: "D1_BINDING_UNAVAILABLE" }, 503, PRIVATE_HEADERS);

  try {
    const dataset = SHARE_DATASET_PREFIX + shareId;
    const row = await db.prepare(
      "SELECT last_id,updated_at,status FROM moneyball_import_state WHERE dataset=? LIMIT 1",
    ).bind(dataset).first<{ last_id: string | null; updated_at: string; status: string }>();
    if (!row || row.status !== "active" || !row.last_id) {
      return jsonResponse({ ok: false, error: "SHARE_NOT_FOUND" }, 404, PRIVATE_HEADERS);
    }

    const record = objectValue(row.last_id);
    const expiresAt = typeof record?.["expires_at"] === "string" ? record["expires_at"] : "";
    const expiresMs = Date.parse(expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      await db.prepare(
        "DELETE FROM moneyball_import_state WHERE dataset=?",
      ).bind(dataset).run().catch(() => null);
      return jsonResponse({ ok: false, error: "SHARE_EXPIRED" }, 410, PRIVATE_HEADERS);
    }

    const expectedHash = typeof record?.["token_hash"] === "string" ? record["token_hash"] : "";
    const suppliedHash = await sha256(token);
    if (!expectedHash || !constantTimeEqual(expectedHash, suppliedHash)) {
      return jsonResponse({ ok: false, error: "SHARE_NOT_FOUND" }, 404, PRIVATE_HEADERS);
    }

    const payload = objectValue(record?.["payload"]);
    if (!payload || payload["schema"] !== "moneyball-europa-assistant-share-v1") {
      return jsonResponse({ ok: false, error: "SHARE_PAYLOAD_INVALID" }, 410, PRIVATE_HEADERS);
    }

    return jsonResponse({
      ...payload,
      share: {
        read_only: true,
        expires_at: expiresAt,
        no_login_required: true,
        api_key_included: false,
      },
    }, 200, PRIVATE_HEADERS);
  } catch {
    return jsonResponse({ ok: false, error: "SHARE_READ_FAILED" }, 503, PRIVATE_HEADERS);
  }
});
