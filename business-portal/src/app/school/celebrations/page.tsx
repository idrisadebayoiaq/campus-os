import { redirect } from "next/navigation";
import { DeleteCelebrationButton, SchoolCelebrationForm } from "@/components/school-celebration-form";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Celebrations" };
export const instant = false;

type Row = {
  id: string;
  kind: string;
  title: string;
  message: string | null;
  event_date: string;
  campus_name: string | null;
  department_name: string | null;
  level: string | null;
};

export default async function SchoolCelebrationsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/school/celebrations");

  const { data: authority } = await supabase
    .from("school_authority_profiles")
    .select("institution_id, institutions(name)")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();

  if (!authority) redirect("/dashboard");

  const institutionId = authority.institution_id as string;
  const [{ data: rows }, { data: campuses }, { data: departments }] = await Promise.all([
    supabase.rpc("school_celebrations", { p_institution: institutionId }),
    supabase.from("campuses").select("id, name").eq("institution_id", institutionId).order("name"),
    supabase.from("departments").select("id, name").eq("institution_id", institutionId).order("name"),
  ]);

  const inst = Array.isArray(authority.institutions) ? authority.institutions[0] : authority.institutions;
  const list = (rows ?? []) as Row[];

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-10">
        <PageHeader
          title="Celebrations"
          description={`Students of ${(inst as { name?: string } | null)?.name || "your school"} get a party and a push on the day.`}
        />
        <SchoolCelebrationForm institutionId={institutionId} campuses={campuses ?? []} departments={departments ?? []} />
        {!list.length ? (
          <EmptyState title="Nothing scheduled" description="Add a matriculation, graduation or any day your students should celebrate." />
        ) : (
          <ul className="space-y-3">
            {list.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-3 rounded-xl border border-border px-4 py-3">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted">
                    {[
                      r.kind,
                      new Date(r.event_date).toLocaleDateString(),
                      r.campus_name,
                      r.department_name,
                      r.level ? `${r.level} level` : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <p className="mt-1 font-medium">{r.title}</p>
                  {r.message ? <p className="mt-1 text-sm text-muted">{r.message}</p> : null}
                </div>
                <DeleteCelebrationButton id={r.id} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Container>
  );
}
