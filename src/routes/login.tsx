import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Brand } from "@/components/app/AppShell";
import { Field } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSupabase } from "@/lib/supabase";

export const Route = createFileRoute("/login")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof s["redirect"] === "string" && s["redirect"].startsWith("/") && !s["redirect"].startsWith("//")
      ? s["redirect"] : "/panel",
  }),
  beforeLoad: async ({ search }) => {
    try {
      const response = await fetch("/api/d1/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (response.ok) throw redirect({ to: search.redirect ?? "/panel" });
    } catch (error) {
      if (error && typeof error === "object" && "to" in error) throw error;
    }
  },
  head: () => ({ meta: [{ title: "Dostęp — MONEYBALL GLOBAL 2.0" }] }),
  component: Login,
});

type LoginMode = "activate" | "login" | "reset";

function Login() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<LoginMode>("login");
  const [email, setEmail] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/d1/auth/me", { credentials: "same-origin", cache: "no-store" })
      .then((response) => { if (active && response.ok) void navigate({ to: "/panel", replace: true }); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [navigate]);

  function changeMode(next: LoginMode) {
    setMode(next);
    setSetupCode("");
    setPassword("");
    setConfirmPassword("");
    setError("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const endpoint = mode === "activate"
        ? "/api/d1/auth/setup"
        : mode === "reset"
          ? "/api/d1/auth/reset"
          : "/api/d1/auth/login";
      const payload = mode === "login"
        ? { email, password }
        : { email, setupCode, password };
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        if (mode === "login" && result.error === "PASSWORD_SETUP_REQUIRED") {
          // The original Supabase password was intentionally not exported into D1.
          // Verify it with the original Auth project, then enroll the same password
          // as a PBKDF2 hash in D1 without revoking this owner's existing sessions.
          const supabase = getSupabase();
          if (!supabase) {
            throw new Error("Nie można połączyć z poprzednim systemem logowania. Użyj aktywacji jednorazowej.");
          }
          const { data: legacyAuth, error: legacyError } = await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          });
          if (legacyError || !legacyAuth.session?.access_token) {
            throw new Error("Nie udało się potwierdzić dotychczasowego hasła w poprzednim systemie. Sprawdź hasło albo użyj jednorazowej aktywacji.");
          }

          const bridgeResponse = await fetch("/api/d1/auth/supabase-migrate", {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email: email.trim(),
              password,
              accessToken: legacyAuth.session.access_token,
            }),
          });
          const bridgeResult = await bridgeResponse.json() as { ok?: boolean; error?: string };
          if (!bridgeResponse.ok || !bridgeResult.ok) {
            const bridgeMessages: Record<string, string> = {
              LEGACY_CREDENTIALS_NOT_CONFIRMED: "Nie udało się potwierdzić tożsamości w poprzednim systemie.",
              OWNER_ACCOUNT_NOT_FOUND: "Konto starego logowania nie pasuje do konta Moneyball D1.",
              D1_PASSWORD_ALREADY_SET: "Konto ma już inne hasło D1. Nie zmieniono go.",
              ACCOUNT_DISABLED: "Konto właściciela jest wyłączone.",
              PASSWORD_MIGRATION_FAILED: "Nie udało się bezpiecznie przenieść hasła do D1. Spróbuj ponownie.",
              TOO_MANY_LOGIN_ATTEMPTS: "Za dużo prób logowania. Odczekaj 10 minut.",
            };
            throw new Error(bridgeMessages[bridgeResult.error ?? ""] ?? bridgeResult.error ?? "Nie udało się zakończyć logowania.");
          }
          await navigate({ to: "/panel", replace: true });
          return;
        }
        const messages: Record<string, string> = {
          D1_BINDING_UNAVAILABLE: "Baza D1 nie jest jeszcze podłączona do Workera.",
          OWNER_SETUP_NOT_CONFIGURED: "Brak klucza aktywacji/odzyskiwania w środowisku Production.",
          OWNER_DATA_IMPORT_REQUIRED: "Dane właściciela nie zostały jeszcze zaimportowane.",
          OWNER_ACCOUNT_NOT_FOUND: "Nie znaleziono konta właściciela w zaimportowanych danych.",
          ACCOUNT_DISABLED: "Konto właściciela jest wyłączone.",
          INVALID_SETUP_CODE: "Klucz aktywacji lub odzyskiwania jest nieprawidłowy.",
          INVALID_CREDENTIALS: "Nieprawidłowy e-mail lub hasło.",
          INVALID_PASSWORD: "Hasło musi mieć od 12 do 128 znaków.",
          OWNER_ALREADY_ACTIVATED: "Konto ma już ustawione hasło. Zaloguj się albo użyj odzyskiwania hasła.",
          PASSWORD_SETUP_REQUIRED: "To konto wymaga jednorazowej aktywacji. Użyj klucza Cloudflare i ustaw nowe hasło.",
          PASSWORD_RESET_FAILED: "Nie udało się bezpiecznie zmienić hasła. Spróbuj ponownie.",
          OWNER_RATE_LIMIT_UNAVAILABLE: "Nie działa zabezpieczenie prób logowania. Problem jest po stronie bazy D1.",
          TOO_MANY_SETUP_ATTEMPTS: "Za dużo prób. Odczekaj 10 minut.",
          TOO_MANY_LOGIN_ATTEMPTS: "Za dużo prób logowania. Odczekaj 10 minut.",
          AUTHENTICATION_UNAVAILABLE: "Usługa logowania jest chwilowo niedostępna.",
        };
        throw new Error(messages[result.error ?? ""] ?? result.error ?? "Nie udało się uzyskać dostępu.");
      }
      await navigate({ to: "/panel", replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Błąd połączenia z aplikacją.");
    } finally {
      setBusy(false);
    }
  }

  const setupMode = mode !== "login";
  const canSubmit = email.trim().length > 0 &&
    password.length >= 12 && password.length <= 128 &&
    (!setupMode || (setupCode.length >= 24 && confirmPassword === password));

  const title = mode === "activate"
    ? "Aktywuj dostęp"
    : mode === "reset"
      ? "Odzyskaj dostęp"
      : "Otwórz Moneyball";
  const description = mode === "activate"
    ? "Klucz z Cloudflare służy wyłącznie do jednorazowej aktywacji. Ustaw własne hasło do codziennego logowania."
    : mode === "reset"
      ? "Użyj zachowanego klucza odzyskiwania, aby ustawić nowe hasło. Poprzednie sesje zostaną wygaszone."
      : "Zaloguj się swoim hasłem. Klucz Cloudflare nie jest potrzebny do zwykłego logowania.";

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Brand /></div>
        <div className="surface-card p-6">
          <div className="eyebrow text-primary">Bezpieczny dostęp D1</div>
          <h1 className="mt-1 text-3xl font-bold uppercase">{title}</h1>
          <p className="mt-3 text-sm text-muted-foreground">{description}</p>
          <form onSubmit={submit} className="mt-5 grid gap-4">
            <Field label="E-mail konta MONEYBALL" htmlFor="email">
              <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            {setupMode && (
              <Field label="Klucz z Cloudflare" htmlFor="setupCode">
                <Input
                  id="setupCode"
                  type="password"
                  autoComplete="off"
                  minLength={24}
                  maxLength={256}
                  value={setupCode}
                  onChange={(e) => setSetupCode(e.target.value)}
                  required
                />
              </Field>
            )}
            <Field label={mode === "login" ? "Hasło konta" : "Nowe hasło (12–128 znaków)"} htmlFor="password">
              <Input
                id="password"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                minLength={12}
                maxLength={128}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Field>
            {setupMode && (
              <Field label="Powtórz nowe hasło" htmlFor="confirmPassword">
                <Input
                  id="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </Field>
            )}
            {setupMode && confirmPassword && confirmPassword !== password && (
              <p className="text-sm text-destructive">Hasła nie są identyczne.</p>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" size="lg" disabled={busy || !canSubmit}>
              {busy ? "Łączenie…" : mode === "activate" ? "Aktywuj konto" : mode === "reset" ? "Ustaw nowe hasło" : "Zaloguj i otwórz panel"}
            </Button>
          </form>
          <div className="mt-4 grid gap-2 text-center text-sm">
            {mode === "activate" ? (
              <button type="button" className="text-primary underline" onClick={() => changeMode("login")}>
                Konto już aktywowane? Zaloguj się
              </button>
            ) : mode === "login" ? (
              <>
                <button type="button" className="text-primary underline" onClick={() => changeMode("activate")}>
                  Pierwsze uruchomienie? Aktywuj konto
                </button>
                <button type="button" className="text-primary underline" onClick={() => changeMode("reset")}>
                  Nie pamiętasz hasła? Odzyskaj dostęp
                </button>
              </>
            ) : (
              <button type="button" className="text-primary underline" onClick={() => changeMode("login")}>
                Wróć do logowania
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
