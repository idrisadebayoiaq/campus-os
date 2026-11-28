import { redirect } from "next/navigation";
import { ModerationPanel, type QueueItem, type LogItem } from "@/components/moderation-panel";
import { Container, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Community moderation" };
export const instant = false;

export default async function ModerationPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status: rawStatus } = await searchParams;
  const status = rawStatus === "dismissed" || rawStatus === "actioned" ? rawStatus : "open";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/school/moderation");

  const { data: isStaff } = await supabase.rpc("is_staff");
  const { data: authority } = await supabase
    .from("school_authority_profiles")
    .select("institution_id, institutions(name)")
    .eq("user_id", user.id)
    .limit(1)
    .maybeSingle();
  if (!authority && !isStaff) redirect("/dashboard");

  const institutionId = isStaff ? null : (authority?.institution_id as string);
  const inst = authority ? (Array.isArray(authority.institutions) ? authority.institutions[0] : authority.institutions) : null;

  const [{ data: queue }, { data: log }, settings] = await Promise.all([
    supabase.rpc("moderation_queue", { p_institution: institutionId, p_status: status, p_limit: 50, p_offset: 0 }),
    supabase.rpc("moderation_log", { p_institution: institutionId, p_limit: 30 }),
    institutionId
      ? supabase.from("school_social_settings").select("posting_enabled, require_approval").eq("institution_id", institutionId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  return (
    <Container>
      <div className="space-y-8 py-8 sm:py-12">
        <PageHeader
          title="Community moderation"
          description={institutionId ? `Posts from ${(inst as { name?: string } | null)?.name ?? "your school"} that were reported or are waiting for approval.` : "Posts across every school that were reported or are waiting for approval."}
        />
        <ModerationPanel
          institutionId={institutionId}
          status={status}
          queue={(queue ?? []) as QueueItem[]}
          log={(log ?? []) as LogItem[]}
          settings={institutionId ? { posting: settings.data?.posting_enabled ?? true, approval: settings.data?.require_approval ?? false } : null}
        />
      </div>
    </Container>
  );
}
