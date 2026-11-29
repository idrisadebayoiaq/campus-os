"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function ClassRosterRemove({
  classId,
  userId,
  name,
}: {
  classId: string;
  userId: string;
  name: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (!window.confirm(`Remove ${name} from this class? They will also leave the class chat.`)) return;
    setBusy(true);
    setError(null);
    const { error: err } = await createClient().rpc("remove_class_student", {
      p_class: classId,
      p_user: userId,
    });
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    router.refresh();
  }

  return (
    <div className="flex items-center gap-2">
      {error ? <span className="text-xs text-danger">{error}</span> : null}
      <button
        type="button"
        disabled={busy}
        onClick={() => void remove()}
        className="rounded-full border border-border px-3 py-1 text-xs font-medium text-danger hover:bg-surface disabled:opacity-50"
      >
        {busy ? "Removing…" : "Remove"}
      </button>
    </div>
  );
}
