"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui";

export type FacultyOption = { id: string; name: string };
export type DepartmentRow = { id: string; name: string; faculty_id: string | null };

const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export function SchoolDepartmentForm({
  institutionId,
  faculties = [],
}: {
  institutionId: string;
  faculties?: FacultyOption[];
}) {
  const router = useRouter();
  const [facError, setFacError] = useState<string | null>(null);
  const [facLoading, setFacLoading] = useState(false);
  const [depError, setDepError] = useState<string | null>(null);
  const [depLoading, setDepLoading] = useState(false);

  async function onAddFaculty(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFacLoading(true);
    setFacError(null);
    const form = new FormData(event.currentTarget);
    const name = String(form.get("faculty_name") || "").trim();
    const { error } = await createClient().from("faculties").insert({
      institution_id: institutionId,
      name,
    });
    setFacLoading(false);
    if (error) {
      setFacError(error.message);
      return;
    }
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  async function onAddDepartment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDepLoading(true);
    setDepError(null);
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const facultyId = String(form.get("faculty_id") || "").trim() || null;
    const { error } = await createClient().from("departments").insert({
      institution_id: institutionId,
      name,
      faculty_id: facultyId,
    });
    setDepLoading(false);
    if (error) {
      setDepError(error.message);
      return;
    }
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onAddFaculty} className="space-y-3 rounded-xl border border-border p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1">
            <Field label="New faculty">
              <Input name="faculty_name" required placeholder="Faculty of Science" />
            </Field>
          </div>
          <Button type="submit" variant="secondary" disabled={facLoading}>
            {facLoading ? "Adding…" : "Add faculty"}
          </Button>
        </div>
        {facError ? <p className="text-sm text-danger">{facError}</p> : null}
      </form>

      <form onSubmit={onAddDepartment} className="space-y-3 rounded-xl border border-border p-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_220px_auto] sm:items-end">
          <Field label="New department">
            <Input name="name" required placeholder="Computer Science" />
          </Field>
          <Field label="Faculty (optional)">
            <select name="faculty_id" defaultValue="" className={selectClass}>
              <option value="">No faculty</option>
              {faculties.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </Field>
          <Button type="submit" disabled={depLoading}>
            {depLoading ? "Adding…" : "Add department"}
          </Button>
        </div>
        {depError ? <p className="text-sm text-danger">{depError}</p> : null}
      </form>
    </div>
  );
}

export function DepartmentListManager({
  faculties,
  departments,
}: {
  faculties: FacultyOption[];
  departments: DepartmentRow[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function assignFaculty(deptId: string, facultyId: string) {
    setBusy(deptId);
    setError(null);
    const { error: err } = await createClient()
      .from("departments")
      .update({ faculty_id: facultyId || null })
      .eq("id", deptId);
    setBusy(null);
    if (err) setError(err.message);
    else router.refresh();
  }

  async function removeRow(table: "faculties" | "departments", id: string, label: string) {
    if (!window.confirm(`Remove ${label}?`)) return;
    setBusy(id);
    setError(null);
    const { error: err } = await createClient().from(table).delete().eq("id", id);
    setBusy(null);
    if (err) setError(err.message);
    else router.refresh();
  }

  return (
    <div className="space-y-6">
      {error ? <p className="text-sm text-danger">{error}</p> : null}

      <section className="space-y-2">
        <h2 className="text-lg font-medium">Faculties ({faculties.length})</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {faculties.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <span className="font-medium">{f.name}</span>
              <Button
                type="button"
                variant="ghost"
                className="h-8 text-xs"
                disabled={busy !== null}
                onClick={() => void removeRow("faculties", f.id, f.name)}
              >
                Remove
              </Button>
            </li>
          ))}
          {!faculties.length ? (
            <li className="px-4 py-5 text-sm text-muted">No faculties yet.</li>
          ) : null}
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-medium">Departments ({departments.length})</h2>
        <ul className="divide-y divide-border rounded-xl border border-border">
          {departments.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <span className="font-medium">{d.name}</span>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`Faculty for ${d.name}`}
                  value={d.faculty_id ?? ""}
                  disabled={busy !== null}
                  onChange={(e) => void assignFaculty(d.id, e.target.value)}
                  className="h-9 rounded-md border border-border bg-bg px-2 text-xs"
                >
                  <option value="">No faculty</option>
                  {faculties.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 text-xs"
                  disabled={busy !== null}
                  onClick={() => void removeRow("departments", d.id, d.name)}
                >
                  Remove
                </Button>
              </div>
            </li>
          ))}
          {!departments.length ? (
            <li className="px-4 py-5 text-sm text-muted">No departments yet.</li>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
