import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ClassAnnouncementForm } from "@/components/class-announcement-form";
import { ClassJoinRequests, type JoinRequest } from "@/components/class-join-requests";
import {
  ClassLmsPanel,
  type AssignmentRow,
  type AttendanceSessionRow,
  type GradeRow,
  type LiveSessionRow,
  type MaterialRow,
  type OfficeHourRow,
  type PastQuestionRow,
  type StaffRow,
} from "@/components/class-lms-panel";
import { ClassRepButton } from "@/components/class-rep-button";
import { ClassRosterForm } from "@/components/class-roster-form";
import { ClassRosterRemove } from "@/components/class-roster-remove";
import { ClassSettingsForm } from "@/components/class-settings-form";
import { ClassTimetableForm } from "@/components/class-timetable-form";
import { ScheduleMeetingForm, type ClassMeetingRow } from "@/components/schedule-meeting-form";
import { Container, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Class" };
export const instant = false;

type RosterRow = {
  enrollment_id: string;
  user_id: string;
  name: string;
  email: string | null;
  matric_number: string | null;
  source: string;
  rep_role: string | null;
  rep_status: string | null;
};

const SOURCE_LABEL: Record<string, string> = {
  auto: "Department auto-enrol",
  code: "Joined with code",
  manual: "Added manually",
  csv: "Imported",
};

export default async function ClassDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=/classes/${id}`);

  const { data: cls } = await supabase.from("class_offerings").select("*").eq("id", id).maybeSingle();
  if (!cls) notFound();

  const isLead = cls.lecturer_user_id === user.id;
  if (!isLead) {
    const { data: canManage } = await supabase.rpc("can_manage_class", { p_class_id: id });
    if (!canManage) redirect("/classes");
  }

  const [
    { data: roster },
    { data: slots },
    { data: announcements },
    { data: departments },
    { data: requests },
    { data: assignmentsRaw },
    { data: liveRaw },
    { data: materialsRaw },
    { data: gradesRaw },
    { data: officeRaw },
    { data: staffRaw },
    { data: pastqRaw },
    { data: attRaw },
    { data: meetingsRaw },
  ] = await Promise.all([
    supabase.rpc("class_roster", { p_class: id }),
    supabase.from("class_timetable_slots").select("*").eq("class_id", id).order("day_of_week").order("start_time"),
    supabase
      .from("class_announcements")
      .select("id, title, body, created_at, author_role")
      .eq("class_id", id)
      .order("created_at", { ascending: false })
      .limit(20),
    supabase.from("departments").select("id, name").eq("institution_id", cls.institution_id).order("name"),
    supabase.rpc("class_join_requests", { p_class: id }),
    supabase
      .from("class_assignments")
      .select("id, title, description, due_at, max_score, created_at")
      .eq("class_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("class_live_sessions")
      .select("id, title, mode, scheduled_at, status, room_name, notes")
      .eq("class_id", id)
      .order("scheduled_at", { ascending: false })
      .limit(25),
    supabase
      .from("class_materials")
      .select("id, title, description, file_path, file_name, file_url, link_url, created_at")
      .eq("class_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("class_grades")
      .select("id, student_user_id, label, score, max_score, created_at")
      .eq("class_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("class_office_hours")
      .select("id, day_of_week, start_time, end_time, venue, notes")
      .eq("class_id", id)
      .order("day_of_week"),
    supabase
      .from("class_staff")
      .select("id, user_id, role, status")
      .eq("class_id", id)
      .in("role", ["co_lecturer", "ta"])
      .eq("status", "active"),
    supabase
      .from("class_past_questions")
      .select("id, title, year, file_path, file_name, file_url, notes, created_at")
      .eq("class_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("class_attendance_sessions")
      .select("id, label, held_at, closes_at, class_attendance_records(status)")
      .eq("class_id", id)
      .order("held_at", { ascending: false })
      .limit(20),
    supabase
      .from("staff_student_meetings")
      .select("id, student_user_id, title, mode, scheduled_at, status, room_name, notes")
      .eq("class_id", id)
      .eq("lecturer_user_id", user.id)
      .order("scheduled_at", { ascending: false })
      .limit(25),
  ]);

  const students = (roster ?? []) as RosterRow[];
  const reps = students.filter((s) => s.rep_role);
  const asgIds = (assignmentsRaw ?? []).map((a) => a.id as string);
  const { data: subsRaw } = asgIds.length
    ? await supabase
        .from("class_assignment_submissions")
        .select("id, assignment_id, student_user_id, body, file_path, file_name, file_url, submitted_at, score, graded_at, feedback")
        .in("assignment_id", asgIds)
        .order("submitted_at", { ascending: false })
    : { data: [] as never[] };

  const nameById = new Map<string, string>(students.map((s) => [s.user_id, s.name]));
  const extraIds = Array.from(
    new Set([
      ...(staffRaw ?? []).map((s) => s.user_id as string),
      ...(subsRaw ?? []).map((s: { student_user_id: string }) => s.student_user_id),
      ...(gradesRaw ?? []).map((g) => g.student_user_id as string),
      ...(meetingsRaw ?? []).map((m) => m.student_user_id as string),
    ]),
  ).filter((uid) => !nameById.has(uid));

  if (extraIds.length) {
    const { data: profs } = await supabase
      .from("profiles")
      .select("id, preferred_name, first_name, full_name")
      .in("id", extraIds);
    for (const p of profs ?? []) {
      nameById.set(p.id, p.preferred_name || p.first_name || p.full_name || "User");
    }
  }

  const subsByAsg = new Map<string, AssignmentRow["submissions"]>();
  for (const s of (subsRaw ?? []) as {
    id: string;
    assignment_id: string;
    student_user_id: string;
    body: string | null;
    file_path: string | null;
    file_name: string | null;
    file_url: string | null;
    submitted_at: string;
    score: number | null;
    graded_at: string | null;
    feedback: string | null;
  }[]) {
    const list = subsByAsg.get(s.assignment_id) ?? [];
    list.push({
      id: s.id,
      student_user_id: s.student_user_id,
      student_name: nameById.get(s.student_user_id) ?? "Student",
      body: s.body,
      file_path: s.file_path,
      file_name: s.file_name,
      file_url: s.file_url,
      submitted_at: s.submitted_at,
      score: s.score,
      graded_at: s.graded_at,
      feedback: s.feedback,
    });
    subsByAsg.set(s.assignment_id, list);
  }

  const assignments: AssignmentRow[] = (assignmentsRaw ?? []).map((a) => ({
    id: a.id,
    title: a.title,
    description: a.description,
    due_at: a.due_at,
    max_score: a.max_score,
    submissions: subsByAsg.get(a.id) ?? [],
  }));

  const grades: GradeRow[] = (gradesRaw ?? []).map((g) => ({
    id: g.id,
    student_user_id: g.student_user_id,
    student_name: nameById.get(g.student_user_id) ?? "Student",
    label: g.label,
    score: Number(g.score),
    max_score: Number(g.max_score),
    created_at: g.created_at,
  }));

  const staff: StaffRow[] = (staffRaw ?? []).map((s) => ({
    id: s.id,
    user_id: s.user_id,
    name: nameById.get(s.user_id) ?? "Staff",
    role: s.role,
    status: s.status,
  }));

  const attendanceSessions: AttendanceSessionRow[] = (attRaw ?? []).map((s) => {
    const recs = Array.isArray(s.class_attendance_records) ? s.class_attendance_records : [];
    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    for (const r of recs as { status: string }[]) {
      if (r.status === "present") present++;
      else if (r.status === "late") late++;
      else if (r.status === "absent") absent++;
      else if (r.status === "excused") excused++;
    }
    return {
      id: s.id,
      label: s.label ?? "Lecture",
      held_at: s.held_at,
      closes_at: s.closes_at,
      present,
      late,
      absent,
      excused,
    };
  });

  const meetings: ClassMeetingRow[] = (meetingsRaw ?? []).map((m) => ({
    id: m.id,
    student_user_id: m.student_user_id,
    student_name: nameById.get(m.student_user_id) ?? "Student",
    title: m.title,
    mode: m.mode,
    scheduled_at: m.scheduled_at,
    status: m.status,
    room_name: m.room_name,
  }));

  return (
    <Container>
      <div className="space-y-10 py-10">
        <div>
          <Link href="/classes" className="text-sm text-muted underline underline-offset-2">
            Back to classes
          </Link>
          <PageHeader
            title={`${cls.course_code} · ${cls.course_title}`}
            description={`Join code ${cls.join_code || "—"}`}
          />
        </div>

        <section className="space-y-4">
          <h2 className="text-lg font-medium">Class settings</h2>
          <ClassSettingsForm
            classId={id}
            departmentId={cls.department_id}
            level={cls.level}
            autoEnroll={Boolean(cls.auto_enroll)}
            joinApproval={Boolean(cls.join_approval)}
            departments={departments ?? []}
          />
        </section>

        <ClassJoinRequests classId={id} requests={(requests ?? []) as JoinRequest[]} />

        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-medium">Roster · {students.length}</h2>
            {reps.length ? (
              <p className="text-sm text-muted">
                Reps: {reps.map((r) => `${r.name}${r.rep_status === "invited" ? " (invited)" : ""}`).join(", ")}
              </p>
            ) : null}
          </div>
          <ClassRosterForm classId={id} />
          <ul className="divide-y divide-border rounded-xl border border-border">
            {students.map((s) => (
              <li key={s.enrollment_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <p className="font-medium">{s.name}</p>
                  <p className="text-xs text-muted">
                    {[s.matric_number, s.email, SOURCE_LABEL[s.source] ?? null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <ClassRepButton classId={id} userId={s.user_id} repRole={s.rep_role} repStatus={s.rep_status} />
                  <ClassRosterRemove classId={id} userId={s.user_id} name={s.name} />
                </div>
              </li>
            ))}
            {!students.length ? (
              <li className="px-4 py-6 text-sm text-muted">No students enrolled yet.</li>
            ) : null}
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-medium">Timetable</h2>
          <ClassTimetableForm classId={id} slots={(slots ?? []) as never} />
        </section>

        <section className="space-y-4">
          <h2 className="text-lg font-medium">Announcements</h2>
          <ClassAnnouncementForm classId={id} />
          <ul className="space-y-3">
            {(announcements ?? []).map((a) => (
              <li key={a.id} className="rounded-xl border border-border px-4 py-3">
                <p className="font-medium">
                  {a.title}
                  {a.author_role && a.author_role !== "lecturer" ? (
                    <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold">Class rep</span>
                  ) : null}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{a.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <ClassLmsPanel
          classId={id}
          enrollments={students.map((s) => ({ id: s.enrollment_id, student_user_id: s.user_id, name: s.name }))}
          assignments={assignments}
          liveSessions={(liveRaw ?? []) as LiveSessionRow[]}
          materials={(materialsRaw ?? []) as MaterialRow[]}
          grades={grades}
          officeHours={(officeRaw ?? []) as OfficeHourRow[]}
          staff={staff}
          pastQuestions={(pastqRaw ?? []) as PastQuestionRow[]}
          attendanceSessions={attendanceSessions}
        />

        <section className="space-y-4">
          <h2 className="text-lg font-medium">1:1 Meetings</h2>
          <ScheduleMeetingForm
            classId={id}
            students={students.map((s) => ({ user_id: s.user_id, name: s.name }))}
            meetings={meetings}
          />
        </section>
      </div>
    </Container>
  );
}
