"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { CodeAttendancePanel } from "@/components/code-attendance-panel";
import { Button, Field, Input } from "@/components/ui";

type Enrollment = {
  id: string;
  student_user_id: string;
  name: string;
};

export type SubmissionRow = {
  id: string;
  student_user_id: string;
  student_name: string;
  body: string | null;
  file_path: string | null;
  file_name: string | null;
  file_url: string | null;
  submitted_at: string;
  score: number | null;
  graded_at: string | null;
  feedback: string | null;
};

export type AssignmentRow = {
  id: string;
  title: string;
  description: string | null;
  due_at: string | null;
  max_score: number | null;
  submissions: SubmissionRow[];
};

export type LiveSessionRow = {
  id: string;
  title: string;
  mode: string;
  scheduled_at: string;
  status: string;
  room_name: string;
  notes: string | null;
};

export type MaterialRow = {
  id: string;
  title: string;
  description: string | null;
  file_path: string | null;
  file_name: string | null;
  file_url: string | null;
  link_url: string | null;
  created_at: string;
};

export type GradeRow = {
  id: string;
  student_user_id: string;
  student_name: string;
  label: string;
  score: number;
  max_score: number;
  created_at: string;
};

export type OfficeHourRow = {
  id: string;
  day_of_week: number | null;
  start_time: string;
  end_time: string;
  venue: string | null;
  notes: string | null;
};

export type StaffRow = {
  id: string;
  user_id: string;
  name: string;
  role: string;
  status: string;
};

export type PastQuestionRow = {
  id: string;
  title: string;
  year: string | null;
  file_path: string | null;
  file_name: string | null;
  file_url: string | null;
  notes: string | null;
  created_at: string;
};

export type AttendanceSessionRow = {
  id: string;
  label: string;
  held_at: string;
  closes_at: string | null;
  present: number;
  late: number;
  absent: number;
  excused: number;
};

type ToolTab =
  | "assignments"
  | "live"
  | "attendance"
  | "materials"
  | "grades"
  | "office"
  | "staff"
  | "pastq";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEB = (process.env.NEXT_PUBLIC_STUDENT_WEB_URL || "https://campusos-app.vercel.app").replace(/\/$/, "");
const selectClass = "h-11 w-full rounded-md border border-border bg-bg px-3 text-sm";

