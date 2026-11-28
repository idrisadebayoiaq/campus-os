"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

type Review = { user_id: string; name: string; rating: number; comment: string; tutor_reply: string | null; created_at: string };

export function RoomReviewsPanel({ roomId, reviews, avg, count }: { roomId: string; reviews: Review[]; avg: number; count: number }) {
  const router = useRouter();
  const [reply, setReply] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(r: Review) {
    const text = (reply[r.user_id] ?? "").trim();
    if (!text) return;
    setBusy(r.user_id);
    setError(null);
    try {
      await rpc(createClient(), "reply_room_review", { p_room: roomId, p_user: r.user_id, p_reply: text });
      setReply((s) => ({ ...s, [r.user_id]: "" }));
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">{count ? `★ ${avg.toFixed(1)} from ${count} review${count === 1 ? "" : "s"}. Only students who attended a class can review.` : "Students who attend a class can leave a review."}</p>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {!reviews.length ? (
        <p className="rounded-2xl border border-dashed border-border bg-surface px-5 py-10 text-center text-sm text-muted">No reviews yet.</p>
      ) : (
        <ul className="space-y-3">
          {reviews.map((r) => (
            <li key={r.user_id} className="space-y-2 rounded-2xl border border-border p-4">
              <div className="flex items-center justify-between gap-3">
                <p className="font-medium">{r.name}</p>
                <p className="text-sm">{"★".repeat(r.rating)}<span className="text-muted">{"★".repeat(5 - r.rating)}</span></p>
              </div>
              {r.comment ? <p className="text-sm">{r.comment}</p> : null}
              {r.tutor_reply ? (
                <p className="rounded-xl bg-surface px-3 py-2 text-sm">
                  <span className="font-medium">Your reply: </span>
                  {r.tutor_reply}
                </p>
              ) : null}
              <div className="flex gap-2">
                <input
                  value={reply[r.user_id] ?? ""}
                  onChange={(e) => setReply((s) => ({ ...s, [r.user_id]: e.target.value }))}
                  placeholder={r.tutor_reply ? "Change your reply" : "Reply publicly"}
                  maxLength={1000}
                  className="h-10 flex-1 rounded-2xl border border-border bg-bg px-3 text-sm outline-none focus:border-accent"
                />
                <Button variant="secondary" className="h-10" disabled={busy !== null || !(reply[r.user_id] ?? "").trim()} onClick={() => send(r)}>
                  Reply
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
