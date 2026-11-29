import { redirect } from "next/navigation";
import { LecturerReviewActions } from "@/components/lecturer-review-actions";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Approve lecturers" };
export const instant = false;

export default async function SchoolLecturersPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/school/lecturers");

  const { data: authority } = await supabase
    .from("school_authority_profiles")
    .select("institution_id, institutions(name)")
    .eq("user_id", user.id);

  const institutionIds = (authority ?? []).map((a) => a.institution_id as string);
  if (!institutionIds.length) {
    const { data: roles } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id);
    const roleList = (roles ?? []).map((r) => r.role);
    if (!roleList.includes("admin") && !roleList.includes("moderator")) {
      redirect("/dashboard");
    }
  }

  const appQuery = supabase
    .from("lecturer_applications")
    .select(
      "id, full_name, personal_email, school_email, status, staff_title, note, review_note, created_at, institutions(name), departments(name), campuses(name)",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  const rosterQuery = supabase
    .from("lecturer_profiles")
    .select(
      "user_id, school_email, staff_title, status, created_at, departments(name), profiles!lecturer_profiles_user_id_fkey(full_name, preferred_name)",
    )
    .eq("status", "approved")
    .order("created_at", { ascending: false })
    .limit(100);

  const [{ data: apps }, { data: approvedLecturers }] = await Promise.all([
    institutionIds.length ? appQuery.in("institution_id", institutionIds) : appQuery,
    institutionIds.length ? rosterQuery.in("institution_id", institutionIds) : rosterQuery,
  ]);

  const waiting = (apps ?? []).filter((a) => a.status === "pending" || a.status === "under_review");
  const history = (apps ?? []).filter((a) => a.status !== "pending" && a.status !== "under_review");

  const schoolName =
    authority?.[0] &&
    (Array.isArray(authority[0].institutions)
      ? authority[0].institutions[0]
      : authority[0].institutions);

  const renderApp = (app: NonNullable<typeof apps>[number]) => {
    const dept = Array.isArray(app.departments) ? app.departments[0] : app.departments;
    const campus = Array.isArray(app.campuses) ? app.campuses[0] : app.campuses;
    const inst = Array.isArray(app.institutions) ? app.institutions[0] : app.institutions;
    return (
      <article key={app.id} className="rounded-xl border border-border p-4">
        <p className="font-medium">
          {app.full_name}
          <span className="ml-2 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold capitalize">
            {String(app.status).replaceAll("_", " ")}
          </span>
        </p>
        <p className="text-sm text-muted">
          {[app.staff_title, (dept as { name?: string } | null)?.name, (campus as { name?: string } | null)?.name, !institutionIds.length ? (inst as { name?: string } | null)?.name : null]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <p className="text-sm text-muted">
          {app.school_email} · personal {app.personal_email}
        </p>
        {app.note ? <p className="mt-1 text-sm text-muted">{app.note}</p> : null}
        {app.review_note ? <p className="mt-1 text-xs text-muted">Review note: {app.review_note}</p> : null}
        {app.status !== "approved" ? (
          <div className="mt-3">
            <LecturerReviewActions applicationId={app.id} />
          </div>
        ) : null}
      </article>
    );
  };

  return (
    <Container>
      <div className="space-y-8 py-10">
        <PageHeader
          title="Lecturer approvals"
          description={
            (schoolName as { name?: string } | null)?.name
              ? `Review lecturer applications and teaching staff for ${(schoolName as { name: string }).name}.`
              : "Review lecturer applications."
          }
        />

        <section className="space-y-3">
          <h2 className="text-lg font-medium">Waiting for review ({waiting.length})</h2>
          {waiting.length ? (
            <div className="space-y-4">{waiting.map(renderApp)}</div>
          ) : (
            <EmptyState title="No pending lecturer applications" description="New lecturer applications appear here." />
          )}
        </section>

        {(approvedLecturers ?? []).length ? (
          <section className="space-y-3">
            <h2 className="text-lg font-medium">Approved lecturers ({approvedLecturers?.length ?? 0})</h2>
            <ul className="divide-y divide-border rounded-xl border border-border text-sm">
              {(approvedLecturers ?? []).map((l) => {
                const prof = Array.isArray(l.profiles) ? l.profiles[0] : l.profiles;
                const dept = Array.isArray(l.departments) ? l.departments[0] : l.departments;
                const name =
                  (prof as { preferred_name?: string; full_name?: string } | null)?.preferred_name ||
                  (prof as { full_name?: string } | null)?.full_name ||
                  l.school_email;
                return (
                  <li key={l.user_id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <div>
                      <p className="font-medium">{name}</p>
                      <p className="text-xs text-muted">
                        {[l.staff_title, (dept as { name?: string } | null)?.name, l.school_email]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <span className="rounded-full bg-success/15 px-2.5 py-0.5 text-xs font-semibold text-success">
                      Approved
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {history.length ? (
          <section className="space-y-3">
            <h2 className="text-lg font-medium">Past applications</h2>
            <div className="space-y-4">{history.map(renderApp)}</div>
          </section>
        ) : null}
      </div>
    </Container>
  );
}
