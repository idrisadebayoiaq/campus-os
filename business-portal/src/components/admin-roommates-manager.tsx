"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

export type AdminRoommatePost = {
  id: string;
  poster: string | null;
  campus: string | null;
  space: string;
  area: string | null;
  budget: string | null;
  gender: string;
  note: string | null;
  status: string;
  interests: number;
  open_reports: number;
  created_at: string;
  expires_at: string;
};

const STATUSES = [
  { value: "open", label: "Open" },
  { value: "found", label: "Found" },
  { value: "closed", label: "Closed" },
  { value: "", label: "All" },
];

export function AdminRoommatesManager({ posts, status }: { posts: AdminRoommatePost[]; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function close(post: AdminRoommatePost) {
    const reason = window.prompt("Reason (sent to the poster)", "This post broke the community rules.");
    if (reason === null) return;
    setBusy(post.id);
    setError(null);
    try {
      await rpc(createClient(), "admin_close_roommate_post", { p_id: post.id, p_reason: reason });
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <select
        value={status}
        onChange={(e) => router.push(`/admin/roommates?status=${e.target.value}`)}
        aria-label="Show"
        className="h-10 rounded-2xl border border-border bg-bg px-3 text-sm"
      >
        {STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!posts.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No roommate posts here.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {posts.map((p) => (
            <li key={p.id} className="space-y-2 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">
                    {p.poster ?? "Student"}
                    {p.space === "prep" ? <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs">Prep</span> : null}
                    {p.open_reports ? (
                      <span className="ml-2 rounded-full bg-danger px-2 py-0.5 text-xs text-white">
                        {p.open_reports} report{p.open_reports === 1 ? "" : "s"}
                      </span>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted">
                    {[p.campus, p.area, p.budget, p.gender, `${p.interests} interested`].filter(Boolean).join(" · ")}
                  </p>
                  {p.note ? <p className="mt-1 text-muted">{p.note}</p> : null}
                </div>
                <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold capitalize">{p.status}</span>
              </div>
              {p.status !== "closed" ? (
                <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => void close(p)}>
                  {busy === p.id ? "Closing…" : "Close post"}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
