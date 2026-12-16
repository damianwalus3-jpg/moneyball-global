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

function Login() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"activate" | "login">("activate");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/d1/auth/me", { credentials: "same-origin", cache: "no-store" })
      .then((response) => { if (active && response.ok) void navigate({ to: "/panel", replace: true }); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [navigate]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const endpoint = mode === "activate" ? "/api/d1/auth/setup" : "/api/d1/auth/login";
      const body = mode === "activate" ? { email, password, setupCode } : { email, password };
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (!response.ok || !result.ok) {
        const messages: Record<string, string> = {
          D1_BINDING_UNAVAILABLE: "Baza D1 nie jest jeszcze podłączona do Workera.",
          OWNER_SETUP_NOT_CONFIGURED: "Brak sekretu aktywacyjnego w środowisku Production.",
          OWNER_DATA_IMPORT_REQUIRED: "Dane właściciela nie zostały jeszcze zaimportowane.",
          OWNER_ACCOUNT_NOT_FOUND: "Nie znaleziono konta właściciela w zaimportowanych danych.",
          ACCOUNT_ALREADY_INITIALIZED: "Konto jest już aktywowane. Użyj trybu zwykłego logowania.",
          INVALID_SETUP_CODE: "Kod aktywacyjny jest nieprawidłowy.",
          INVALID_CREDENTIALS: "Nieprawidłowy e-mail lub hasło.",
          TOO_MANY_SETUP_ATTEMPTS: "Za dużo prób aktywacji. Odczekaj 10 minut.",
          TOO_MANY_LOGIN_ATTEMPTS: "Za dużo prób logowania. Odczekaj 10 minut.",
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

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Brand /></div>
        <div className="surface-card p-6">
          <div className="eyebrow text-primary">Bezpieczny dostęp D1</div>
          <h1 className="mt-1 text-3xl font-bold uppercase">{mode === "activate" ? "Aktywuj dostęp" : "Otwórz Moneyball"}</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            {mode === "activate"
              ? "Jednorazowa aktywacja przeniesionego konta. Po niej przeglądarka zapamięta sesję na 30 dni."
              : "Zaloguj się tylko wtedy, gdy sesja na tym urządzeniu wygaśnie."}
          </p>
          <form onSubmit={submit} className="mt-5 grid gap-4">
            <Field label="E-mail konta MONEYBALL" htmlFor="email">
              <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            {mode === "activate" && <Field label="Jednorazowy kod aktywacyjny" htmlFor="setupCode">
              <Input id="setupCode" type="password" autoComplete="off" value={setupCode} onChange={(e) => setSetupCode(e.target.value)} required />
            </Field>}
            <Field label="Hasło do odzyskiwania dostępu (min. 12 znaków)" htmlFor="password">
              <Input id="password" type="password" autoComplete={mode === "activate" ? "new-password" : "current-password"} minLength={12} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button type="submit" size="lg" disabled={busy || !email.trim() || password.length < 12 || (mode === "activate" && !setupCode)}>
              {busy ? "Łączenie…" : mode === "activate" ? "Aktywuj i otwórz panel" : "Zaloguj i otwórz panel"}
            </Button>
          </form>
          <button type="button" className="mt-4 w-full text-sm text-primary underline" onClick={() => { setError(""); setMode(mode === "activate" ? "login" : "activate"); }}>
            {mode === "activate" ? "Konto już aktywowane? Zaloguj się" : "Pierwsze uruchomienie? Aktywuj konto"}
          </button>
        </div>
      </div>
    </div>
  );
}
