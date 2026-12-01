import { useEffect, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";

interface Props {
  children: ReactNode;
  requireApproved?: boolean;
  requireAdmin?: boolean;
}

export function AuthGate({ children, requireApproved = true, requireAdmin = false }: Props) {
  const { loading, session, profile, isAdmin } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (loading) return;
    if (!session) {
      navigate({ to: "/auth", replace: true });
    }
  }, [loading, session, navigate]);

  if (loading || !session) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        Loading…
      </div>
    );
  }

  if (requireAdmin && !isAdmin) {
    return <BlockedScreen title="Admins only" message="This area is restricted to administrators." />;
  }

  if (requireApproved && !isAdmin) {
    const status = profile?.approval_status ?? "pending";
    if (status !== "approved") {
      return (
        <BlockedScreen
          title={status === "rejected" ? "Account rejected" : "Awaiting admin approval"}
          message={
            status === "rejected"
              ? "Your account request was declined. Contact your administrator for details."
              : "Your account has been created. An administrator will review and approve it shortly. You'll be able to register gateways and nodes once approved."
          }
        />
      );
    }
  }

  return <>{children}</>;
}

function BlockedScreen({ title, message }: { title: string; message: string }) {
  const { profile, signOut } = useAuth();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="panel max-w-md p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-primary">
            <circle cx="12" cy="12" r="10" />
            <path d="M12 6v6l4 2" />
          </svg>
        </div>
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{message}</p>
        {profile && (
          <div className="mt-4 rounded-md border border-border bg-panel-elevated px-3 py-2 text-left font-mono text-[11px] text-muted-foreground">
            Signed in as {profile.email}
          </div>
        )}
        <button
          onClick={() => signOut()}
          className="mt-4 w-full rounded-md border border-border px-3 py-2 text-sm hover:bg-panel-elevated"
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
