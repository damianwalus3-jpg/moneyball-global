import { Link, useRouterState } from "@tanstack/react-router";
import {
  BarChart3,
  CalendarDays,
  History,
  ListOrdered,
  LayoutDashboard,
  MoreHorizontal,
  Settings,
  ShieldHalf,
  Target,
  Ticket,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import logo from "@/assets/logo.png";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

type NavTo =
  | "/panel"
  | "/tracker"
  | "/mecze"
  | "/prognozy-1x2"
  | "/double-chance"
  | "/prognozy-gole"
  | "/kupony"
  | "/bankroll"
  | "/historia"
  | "/wyniki"
  | "/statystyki"
  | "/ustawienia";

const NAV: { to: NavTo; label: string; short: string; icon: LucideIcon }[] = [
  { to: "/panel", label: "Panel główny", short: "Panel", icon: LayoutDashboard },
  { to: "/mecze", label: "Terminarz / Mecze", short: "Mecze", icon: CalendarDays },
  { to: "/prognozy-1x2", label: "Prognozy 1X2", short: "1X2", icon: Target },
  { to: "/double-chance", label: "Double Chance", short: "DC", icon: ShieldHalf },
  { to: "/prognozy-gole", label: "Gole / BTTS", short: "Gole", icon: Target },
  { to: "/kupony", label: "Kupony", short: "Kupony", icon: Ticket },
  { to: "/bankroll", label: "Bankroll", short: "Portfel", icon: Wallet },
  { to: "/tracker", label: "Tracker", short: "Tracker", icon: ListOrdered },
  { to: "/wyniki", label: "Wyniki", short: "Wyniki", icon: ListOrdered },
  { to: "/historia", label: "Historia / Rozliczenia", short: "Historia", icon: History },
  { to: "/statystyki", label: "Statystyki", short: "Statystyki", icon: BarChart3 },
  { to: "/ustawienia", label: "Ustawienia", short: "Ustawienia", icon: Settings },
];
const MOBILE_MAIN: NavTo[] = ["/panel", "/mecze", "/kupony", "/bankroll"];

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src={logo} alt="" width={36} height={36} className="size-9 rounded-lg" />
      <div className="leading-none">
        <div className="font-display text-lg font-bold tracking-wide">MONEYBALL</div>
        {!compact && <div className="eyebrow mt-0.5 text-primary">Global 2.0</div>}
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [moreOpen, setMoreOpen] = useState(false);

  const isActive = (to: string) => pathname === to || pathname.startsWith(`${to}/`);
  const moreActive = !MOBILE_MAIN.some(isActive);
  const activeNavigation = NAV.find((item) => isActive(item.to));

  return (
    <div className="min-h-screen lg:pl-64">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-sidebar-border bg-sidebar/95 backdrop-blur-xl lg:flex">
        <div className="border-b border-sidebar-border/80 px-5 py-5">
          <Brand />
          <p className="eyebrow mt-3 pl-0.5 text-sidebar-foreground/55">Football intelligence</p>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              preload="intent"
              preloadDelay={0}
              className={cn(
                "group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-sidebar-foreground/85 transition-all duration-200 hover:translate-x-0.5 hover:bg-sidebar-accent hover:text-sidebar-foreground",
                isActive(n.to) && "bg-sidebar-accent font-semibold text-primary shadow-sm before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-primary",
              )}
            >
              <n.icon className="size-4" />
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-sidebar-border p-4">
          <p className="text-xs text-muted-foreground">Prywatny dostęp zapisany na tym urządzeniu</p>
          <a
            href="https://sportscore.com/"
            target="_blank"
            rel="dofollow noopener noreferrer"
            title="Sports data by SportScore"
            className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-sidebar-foreground/70 underline underline-offset-2 hover:text-primary"
          >
            Powered by SportScore
          </a>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-border/80 bg-background/92 px-3.5 py-3 shadow-sm backdrop-blur-2xl lg:hidden">
        <Brand compact />
        <div className="min-w-0 flex-1 pl-2">
          <div className="truncate text-xs font-semibold text-foreground">{activeNavigation?.label ?? "Centrum"}</div>
          <div className="eyebrow mt-0.5 text-[9px] tracking-[0.13em] text-muted-foreground">MONEYBALL · FOOTBALL INTELLIGENCE</div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-2 py-1.5 text-[9px] font-bold tracking-wide text-primary"><span className="size-1.5 rounded-full bg-primary" /> CET</span>
      </header>

      <main className="mx-auto w-full max-w-[1440px] px-4 pb-28 pt-5 sm:px-6 lg:px-8 lg:pb-12 lg:pt-8">{children}</main>

      {/* Mobile bottom nav */}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-background/96 shadow-[0_-10px_34px_-20px_rgba(0,0,0,0.9)] backdrop-blur-2xl lg:hidden">
        <div className="grid grid-cols-5">
          {NAV.filter((n) => MOBILE_MAIN.includes(n.to)).map((n) => (
            <Link
              key={n.to}
              to={n.to}
              preload="intent"
              preloadDelay={0}
              aria-current={isActive(n.to) ? "page" : undefined}
              className={cn(
                "flex min-h-12 flex-col items-center justify-center gap-1 px-1 py-2.5 text-[11px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
                isActive(n.to) && "font-semibold text-primary",
              )}
            >
              <n.icon className="size-5" />
              {n.short}
            </Link>
          ))}
          <button
            onClick={() => setMoreOpen(true)}
            aria-label="Otwórz pozostałe sekcje nawigacji"
            aria-expanded={moreOpen}
            className={cn(
              "flex min-h-12 flex-col items-center justify-center gap-1 px-1 py-2.5 text-[11px] text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary",
              moreActive && "text-primary",
            )}
          >
            <MoreHorizontal className="size-5" />
            Więcej
          </button>
        </div>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl bg-card">
          <SheetHeader>
            <SheetTitle className="font-display uppercase">Więcej</SheetTitle>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-2 py-4">
            {NAV.filter((n) => !MOBILE_MAIN.includes(n.to)).map((n) => (
              <Link
                key={n.to}
                to={n.to}
              preload="intent"
              preloadDelay={0}
                onClick={() => setMoreOpen(false)}
                className={cn(
                  "flex items-center gap-3 rounded-lg border border-border px-3 py-3 text-sm",
                  isActive(n.to) && "border-primary/50 text-primary",
                )}
              >
                <n.icon className="size-5" />
                {n.label}
              </Link>
            ))}
          </div>
          <div className="border-t border-border pt-3">
            <p className="text-center text-xs text-muted-foreground">Prywatny dostęp zapisany na tym urządzeniu</p>
            <p className="mt-2 text-center">
              <a
                href="https://sportscore.com/"
                target="_blank"
                rel="dofollow noopener noreferrer"
                title="Sports data by SportScore"
                className="text-xs font-semibold text-muted-foreground underline underline-offset-2 hover:text-primary"
              >
                Powered by SportScore
              </a>
            </p>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
