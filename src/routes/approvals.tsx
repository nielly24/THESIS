import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { AppShell } from "@/components/AppShell";
import { AuthGate } from "@/components/AuthGate";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/approvals")({
  head: () => ({
    meta: [
      { title: "Approvals · HydroCast" },
      { name: "description", content: "Review and approve pending client accounts." },
    ],
  }),
  component: () => (
    <AuthGate requireAdmin>
      <div className="flex min-h-screen flex-col">
        <AppShell />
        <ApprovalsPage />
      </div>
    </AuthGate>
  ),
});

interface Row {
  id: string;
  email: string;
  full_name: string | null;
  approval_status: "pending" | "approved" | "rejected";
  created_at: string;
}

function ApprovalsPage() {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["profiles-all"],
    queryFn: async (): Promise<Row[]> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, email, full_name, approval_status, created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Row[];
    },
  });

  const mutate = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: "approved" | "rejected" | "pending" }) => {
      const { error } = await supabase.from("profiles").update({ approval_status: status }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["profiles-all"] }),
  });

  const rows = query.data ?? [];
  const pending = rows.filter((r) => r.approval_status === "pending");
  const others = rows.filter((r) => r.approval_status !== "pending");

  return (
    <div className="mx-auto w-full max-w-[1200px] px-6 py-5">
      <div className="mb-4">
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Admin</div>
        <h1 className="mt-1 text-lg font-semibold tracking-tight">Account approvals</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Review client sign-ups. Approved clients can register their own gateway and edge nodes.
        </p>
      </div>

      <Section title={`Pending (${pending.length})`}>
        {pending.length === 0 ? (
          <Empty>No pending accounts.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {pending.map((r) => (
              <RowItem key={r.id} row={r} onAction={(status) => mutate.mutate({ id: r.id, status })} />
            ))}
          </ul>
        )}
      </Section>

      <Section title={`Reviewed (${others.length})`}>
        {others.length === 0 ? (
          <Empty>No reviewed accounts yet.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {others.map((r) => (
              <RowItem key={r.id} row={r} onAction={(status) => mutate.mutate({ id: r.id, status })} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel mb-4">
      <header className="border-b border-border p-4">
        <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">{title}</div>
      </header>
      {children}
    </section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="px-4 py-6 text-center text-xs text-muted-foreground">{children}</div>;
}

function RowItem({ row, onAction }: { row: Row; onAction: (s: "approved" | "rejected" | "pending") => void }) {
  const badge =
    row.approval_status === "approved"
      ? "bg-risk-safe/15 text-risk-safe border-risk-safe/30"
      : row.approval_status === "rejected"
        ? "bg-risk-danger/15 text-risk-danger border-risk-danger/30"
        : "bg-primary/15 text-primary border-primary/30";
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-4">
      <div>
        <div className="flex items-center gap-2">
          <span className="font-medium">{row.full_name || "—"}</span>
          <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${badge}`}>
            {row.approval_status}
          </span>
        </div>
        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
          {row.email} · joined {new Date(row.created_at).toLocaleDateString()}
        </div>
      </div>
      <div className="flex gap-2">
        {row.approval_status !== "approved" && (
          <button
            onClick={() => onAction("approved")}
            className="rounded-md bg-risk-safe/20 px-3 py-1.5 text-xs font-medium text-risk-safe hover:bg-risk-safe/30"
          >
            Approve
          </button>
        )}
        {row.approval_status !== "rejected" && (
          <button
            onClick={() => onAction("rejected")}
            className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-panel-elevated"
          >
            Reject
          </button>
        )}
        {row.approval_status !== "pending" && (
          <button
            onClick={() => onAction("pending")}
            className="rounded-md border border-border px-3 py-1.5 text-xs text-muted-foreground hover:bg-panel-elevated"
          >
            Reset
          </button>
        )}
      </div>
    </li>
  );
}
