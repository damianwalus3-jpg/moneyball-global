import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { Brand } from "@/components/app/AppShell";
import { Field } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSupabase } from "@/lib/supabase";
import { readRememberedEmail, rememberEmail } from "@/lib/device-session";
import { isSupabaseEgressRestriction, SUPABASE_EGRESS_RESTRICTION_MESSAGE } from "@/lib/supabase-errors";

export const Route = createFileRoute("/login")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { redirect?: string | undefined } => ({
    redirect: typeof s["redirect"] === "string" && s["redirect"].startsWith("/") && !s["redirect"].startsWith("//")
      ? s["redirect"]
      : undefined,
  }),
  beforeLoad: async ({ search }) => {
    const sb = getSupabase();
    if (!sb) throw redirect({ to: "/setup" });
    // A valid persisted session should never see the recovery screen.
    const { data, error } = await sb.auth.getSession();
    if (!error && data.session) throw redirect({ to: search.redirect ?? "/panel" });
  },
  head: () => ({
    meta: [
      { title: "Przywróć dostęp — MONEYBALL GLOBAL 2.0" },
      { name: "description", content: "Bezpieczne, jednorazowe przywrócenie dostępu do prywatnego panelu MONEYBALL GLOBAL 2.0." },
      { property: "og:title", content: "MONEYBALL GLOBAL 2.0 — przywracanie dostępu" },
      { property: "og:description", content: "Przywróć dostęp linkiem e-mail bez wpisywania hasła." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Login,
});

function Login() {
  const [email, setEmail] = useState(readRememberedEmail());
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [quotaBlocked, setQuotaBlocked] = useState(false);

  async function restoreAccess(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setInfo("");
    setQuotaBlocked(false);
    const normalizedEmail = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(normalizedEmail)) {
      setError("Podaj adres e-mail powiązany z dotychczasowym kontem MONEYBALL.");
      return;
    }

    const sb = getSupabase();
    if (!sb) {
      setError("Brak połączenia z bazą. Sprawdź konfigurację aplikacji.");
      return;
    }

    setBusy(true);
    try {
      const { error: authError } = await sb.auth.signInWithOtp({
        email: normalizedEmail,
        options: {
          shouldCreateUser: false,
          // Reuse the /panel redirect already used by the app signup flow.
          emailRedirectTo: window.location.origin + "/panel",
        },
      });
      if (authError) throw authError;
      rememberEmail(normalizedEmail);
      setInfo("Wysłaliśmy jednorazowy link. Otwórz wiadomość na tym urządzeniu — aplikacja uruchomi się automatycznie.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Nie udało się wysłać linku.";
      if (isSupabaseEgressRestriction(cause)) {
        setQuotaBlocked(true);
        setError(SUPABASE_EGRESS_RESTRICTION_MESSAGE);
      } else {
        setError(/rate.?limit|too many requests/i.test(message)
          ? "Za dużo prób w krótkim czasie. Odczekaj chwilę i spróbuj ponownie."
          : message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center">
          <Brand />
        </div>
        <div className="surface-card p-6">
          <div className="eyebrow text-primary">Dostęp automatyczny</div>
          <h1 className="mt-1 text-3xl font-bold uppercase">Przywróć dostęp</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            Na co dzień panel otwiera się bez logowania. Ten krok jest potrzebny wyłącznie wtedy,
            gdy sesja urządzenia wygaśnie lub zostaną wyczyszczone dane przeglądarki.
          </p>
          <form onSubmit={restoreAccess} className="mt-5 grid gap-4">
            <Field label="E-mail konta MONEYBALL" htmlFor="email">
              <Input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </Field>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {quotaBlocked && (
              <a
                href="https://supabase.com/dashboard"
                target="_blank"
                rel="noreferrer"
                className="text-sm underline underline-offset-4"
              >
                Otwórz Supabase — sprawdź Usage i Billing
              </a>
            )}
            {info && <p role="status" className="text-sm text-success">{info}</p>}
            <Button type="submit" size="lg" disabled={busy || !email.trim()}>
              {busy ? "Wysyłanie linku…" : "Przywróć dostęp jednym linkiem"}
            </Button>
          </form>
        </div>
        <p className="mt-4 text-center text-xs text-muted-foreground">
          <Link to="/setup" className="underline">Diagnostyka połączenia z bazą</Link>
        </p>
      </div>
    </div>
  );
}
