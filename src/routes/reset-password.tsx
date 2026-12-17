import { createFileRoute, Link } from "@tanstack/react-router";
import { Brand } from "@/components/app/AppShell";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Odzyskiwanie dostępu — MONEYBALL GLOBAL 2.0" },
      { name: "description", content: "Odzyskaj dostęp do prywatnego panelu MONEYBALL GLOBAL 2.0." },
    ],
  }),
  component: ResetPassword,
});

function ResetPassword() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex justify-center"><Brand /></div>
        <div className="surface-card grid gap-4 p-6">
          <h1 className="text-3xl font-bold uppercase">Odzyskiwanie dostępu</h1>
          <p className="text-sm text-muted-foreground">
            Odzyskiwanie hasła odbywa się teraz w bezpiecznym panelu logowania MONEYBALL D1.
            Otwórz logowanie i wybierz opcję „Odzyskaj dostęp”.
          </p>
          <Button asChild>
            <Link to="/login">Przejdź do logowania</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
