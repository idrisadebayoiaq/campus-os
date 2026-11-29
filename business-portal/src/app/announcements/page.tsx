import Link from "next/link";
import { redirect } from "next/navigation";
import { SchoolAnnouncementForm } from "@/components/school-announcement-form";
import { Container, EmptyState, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Announcements" };
export const instant = false;

export default async function AnnouncementsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/announcements");

  const [{ data: ownedClasses }, { data: staffRows }, { data: authority }] = await Promise.all([
    supabase.from("class_offerings").select("id, course_code, course_title").eq("lecturer_user_id", user.id),
    supabase
      .from("class_staff")
      .select("class_id")
      .eq("user_id", user.id)
      .eq("status", "active")
      .in("role", ["co_lecturer", "ta"]),
    supabase
      .from("school_authority_profiles")
      .select("institution_id, institutions(name)")
      .eq("user_id", user.id)
      .limit(1)
      .maybeSingle(),
  ]);

  const staffIds = (staffRows ?? []).map((r) => r.class_id as string);
  const { data: coClasses } = staffIds.length
    ? await supabase.from("class_offerings").select("id, course_code, course_title").in("id", staffIds)
    : { data: [] as { id: string; course_code: string; course_title: string }[] };

  const classes = [...(ownedClasses ?? []), ...(coClasses ?? [])];
  const classIds = Array.from(new Set(classes.map((c) => c.id)));
  const byClass = new Map(classes.map((c) => [c.id, c]));

  const [{ data: announcements }, { data: schoolRows }] = await Promise.all([
    classIds.length
      ? supabase
          .from("class_announcements")
          .select("id, title, body, created_at, class_id")
          .in("class_id", classIds)
          .order("created_at", { ascending: false })
          .limit(50)
      : Promise.resolve({ data: [] as { id: string; title: string; body: string; created_at: string; class_id: string }[] }),
    authority
      ? supabase
          .from("school_announcements")
          .select("id, title, body, audience, created_at")
          .eq("institution_id", authority.institution_id)
          .order("created_at", { ascending: false })
          .limit(30)
      : Promise.resolve({ data: [] as { id: string; title: string; body: string; audience: string; created_at: string }[] }),
  ]);

  const inst = authority
    ? Array.isArray(authority.institutions)
      ? authority.institutions[0]
      : authority.institutions
    : null;

  return (
    <Container>
      <div className="space-y-8 py-10">
        <PageHeader title="Announcements" />

        {authority ? (
          <section className="space-y-4">
            <h2 className="text-lg font-medium">
              School announcements · {(inst as { name?: string } | null)?.name || "Your school"}
            </h2>
            <SchoolAnnouncementForm institutionId={authority.institution_id} />
            {(schoolRows ?? []).length ? (
              <ul className="space-y-3">
                {(schoolRows ?? []).map((r) => (
                  <li key={r.id} className="rounded-xl border border-border px-4 py-3">
                    <p className="text-xs uppercase tracking-wide text-muted">{r.audience}</p>
                    <p className="font-medium">{r.title}</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{r.body}</p>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {classIds.length || !authority ? (
          <section className="space-y-4">
            {authority ? <h2 className="text-lg font-medium">Class announcements</h2> : null}
            {!announcements?.length ? (
              <EmptyState title="No announcements yet" description="Publish announcements from any class page." />
            ) : (
              <ul className="space-y-3">
                {announcements.map((a) => {
                  const cls = byClass.get(a.class_id);
                  return (
                    <li key={a.id} className="rounded-xl border border-border px-4 py-3">
                      <p className="text-xs text-muted">
                        <Link href={`/classes/${a.class_id}`} className="underline underline-offset-2">
                          {cls ? `${cls.course_code} · ${cls.course_title}` : "Class"}
                        </Link>
                      </p>
                      <p className="mt-1 font-medium">{a.title}</p>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{a.body}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : null}
      </div>
    </Container>
  );
}
