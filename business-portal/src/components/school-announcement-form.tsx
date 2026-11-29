"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui";

type ScopeOption = { id: string; name: string };
const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export function SchoolAnnouncementForm({
  institutionId,
  faculties = [],
  departments = [],
}: {
  institutionId: string;
  faculties?: ScopeOption[];
  departments?: ScopeOption[];
}) {
  const router = useRouter();
  const [scope, setScope] = useState<"school" | "faculty" | "department">("school");
  const [scopeId, setScopeId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const scopeOptions = scope === "faculty" ? faculties : scope === "department" ? departments : [];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (scope !== "school" && !scopeId) {
      setError(`Select a ${scope}.`);
      return;
    }
    setLoading(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { error: insertError } = await supabase.from("school_announcements").insert({
      institution_id: institutionId,
      author_user_id: user!.id,
      title: String(form.get("title") || "").trim(),
      body: String(form.get("body") || "").trim(),
      audience: String(form.get("audience") || "all"),
      scope,
      scope_id: scope === "school" ? null : scopeId,
    });
    setLoading(false);
    if (insertError) {
      setError(insertError.message);
      return;
    }
    (event.target as HTMLFormElement).reset();
    setScope("school");
    setScopeId("");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-xl border border-border p-4">
      <Field label="Title">
        <Input name="title" required />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Audience">
          <select name="audience" className={selectClass} defaultValue="all">
            <option value="all">Everyone (students & lecturers)</option>
            <option value="students">Students only</option>
            <option value="lecturers">Lecturers only</option>
          </select>
        </Field>
        <Field label="Target">
          <select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as "school" | "faculty" | "department");
              setScopeId("");
            }}
            className={selectClass}
          >
            <option value="school">Entire school</option>
            {faculties.length ? <option value="faculty">One faculty</option> : null}
            {departments.length ? <option value="department">One department</option> : null}
          </select>
        </Field>
      </div>
      {scope !== "school" ? (
        <Field label={scope === "faculty" ? "Faculty" : "Department"}>
          <select
            value={scopeId}
            onChange={(e) => setScopeId(e.target.value)}
            required
            className={selectClass}
          >
            <option value="">Choose {scope}…</option>
            {scopeOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field label="Message">
        <textarea
          name="body"
          required
          rows={4}
          className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
        />
      </Field>
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      <Button type="submit" disabled={loading}>
        {loading ? "Publishing…" : "Publish"}
      </Button>
    </form>
  );
}
