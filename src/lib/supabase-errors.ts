export const SUPABASE_EGRESS_RESTRICTION_MESSAGE =
  "Supabase wstrzymał dostęp do API po przekroczeniu limitu transferu. To blokada po stronie planu, a nie błąd konta. Link odzyskiwania nie może zostać wysłany, dopóki ograniczenie nie zostanie zdjęte. Dane w bazie nie zostały usunięte.";

type SupabaseErrorLike = {
  code?: unknown;
  message?: unknown;
  details?: unknown;
  hint?: unknown;
  status?: unknown;
  statusCode?: unknown;
};

export function isSupabaseEgressRestriction(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as SupabaseErrorLike;
  const status = Number(value.status ?? value.statusCode);
  const message = [value.code, value.message, value.details, value.hint]
    .filter((part): part is string => typeof part === "string")
    .join(" ")
    .toLowerCase();

  return /exceed_(cached_)?egress_quota/.test(message)
    || (status === 402 && /quota|restricted|exceed/.test(message));
}
