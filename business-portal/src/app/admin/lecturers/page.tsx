import { redirect } from "next/navigation";
import { LecturerReviewActions } from "@/components/lecturer-review-actions";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "All lecturer applications" };
export const instant = false;

export default async function AdminLecturersPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/lecturers");

  const { data: roles } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);
  const roleList = (roles ?? []).map((r) => r.role);
  if (!roleList.includes("admin") && !roleList.includes("moderator")) {
    redirect("/dashboard");
  }

  const { data: apps } = await supabase
    .from("lecturer_applications")
    .select(
      "id, full_name, personal_email, school_email, status, staff_title, note, review_note, created_at, institutions(name), departments(name), campuses(name)",
    )
    .order("created_at", { ascending: false })
    .limit(100);

  return (
    <Container>
      <div className="space-y-8 py-10">
        <PageHeader
          title="Lecturer applications"
          description="CampusOS staff overview. School authorities also review apps for their institution."
        />
        {!apps?.length ? (
          <EmptyState title="No lecturer applications yet" description="Applications appear here when lecturers apply." />
        ) : (
          <div className="space-y-4">
            {apps.map((app) => {
              const inst = Array.isArray(app.institutions) ? app.institutions[0] : app.institutions;
              const dept = Array.isArray(app.departments) ? app.departments[0] : app.departments;
              const campus = Array.isArray(app.campuses) ? app.campuses[0] : app.campuses;
              return (
                <article key={app.id} className="rounded-xl border border-border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">
                        {app.full_name}
                        <span className="ml-2 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold capitalize">
                          {String(app.status).replaceAll("_", " ")}
                        </span>
                      </p>
                      <p className="text-sm text-muted">
                        {[
                          (inst as { name?: string } | null)?.name,
                          (dept as { name?: string } | null)?.name,
                          (campus as { name?: string } | null)?.name,
                          app.staff_title,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p className="text-sm text-muted">
                        {app.school_email} · personal {app.personal_email}
                      </p>
                      {app.note ? <p className="mt-1 text-sm text-muted">{app.note}</p> : null}
                      {app.review_note ? <p className="mt-1 text-xs text-muted">Review note: {app.review_note}</p> : null}
                    </div>
                  </div>
                  {app.status !== "approved" ? (
                    <div className="mt-3">
                      <LecturerReviewActions applicationId={app.id} />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </Container>
  );
}
