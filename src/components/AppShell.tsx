import { Link, useRouterState } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { AlertBell } from "./AlertBell";
import { ThemeToggle } from "./ThemeToggle";

export function AppShell() {
  const { location } = useRouterState();
  const path = location.pathname;
  const { session, profile, isAdmin, signOut } = useAuth();

  return (
    <header className="sticky top-0 z-50 border-b-2 border-border bg-panel/85 backdrop-blur-md">
      {/* Primary Top Bar */}
      <div className="mx-auto flex h-15 max-w-[1600px] items-center gap-3 px-3.5 sm:gap-6 sm:px-6">
        <Link to="/" className="flex shrink-0 items-center gap-2.5">
          <LogoMark />
          <div className="leading-tight">
            <div className="font-display text-base font-semibold tracking-tight text-foreground sm:text-lg">
              HydroCast
            </div>
            <div className="hidden text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground sm:block">
              Flood Forecast
            </div>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden items-center gap-1.5 md:flex">
          <NavLink to="/" label="Dashboard" active={path === "/"} />
          <NavLink to="/threat" label="Threat Index" active={path.startsWith("/threat")} />
          {session && (
            <NavLink to="/admin" label="Provisioning" active={path.startsWith("/admin")} />
          )}
          {isAdmin && (
            <NavLink to="/approvals" label="Approvals" active={path.startsWith("/approvals")} />
          )}
        </nav>

        {/* Right Controls */}
        <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-2.5">
          <div className="flex items-center gap-1.5 rounded-full border border-border bg-panel-elevated px-2.5 py-1 sm:gap-2 sm:px-3">
            <span className="relative flex h-2 w-2">
              <span className="pulse-ring absolute inline-flex h-full w-full rounded-full bg-risk-safe opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-risk-safe" />
            </span>
            <span className="font-mono text-[10px] text-muted-foreground sm:text-[11px]">LIVE</span>
          </div>

          <ThemeToggle />

          {session && <AlertBell />}

          {!session && (
            <Link
              to="/auth"
              className="whitespace-nowrap rounded-full bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground shadow-xs hover:bg-primary/90 sm:px-4"
            >
              Sign in
            </Link>
          )}

          {profile && (
            <div className="flex items-center gap-2">
              <div className="hidden text-right sm:block">
                <div className="text-xs font-bold leading-tight">
                  {profile.full_name || profile.email}
                </div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {isAdmin ? "admin" : profile.approval_status}
                </div>
              </div>
              <button
                onClick={() => signOut()}
                className="whitespace-nowrap rounded-full border border-border bg-panel-elevated px-3 py-1 text-[11px] font-bold hover:border-primary/50"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Navigation Strip (< md) */}
      <nav
        aria-label="Primary mobile navigation"
        className="flex items-center gap-1.5 overflow-x-auto border-t border-border/60 px-3.5 py-2 md:hidden"
      >
        <NavLink to="/" label="Dashboard" active={path === "/"} mobile />
        <NavLink to="/threat" label="Threat Index" active={path.startsWith("/threat")} mobile />
        {session && (
          <NavLink to="/admin" label="Provisioning" active={path.startsWith("/admin")} mobile />
        )}
        {isAdmin && (
          <NavLink to="/approvals" label="Approvals" active={path.startsWith("/approvals")} mobile />
        )}
      </nav>
    </header>
  );
}

function NavLink({
  to,
  label,
  active,
  mobile = false,
}: {
  to: string;
  label: string;
  active: boolean;
  mobile?: boolean;
}) {
  return (
    <Link
      to={to}
      className={`whitespace-nowrap rounded-full transition-colors ${
        mobile ? "px-3 py-1 text-xs font-bold" : "px-3.5 py-1.5 text-sm font-bold"
      } ${
        active
          ? "bg-primary/15 text-primary"
          : "text-muted-foreground hover:bg-panel-elevated hover:text-foreground"
      }`}
    >
      {label}
    </Link>
  );
}

function LogoMark() {
  return (
    <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden>
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="10"
        fill="var(--color-panel-elevated)"
        stroke="var(--color-primary)"
        strokeWidth="1.75"
        strokeOpacity="0.55"
      />
      <path
        d="M16 6.5 L23 15.2 C25 18.2 24 22.2 20 24.2 C17.5 25.2 14.5 25.2 12 24.2 C8 22.2 7 18.2 9 15.2 Z"
        fill="var(--color-primary)"
        fillOpacity="0.28"
        stroke="var(--color-primary)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="19" r="1.75" fill="var(--color-primary)" />
    </svg>
  );
}