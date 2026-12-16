const EMAIL_KEY = "moneyball.device.email.v1";

/** Keep only the account email so an expired device session can be restored without a password. */
export function readRememberedEmail(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(EMAIL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberEmail(value: string): void {
  if (typeof window === "undefined") return;
  const email = value.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return;
  try {
    window.localStorage.setItem(EMAIL_KEY, email);
  } catch {
    // Storage can be disabled or full; auth itself remains unaffected.
  }
}
