import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in · HydroCast" },
      { name: "description", content: "Sign in or request a client account for the HydroCast flood monitoring console." },
    ],
  }),
  component: AuthPage,
});

const emailSchema = z.string().trim().email("Enter a valid email").max(255);
const passwordSchema = z.string().min(8, "Password must be at least 8 characters").max(72);
const nameSchema = z.string().trim().min(1, "Enter your name").max(120);

function AuthPage() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { session, loading } = useAuth();

  useEffect(() => {
    if (!loading && session) navigate({ to: "/", replace: true });
  }, [loading, session, navigate]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const em = emailSchema.parse(email);
      const pw = passwordSchema.parse(password);
      setBusy(true);
      if (mode === "signup") {
        const name = nameSchema.parse(fullName);
        const { error } = await supabase.auth.signUp({
          email: em,
          password: pw,
          options: {
            emailRedirectTo: `${window.location.origin}/`,
            data: { full_name: name },
          },
        });
        if (error) throw error;
        setMsg("Account created. An administrator will review it before you can register hardware.");
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email: em, password: pw });
        if (error) throw error;
        navigate({ to: "/", replace: true });
      }
    } catch (e: unknown) {
      const message = e instanceof z.ZodError ? e.issues[0]?.message : e instanceof Error ? e.message : "Something went wrong";
      setErr(message ?? "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-lg border border-primary/30 bg-panel-elevated">
            <svg width="24" height="24" viewBox="0 0 32 32" fill="none">
              <path
                d="M16 6 L23 15 C25 18 24 22 20 24 C17.5 25 14.5 25 12 24 C8 22 7 18 9 15 Z"
                fill="var(--color-primary)"
                fillOpacity="0.25"
                stroke="var(--color-primary)"
                strokeWidth="1.5"
              />
            </svg>
          </div>
          <h1 className="text-xl font-semibold tracking-tight">HydroCast Console</h1>
          <p className="mt-1 text-xs uppercase tracking-[0.18em] text-muted-foreground">
            Predictive flood early warning
          </p>
        </div>

        <div className="panel p-6">
          <div className="mb-5 flex gap-1 rounded-md border border-border bg-panel-elevated p-1">
            <TabBtn active={mode === "signin"} onClick={() => setMode("signin")}>Sign in</TabBtn>
            <TabBtn active={mode === "signup"} onClick={() => setMode("signup")}>Create account</TabBtn>
          </div>

          <form onSubmit={submit} className="space-y-3">
            {mode === "signup" && (
              <Field label="Full name">
                <input
                  className={inputClass}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Jane Rivers"
                  required
                />
              </Field>
            )}
            <Field label="Email">
              <input
                type="email"
                className={inputClass}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </Field>
            <Field label="Password">
              <input
                type="password"
                className={inputClass}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                required
              />
            </Field>

            {err && <div className="rounded-md border border-risk-danger/40 bg-risk-danger/10 px-3 py-2 text-xs text-risk-danger">{err}</div>}
            {msg && <div className="rounded-md border border-risk-safe/40 bg-risk-safe/10 px-3 py-2 text-xs text-risk-safe">{msg}</div>}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
            </button>
          </form>

          <p className="mt-4 text-center text-[11px] text-muted-foreground">
            {mode === "signup"
              ? "New accounts are pending until an administrator approves them."
              : "Approved clients can register gateways and monitor their nodes."}
          </p>
        </div>
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-md border border-input bg-panel-elevated px-3 py-2 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/30";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
        active ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}
