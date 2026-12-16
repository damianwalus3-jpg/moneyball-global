import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { AppShell } from "@/components/app/AppShell";
import { PageLoader } from "@/components/app/ui-bits";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    try {
      const response = await fetch("/api/d1/auth/me", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw redirect({ to: "/login", search: { redirect: location.href } });
    } catch (error) {
      if (error && typeof error === "object" && "to" in error) throw error;
      throw redirect({ to: "/login", search: { redirect: location.href } });
    }
  },
  pendingComponent: PageLoader,
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  return <AppShell><Outlet /></AppShell>;
}
