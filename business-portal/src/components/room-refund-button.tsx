"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

/** Refunds a room payment that is still held (pending). The student also leaves the room. */
export function RoomRefundButton({ paymentId, amountLabel }: { paymentId: string; amountLabel: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refund() {
    const reason = window.prompt(`Refund ${amountLabel}? The student gets the money back and leaves the room.\n\nReason (optional):`, "");
    if (reason === null) return;
    setBusy(true);
    setError(null);
    try {
      await rpc(createClient(), "room_refund", { p_payment: paymentId, p_reason: reason.trim() || null });
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={refund}
        disabled={busy}
        className="rounded-full border border-border px-3 py-1 text-xs font-medium hover:bg-surface disabled:opacity-50"
      >
        {busy ? "Refunding…" : "Refund"}
      </button>
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </span>
  );
}
