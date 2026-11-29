import Link from "next/link";
import { redirect } from "next/navigation";
import { ButtonLink, Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Classes" };
export const instant = false;

export default async function ClassesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/classes");

  const [{ data: lecturer }, { data: staffRows }] = await Promise.all([
    supabase
      .from("lecturer_profiles")
      .select("status")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("class_staff")
      .select("class_id, role")
      .eq("user_id", user.id)
      .eq("status", "active")
      .in("role", ["co_lecturer", "ta"]),
  ]);

  const approvedLecturer = lecturer?.status === "approved";
  const staffRoles = new Map((staffRows ?? []).map((r) => [r.class_id as string, r.role as string]));
  const staffIds = Array.from(staffRoles.keys());

  if (!approvedLecturer && !staffIds.length) {
    redirect("/apply/lecturer");
  }

  const [{ data: owned }, { data: coTaught }] = await Promise.all([
    supabase
      .from("class_offerings")
      .select("id, course_code, course_title, academic_session, semester, join_code, is_active")
      .eq("lecturer_user_id", user.id)
      .order("created_at", { ascending: false }),
    staffIds.length
      ? supabase
          .from("class_offerings")
          .select("id, course_code, course_title, academic_session, semester, join_code, is_active")
          .in("id", staffIds)
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as never[] }),
  ]);

  const seen = new Set<string>();
  const classes = [...(owned ?? []), ...(coTaught ?? [])].filter((c) => {
    if (seen.has(c.id)) return false;
    seen.add(c.id);
    return true;
  });

  return (
    <Container>
      <div className="space-y-8 py-10">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <PageHeader title="Classes" description="Manage rosters, assignments, attendance, and timetables." />
          {approvedLecturer ? <ButtonLink href="/classes/new">New class</ButtonLink> : null}
        </div>

        {!classes.length ? (
          <EmptyState title="No classes yet" description="Create a class to get started." />
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {classes.map((c) => {
              const staffRole = staffRoles.get(c.id);
              const badge = staffRole === "co_lecturer" ? "Co-lecturer" : staffRole === "ta" ? "TA" : null;
              return (
                <li key={c.id}>
                  <Link
                    href={`/classes/${c.id}`}
                    className="flex flex-col gap-1 px-4 py-3 hover:bg-surface sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="font-medium">
                        {c.course_code} · {c.course_title}
                        {badge ? (
                          <span className="ml-2 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold">
                            {badge}
                          </span>
                        ) : null}
                      </p>
                      <p className="text-sm text-muted">
                        {[c.academic_session, c.semester].filter(Boolean).join(" · ") || "No session set"}
                      </p>
                    </div>
                    <p className="text-sm text-muted">Code {c.join_code}</p>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Container>
  );
}
