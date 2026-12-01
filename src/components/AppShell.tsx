import { Link, useRouterState } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { AlertBell } from "./AlertBell";

export function AppShell() {
  const { location } = useRouterState();
  const path = location.pathname;
  const { session, profile, isAdmin, signOut } = useAuth();

  return (
    <header className="border-b border-border bg-panel/60 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-6 px-6">
        <Link to="/" className="flex items-center gap-2.5">
          <LogoMark />
          <div className="leading-tight">
            <div className="text-sm font-semibold tracking-tight">HydroCast</div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
              Flood Forecast
            </div>
          </div>
        </Link>
        <nav className="flex items-center gap-1">
          <NavLink to="/" label="Dashboard" active={path === "/"} />
          <NavLink to="/threat" label="Threat Index" active={path.startsWith("/threat")} />
          {session && (
            <NavLink to="/admin" label="Provisioning" active={path.startsWith("/admin")} />
          )}
          {isAdmin && (
            <NavLink to="/approvals" label="Approvals" active={path.startsWith("/approvals")} />
          )}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          <div className="flex items-center gap-2 rounded-md border border-border bg-panel px-2.5 py-1">
            <span className="relative flex h-2 w-2">
              <span className="pulse-ring absolute inline-flex h-full w-full rounded-full bg-risk-safe opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-risk-safe" />
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">LIVE</span>
          </div>
          {session && <AlertBell />}
          {!session && (
            <Link
              to="/auth"
              className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
            >
              Sign in
            </Link>
          )}
          {profile && (
            <div className="flex items-center gap-2">
              <div className="hidden text-right sm:block">
                <div className="text-xs font-medium leading-tight">{profile.full_name || profile.email}</div>
                <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {isAdmin ? "admin" : profile.approval_status}
                </div>
              </div>
              <button
                onClick={() => signOut()}
                className="rounded-md border border-border px-2.5 py-1 text-[11px] hover:bg-panel-elevated"
              >
                Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function NavLink({ to, label, active }: { to: string; label: string; active: boolean }) {
  return (
    <Link
      to={to}
      className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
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
    <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="7" fill="var(--color-panel-elevated)" stroke="var(--color-primary)" strokeOpacity="0.5" />
      <path
        d="M16 6 L23 15 C25 18 24 22 20 24 C17.5 25 14.5 25 12 24 C8 22 7 18 9 15 Z"
        fill="var(--color-primary)"
        fillOpacity="0.25"
        stroke="var(--color-primary)"
        strokeWidth="1.5"
      />
      <circle cx="16" cy="19" r="1.5" fill="var(--color-primary)" />
    </svg>
  );
}
