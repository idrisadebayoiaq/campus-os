import { redirect } from "next/navigation";
import { AdminRoommatesManager, type AdminRoommatePost } from "@/components/admin-roommates-manager";
import { Container, PageHeader } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Roommate posts" };
export const instant = false;

export default async function AdminRoommatesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const { status: raw } = await searchParams;
  const status = raw !== undefined && ["open", "found", "closed", ""].includes(raw) ? raw : "open";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/admin/roommates");
  const { data: isStaff } = await supabase.rpc("is_staff");
  if (!isStaff) redirect("/dashboard");

  const { data, error } = await supabase.rpc("admin_roommate_posts", { p_status: status, p_limit: 100 });

  return (
    <Container>
      <div className="space-y-6 py-8 sm:py-12">
        <PageHeader title="Roommate posts" description="Reported posts show first. Close any that break the rules." />
        {error ? <p className="rounded-2xl bg-surface px-4 py-3 text-sm text-danger">{error.message}</p> : null}
        <AdminRoommatesManager posts={(data ?? []) as AdminRoommatePost[]} status={status} />
      </div>
    </Container>
  );
}
