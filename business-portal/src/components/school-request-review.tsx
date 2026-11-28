"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Input } from "@/components/ui";
import { createClient } from "@/lib/supabase/client";

export type SchoolRequestRow = {
  id: string;
  school_name: string;
  school_email: string;
  contact_email: string;
  full_name: string;
  title: string | null;
  phone: string | null;
  note: string | null;
  created_at: string;
};

export function SchoolRequestReview({ request: r }: { request: SchoolRequestRow }) {
  const router = useRouter();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const domain = r.school_email.split("@")[1] ?? "";
  const href = `/admin/schools?${new URLSearchParams({
    request: r.id,
    email: r.contact_email,
    name: r.full_name,
    title: r.title ?? "School Administrator",
    domain,
    school: r.school_name,
  }).toString()}#register`;

  async function reject() {
    setBusy(true);
    setError(null);
    const { error: e } = await createClient().rpc("reject_school_access_request", { p_id: r.id, p_note: note });
    setBusy(false);
    if (e) setError(e.message);
    else router.refresh();
  }

  return (
    <article className="space-y-3 rounded-xl border border-border p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">{r.school_name}</p>
          <p className="text-muted">
            {r.full_name}
            {r.title ? ` · ${r.title}` : ""}
          </p>
        </div>
        <span className="text-xs text-muted">{new Date(r.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>
      </div>
      <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[8rem_1fr]">
        <dt className="text-muted">School email</dt>
        <dd className="break-all">{r.school_email}</dd>
        <dt className="text-muted">Login email</dt>
        <dd className="break-all">{r.contact_email}</dd>
        {r.phone ? (
          <>
            <dt className="text-muted">Phone</dt>
            <dd>{r.phone}</dd>
          </>
        ) : null}
        {r.note ? (
          <>
            <dt className="text-muted">Note</dt>
            <dd>{r.note}</dd>
          </>
        ) : null}
      </dl>
      {rejecting ? (
        <div className="space-y-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason shown to them (optional)" maxLength={300} />
          <div className="flex gap-2">
            <Button type="button" className="!h-9 !px-4" onClick={() => void reject()} disabled={busy}>
              {busy ? "Saving…" : "Reject request"}
            </Button>
            <Button type="button" variant="secondary" className="!h-9 !px-4" onClick={() => setRejecting(false)}>
              Back
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Link href={href} className="inline-flex h-9 items-center rounded-full bg-accent px-4 text-sm font-semibold text-on-accent">
            Approve and link school
          </Link>
          <Button type="button" variant="secondary" className="!h-9 !px-4" onClick={() => setRejecting(true)}>
            Reject
          </Button>
        </div>
      )}
      {error ? <p className="text-danger">{error}</p> : null}
    </article>
  );
}
