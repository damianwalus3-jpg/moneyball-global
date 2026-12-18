const SUPABASE_AUTH_URL = "https://gzklgeklcukrclgwbsmbsp.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_YdT4Nm50NkbmjKnoQE8bNQ_aGeqzG3S";

export interface SupabaseAuthIdentity {
  id: string;
  email: string;
}

/**
 * Verify a browser-obtained Supabase access token against the one fixed,
 * existing MONEYBALL Auth project. The token is never trusted from its
 * decoded claims alone; Supabase Auth must validate it.
 */
export async function verifySupabaseAccessToken(
  accessToken: string,
): Promise<SupabaseAuthIdentity | null> {
  if (!accessToken || accessToken.length > 8192) return null;

  try {
    const response = await fetch(`${SUPABASE_AUTH_URL}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) return null;

    const value: unknown = await response.json();
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const user = value as Record<string, unknown>;
    if (typeof user["id"] !== "string" || typeof user["email"] !== "string") return null;
    if (!user["id"] || !/^\S+@\S+\.\S+$/.test(user["email"])) return null;

    return { id: user["id"], email: user["email"] };
  } catch {
    return null;
  }
}