export function ClassLmsPanel({
  classId,
  enrollments,
  assignments = [],
  liveSessions = [],
  materials = [],
  grades = [],
  officeHours = [],
  staff = [],
  pastQuestions = [],
  attendanceSessions = [],
}: {
  classId: string;
  enrollments: Enrollment[];
  assignments?: AssignmentRow[];
  liveSessions?: LiveSessionRow[];
  materials?: MaterialRow[];
  grades?: GradeRow[];
  officeHours?: OfficeHourRow[];
  staff?: StaffRow[];
  pastQuestions?: PastQuestionRow[];
  attendanceSessions?: AttendanceSessionRow[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<ToolTab>("assignments");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [attendanceMap, setAttendanceMap] = useState<Record<string, string>>({});
  const [openAsg, setOpenAsg] = useState<string | null>(assignments[0]?.id ?? null);
  const [scores, setScores] = useState<Record<string, string>>({});
  const [feedbacks, setFeedbacks] = useState<Record<string, string>>({});
  const [matFile, setMatFile] = useState<File | null>(null);
  const [pqFile, setPqFile] = useState<File | null>(null);

  function flash(msg: string) {
    setOk(msg);
    setError(null);
    router.refresh();
  }

  async function uploadClassFile(folder: "materials" | "past-questions", file: File) {
    if (file.size > 50 * 1024 * 1024) throw new Error(`${file.name} exceeds 50 MB.`);
    const ext = (file.name.split(".").pop() || "bin").toLowerCase().slice(0, 8);
    const path = `${classId}/${folder}/${crypto.randomUUID()}.${ext}`;
    const { error: upErr } = await createClient()
      .storage.from("class-files")
      .upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (upErr) throw upErr;
    return { path, name: file.name };
  }

  async function openStoredFile(filePath?: string | null, fallbackUrl?: string | null) {
    if (filePath) {
      const { data } = await createClient().storage.from("class-files").createSignedUrl(filePath, 600);
      if (data?.signedUrl) {
        window.open(data.signedUrl, "_blank", "noopener");
        return;
      }
    }
    if (fallbackUrl) window.open(fallbackUrl, "_blank", "noopener");
  }

  async function createAssignment(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const due = String(form.get("due_at") || "");
    const { data, error: err } = await supabase
      .from("class_assignments")
      .insert({
        class_id: classId,
        created_by: user!.id,
        title: String(form.get("title") || "").trim(),
        description: String(form.get("description") || "").trim() || null,
        due_at: due ? new Date(due).toISOString() : null,
        max_score: Number(form.get("max_score") || 100) || 100,
      })
      .select("id")
      .single();
    if (err || !data) {
      setLoading(false);
      setError(err?.message || "Failed");
      return;
    }
    await supabase.rpc("push_assignment_to_student_tasks", { p_assignment_id: data.id });
    setLoading(false);
    (e.target as HTMLFormElement).reset();
    setOpenAsg(data.id);
    flash("Assignment published.");
  }

  async function gradeSubmission(sub: SubmissionRow) {
    const rawScore = scores[sub.id] ?? (sub.score != null ? String(sub.score) : "");
    const num = Number(rawScore);
    if (!rawScore.trim() || Number.isNaN(num)) {
      setError("Enter a numeric score.");
      return;
    }
    setLoading(true);
    setError(null);
    const fb = feedbacks[sub.id] ?? sub.feedback ?? "";
    const { error: err } = await createClient().rpc("grade_class_submission", {
      p_submission_id: sub.id,
      p_score: num,
      p_feedback: fb.trim() || null,
    });
    setLoading(false);
    if (err) {
      setError(err.message);
      return;
    }
    flash(`Graded ${sub.student_name}.`);
  }

  async function deleteAssignment(id: string) {
    if (!confirm("Delete this assignment and all submissions?")) return;
    setLoading(true);
    const { error: err } = await createClient().from("class_assignments").delete().eq("id", id);
    setLoading(false);
    if (err) setError(err.message);
    else flash("Assignment deleted.");
  }

  async function scheduleLive(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const scheduled = String(form.get("scheduled_at") || "");
    const room = `campusos-${classId.slice(0, 8)}-${Date.now()}`;
    const mode = String(form.get("mode") || "video");
    const joinUrl = `${WEB}/live/${encodeURIComponent(room)}?mode=${mode === "voice" ? "voice" : "video"}`;
    const { error: err } = await supabase.from("class_live_sessions").insert({
      class_id: classId,
      created_by: user!.id,
      title: String(form.get("title") || "").trim(),
      mode,
      scheduled_at: new Date(scheduled).toISOString(),
      status: "scheduled",
      room_name: room,
      notes: String(form.get("notes") || "").trim() || null,
      join_url: joinUrl,
    });
    setLoading(false);
    if (err) {
      setError(err.message);
      return;
    }
    (e.target as HTMLFormElement).reset();
    flash("Live class scheduled.");
  }

  async function setLiveStatus(ls: LiveSessionRow, status: "live" | "ended" | "cancelled") {
    setLoading(true);
    setError(null);
    const { error: err } = await createClient()
      .from("class_live_sessions")
      .update({ status, ends_at: status === "ended" ? new Date().toISOString() : null })
      .eq("id", ls.id);
    setLoading(false);
    if (err) {
      setError(err.message);
      return;
    }
    if (status === "live") {
      window.open(
        `${WEB}/live/${encodeURIComponent(ls.room_name)}?mode=${ls.mode === "voice" ? "voice" : "video"}`,
        "_blank",
        "noopener",
      );
    }
    flash(`Live session ${status}.`);
  }

  async function takeAttendance(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    const form = new FormData(e.currentTarget);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { data: session, error: sErr } = await supabase
      .from("class_attendance_sessions")
      .insert({
        class_id: classId,
        label: String(form.get("label") || "Lecture").trim(),
        created_by: user!.id,
      })
      .select("id")
      .single();
    if (sErr || !session) {
      setLoading(false);
      setError(sErr?.message || "Failed");
      return;
    }
    const rows = enrollments.map((en) => ({
      session_id: session.id,
      student_user_id: en.student_user_id,
      status: attendanceMap[en.student_user_id] || "present",
    }));
    if (rows.length) {
      const { error: rErr } = await supabase.from("class_attendance_records").insert(rows);
      if (rErr) {
        setLoading(false);
        setError(rErr.message);
        return;
      }
    }
    setLoading(false);
    flash("Attendance saved.");
  }

  async function addMaterial(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const form = new FormData(e.currentTarget);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const uploaded = matFile ? await uploadClassFile("materials", matFile) : null;
      const { error: err } = await supabase.from("class_materials").insert({
        class_id: classId,
        uploaded_by: user!.id,
        title: String(form.get("title") || "").trim(),
        description: String(form.get("description") || "").trim() || null,
        link_url: String(form.get("link_url") || "").trim() || null,
        file_url: String(form.get("file_url") || "").trim() || null,
        file_path: uploaded?.path ?? null,
        file_name: uploaded?.name ?? null,
      });
      if (err) throw err;
      setMatFile(null);
      (e.target as HTMLFormElement).reset();
      flash("Material added.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setLoading(false);
    }
  }

  async function deleteRow(table: string, id: string, filePath?: string | null) {
    setLoading(true);
    setError(null);
    if (filePath) await createClient().storage.from("class-files").remove([filePath]);
    const { error: err } = await createClient().from(table).delete().eq("id", id);
    setLoading(false);
    if (err) setError(err.message);
    else flash("Removed.");
  }

  async function addGrade(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    const form = new FormData(e.currentTarget);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { error: err } = await supabase.from("class_grades").insert({
      class_id: classId,
      student_user_id: String(form.get("student_user_id")),
      label: String(form.get("label") || "").trim(),
      score: Number(form.get("score")),
      max_score: Number(form.get("max_score") || 100),
      recorded_by: user!.id,
    });
    setLoading(false);
    if (err) {
      setError(err.message);
      return;
    }
    (e.target as HTMLFormElement).reset();
    flash("Grade recorded.");
  }

  async function addOffice(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    const form = new FormData(e.currentTarget);
    const supabase = createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { error: err } = await supabase.from("class_office_hours").insert({
      lecturer_user_id: user!.id,
      class_id: classId,
      day_of_week: Number(form.get("day_of_week")),
      start_time: String(form.get("start_time")),
      end_time: String(form.get("end_time")),
      venue: String(form.get("venue") || "").trim() || null,
      notes: String(form.get("notes") || "").trim() || null,
    });
    setLoading(false);
    if (err) {
      setError(err.message);
      return;
    }
    (e.target as HTMLFormElement).reset();
    flash("Office hours added.");
  }

  async function addStaff(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") || "").trim();
    const supabase = createClient();
    const { data: uid, error: lookupErr } = await supabase.rpc("lookup_user_id_by_email", { p_email: email });
    if (lookupErr || !uid) {
      setLoading(false);
      setError(lookupErr?.message || "User not found");
      return;
    }
    const { error: err } = await supabase.from("class_staff").upsert({
      class_id: classId,
      user_id: uid as string,
      role: String(form.get("role") || "ta"),
      status: "active",
    });
    setLoading(false);
    if (err) {
      setError(err.message);
      return;
    }
    (e.target as HTMLFormElement).reset();
    flash("Staff member added.");
  }

  async function addPastQ(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const form = new FormData(e.currentTarget);
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const uploaded = pqFile ? await uploadClassFile("past-questions", pqFile) : null;
      const { error: err } = await supabase.from("class_past_questions").insert({
        class_id: classId,
        uploaded_by: user!.id,
        title: String(form.get("title") || "").trim(),
        year: String(form.get("year") || "").trim() || null,
        file_url: String(form.get("file_url") || "").trim() || null,
        file_path: uploaded?.path ?? null,
        file_name: uploaded?.name ?? null,
        notes: String(form.get("notes") || "").trim() || null,
      });
      if (err) throw err;
      setPqFile(null);
      (e.target as HTMLFormElement).reset();
      flash("Past question added.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed");
    } finally {
      setLoading(false);
    }
  }

  function exportCsv() {
    const header = "student_user_id,name\n";
    const body = enrollments
      .map((e) => `${e.student_user_id},"${(e.name || "").replaceAll('"', '""')}"`)
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `class-${classId}-roster.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-medium">Teaching tools</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={tab}
            onChange={(e) => {
              setTab(e.target.value as ToolTab);
              setOk(null);
              setError(null);
            }}
            aria-label="Teaching tool"
            className="h-10 rounded-md border border-border bg-bg px-3 text-sm"
          >
            <option value="assignments">Assignments ({assignments.length})</option>
            <option value="live">Live classes ({liveSessions.length})</option>
            <option value="attendance">Attendance ({attendanceSessions.length})</option>
            <option value="materials">Materials ({materials.length})</option>
            <option value="grades">Grades ({grades.length})</option>
            <option value="office">Office hours ({officeHours.length})</option>
            <option value="staff">Co-lecturers & TAs ({staff.length})</option>
            <option value="pastq">Past questions ({pastQuestions.length})</option>
          </select>
          <Button type="button" variant="secondary" onClick={exportCsv}>
            Export CSV
          </Button>
        </div>
      </div>

      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {ok ? <p className="text-sm text-success">{ok}</p> : null}

      {tab === "assignments" ? (
        <div className="space-y-4">
          <form onSubmit={createAssignment} className="space-y-3 rounded-xl border border-border p-4">
            <Field label="Title">
              <Input name="title" required placeholder="Assignment 1" />
            </Field>
            <Field label="Instructions">
              <textarea
                name="description"
                rows={3}
                className="w-full rounded-md border border-border bg-bg px-3 py-2 text-sm"
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Due">
                <Input name="due_at" type="datetime-local" />
              </Field>
              <Field label="Max score">
                <Input name="max_score" type="number" defaultValue={100} />
              </Field>
            </div>
            <Button type="submit" disabled={loading}>
              {loading ? "Publishing…" : "Publish assignment"}
            </Button>
          </form>

          {assignments.length ? (
            <div className="space-y-3">
              {assignments.map((a) => {
                const isOpen = openAsg === a.id;
                const gradedCount = a.submissions.filter((s) => s.graded_at).length;
                return (
                  <div key={a.id} className="space-y-3 rounded-xl border border-border p-4 text-sm">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-medium">{a.title}</p>
                        <p className="text-xs text-muted">
                          {a.due_at ? `Due ${new Date(a.due_at).toLocaleString()} · ` : ""}
                          Max {a.max_score ?? 100} · {a.submissions.length} submission
                          {a.submissions.length === 1 ? "" : "s"} ({gradedCount} graded)
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="secondary"
                          className="h-8 text-xs"
                          onClick={() => setOpenAsg(isOpen ? null : a.id)}
                        >
                          {isOpen ? "Hide submissions" : "Grade submissions"}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          className="h-8 text-xs"
                          disabled={loading}
                          onClick={() => void deleteAssignment(a.id)}
                        >
                          Delete
                        </Button>
                      </div>
                    </div>

                    {isOpen ? (
                      a.submissions.length === 0 ? (
                        <p className="text-xs text-muted">No submissions yet.</p>
                      ) : (
                        <ul className="divide-y divide-border rounded-lg border border-border">
                          {a.submissions.map((sub) => (
                            <li key={sub.id} className="space-y-2 p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <p className="font-medium">{sub.student_name}</p>
                                  <p className="text-xs text-muted">
                                    Submitted {new Date(sub.submitted_at).toLocaleString()}
                                    {sub.graded_at ? ` · Graded ${sub.score}/${a.max_score ?? 100}` : ""}
                                  </p>
                                </div>
                                {sub.file_path || sub.file_url ? (
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    className="h-8 text-xs"
                                    onClick={() => void openStoredFile(sub.file_path, sub.file_url)}
                                  >
                                    {sub.file_name || "View attachment"}
                                  </Button>
                                ) : null}
                              </div>
                              {sub.body ? (
                                <p className="whitespace-pre-wrap rounded-md bg-surface p-2 text-xs">{sub.body}</p>
                              ) : null}
                              <div className="grid gap-2 sm:grid-cols-[120px_1fr_auto]">
                                <Input
                                  type="number"
                                  step="0.01"
                                  placeholder={`Score /${a.max_score ?? 100}`}
                                  value={scores[sub.id] ?? (sub.score != null ? String(sub.score) : "")}
                                  onChange={(ev) => setScores((p) => ({ ...p, [sub.id]: ev.target.value }))}
                                />
                                <Input
                                  placeholder="Feedback (optional)"
                                  value={feedbacks[sub.id] ?? sub.feedback ?? ""}
                                  onChange={(ev) => setFeedbacks((p) => ({ ...p, [sub.id]: ev.target.value }))}
                                />
                                <Button
                                  type="button"
                                  className="h-10"
                                  disabled={loading}
                                  onClick={() => void gradeSubmission(sub)}
                                >
                                  Save grade
                                </Button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {tab === "live" ? (
        <div className="space-y-4">
          <form onSubmit={scheduleLive} className="space-y-3 rounded-xl border border-border p-4">
            <Field label="Title">
              <Input name="title" required placeholder="Week 4 live tutorial" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Mode">
                <select name="mode" className={selectClass} defaultValue="video">
                  <option value="video">Video call</option>
                  <option value="voice">Voice only</option>
                </select>
              </Field>
              <Field label="Starts at">
                <Input name="scheduled_at" type="datetime-local" required />
              </Field>
            </div>
            <Field label="Notes">
              <Input name="notes" placeholder="Optional agenda" />
            </Field>
            <Button type="submit" disabled={loading}>
              {loading ? "Scheduling…" : "Schedule live class"}
            </Button>
          </form>

          {liveSessions.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {liveSessions.map((ls) => (
                <li key={ls.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="font-medium">
                      {ls.title}
                      <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold capitalize">
                        {ls.status}
                      </span>
                    </p>
                    <p className="text-xs text-muted">
                      {new Date(ls.scheduled_at).toLocaleString()} · {ls.mode}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ls.status === "scheduled" ? (
                      <Button
                        type="button"
                        className="h-8 text-xs"
                        disabled={loading}
                        onClick={() => void setLiveStatus(ls, "live")}
                      >
                        Start live
                      </Button>
                    ) : null}
                    {ls.status === "live" ? (
                      <>
                        <a
                          href={`${WEB}/live/${encodeURIComponent(ls.room_name)}?mode=${ls.mode === "voice" ? "voice" : "video"}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-8 items-center rounded-full border border-border px-3 text-xs font-medium hover:bg-surface"
                        >
                          Join
                        </a>
                        <Button
                          type="button"
                          variant="secondary"
                          className="h-8 text-xs"
                          disabled={loading}
                          onClick={() => void setLiveStatus(ls, "ended")}
                        >
                          End
                        </Button>
                      </>
                    ) : null}
                    {ls.status === "scheduled" ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-8 text-xs"
                        disabled={loading}
                        onClick={() => void setLiveStatus(ls, "cancelled")}
                      >
                        Cancel
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tab === "attendance" ? (
        <div className="space-y-4">
          <CodeAttendancePanel classId={classId} />

          <form onSubmit={takeAttendance} className="space-y-3 rounded-xl border border-border p-4">
            <p className="font-medium">Manual attendance</p>
            <Field label="Session label">
              <Input name="label" defaultValue="Lecture" />
            </Field>
            <ul className="divide-y divide-border rounded-md border border-border">
              {enrollments.map((en) => (
                <li key={en.student_user_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span>{en.name}</span>
                  <select
                    className="h-9 rounded-md border border-border bg-bg px-2 text-sm"
                    value={attendanceMap[en.student_user_id] || "present"}
                    onChange={(ev) =>
                      setAttendanceMap((prev) => ({
                        ...prev,
                        [en.student_user_id]: ev.target.value,
                      }))
                    }
                  >
                    {["present", "absent", "late", "excused"].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
              {!enrollments.length ? <li className="px-3 py-4 text-muted">No students enrolled.</li> : null}
            </ul>
            <Button type="submit" disabled={loading || !enrollments.length}>
              {loading ? "Saving…" : "Save attendance"}
            </Button>
          </form>

          {attendanceSessions.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {attendanceSessions.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span>
                    {s.label} · {new Date(s.held_at).toLocaleDateString()}
                  </span>
                  <span className="text-xs text-muted">
                    {s.present} present · {s.late} late · {s.absent} absent
                    {s.excused ? ` · ${s.excused} excused` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tab === "materials" ? (
        <div className="space-y-4">
          <form onSubmit={addMaterial} className="space-y-3 rounded-xl border border-border p-4">
            <Field label="Title">
              <Input name="title" required />
            </Field>
            <Field label="Description">
              <Input name="description" />
            </Field>
            <Field label="Upload file (optional, max 50 MB)">
              <input
                type="file"
                onChange={(ev) => setMatFile(ev.target.files?.[0] ?? null)}
                className="block w-full text-sm"
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Link URL (optional)">
                <Input name="link_url" placeholder="https://…" />
              </Field>
              <Field label="External file URL (optional)">
                <Input name="file_url" placeholder="https://…/slides.pdf" />
              </Field>
            </div>
            <Button type="submit" disabled={loading}>
              {loading ? "Saving…" : "Add material"}
            </Button>
          </form>

          {materials.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {materials.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="font-medium">{m.title}</p>
                    <p className="text-xs text-muted">
                      {[m.description, m.file_name, new Date(m.created_at).toLocaleDateString()]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {m.file_path || m.file_url || m.link_url ? (
                      <Button
                        type="button"
                        variant="secondary"
                        className="h-8 text-xs"
                        onClick={() => void openStoredFile(m.file_path, m.file_url || m.link_url)}
                      >
                        Open
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-8 text-xs"
                      disabled={loading}
                      onClick={() => void deleteRow("class_materials", m.id, m.file_path)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tab === "grades" ? (
        <div className="space-y-4">
          <form onSubmit={addGrade} className="space-y-3 rounded-xl border border-border p-4">
            <Field label="Student">
              <select name="student_user_id" required className={selectClass}>
                <option value="">Select student</option>
                {enrollments.map((en) => (
                  <option key={en.student_user_id} value={en.student_user_id}>
                    {en.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Label">
              <Input name="label" required placeholder="CA1 / Midterm" />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Score">
                <Input name="score" type="number" required step="0.01" />
              </Field>
              <Field label="Max">
                <Input name="max_score" type="number" defaultValue={100} />
              </Field>
            </div>
            <Button type="submit" disabled={loading}>
              {loading ? "Saving…" : "Record grade"}
            </Button>
          </form>

          {grades.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {grades.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span>
                    {g.student_name} · {g.label}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="font-medium">
                      {g.score}/{g.max_score}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-8 text-xs"
                      disabled={loading}
                      onClick={() => void deleteRow("class_grades", g.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tab === "office" ? (
        <div className="space-y-4">
          <form onSubmit={addOffice} className="space-y-3 rounded-xl border border-border p-4">
            <Field label="Day">
              <select name="day_of_week" className={selectClass} defaultValue={1}>
                {DAYS.map((d, i) => (
                  <option key={d} value={i}>
                    {d}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Start">
                <Input name="start_time" required placeholder="14:00" />
              </Field>
              <Field label="End">
                <Input name="end_time" required placeholder="16:00" />
              </Field>
            </div>
            <Field label="Venue">
              <Input name="venue" />
            </Field>
            <Field label="Notes">
              <Input name="notes" />
            </Field>
            <Button type="submit" disabled={loading}>
              {loading ? "Saving…" : "Add office hours"}
            </Button>
          </form>

          {officeHours.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {officeHours.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span>
                    {o.day_of_week != null ? DAYS[o.day_of_week] : "Weekly"} · {o.start_time}–{o.end_time}
                    {o.venue ? ` · ${o.venue}` : ""}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 text-xs"
                    disabled={loading}
                    onClick={() => void deleteRow("class_office_hours", o.id)}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tab === "staff" ? (
        <div className="space-y-4">
          <form onSubmit={addStaff} className="space-y-3 rounded-xl border border-border p-4">
            <Field label="Co-lecturer / TA email">
              <Input name="email" type="email" required />
            </Field>
            <Field label="Role">
              <select name="role" className={selectClass} defaultValue="ta">
                <option value="ta">Teaching assistant</option>
                <option value="co_lecturer">Co-lecturer</option>
              </select>
            </Field>
            <Button type="submit" disabled={loading}>
              {loading ? "Adding…" : "Add staff"}
            </Button>
          </form>

          {staff.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {staff.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 px-4 py-3">
                  <span>
                    {s.name} · {s.role === "co_lecturer" ? "Co-lecturer" : "Teaching assistant"}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-8 text-xs"
                    disabled={loading}
                    onClick={() => void deleteRow("class_staff", s.id)}
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {tab === "pastq" ? (
        <div className="space-y-4">
          <form onSubmit={addPastQ} className="space-y-3 rounded-xl border border-border p-4">
            <Field label="Title">
              <Input name="title" required placeholder="2023 exam paper" />
            </Field>
            <Field label="Year">
              <Input name="year" placeholder="2023" />
            </Field>
            <Field label="Upload file (optional, max 50 MB)">
              <input
                type="file"
                onChange={(ev) => setPqFile(ev.target.files?.[0] ?? null)}
                className="block w-full text-sm"
              />
            </Field>
            <Field label="File URL (optional)">
              <Input name="file_url" placeholder="https://…" />
            </Field>
            <Field label="Notes">
              <Input name="notes" />
            </Field>
            <Button type="submit" disabled={loading}>
              {loading ? "Saving…" : "Add past question"}
            </Button>
          </form>

          {pastQuestions.length ? (
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {pastQuestions.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="font-medium">{p.title}</p>
                    <p className="text-xs text-muted">
                      {[p.year, p.file_name, p.notes].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    {p.file_path || p.file_url ? (
                      <Button
                        type="button"
                        variant="secondary"
                        className="h-8 text-xs"
                        onClick={() => void openStoredFile(p.file_path, p.file_url)}
                      >
                        Open
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-8 text-xs"
                      disabled={loading}
                      onClick={() => void deleteRow("class_past_questions", p.id, p.file_path)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
