import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Brand } from "@/components/app/AppShell";
import { Field } from "@/components/app/ui-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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

type LoginMode = "activate" | "login" | "reset" | "pair";

function Login() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<LoginMode>("login");
  const [email, setEmail] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [pairingCode, setPairingCode] = useState("");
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
    setPairingCode("");
    setPassword("");
    setConfirmPassword("");
    setError("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const endpoint = mode === "pair"
        ? "/api/d1/auth/device-pair/exchange"
        : mode === "activate"
          ? "/api/d1/auth/setup"
          : mode === "reset"
            ? "/api/d1/auth/reset"
            : "/api/d1/auth/login";
      const payload = mode === "pair"
        ? { email, pairingCode }
        : mode === "login"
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
          throw new Error(
            "To konto nie ma jeszcze hasła D1. Na pierwszym telefonie otwórz Ustawienia → Drugie urządzenie, " +
            "wygeneruj kod i tutaj wybierz „Mam kod z drugiego telefonu”. Nie potrzebujesz klucza Cloudflare ani nowego hasła.",
          );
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
          PASSWORD_SETUP_REQUIRED: "Użyj kodu z drugiego telefonu, aby dodać tę sesję bez zmiany hasła.",
          PASSWORD_RESET_FAILED: "Nie udało się bezpiecznie zmienić hasła. Spróbuj ponownie.",
          OWNER_RATE_LIMIT_UNAVAILABLE: "Nie działa zabezpieczenie prób logowania. Problem jest po stronie bazy D1.",
          TOO_MANY_SETUP_ATTEMPTS: "Za dużo prób. Odczekaj 10 minut.",
          TOO_MANY_LOGIN_ATTEMPTS: "Za dużo prób logowania. Odczekaj 10 minut.",
          INVALID_PAIRING_DETAILS: "Wpisz poprawny e-mail i ośmiocyfrowy kod.",
          INVALID_OR_EXPIRED_PAIRING_CODE: "Kod jest nieprawidłowy, wykorzystany albo wygasł. Wygeneruj nowy na pierwszym telefonie.",
          TOO_MANY_DEVICE_PAIR_ATTEMPTS: "Za dużo prób parowania. Odczekaj 10 minut.",
          DEVICE_PAIRING_UNAVAILABLE: "Parowanie jest chwilowo niedostępne. Wygeneruj nowy kod i spróbuj ponownie.",
          AUTHENTICATION_UNAVAILABLE: "Usługa logowania jest chwilowo niedostępna.",
          AUTH_RATE_LIMIT_UNAVAILABLE: "Błąd zabezpieczenia logowania (limit prób). Sprawdź ponownie za chwilę.",
          AUTH_ACCOUNT_LOOKUP_FAILED: "Baza nie mogła odczytać konta. Problem jest po stronie usługi Moneyball.",
          AUTH_SESSION_CREATE_FAILED: "Hasło zostało zweryfikowane, ale nie udało się utworzyć sesji logowania. Problem jest po stronie usługi Moneyball.",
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

  const setupMode = mode === "activate" || mode === "reset";
  const pairMode = mode === "pair";
  const canSubmit = email.trim().length > 0 && (
    pairMode
      ? /^\d{8}$/.test(pairingCode)
      : password.length >= 12 && password.length <= 128 &&
        (!setupMode || (setupCode.length >= 24 && confirmPassword === password))
  );

  const title = mode === "activate"
    ? "Aktywuj dostęp"
    : mode === "reset"
      ? "Odzyskaj dostęp"
      : pairMode
        ? "Połącz drugie urządzenie"
        : "Otwórz Moneyball";
  const description = mode === "activate"
    ? "Klucz z Cloudflare służy wyłącznie do jednorazowej aktywacji. Ustaw własne hasło do codziennego logowania."
    : mode === "reset"
      ? "Użyj zachowanego klucza odzyskiwania, aby ustawić nowe hasło. Poprzednie sesje zostaną wygaszone."
      : pairMode
        ? "Na pierwszym telefonie wygeneruj jednorazowy kod w Ustawieniach. Wpisz tutaj ten sam e-mail i ośmiocyfrowy kod."
        : "Zaloguj się swoim hasłem. Klucz Cloudflare nie jest potrzebny do zwykłego logowania.";

  return (
    <div className="login-shell relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-8 sm:py-12">
      <div className="login-orbit login-orbit--one" aria-hidden="true" />
      <div className="login-orbit login-orbit--two" aria-hidden="true" />
      <div className="relative z-10 w-full max-w-md">
        <div className="login-brand mb-6 flex flex-col items-center justify-center gap-3 text-center">
          <Brand />
          <div className="eyebrow text-muted-foreground">FOOTBALL INTELLIGENCE · EUROPE</div>
        </div>
        <div className="surface-card login-card p-5 sm:p-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="eyebrow inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-primary">
              <span className="size-1.5 rounded-full bg-primary shadow-[0_0_10px_var(--primary)]" />
              Bezpieczny dostęp D1
            </div>
            <span className="text-[10px] font-semibold tracking-[0.14em] text-muted-foreground">MONEYBALL 2.0</span>
          </div>
          <h1 className="font-display text-4xl font-bold uppercase leading-none tracking-wide sm:text-5xl">{title}</h1>
          <p className="mt-3 max-w-prose text-sm leading-6 text-muted-foreground">{description}</p>
          <div className="login-features mt-5 grid grid-cols-3 gap-2" aria-label="Funkcje aplikacji">
            <div><span className="login-feature-dot" /><span>Mecze i typy</span></div>
            <div><span className="login-feature-dot" /><span>Kupony</span></div>
            <div><span className="login-feature-dot" /><span>Rozliczenia</span></div>
          </div>
          <form onSubmit={submit} className="mt-5 grid gap-4">
            <Field label="E-mail konta MONEYBALL" htmlFor="email">
              <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            {pairMode && (
              <Field label="Jednorazowy kod z pierwszego telefonu" htmlFor="pairingCode" hint="Kod ma 8 cyfr i działa przez 5 minut.">
                <Input
                  id="pairingCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{8}"
                  minLength={8}
                  maxLength={8}
                  value={pairingCode}
                  onChange={(e) => setPairingCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
                  required
                />
              </Field>
            )}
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
            {!pairMode && (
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
            )}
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
            {pairMode && <p className="text-xs text-muted-foreground">Parowanie doda nową sesję. Nie zmieni hasła ani nie wyloguje pierwszego telefonu.</p>}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" size="lg" disabled={busy || !canSubmit}>
              {busy ? "Łączenie…" : mode === "activate" ? "Aktywuj konto" : mode === "reset" ? "Ustaw nowe hasło" : pairMode ? "Połącz urządzenie" : "Zaloguj i otwórz panel"}
            </Button>
          </form>
          <div className="login-links mt-5 grid gap-2 text-center text-sm">
            {mode === "activate" ? (
              <button type="button" className="text-primary underline" onClick={() => changeMode("login")}>
                Konto już aktywowane? Zaloguj się
              </button>
            ) : mode === "login" ? (
              <>
                <button type="button" className="text-primary underline" onClick={() => changeMode("activate")}>
                  Pierwsze uruchomienie? Aktywuj konto
                </button>
                <button type="button" className="text-primary underline" onClick={() => changeMode("pair")}>
                  Mam kod z drugiego telefonu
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
        <p className="mt-4 text-center text-[11px] leading-5 text-muted-foreground">
          Prywatny dostęp do danych konta · synchronizacja przez bezpieczną sesję D1
        </p>
      </div>
    </div>
  );
}
