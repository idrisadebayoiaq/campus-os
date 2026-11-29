"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

export type JoinRequest = {
  user_id: string;
  name: string;
  email: string | null;
  matric_number: string | null;
  requested_at: string;
};

/** Students who used the join code on a class that needs approval. */
export function ClassJoinRequests({ classId, requests }: { classId: string; requests: JoinRequest[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function respond(userId: string, accept: boolean) {
    setBusy(userId);
    setError(null);
    const { error: err } = await createClient().rpc("respond_class_join", { p_class: classId, p_user: userId, p_accept: accept });
    setBusy(null);
    if (err) {
      setError(err.message);
      return;
    }
    router.refresh();
  }

  if (!requests.length) return null;
  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-medium">Waiting for approval · {requests.length}</h2>
        <p className="text-sm text-muted">These students used the join code. They get into the class and its chat once you approve.</p>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <ul className="divide-y divide-border rounded-xl border border-border">
        {requests.map((r) => (
          <li key={r.user_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <div>
              <p className="font-medium">{r.name}</p>
              <p className="text-xs text-muted">
                {[r.matric_number, r.email, `asked ${new Date(r.requested_at).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="flex gap-2">
              <Button className="h-9" disabled={busy !== null} onClick={() => respond(r.user_id, true)}>
                Approve
              </Button>
              <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => respond(r.user_id, false)}>
                Decline
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
