import { redirect } from "next/navigation";
import { SchoolAnnouncementForm } from "@/components/school-announcement-form";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "School announcements" };
export const instant = false;

export default async function SchoolAnnouncementsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/school/announcements");

  const { data: authority } = await supabase
    .from("school_authority_profiles")
    .select("institution_id, institutions(name)")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();

  if (!authority) redirect("/dashboard");

  const institutionId = authority.institution_id as string;
  const [{ data: rows }, { data: faculties }, { data: departments }] = await Promise.all([
    supabase
      .from("school_announcements")
      .select("id, title, body, audience, scope, scope_id, author_label, created_at")
      .eq("institution_id", institutionId)
      .order("created_at", { ascending: false })
      .limit(50),
    supabase.from("faculties").select("id, name").eq("institution_id", institutionId).order("name"),
    supabase.from("departments").select("id, name").eq("institution_id", institutionId).order("name"),
  ]);

  const scopeNames = new Map<string, string>([
    ...(faculties ?? []).map((f) => [f.id as string, f.name as string] as const),
    ...(departments ?? []).map((d) => [d.id as string, d.name as string] as const),
  ]);

  const inst = Array.isArray(authority.institutions)
    ? authority.institutions[0]
    : authority.institutions;

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-10">
        <PageHeader
          title="School announcements"
          description={`Broadcast to ${(inst as { name?: string } | null)?.name || "your school"}.`}
        />
        <SchoolAnnouncementForm
          institutionId={institutionId}
          faculties={faculties ?? []}
          departments={departments ?? []}
        />
        {!rows?.length ? (
          <EmptyState title="No school announcements yet" description="Broadcast updates to students, lecturers, or a specific faculty or department." />
        ) : (
          <ul className="space-y-3">
            {rows.map((r) => {
              const scopeLabel =
                r.scope && r.scope !== "school" && r.scope_id ? scopeNames.get(r.scope_id) ?? r.scope : "Entire school";
              return (
                <li key={r.id} className="rounded-xl border border-border px-4 py-3">
                  <p className="text-xs uppercase tracking-wide text-muted">
                    {[r.audience, scopeLabel, r.author_label, new Date(r.created_at).toLocaleDateString()]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <p className="mt-1 font-medium">{r.title}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{r.body}</p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Container>
  );
}
