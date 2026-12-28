import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  BarChart3,
  Grid2X2,
  House,
  CalendarDays,
  History,
  ListOrdered,
  LayoutDashboard,
  MoreHorizontal,
  Settings,
  ShieldHalf,
  Target,
  TicketCheck,
  WalletCards,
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
  { to: "/panel", label: "Panel główny", short: "Panel", icon: House },
  { to: "/mecze", label: "Terminarz / Mecze", short: "Mecze", icon: CalendarDays },
  { to: "/prognozy-1x2", label: "Prognozy 1X2", short: "1X2", icon: Target },
  { to: "/double-chance", label: "Double Chance", short: "DC", icon: ShieldHalf },
  { to: "/prognozy-gole", label: "Gole / BTTS", short: "Gole", icon: Target },
  { to: "/kupony", label: "Kupony", short: "Kupony", icon: TicketCheck },
  { to: "/bankroll", label: "Bankroll", short: "Portfel", icon: WalletCards },
  { to: "/tracker", label: "Tracker", short: "Tracker", icon: ListOrdered },
  { to: "/wyniki", label: "Wyniki", short: "Wyniki", icon: ListOrdered },
  { to: "/historia", label: "Historia / Rozliczenia", short: "Historia", icon: History },
  { to: "/statystyki", label: "Statystyki", short: "Statystyki", icon: BarChart3 },
  { to: "/ustawienia", label: "Ustawienia", short: "Ustawienia", icon: Settings },
];
const MOBILE_MAIN: NavTo[] = ["/panel", "/mecze", "/kupony", "/bankroll"];

function BrandMark({ large = false }: { large?: boolean }) {
  return (
    <span className={cn("brand-mark", large && "brand-mark--large")}>
      <span className="brand-mark__halo" />
      <img src={logo} alt="" width={large ? 52 : 40} height={large ? 52 : 40} />
    </span>
  );
}

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn("app-brand", compact && "app-brand--compact")}>
      <BrandMark />
      <div className="app-brand__copy">
        <div className="font-display text-xl font-bold tracking-[0.07em]">MONEYBALL</div>
        <div className="app-brand__caption">{compact ? "FOOTBALL INTELLIGENCE" : "GLOBAL 2.0 · INTELLIGENCE ENGINE"}</div>
      </div>
    </div>
  );
}

