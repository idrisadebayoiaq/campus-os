import { redirect } from "next/navigation";
import { DepartmentListManager, SchoolDepartmentForm } from "@/components/school-department-form";
import { Container, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Faculties & departments" };
export const instant = false;

export default async function SchoolDepartmentsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/school/departments");

  const { data: authority } = await supabase
    .from("school_authority_profiles")
    .select("institution_id, institutions(id, name)")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();

  if (!authority) redirect("/dashboard");

  const institutionId = authority.institution_id as string;
  const [{ data: faculties }, { data: departments }] = await Promise.all([
    supabase.from("faculties").select("id, name").eq("institution_id", institutionId).order("name"),
    supabase.from("departments").select("id, name, faculty_id").eq("institution_id", institutionId).order("name"),
  ]);

  const inst = Array.isArray(authority.institutions)
    ? authority.institutions[0]
    : authority.institutions;

  return (
    <Container>
      <div className="mx-auto max-w-2xl space-y-8 py-10">
        <PageHeader
          title="Faculties & departments"
          description={`Manage academic structure for ${(inst as { name?: string } | null)?.name || "your school"}.`}
        />
        <SchoolDepartmentForm institutionId={institutionId} faculties={faculties ?? []} />
        <DepartmentListManager faculties={faculties ?? []} departments={departments ?? []} />
      </div>
    </Container>
  );
}
