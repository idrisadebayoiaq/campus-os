"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { messageOf, rpc, statusLabel, type RoomRow } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

const WEB = process.env.NEXT_PUBLIC_STUDENT_WEB_URL || "https://campusos-stud.vercel.app";

export function RoomStatusBar({ room, planOk }: { room: RoomRow; planOk: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  async function setStatus(status: "published" | "paused" | "closed") {
    if (status === "closed" && !confirm("Close this room? Subscriptions stop and students lose access. This cannot be undone.")) return;
    setBusy(true);
    setError(null);
    try {
      await rpc(createClient(), "set_room_status", { p_room: room.id, p_status: status });
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      /* clipboard blocked */
    }
  }

  const link = `${WEB}/r/${room.slug}`;
  const locked = room.status === "closed";

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold">{statusLabel(room.status, room.paused_reason)}</span>
        <span className="text-sm text-muted">
          {room.member_count}
          {room.capacity ? ` / ${room.capacity}` : ""} students
        </span>
        <div className="ml-auto flex flex-wrap gap-2">
          {room.status === "draft" || room.status === "paused" ? (
            <Button disabled={busy || !planOk} onClick={() => setStatus("published")} className="h-9">
              {room.status === "draft" ? "Publish" : "Open room"}
            </Button>
          ) : null}
          {room.status === "published" ? (
            <Button variant="secondary" disabled={busy} onClick={() => setStatus("paused")} className="h-9">
              Pause
            </Button>
          ) : null}
          {!locked && room.status !== "draft" ? (
            <Button variant="ghost" disabled={busy} onClick={() => setStatus("closed")} className="h-9">
              Close room
            </Button>
          ) : null}
        </div>
      </div>
      {room.status === "draft" && !planOk ? <p className="text-sm text-muted">Pay your CampusOS plan to publish this room.</p> : null}
      {room.status !== "draft" ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Invite code</span>
          <button type="button" onClick={() => copy("code", room.invite_code)} className="rounded-lg border border-border bg-bg px-3 py-1 font-mono text-sm">
            {room.invite_code}
          </button>
          <button type="button" onClick={() => copy("link", link)} className="rounded-lg border border-border bg-bg px-3 py-1 text-sm">
            Copy share link
          </button>
          {copied ? <span className="text-xs text-muted">Copied {copied}</span> : null}
        </div>
      ) : null}
      {error ? <p className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}
