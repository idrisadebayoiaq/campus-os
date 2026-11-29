import { redirect } from "next/navigation";
import { StudentVerificationReview } from "@/components/student-verification-review";
import { Container, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Student verifications" };
export const instant = false;

export default async function SchoolVerificationsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/school/verifications");

  const [{ data: authority }, { data: roles }] = await Promise.all([
    supabase.from("school_authority_profiles").select("institution_id").eq("user_id", user.id),
    supabase.from("user_roles").select("role").eq("user_id", user.id),
  ]);

  const roleList = (roles ?? []).map((r) => r.role);
  const isAdminOrMod = roleList.includes("admin") || roleList.includes("moderator");
  const instIds = (authority ?? []).map((a) => a.institution_id as string);

  if (!isAdminOrMod && !instIds.length) redirect("/dashboard");

  const { data: pending } = await supabase
    .from("student_verifications")
    .select(
      "id, user_id, method, status, evidence_path, created_at, profiles!student_verifications_user_id_fkey(full_name, preferred_name)",
    )
    .eq("status", "pending")
    .eq("method", "document")
    .order("created_at", { ascending: true })
    .limit(100);

  const userIds = Array.from(new Set((pending ?? []).map((r) => r.user_id as string)));
  const { data: stuProfiles } = userIds.length
    ? await supabase
        .from("student_profiles")
        .select("user_id, institution_id, department, level, matric_number")
        .in("user_id", userIds)
    : { data: [] as { user_id: string; institution_id: string | null; department: string | null; level: string | null; matric_number: string | null }[] };

  const stuById = new Map((stuProfiles ?? []).map((s) => [s.user_id, s]));
  const scoped = (pending ?? []).filter((row) => {
    if (isAdminOrMod) return true;
    const sp = stuById.get(row.user_id as string);
    return Boolean(sp?.institution_id && instIds.includes(sp.institution_id));
  });

  const signedUrls = new Map<string, string>();
  await Promise.all(
    scoped.map(async (row) => {
      if (!row.evidence_path) return;
      const { data } = await supabase.storage
        .from("student-id-evidence")
        .createSignedUrl(row.evidence_path as string, 600);
      if (data?.signedUrl) signedUrls.set(row.id as string, data.signedUrl);
    }),
  );

  return (
    <Container className="space-y-6 py-8">
      <PageHeader title="Student ID reviews" description="Review uploaded student IDs." />
      <ul className="divide-y divide-border rounded-xl border border-border">
        {scoped.map((row) => {
          const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
          const sp = stuById.get(row.user_id as string);
          const name =
            (profile as { preferred_name?: string; full_name?: string } | null)?.preferred_name ||
            (profile as { full_name?: string } | null)?.full_name ||
            row.user_id;
          const meta = [
            sp?.matric_number,
            sp?.department,
            sp?.level ? `${sp.level} level` : null,
            new Date(row.created_at).toLocaleString(),
          ]
            .filter(Boolean)
            .join(" · ");
          const docUrl = signedUrls.get(row.id as string);

          return (
            <li key={row.id} className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-medium">{name}</p>
                  <p className="text-sm text-muted">{meta}</p>
                </div>
                {docUrl ? (
                  <a
                    href={docUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-9 items-center rounded-full border border-border px-4 text-xs font-medium hover:bg-surface"
                  >
                    View ID document
                  </a>
                ) : null}
              </div>
              <StudentVerificationReview verificationId={row.id} />
            </li>
          );
        })}
        {!scoped.length ? <li className="px-4 py-8 text-sm text-muted">No pending ID reviews.</li> : null}
      </ul>
    </Container>
  );
}
