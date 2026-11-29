import { redirect } from "next/navigation";
import { StudentVerificationReview } from "@/components/student-verification-review";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Student verifications" };
export const instant = false;

type MembershipRow = {
  user_id: string;
  institution_id: string;
  department: string | null;
  year_of_study: string | null;
  is_primary: boolean;
  institutions: { name: string } | { name: string }[] | null;
};

type StudentProfileRow = {
  user_id: string;
  matric_number: string | null;
  department_name: string | null;
  academic_level: string | null;
};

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

  const { data: rows } = await supabase
    .from("student_verifications")
    .select(
      "id, user_id, method, status, evidence_path, review_note, document_type, document_number, created_at, reviewed_at, profiles!student_verifications_user_id_fkey(full_name, preferred_name)",
    )
    .in("method", ["document", "integration"])
    .in("status", ["pending", "approved", "rejected"])
    .order("created_at", { ascending: false })
    .limit(120);

  const userIds = Array.from(new Set((rows ?? []).map((r) => r.user_id as string)));
  const [{ data: memberships }, { data: stuProfiles }] = userIds.length
    ? await Promise.all([
        supabase
          .from("campus_memberships")
          .select("user_id, institution_id, department, year_of_study, is_primary, institutions(name)")
          .in("user_id", userIds),
        supabase
          .from("student_profiles")
          .select("user_id, matric_number, department_name, academic_level")
          .in("user_id", userIds),
      ])
    : [{ data: [] as MembershipRow[] }, { data: [] as StudentProfileRow[] }];

  const memByUser = new Map<string, MembershipRow[]>();
  for (const m of (memberships ?? []) as MembershipRow[]) {
    const list = memByUser.get(m.user_id) ?? [];
    list.push(m);
    memByUser.set(m.user_id, list);
  }
  const stuById = new Map(((stuProfiles ?? []) as StudentProfileRow[]).map((s) => [s.user_id, s]));

  const pickMembership = (uid: string): MembershipRow | undefined => {
    const list = memByUser.get(uid) ?? [];
    if (!list.length) return undefined;
    if (!isAdminOrMod) {
      const match = list.find((m) => instIds.includes(m.institution_id) && m.is_primary)
        ?? list.find((m) => instIds.includes(m.institution_id));
      if (match) return match;
    }
    return list.find((m) => m.is_primary) ?? list[0];
  };

  const scoped = (rows ?? []).filter((row) => {
    if (isAdminOrMod) return true;
    const list = memByUser.get(row.user_id as string) ?? [];
    return list.some((m) => instIds.includes(m.institution_id));
  });

  const pending = scoped.filter((r) => r.status === "pending").reverse();
  const recent = scoped.filter((r) => r.status !== "pending").slice(0, 25);

  const signedUrls = new Map<string, string>();
  await Promise.all(
    pending.map(async (row) => {
      if (!row.evidence_path) return;
      const { data } = await supabase.storage
        .from("student-id-evidence")
        .createSignedUrl(row.evidence_path as string, 600);
      if (data?.signedUrl) signedUrls.set(row.id as string, data.signedUrl);
    }),
  );

  return (
    <Container className="space-y-8 py-8">
      <PageHeader title="Student ID reviews" description="Review uploaded student IDs and flagged ID checks." />

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Waiting for review ({pending.length})</h2>
        {!pending.length ? (
          <EmptyState title="No pending ID reviews" description="Students who upload their ID card or need manual check appear here." />
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {pending.map((row) => {
              const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
              const sp = stuById.get(row.user_id as string);
              const mem = pickMembership(row.user_id as string);
              const inst = mem ? (Array.isArray(mem.institutions) ? mem.institutions[0] : mem.institutions) : null;
              const name =
                (profile as { preferred_name?: string; full_name?: string } | null)?.preferred_name ||
                (profile as { full_name?: string } | null)?.full_name ||
                row.user_id;
              const dept = mem?.department || sp?.department_name;
              const level = mem?.year_of_study || sp?.academic_level;
              const meta = [
                isAdminOrMod ? inst?.name : null,
                sp?.matric_number,
                dept,
                level ? (level === "Postgraduate" ? "Postgraduate" : `${level} level`) : null,
                row.method === "integration"
                  ? `ID check${row.document_type ? ` (${row.document_type})` : ""}`
                  : "Student ID upload",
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
                      {row.document_number ? (
                        <p className="text-xs text-muted">Doc ref: {row.document_number}</p>
                      ) : null}
                      {row.review_note ? (
                        <p className="mt-1 text-xs text-muted">{row.review_note}</p>
                      ) : null}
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
          </ul>
        )}
      </section>

      {recent.length ? (
        <section className="space-y-3">
          <h2 className="text-lg font-medium">Recently reviewed</h2>
          <ul className="divide-y divide-border rounded-xl border border-border text-sm">
            {recent.map((row) => {
              const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
              const sp = stuById.get(row.user_id as string);
              const mem = pickMembership(row.user_id as string);
              const name =
                (profile as { preferred_name?: string; full_name?: string } | null)?.preferred_name ||
                (profile as { full_name?: string } | null)?.full_name ||
                row.user_id;
              return (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <p className="font-medium">{name}</p>
                    <p className="text-xs text-muted">
                      {[sp?.matric_number, mem?.department || sp?.department_name, row.review_note].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                      row.status === "approved" ? "bg-success/15 text-success" : "bg-danger/15 text-danger"
                    }`}
                  >
                    {row.status}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </Container>
  );
}
