"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { Button } from "@/components/ui";
import { messageOf, naira, rpc, statusLabel } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

export type AdminRoom = {
  id: string;
  title: string;
  status: string;
  paused_reason: string | null;
  billing: string;
  price: number;
  member_count: number;
  rating_avg: number;
  rating_count: number;
  featured_until: string | null;
  business_profiles: { display_name: string; tutor_level: string } | { display_name: string; tutor_level: string }[] | null;
};

export function AdminRoomsManager({ rooms, q, status }: { rooms: AdminRoom[]; q: string; status: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supabase = createClient();

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const params = new URLSearchParams();
    if (f.get("q")) params.set("q", String(f.get("q")));
    if (f.get("status")) params.set("status", String(f.get("status")));
    router.push(`/admin/rooms?${params.toString()}`);
  }

  return (
    <div className="space-y-4">
      <form onSubmit={search} className="flex flex-wrap gap-2">
        <input name="q" defaultValue={q} placeholder="Search by title" className="h-10 flex-1 rounded-2xl border border-border bg-bg px-3 text-sm outline-none focus:border-accent" />
        <select name="status" defaultValue={status} className="h-10 rounded-2xl border border-border bg-bg px-3 text-sm">
          <option value="">Any status</option>
          <option value="published">Published</option>
          <option value="paused">Paused</option>
          <option value="draft">Draft</option>
          <option value="closed">Closed</option>
        </select>
        <Button type="submit" className="h-10">
          Search
        </Button>
      </form>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!rooms.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No rooms match.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {rooms.map((r) => {
            const biz = Array.isArray(r.business_profiles) ? r.business_profiles[0] : r.business_profiles;
            const featured = r.featured_until && new Date(r.featured_until) > new Date();
            return (
              <li key={r.id} className="space-y-2 px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {r.title} {featured ? <span className="ml-2 rounded-full bg-accent px-2 py-0.5 text-xs text-on-accent">Featured</span> : null}
                    </p>
                    <p className="text-xs text-muted">
                      {biz?.display_name ?? "Tutor"} {biz?.tutor_level ? `(${biz.tutor_level})` : ""} · {r.billing === "free" ? "Free" : `${naira(r.price)} / month`} · {r.member_count} students
                      {r.rating_count ? ` · ★ ${Number(r.rating_avg).toFixed(1)}` : ""}
                    </p>
                  </div>
                  <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold">{statusLabel(r.status, r.paused_reason)}</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {r.status === "published" ? (
                    <>
                      {featured ? (
                        <Button variant="secondary" className="h-9" disabled={busy !== null} onClick={() => run(r.id, async () => void (await rpc(supabase, "feature_room", { p_room: r.id, p_days: 0 })))}>
                          Remove from featured
                        </Button>
                      ) : (
                        [7, 30].map((d) => (
                          <Button key={d} variant="secondary" className="h-9" disabled={busy !== null} onClick={() => run(r.id, async () => void (await rpc(supabase, "feature_room", { p_room: r.id, p_days: d })))}>
                            Feature {d} days
                          </Button>
                        ))
                      )}
                      <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => confirm("Pause this room? Students keep their seats.") && run(r.id, async () => void (await rpc(supabase, "set_room_status", { p_room: r.id, p_status: "paused" })))}>
                        Pause
                      </Button>
                    </>
                  ) : null}
                  {r.status === "paused" ? (
                    <Button variant="secondary" className="h-9" disabled={busy !== null} onClick={() => run(r.id, async () => void (await rpc(supabase, "set_room_status", { p_room: r.id, p_status: "published" })))}>
                      Open again
                    </Button>
                  ) : null}
                  {r.status !== "closed" && r.status !== "draft" ? (
                    <Button variant="ghost" className="h-9" disabled={busy !== null} onClick={() => confirm("Close this room for good? Subscriptions are cancelled.") && run(r.id, async () => void (await rpc(supabase, "set_room_status", { p_room: r.id, p_status: "closed" })))}>
                      Close
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