function PitchArtwork() {
  return (
    <div className="pitch-artwork" aria-hidden="true">
      <svg viewBox="0 0 220 132" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect x="1" y="1" width="218" height="130" rx="12" stroke="currentColor" strokeOpacity=".34" />
        <path d="M110 1V131M1 66H219" stroke="currentColor" strokeOpacity=".34" />
        <circle cx="110" cy="66" r="26" stroke="currentColor" strokeOpacity=".42" />
        <circle cx="110" cy="66" r="2" fill="currentColor" />
        <path d="M1 38H27V94H1M219 38H193V94H219" stroke="currentColor" strokeOpacity=".4" />
        <path d="M1 52H12V80H1M219 52H208V80H219" stroke="currentColor" strokeOpacity=".4" />
        <path d="M1 13H18V119H1M219 13H202V119H219" stroke="currentColor" strokeOpacity=".16" />
      </svg>
      <div className="pitch-artwork__ball"><img src={logo} alt="" /></div>
      <span className="pitch-artwork__glow" />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [moreOpen, setMoreOpen] = useState(false);

  const isActive = (to: string) => pathname === to || pathname.startsWith(`${to}/`);
  const moreActive = !MOBILE_MAIN.some(isActive);
  const activeNavigation = NAV.find((item) => isActive(item.to));
  const ActiveIcon = activeNavigation?.icon;

  return (
    <div className="app-shell min-h-screen lg:pl-[17rem]">
      <div className="app-atmosphere" aria-hidden="true" />

      <aside className="app-sidebar fixed inset-y-0 left-0 z-30 hidden w-[17rem] flex-col lg:flex">
        <div className="app-sidebar__brand">
          <Brand />
          <div className="app-sidebar__kicker"><span /> PRIVATE FOOTBALL INTELLIGENCE</div>
        </div>

        <div className="app-sidebar__section-label">NAWIGACJA</div>
        <nav className="app-sidebar__nav" aria-label="Nawigacja główna">
          {NAV.map((item, index) => (
            <Link
              key={item.to}
              to={item.to}
              preload="intent"
              preloadDelay={0}
              aria-current={isActive(item.to) ? "page" : undefined}
              className={cn("app-nav-link", isActive(item.to) && "is-active")}
              style={{ animationDelay: `${index * 24}ms` }}
            >
              <span className="app-nav-link__icon"><item.icon strokeWidth={2.1} /></span>
              <span>{item.label}</span>
              {isActive(item.to) && <span className="app-nav-link__indicator" />}
            </Link>
          ))}
        </nav>

        <div className="app-sidebar__footer">
          <div className="sidebar-intelligence-card">
            <PitchArtwork />
            <div className="sidebar-intelligence-card__copy">
              <span className="sidebar-intelligence-card__status"><i /> SYSTEM ONLINE</span>
              <strong>Analiza. Precyzja. Dyscyplina.</strong>
              <span>EUROPA · CZAS CET</span>
            </div>
          </div>
          <div className="app-sidebar__legal">
            <span>Prywatna sesja · bezpieczny dostęp</span>
            <a href="https://sportscore.com/" target="_blank" rel="dofollow noopener noreferrer" title="Sports data by SportScore">
              Sports data by SportScore
            </a>
          </div>
        </div>
      </aside>

      <header className="app-mobile-header lg:hidden">
        <Brand compact />
        <div className="app-mobile-header__context">
          <span className="app-mobile-header__title">
            {ActiveIcon && <ActiveIcon />}
            {activeNavigation?.label ?? "Centrum"}
          </span>
          <span className="app-mobile-header__sub">MONEYBALL · FOOTBALL INTELLIGENCE</span>
        </div>
        <span className="app-time-chip"><i /> CET</span>
      </header>

      <main className="app-main mx-auto w-full max-w-[1480px] px-4 pb-32 pt-5 sm:px-6 lg:px-9 lg:pb-12 lg:pt-8">
        {children}
      </main>

      <nav className="mobile-dock lg:hidden" aria-label="Nawigacja mobilna">
        <div className="mobile-dock__grid">
          {NAV.filter((item) => MOBILE_MAIN.includes(item.to)).map((item) => (
            <Link
              key={item.to}
              to={item.to}
              preload="intent"
              preloadDelay={0}
              aria-current={isActive(item.to) ? "page" : undefined}
              className={cn("mobile-dock__link", isActive(item.to) && "is-active")}
            >
              <span className="mobile-dock__icon"><item.icon strokeWidth={2.2} /></span>
              <span className="mobile-dock__label">{item.short}</span>
            </Link>
          ))}
          <button
            onClick={() => setMoreOpen(true)}
            aria-label="Otwórz pozostałe sekcje nawigacji"
            aria-expanded={moreOpen}
            className={cn("mobile-dock__link", moreActive && "is-active")}
          >
            <span className="mobile-dock__icon"><Grid2X2 strokeWidth={2.2} /></span>
            <span className="mobile-dock__label">Więcej</span>
          </button>
        </div>
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="app-more-sheet rounded-t-[1.7rem]">
          <SheetHeader>
            <SheetTitle className="font-display text-2xl uppercase tracking-wide">Więcej sekcji</SheetTitle>
          </SheetHeader>
          <div className="grid grid-cols-2 gap-2 py-5">
            {NAV.filter((item) => !MOBILE_MAIN.includes(item.to)).map((item) => (
              <Link
                key={item.to}
                to={item.to}
                preload="intent"
                preloadDelay={0}
                onClick={() => setMoreOpen(false)}
                className={cn("app-more-link", isActive(item.to) && "is-active")}
              >
                <span><item.icon strokeWidth={2.1} /></span>
                {item.label}
              </Link>
            ))}
          </div>
          <div className="app-more-sheet__footer">
            <Activity />
            <span>Połączenie Moneyball aktywne · Europe/Brussels</span>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
