"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { messageOf, naira, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Member = {
  user_id: string;
  name: string;
  role: "owner" | "admin" | "member";
  status: string;
  joined_at: string;
  last_attended_at: string | null;
  classes_attended: number;
  paid_until: string | null;
  price: number | null;
};

export function RoomMembersPanel({ roomId, members, paid }: { roomId: string; members: Member[]; paid: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");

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

  const supabase = createClient();
  const shown = members.filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()));
  const active = members.filter((m) => m.status === "active").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {active} active · {members.filter((m) => m.status === "waitlist").length} on the waitlist
        </p>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search students"
          className="h-10 w-full max-w-xs rounded-2xl border border-border bg-bg px-3 text-sm outline-none focus:border-accent"
        />
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!shown.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No students yet. Share your invite code to bring people in.</p>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {shown.map((m) => (
            <li key={m.user_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-medium">
                  {m.name}{" "}
                  {m.role !== "member" ? <span className="ml-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold">{m.role === "owner" ? "You" : "Admin"}</span> : null}
                  {m.status !== "active" ? <span className="ml-1 rounded-full bg-surface px-2 py-0.5 text-xs text-muted">{m.status}</span> : null}
                </p>
                <p className="text-xs text-muted">
                  {m.classes_attended} classes attended
                  {m.last_attended_at ? ` · last ${new Date(m.last_attended_at).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}` : " · not attended yet"}
                  {paid && m.paid_until ? ` · paid to ${new Date(m.paid_until).toLocaleDateString("en-NG", { day: "numeric", month: "short" })} (${naira(m.price)})` : ""}
                </p>
              </div>
              {m.role !== "owner" ? (
                <div className="flex flex-wrap gap-2">
                  {m.status === "active" ? (
                    <Button
                      variant="secondary"
                      className="h-9"
                      disabled={busy !== null}
                      onClick={() => run(m.user_id, async () => void (await rpc(supabase, "set_room_member_role", { p_room: roomId, p_user: m.user_id, p_role: m.role === "admin" ? "member" : "admin" })))}
                    >
                      {m.role === "admin" ? "Remove admin" : "Make admin"}
                    </Button>
                  ) : null}
                  {m.role === "member" ? (
                    <>
                      <Button
                        variant="ghost"
                        className="h-9"
                        disabled={busy !== null}
                        onClick={() => confirm(`Remove ${m.name} from the room?`) && run(m.user_id, async () => void (await rpc(supabase, "remove_room_member", { p_room: roomId, p_user: m.user_id, p_ban: false })))}
                      >
                        Remove
                      </Button>
                      <Button
                        variant="ghost"
                        className="h-9"
                        disabled={busy !== null}
                        onClick={() => confirm(`Ban ${m.name}? They cannot join this room again.`) && run(m.user_id, async () => void (await rpc(supabase, "remove_room_member", { p_room: roomId, p_user: m.user_id, p_ban: true })))}
                      >
                        Ban
                      </Button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
