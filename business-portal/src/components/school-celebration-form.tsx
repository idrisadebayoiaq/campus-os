"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui";

type Option = { id: string; name: string };
const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";
const LEVELS = ["100", "200", "300", "400", "500", "600"];
const KINDS = [
  ["matriculation", "Matriculation"],
  ["graduation", "Graduation"],
  ["convocation", "Convocation"],
  ["birthday", "Birthday"],
  ["custom", "Other event"],
] as const;

export function SchoolCelebrationForm({
  institutionId,
  campuses,
  departments,
}: {
  institutionId: string;
  campuses: Option[];
  departments: Option[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const supabase = createClient();
    const { error: rpcError } = await supabase.rpc("school_set_celebration", {
      p_institution: institutionId,
      p_campus: String(form.get("campus") || "") || null,
      p_department: String(form.get("department") || "") || null,
      p_level: String(form.get("level") || "") || null,
      p_kind: String(form.get("kind") || "custom"),
      p_date: String(form.get("date") || ""),
      p_title: String(form.get("title") || "").trim() || null,
      p_message: String(form.get("message") || "").trim() || null,
    });
    setLoading(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-xl border border-border p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Event">
          <select name="kind" className={selectClass} defaultValue="matriculation">
            {KINDS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Date">
          <Input name="date" type="date" required />
        </Field>
      </div>
      <Field label="Title (optional)">
        <Input name="title" maxLength={60} placeholder="Matriculation Day" />
      </Field>
      <Field label="Message (optional)">
        <Input name="message" maxLength={160} placeholder="Welcome to the family." />
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Campus">
          <select name="campus" className={selectClass} defaultValue="">
            <option value="">All campuses</option>
            {campuses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Department">
          <select name="department" className={selectClass} defaultValue="">
            <option value="">All departments</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Level">
          <select name="level" className={selectClass} defaultValue="">
            <option value="">All levels</option>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l} level
              </option>
            ))}
          </select>
        </Field>
      </div>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button type="submit" disabled={loading}>
        {loading ? "Saving…" : "Celebrate"}
      </Button>
    </form>
  );
}

export function DeleteCelebrationButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="text-xs text-danger underline disabled:opacity-50"
      onClick={async () => {
        setBusy(true);
        await createClient().rpc("school_delete_celebration", { p_id: id });
        setBusy(false);
        router.refresh();
      }}
    >
      Remove
    </button>
  );
}
