"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { Button, Field, Input } from "@/components/ui";

export type ClassMeetingRow = {
  id: string;
  student_user_id: string;
  student_name: string;
  title: string;
  mode: string;
  scheduled_at: string;
  status: string;
  room_name: string;
};

const WEB = (process.env.NEXT_PUBLIC_STUDENT_WEB_URL || "https://campusos-app.vercel.app").replace(/\/$/, "");
const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export function ScheduleMeetingForm({
  classId,
  students,
  meetings,
}: {
  classId?: string | null;
  students: { user_id: string; name: string }[];
  meetings: ClassMeetingRow[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading("create");
    setError(null);
    setOk(null);
    const form = new FormData(event.currentTarget);
    const studentUserId = String(form.get("student_user_id") || "");
    if (!studentUserId) {
      setLoading(null);
      setError("Select a student.");
      return;
    }
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setLoading(false as never);
      setError("Sign in required");
      return;
    }
    const studentName = students.find((s) => s.user_id === studentUserId)?.name || "Student";
    const mode = String(form.get("mode") || "video");
    const room = `meet-${user.id.slice(0, 6)}-${studentUserId.slice(0, 6)}-${Date.now()}`;
    const { error: insertError } = await supabase.from("staff_student_meetings").insert({
      lecturer_user_id: user.id,
      student_user_id: studentUserId,
      class_id: classId || null,
      title: String(form.get("title") || "").trim() || `Meeting with ${studentName}`,
      mode,
      scheduled_at: new Date(String(form.get("scheduled_at") || "")).toISOString(),
      status: "scheduled",
      room_name: room,
      notes: String(form.get("notes") || "").trim() || null,
    });
    setLoading(null);
    if (insertError) {
      setError(insertError.message);
      return;
    }
    setOk("Meeting scheduled.");
    (event.target as HTMLFormElement).reset();
    router.refresh();
  }

  async function setStatus(id: string, status: "live" | "ended" | "cancelled") {
    setLoading(id);
    setError(null);
    const { error: err } = await createClient()
      .from("staff_student_meetings")
      .update({ status })
      .eq("id", id);
    setLoading(null);
    if (err) {
      setError(err.message);
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <form onSubmit={onSubmit} className="space-y-3 rounded-xl border border-border p-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Student">
            <select name="student_user_id" required className={selectClass} defaultValue="">
              <option value="" disabled>
                Select student
              </option>
              {students.map((s) => (
                <option key={s.user_id} value={s.user_id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Mode">
            <select name="mode" className={selectClass} defaultValue="video">
              <option value="video">Video</option>
              <option value="voice">Voice</option>
            </select>
          </Field>
          <Field label="Title">
            <Input name="title" placeholder="Office hours" />
          </Field>
          <Field label="When">
            <Input name="scheduled_at" type="datetime-local" required />
          </Field>
        </div>
        <Field label="Notes">
          <Input name="notes" placeholder="Optional" />
        </Field>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        {ok ? <p className="text-sm text-success">{ok}</p> : null}
        <Button type="submit" disabled={loading !== null || !students.length}>
          {loading === "create" ? "Scheduling…" : "Schedule meeting"}
        </Button>
      </form>

      {meetings.length ? (
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {meetings.map((m) => {
            const joinHref = `${WEB}/live/${encodeURIComponent(m.room_name)}?mode=${m.mode === "voice" ? "voice" : "video"}`;
            const active = m.status === "scheduled" || m.status === "live";
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-medium">
                    {m.title} · {m.student_name}
                    <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold capitalize">
                      {m.status}
                    </span>
                  </p>
                  <p className="text-xs text-muted">
                    {new Date(m.scheduled_at).toLocaleString()} · {m.mode}
                  </p>
                </div>
                {active ? (
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={joinHref}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => {
                        if (m.status === "scheduled") void setStatus(m.id, "live");
                      }}
                      className="inline-flex h-8 items-center rounded-full border border-border px-3 text-xs font-medium hover:bg-surface"
                    >
                      Join
                    </a>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-8 text-xs"
                      disabled={loading !== null}
                      onClick={() => void setStatus(m.id, "ended")}
                    >
                      End
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-8 text-xs"
                      disabled={loading !== null}
                      onClick={() => void setStatus(m.id, "cancelled")}
                    >
                      Cancel
                    </Button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
