"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { messageOf, rpc } from "@/lib/rooms";
import { createClient } from "@/lib/supabase/client";

/** Refunds a room payment that is still held (pending). The student also leaves the room. */
export function RoomRefundButton({ paymentId, amountLabel }: { paymentId: string; amountLabel: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refund() {
    setBusy(true);
    setError(null);
    try {
      await rpc(createClient(), "room_refund", { p_payment: paymentId, p_reason: reason.trim() || null });
      setOpen(false);
      setReason("");
      router.refresh();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (open) {
    return (
      <span className="inline-flex flex-wrap items-center gap-2">
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={`Reason to refund ${amountLabel} (optional)`}
          className="h-8 rounded-full border border-border bg-bg px-3 text-xs outline-none focus:border-accent"
        />
        <button
          type="button"
          onClick={refund}
          disabled={busy}
          className="rounded-full border border-border bg-accent px-3 py-1 text-xs font-medium text-on-accent disabled:opacity-50"
        >
          {busy ? "Refunding…" : "Confirm"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={busy}
          className="rounded-full border border-border px-3 py-1 text-xs font-medium hover:bg-surface"
        >
          Back
        </button>
        {error ? <span className="text-xs text-danger">{error}</span> : null}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={busy}
        className="rounded-full border border-border px-3 py-1 text-xs font-medium hover:bg-surface disabled:opacity-50"
      >
        Refund
      </button>
      {error ? <span className="text-xs text-danger">{error}</span> : null}
    </span>
  );
}
