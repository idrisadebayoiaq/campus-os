"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Input } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

export type MaintenanceRow = {
  id: string;
  unit: string;
  tenant: string;
  category: string;
  title: string;
  details: string | null;
  urgency: string;
  status: string;
  business_note: string | null;
  created_at: string;
  resolved_at: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  open: "New",
  in_progress: "In progress",
  resolved: "Fixed",
  closed: "Closed",
  cancelled: "Cancelled by tenant",
};

const ACTIONS: Record<string, { status: string; label: string; primary?: boolean }[]> = {
  open: [
    { status: "in_progress", label: "Start work", primary: true },
    { status: "resolved", label: "Mark fixed" },
    { status: "closed", label: "Close" },
  ],
  in_progress: [
    { status: "resolved", label: "Mark fixed", primary: true },
    { status: "closed", label: "Close" },
  ],
  resolved: [{ status: "open", label: "Reopen" }],
  closed: [{ status: "open", label: "Reopen" }],
  cancelled: [],
};

export function MaintenanceBoard({ requests }: { requests: MaintenanceRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function update(r: MaintenanceRow, status: string) {
    setBusy(r.id);
    const supabase = createClient();
    const note = (notes[r.id] ?? "").trim();
    const { error } = await supabase.rpc("update_maintenance_request", {
      p_request: r.id,
      p_status: status,
      p_note: note || null,
    });
    setBusy(null);
    setMessage(error ? { ok: false, text: error.message } : { ok: true, text: `Updated. ${r.tenant} has been told.` });
    if (!error) setNotes((n) => ({ ...n, [r.id]: "" }));
    router.refresh();
  }

  return (
    <div className="space-y-3">
      {message ? <p className={`text-sm ${message.ok ? "text-muted" : "text-red-600"}`}>{message.text}</p> : null}
      {requests.map((r) => {
        const urgent = r.urgency === "urgent" && (r.status === "open" || r.status === "in_progress");
        const actions = ACTIONS[r.status] ?? [];
        return (
          <article key={r.id} className="space-y-3 rounded-2xl border border-border p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">{r.title}</p>
                <p className="text-muted">
                  {r.unit} · {r.tenant} · {r.category} · {new Date(r.created_at).toLocaleDateString()}
                </p>
                <div className="mt-1 flex flex-wrap gap-2">
                  <span className="inline-block rounded-full border border-border px-2 py-0.5 text-xs text-muted">
                    {STATUS_LABEL[r.status] ?? r.status}
                  </span>
                  {urgent ? <span className="inline-block rounded-full bg-red-500/10 px-2 py-0.5 text-xs text-red-600">Urgent</span> : null}
                </div>
              </div>
            </div>
            {r.details ? <p className="whitespace-pre-wrap">{r.details}</p> : null}
            {r.business_note ? (
              <p className="rounded-xl bg-surface px-3 py-2 text-muted">
                <span className="font-medium text-fg">Your note:</span> {r.business_note}
              </p>
            ) : null}
            {actions.length ? (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="!h-9 max-w-sm flex-1"
                  placeholder="Note for the tenant (optional)"
                  maxLength={800}
                  value={notes[r.id] ?? ""}
                  onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                />
                {actions.map((a) => (
                  <Button
                    key={a.status}
                    type="button"
                    variant={a.primary ? "primary" : "secondary"}
                    className="!h-9 !px-4"
                    disabled={busy === r.id}
                    onClick={() => update(r, a.status)}
                  >
                    {a.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
